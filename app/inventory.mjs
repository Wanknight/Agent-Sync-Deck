import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { basename, extname, join, posix, resolve, sep, win32 } from "node:path";

const SCRIPT_EXTENSIONS = new Set([".sh", ".bash", ".zsh", ".ps1", ".psm1", ".bat", ".cmd", ".py", ".js", ".mjs", ".cjs", ".rb"]);

export function sha256Hex(input) {
  const hash = createHash("sha256");
  hash.update(typeof input === "string" ? Buffer.from(input, "utf8") : input);
  return hash.digest("hex");
}

export function sha256Ref(input) {
  return `sha256:${sha256Hex(input)}`;
}

export function canonicalizeValue(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        if (value[key] !== undefined) {
          acc[key] = canonicalizeValue(value[key]);
        }
        return acc;
      }, {});
  }
  return value;
}

export function canonicalizeJson(value) {
  return JSON.stringify(canonicalizeValue(value));
}

export function normalizeTextToLf(rawInput) {
  const buffer = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(rawInput, "utf8");
  // Reject NUL bytes (likely binary)
  if (buffer.includes(0)) {
    return { ok: false, code: "invalid-encoding", reason: "File contains binary NUL bytes." };
  }

  let decoded;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    decoded = decoder.decode(buffer);
  } catch {
    return { ok: false, code: "invalid-encoding", reason: "File is not valid UTF-8 text." };
  }

  const hasBom = decoded.startsWith("\uFEFF");
  const withoutBom = hasBom ? decoded.slice(1) : decoded;
  const hasCrlf = withoutBom.includes("\r\n");
  const hasLf = withoutBom.replace(/\r\n/g, "").includes("\n");
  const eol = hasCrlf && hasLf ? "mixed" : hasCrlf ? "crlf" : "lf";
  const canonicalText = withoutBom.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const canonicalBytes = Buffer.from(canonicalText, "utf8");

  return {
    ok: true,
    hasBom,
    eol,
    canonicalText,
    canonicalBytes,
    size: canonicalBytes.byteLength,
    sha256: sha256Ref(canonicalBytes),
    rawSha256: sha256Ref(buffer),
    rawSize: buffer.byteLength,
  };
}

function pathJoin(os, ...segments) {
  return os === "win32" ? win32.join(...segments) : posix.join(...segments);
}

function toPosixRelPath(rel) {
  return rel.split(sep).join("/").replace(/\\/g, "/");
}

function isUnsafeRelPath(rel) {
  const normalized = toPosixRelPath(rel);
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) return true;
  const parts = normalized.split("/");
  return parts.some((part) => !part || part === "." || part === "..");
}

function computeSharedDigest({ kind, logicalName, bindings, desired, files }) {
  const payload = {
    kind,
    logicalName,
    bindings: [...bindings].sort(),
    desired: desired || { enabled: true },
    files: [...files]
      .map((f) => ({ relPath: f.relPath, sha256: f.sha256, size: f.size }))
      .sort((a, b) => a.relPath.localeCompare(b.relPath)),
  };
  return sha256Ref(canonicalizeJson(payload));
}

function readSkillDirectory(skillDir) {
  const diagnostics = [];
  const files = [];
  const seenLower = new Map();
  let blocked = null;
  const pendingScripts = [];

  function walk(currentDir, prefix) {
    let entries;
    try {
      entries = readdirSync(currentDir);
    } catch (error) {
      if (error?.code === "EACCES" || error?.code === "EPERM") {
        blocked = { code: "permission-denied", reason: `Permission denied reading ${prefix || "."}` };
        return;
      }
      if (error?.code === "ENOENT") {
        blocked = { code: "missing", reason: "Directory disappeared during scan." };
        return;
      }
      throw error;
    }

    entries.sort();
    for (const name of entries) {
      const fullPath = join(currentDir, name);
      const relPath = prefix ? `${prefix}/${name}` : name;
      if (isUnsafeRelPath(relPath)) {
        blocked = { code: "unsafe-path", reason: `Unsafe relative path detected: ${relPath}` };
        return;
      }

      const lower = relPath.toLowerCase();
      if (seenLower.has(lower)) {
        blocked = {
          code: "case-collision",
          reason: `Case-insensitive path collision: ${seenLower.get(lower)} vs ${relPath}`,
        };
        return;
      }
      seenLower.set(lower, relPath);

      let stat;
      try {
        stat = lstatSync(fullPath);
      } catch (error) {
        if (error?.code === "EACCES" || error?.code === "EPERM") {
          blocked = { code: "permission-denied", reason: `Permission denied inspecting ${relPath}` };
          return;
        }
        throw error;
      }

      if (stat.isSymbolicLink()) {
        blocked = { code: "symlink-blocked", reason: `Symlink is not allowed inside skill package: ${relPath}` };
        return;
      }

      if (stat.isDirectory()) {
        walk(fullPath, relPath);
        if (blocked) return;
        continue;
      }

      if (!stat.isFile()) {
        blocked = { code: "unsupported-file-type", reason: `Unsupported filesystem entry: ${relPath}` };
        return;
      }

      const raw = readFileSync(fullPath);
      const normalized = normalizeTextToLf(raw);
      if (!normalized.ok) {
        blocked = { code: normalized.code, reason: `${relPath}: ${normalized.reason}` };
        return;
      }

      const isScript = SCRIPT_EXTENSIONS.has(extname(name).toLowerCase());
      if (isScript) pendingScripts.push(relPath);

      files.push({
        relPath,
        canonicalText: normalized.canonicalText,
        sha256: normalized.sha256,
        size: normalized.size,
        rawSha256: normalized.rawSha256,
        rawSize: normalized.rawSize,
        hasBom: normalized.hasBom,
        eol: normalized.eol,
        isScript,
      });
    }
  }

  walk(skillDir, "");
  if (blocked) {
    diagnostics.push({ code: blocked.code, reason: blocked.reason });
    return { status: blocked.code === "missing" ? "missing" : "blocked", blockCode: blocked.code, blockReason: blocked.reason, files: [], pendingScripts: [], localFileDigest: null, diagnostics };
  }

  if (files.length === 0) {
    return { status: "empty", blockCode: null, blockReason: null, files: [], pendingScripts: [], localFileDigest: sha256Ref("[]"), diagnostics };
  }

  const memberList = [...files]
    .map((f) => ({ relPath: f.relPath, rawSha256: f.rawSha256, rawSize: f.rawSize }))
    .sort((a, b) => a.relPath.localeCompare(b.relPath));
  const localFileDigest = sha256Ref(canonicalizeJson(memberList));
  const status = pendingScripts.length > 0 ? "script-pending-approval" : "ok";

  return {
    status,
    blockCode: null,
    blockReason: null,
    files: files.sort((a, b) => a.relPath.localeCompare(b.relPath)),
    pendingScripts: pendingScripts.sort(),
    localFileDigest,
    memberList,
    diagnostics,
  };
}

function readSingleRuleFile(filePath) {
  let stat;
  try {
    stat = lstatSync(filePath);
  } catch (error) {
    if (error?.code === "ENOENT") return { status: "missing", files: [], localFileDigest: null, blockCode: null, blockReason: null };
    if (error?.code === "EACCES" || error?.code === "EPERM") {
      return { status: "blocked", files: [], localFileDigest: null, blockCode: "permission-denied", blockReason: "Permission denied reading rule file." };
    }
    throw error;
  }

  if (stat.isSymbolicLink()) {
    return { status: "blocked", files: [], localFileDigest: null, blockCode: "symlink-blocked", blockReason: "Symlink rule file is blocked." };
  }
  const raw = readFileSync(filePath);
  const normalized = normalizeTextToLf(raw);
  if (!normalized.ok) {
    return { status: "blocked", files: [], localFileDigest: null, blockCode: normalized.code, blockReason: normalized.reason };
  }
  const relPath = basename(filePath);
  return {
    status: "ok",
    blockCode: null,
    blockReason: null,
    files: [
      {
        relPath,
        canonicalText: normalized.canonicalText,
        sha256: normalized.sha256,
        size: normalized.size,
        rawSha256: normalized.rawSha256,
        rawSize: normalized.rawSize,
        hasBom: normalized.hasBom,
        eol: normalized.eol,
        isScript: false,
      },
    ],
    localFileDigest: normalized.rawSha256,
  };
}

function findPersistedId(knownResources, kind, logicalName, bindings) {
  const match = knownResources.find(
    (item) => item.kind === kind && item.logicalName === logicalName,
  );
  if (match?.resourceId) return match.resourceId;
  const key = `${kind}:${logicalName}:${[...bindings].sort().join(",")}`;
  return `${kind}-${sha256Hex(key).slice(0, 12)}`;
}

export function scanUnifiedInventory(overrides = {}) {
  const os = overrides.platform || platform();
  const homeDir = resolve(overrides.homeDir || homedir());
  const now = overrides.now || (() => new Date().toISOString());
  const knownResources = overrides.knownResources || [];
  const approvedScripts = overrides.approvedScripts || new Set();
  const diagnostics = [];

  // Group skills by logicalName so identical dual-bindings become one Resource
  // and divergent dual-bindings surface as local-drift.
  const skillBuckets = new Map();
  const skillRoots = [
    ["codex", pathJoin(os, homeDir, ".codex", "skills")],
    ["claude-code", pathJoin(os, homeDir, ".claude", "skills")],
    ["antigravity", pathJoin(os, homeDir, ".gemini", "antigravity", "skills")],
  ];

  for (const [clientId, root] of skillRoots) {
    if (!existsSync(root)) continue;
    let entries;
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch (error) {
      diagnostics.push({
        code: error?.code === "EACCES" || error?.code === "EPERM" ? "permission-denied" : "scan-error",
        clientId,
        message: `Cannot read skills directory for ${clientId}.`,
      });
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      // Skip internal built-in system directories (e.g. ~/.codex/skills/.system)
      if (entry.name.startsWith(".")) continue;
      const skillDir = join(root, entry.name);
      const scanned = readSkillDirectory(skillDir);
      // Skip unrelated empty subdirectories without SKILL.md unless already tracked
      const hasSkillMd = scanned.files.some((f) => f.relPath.toLowerCase() === "skill.md");
      if (scanned.status === "ok" && !hasSkillMd && !scanned.blockCode) continue;

      const logicalName = entry.name;
      if (!skillBuckets.has(logicalName)) skillBuckets.set(logicalName, []);
      skillBuckets.get(logicalName).push({
        clientId,
        localPath: skillDir,
        scanned,
      });
    }
  }

  const resources = [];
  const observedIds = new Set();

  for (const [logicalName, entries] of [...skillBuckets.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const bindings = entries.map((e) => e.clientId).sort();
    const resourceId = findPersistedId(knownResources, "skill", logicalName, bindings);
    observedIds.add(resourceId);

    const observations = entries.map((entry) => ({
      clientId: entry.clientId,
      localPath: entry.localPath,
      localFileDigest: entry.scanned.localFileDigest,
      memberList: entry.scanned.memberList || [],
      status: entry.scanned.status,
      missing: entry.scanned.status === "missing",
      observedAt: now(),
    }));

    const blockedEntry = entries.find((e) => e.scanned.status === "blocked");
    const pendingScripts = [...new Set(entries.flatMap((e) => e.scanned.pendingScripts || []))].sort();
    const unapprovedScripts = pendingScripts.filter(
      (scriptPath) => !approvedScripts.has(`${resourceId}:${scriptPath}`),
    );

    const contentDigests = new Set(
      entries.map((e) =>
        sha256Ref(
          canonicalizeJson(
            e.scanned.files.map((f) => ({ relPath: f.relPath, sha256: f.sha256, size: f.size })),
          ),
        ),
      ),
    );
    const hasDrift = entries.length > 1 && contentDigests.size > 1;
    const primary = entries[0].scanned;
    const contentRef =
      !blockedEntry && !hasDrift
        ? sha256Ref(
            canonicalizeJson(
              primary.files.map((f) => ({ relPath: f.relPath, sha256: f.sha256, size: f.size })),
            ),
          )
        : null;
    const sharedDigest =
      !blockedEntry && !hasDrift
        ? computeSharedDigest({
            kind: "skill",
            logicalName,
            bindings,
            desired: { enabled: true },
            files: primary.files,
          })
        : null;

    let status = "ok";
    if (blockedEntry) {
      status = "blocked";
    } else if (hasDrift) {
      status = "local-drift";
    } else if (unapprovedScripts.length > 0) {
      status = "script-pending-approval";
    } else if (primary.status === "empty") {
      status = "empty";
    }

    resources.push({
      resourceId,
      kind: "skill",
      logicalName,
      scope: knownResources.find((r) => r.resourceId === resourceId)?.scope || "local",
      bindings,
      desired: { enabled: true },
      contentRef,
      sharedDigest,
      driftStatus: hasDrift ? "local-drift" : null,
      status,
      blockCode: blockedEntry?.scanned.blockCode || null,
      blockReason: blockedEntry?.scanned.blockReason || null,
      pendingScripts: unapprovedScripts,
      files: primary.files,
      variantFiles: hasDrift
        ? Object.fromEntries(entries.map((e) => [e.clientId, e.scanned.files]))
        : null,
      observations,
    });
  }

  // Global rule files (kept separate per client; never auto-converted between clients)
  const ruleDefs = [
    {
      logicalName: "codex-global-rules",
      clientId: "codex",
      candidates: [pathJoin(os, homeDir, ".codex", "AGENTS.md")],
    },
    {
      logicalName: "claude-global-rules",
      clientId: "claude-code",
      candidates: [
        pathJoin(os, homeDir, ".claude", "CLAUDE.md"),
        pathJoin(os, homeDir, ".claude", "rules", "CLAUDE.md"),
      ],
    },
    {
      logicalName: "antigravity-global-rules",
      clientId: "antigravity",
      candidates: [pathJoin(os, homeDir, ".gemini", "GEMINI.md")],
    },
  ];

  for (const def of ruleDefs) {
    const existingPath = def.candidates.find((p) => existsSync(p));
    if (!existingPath) continue;
    const scanned = readSingleRuleFile(existingPath);
    const resourceId = findPersistedId(knownResources, "rule", def.logicalName, [def.clientId]);
    observedIds.add(resourceId);

    const contentRef =
      scanned.status === "ok"
        ? sha256Ref(
            canonicalizeJson(
              scanned.files.map((f) => ({ relPath: f.relPath, sha256: f.sha256, size: f.size })),
            ),
          )
        : null;
    const sharedDigest =
      scanned.status === "ok"
        ? computeSharedDigest({
            kind: "rule",
            logicalName: def.logicalName,
            bindings: [def.clientId],
            desired: { enabled: true },
            files: scanned.files,
          })
        : null;

    resources.push({
      resourceId,
      kind: "rule",
      logicalName: def.logicalName,
      scope: knownResources.find((r) => r.resourceId === resourceId)?.scope || "local",
      bindings: [def.clientId],
      desired: { enabled: true },
      contentRef,
      sharedDigest,
      driftStatus: null,
      status: scanned.status,
      blockCode: scanned.blockCode,
      blockReason: scanned.blockReason,
      pendingScripts: [],
      files: scanned.files,
      variantFiles: null,
      observations: [
        {
          clientId: def.clientId,
          localPath: existingPath,
          localFileDigest: scanned.localFileDigest,
          memberList: [],
          status: scanned.status,
          missing: false,
          observedAt: now(),
        },
      ],
    });
  }

  // Retain persisted resources that disappeared (missing != delete!)
  for (const known of knownResources) {
    if (observedIds.has(known.resourceId)) continue;
    diagnostics.push({
      code: "target-missing",
      resourceId: known.resourceId,
      message: `Tracked resource ${known.logicalName} was not found on disk; not treated as deletion.`,
    });
    resources.push({
      resourceId: known.resourceId,
      kind: known.kind,
      logicalName: known.logicalName,
      scope: known.scope || "local",
      bindings: known.bindings || [],
      desired: known.desired || { enabled: true },
      contentRef: null,
      sharedDigest: null,
      driftStatus: null,
      status: "missing",
      blockCode: null,
      blockReason: null,
      pendingScripts: [],
      files: [],
      variantFiles: null,
      observations: (known.bindings || []).map((clientId) => ({
        clientId,
        localPath: null,
        localFileDigest: null,
        memberList: [],
        status: "missing",
        missing: true,
        observedAt: now(),
      })),
    });
  }

  return {
    scannedAt: now(),
    completeness: diagnostics.some((d) => d.code === "permission-denied" || d.code === "scan-error")
      ? "partial"
      : "complete",
    resources,
    diagnostics,
    supportedKinds: ["skill", "rule"],
  };
}

export function generateResourceId(kind) {
  return `${kind}-${randomUUID().slice(0, 8)}`;
}
