import { randomUUID } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

import { canonicalizeJson, normalizeTextToLf, sha256Ref } from "./inventory.mjs";

const PROTECTED_FILENAMES = new Set([
  "auth.json",
  "settings.json",
  "state.db",
  "history.jsonl",
  "config.toml",
  ".claude.json",
  "antigravity-unified-session",
  "conversation_summaries.db",
  "antigravity_state.pbtxt",
  "mcp_config.json",
  "config.json",
]);

function restrictDir(dirPath) {
  try {
    chmodSync(dirPath, 0o700);
  } catch {
    // NTFS ACLs do not map directly to POSIX mode bits.
  }
}

export function resolveSafeTargetPath({ homeDir, kind, logicalName, clientId }) {
  if (!homeDir || !logicalName || !clientId) {
    throw new Error("Missing target path components.");
  }
  if (!/^[A-Za-z0-9._-]+$/.test(logicalName) || logicalName.includes("..")) {
    throw new Error(`Unsafe logicalName for target path: ${logicalName}`);
  }
  if (PROTECTED_FILENAMES.has(logicalName.toLowerCase())) {
    throw new Error(`Refusing to target protected file: ${logicalName}`);
  }

  const baseRoot =
    clientId === "codex"
      ? resolve(homeDir, ".codex")
      : clientId === "claude-code"
        ? resolve(homeDir, ".claude")
        : clientId === "antigravity"
          ? resolve(homeDir, ".gemini")
          : null;
  if (!baseRoot) {
    throw new Error(`Unsupported target clientId: ${clientId}`);
  }

  let candidate;
  if (kind === "skill") {
    candidate =
      clientId === "antigravity"
        ? resolve(baseRoot, "antigravity", "skills", logicalName)
        : resolve(baseRoot, "skills", logicalName);
  } else if (kind === "rule") {
    candidate =
      clientId === "codex"
        ? resolve(baseRoot, "AGENTS.md")
        : clientId === "claude-code"
          ? resolve(baseRoot, "CLAUDE.md")
          : resolve(baseRoot, "GEMINI.md");
  } else {
    throw new Error(`Unsupported resource kind for A2 executor: ${kind}`);
  }

  const rel = relative(baseRoot, candidate);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Resolved target path escapes allowed root: ${candidate}`);
  }

  // Reject symlink target or parent directory escape
  for (const checkPath of [baseRoot, dirname(candidate), candidate]) {
    if (existsSync(checkPath) && lstatSync(checkPath).isSymbolicLink()) {
      throw new Error(`Symlink forbidden in target path: ${checkPath}`);
    }
  }

  return candidate;
}

export function computeLocalTargetSnapshot(targetPath) {
  if (!existsSync(targetPath)) {
    return { exists: false, missing: true, rawDigest: null, memberList: [], eol: "lf", hasBom: false };
  }
  const stat = lstatSync(targetPath);
  if (stat.isSymbolicLink()) {
    throw new Error(`Symlink target is forbidden: ${targetPath}`);
  }
  if (stat.isFile()) {
    const raw = readFileSync(targetPath);
    const norm = normalizeTextToLf(raw);
    return {
      exists: true,
      missing: false,
      isDir: false,
      rawDigest: sha256Ref(raw),
      memberList: [],
      eol: norm.ok ? norm.eol : "lf",
      hasBom: norm.ok ? norm.hasBom : false,
    };
  }
  const members = [];
  function walk(dir, prefix) {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const s = lstatSync(full);
      if (s.isSymbolicLink()) throw new Error(`Symlink forbidden inside target dir: ${rel}`);
      if (s.isDirectory()) walk(full, rel);
      else if (s.isFile()) {
        const raw = readFileSync(full);
        members.push({ relPath: rel, rawSha256: sha256Ref(raw), rawSize: raw.byteLength });
      }
    }
  }
  walk(targetPath, "");
  members.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return {
    exists: true,
    missing: false,
    isDir: true,
    rawDigest: sha256Ref(canonicalizeJson(members)),
    memberList: members,
    eol: "lf",
    hasBom: false,
  };
}

function formatTextPreservingStyle(canonicalLfText, { eol = "lf", hasBom = false } = {}) {
  let text = String(canonicalLfText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (eol === "crlf") text = text.replace(/\n/g, "\r\n");
  if (hasBom) text = `\uFEFF${text}`;
  return Buffer.from(text, "utf8");
}

function createRawBackup({ backupRoot, operationId, restorePointId, targetPath, stateStore, resourceId }) {
  const backupId = `bak-${randomUUID().slice(0, 12)}`;
  const backupDir = join(backupRoot, restorePointId || "ops", operationId, backupId);
  mkdirSync(backupDir, { recursive: true });
  restrictDir(backupDir);

  const snap = computeLocalTargetSnapshot(targetPath);
  const payloadDir = join(backupDir, "payload");
  if (snap.exists) {
    cpSync(targetPath, payloadDir, { recursive: true, preserveTimestamps: true });
  }
  writeFileSync(
    join(backupDir, "meta.json"),
    JSON.stringify({
      backupId,
      operationId,
      restorePointId,
      resourceId,
      targetPath,
      existed: snap.exists,
      isDir: Boolean(snap.isDir),
      rawDigest: snap.rawDigest,
      eol: snap.eol,
      hasBom: snap.hasBom,
      createdAt: new Date().toISOString(),
    }, null, 2),
    "utf8",
  );
  stateStore.recordBackup({
    backupId,
    operationId,
    restorePointId,
    resourceId,
    targetPath,
    backupDir,
    rawSha256: snap.rawDigest,
    existed: snap.exists,
  });
  return { backupId, backupDir, meta: snap };
}

function restoreFromRawBackup(backupDir) {
  const meta = JSON.parse(readFileSync(join(backupDir, "meta.json"), "utf8"));
  const targetPath = meta.targetPath;
  const payloadPath = join(backupDir, "payload");

  if (!meta.existed) {
    if (existsSync(targetPath)) {
      rmSync(targetPath, { recursive: true, force: true });
    }
    return { ok: true, restored: "removed-newly-created", targetPath };
  }

  mkdirSync(dirname(targetPath), { recursive: true });
  const tempRestore = `${targetPath}.restore-${randomUUID().slice(0, 8)}`;
  cpSync(payloadPath, tempRestore, { recursive: true, preserveTimestamps: true });
  if (existsSync(targetPath)) {
    const oldTmp = `${targetPath}.old-${randomUUID().slice(0, 8)}`;
    renameSync(targetPath, oldTmp);
    try {
      renameSync(tempRestore, targetPath);
      rmSync(oldTmp, { recursive: true, force: true });
    } catch (err) {
      renameSync(oldTmp, targetPath);
      rmSync(tempRestore, { recursive: true, force: true });
      throw err;
    }
  } else {
    renameSync(tempRestore, targetPath);
  }

  const verified = computeLocalTargetSnapshot(targetPath);
  if (verified.rawDigest !== meta.rawDigest) {
    throw new Error(`Rollback verification failed for ${targetPath}: digest mismatch.`);
  }
  return { ok: true, restored: "restored-raw-bytes", targetPath, rawDigest: verified.rawDigest };
}

export function applyResourceChange({
  stateStore,
  backupRoot,
  homeDir,
  bindingId,
  resource,
  clientId,
  files = [],
  expectedLocalDigest = null,
  expectedBaseline = null,
  transportRevision = null,
  restorePointId = null,
  idempotencyKey,
  action = "receive-update",
  injectFailureAfterBackup = null,
}) {
  const targetPath = resolveSafeTargetPath({
    homeDir,
    kind: resource.kind,
    logicalName: resource.logicalName,
    clientId,
  });

  // 1. Pre-write freshness check (Defense: never overwrite concurrent user edit!)
  const before = computeLocalTargetSnapshot(targetPath);
  if (expectedLocalDigest !== undefined && before.rawDigest !== expectedLocalDigest) {
    return {
      ok: false,
      status: "plan-stale",
      resourceId: resource.resourceId,
      targetPath,
      reason: "Target changed on disk after preview; re-check before applying.",
    };
  }

  // 2. Create durable operation record with idempotency check
  const op = stateStore.createSyncOperation({
    idempotencyKey: idempotencyKey || `apply:${bindingId}:${resource.resourceId}:${resource.sharedDigest || "del"}:${clientId}`,
    resourceId: resource.resourceId,
    bindingId,
    action,
    expectedVersion: before.rawDigest || "missing",
    inputDigest: resource.sharedDigest || null,
    status: "prepared",
  });
  if (op.status === "completed") {
    return { ok: true, status: "already-completed", operationId: op.operationId, targetPath };
  }

  // 3. Immutable raw-byte backup BEFORE any mutation
  const backup = createRawBackup({
    backupRoot,
    operationId: op.operationId,
    restorePointId,
    targetPath,
    stateStore,
    resourceId: resource.resourceId,
  });
  stateStore.updateSyncOperation(op.operationId, { backupRef: backup.backupDir });

  // 4. Atomic stage -> verify -> swap -> post-write verify; auto-rollback on ANY error!
  let swapBackup = null;
  const stagePath = `${targetPath}.stage-${randomUUID().slice(0, 8)}`;
  try {
    if (injectFailureAfterBackup) injectFailureAfterBackup({ targetPath, operationId: op.operationId });

    if (action === "receive-delete") {
      if (existsSync(targetPath)) {
        swapBackup = `${targetPath}.del-${randomUUID().slice(0, 8)}`;
        renameSync(targetPath, swapBackup);
        rmSync(swapBackup, { recursive: true, force: true });
        swapBackup = null;
      }
      stateStore.updateSyncOperation(op.operationId, { status: "applied-local" });
      if (existsSync(targetPath)) throw new Error("Post-delete check failed: target still exists.");
    } else if (resource.kind === "rule") {
      mkdirSync(dirname(targetPath), { recursive: true });
      const ruleFile = files[0];
      if (!ruleFile) throw new Error("Rule resource is missing content.");
      const bytes = formatTextPreservingStyle(ruleFile.content ?? ruleFile.canonicalText ?? "", {
        eol: before.exists ? before.eol : "lf",
        hasBom: before.exists ? before.hasBom : false,
      });
      writeFileSync(stagePath, bytes);
      renameSync(stagePath, targetPath);
      stateStore.updateSyncOperation(op.operationId, { status: "applied-local" });

      const afterCheck = computeLocalTargetSnapshot(targetPath);
      const expectedNorm = normalizeTextToLf(bytes);
      const actualNorm = normalizeTextToLf(readFileSync(targetPath));
      if (!actualNorm.ok || actualNorm.sha256 !== expectedNorm.sha256) {
        throw new Error("Post-write verification digest mismatch for rule file.");
      }
      const completed = stateStore.completeOperationWithBaseline({
        operationId: op.operationId,
        resultDigest: afterCheck.rawDigest,
        transportRevision,
        baseline: expectedBaseline
          ? {
              bindingId,
              resourceId: resource.resourceId,
              snapshotId: expectedBaseline.snapshotId || null,
              baseDigest: resource.sharedDigest,
              baseObjectRef: resource.contentRef || null,
              localProjectionDigest: resource.sharedDigest,
            }
          : null,
      });
      return {
        ok: true,
        status: "completed",
        operationId: completed.operationId,
        targetPath,
        backupDir: backup.backupDir,
        resultDigest: afterCheck.rawDigest,
      };
    } else {
      // Multi-file Skill: write staging directory -> atomic swap -> verify all files
      mkdirSync(dirname(targetPath), { recursive: true });
      mkdirSync(stagePath, { recursive: true });
      for (const file of files) {
        const dest = resolve(stagePath, file.relPath);
        const rel = relative(stagePath, dest);
        if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
          throw new Error(`Unsafe skill file path: ${file.relPath}`);
        }
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, formatTextPreservingStyle(file.content ?? file.canonicalText ?? "", { eol: "lf", hasBom: false }));
      }
      if (existsSync(targetPath)) {
        swapBackup = `${targetPath}.bak-${randomUUID().slice(0, 8)}`;
        renameSync(targetPath, swapBackup);
      }
      renameSync(stagePath, targetPath);
      if (swapBackup) {
        rmSync(swapBackup, { recursive: true, force: true });
        swapBackup = null;
      }
      stateStore.updateSyncOperation(op.operationId, { status: "applied-local" });
    }

    const after = computeLocalTargetSnapshot(targetPath);
    if (action !== "receive-delete") {
      // Verify every expected file exists with matching canonical LF hash
      for (const file of files) {
        const written = readFileSync(join(targetPath, file.relPath));
        const actualNorm = normalizeTextToLf(written);
        const expectedNorm = normalizeTextToLf(file.content ?? file.canonicalText ?? "");
        if (!actualNorm.ok || actualNorm.sha256 !== expectedNorm.sha256) {
          throw new Error(`Post-write verification failed for ${file.relPath}`);
        }
      }
    }

    stateStore.updateSyncOperation(op.operationId, { status: "verified-local" });
    const completed = stateStore.completeOperationWithBaseline({
      operationId: op.operationId,
      resultDigest: after.rawDigest,
      transportRevision,
      baseline: expectedBaseline
        ? {
            bindingId,
            resourceId: resource.resourceId,
            snapshotId: expectedBaseline.snapshotId || null,
            baseDigest: resource.sharedDigest,
            baseObjectRef: resource.contentRef || null,
            localProjectionDigest: resource.sharedDigest,
          }
        : null,
    });
    return {
      ok: true,
      status: "completed",
      operationId: completed.operationId,
      targetPath,
      backupDir: backup.backupDir,
      resultDigest: after.rawDigest,
    };
  } catch (error) {
    // Cleanup temporary staging artifacts
    if (existsSync(stagePath)) rmSync(stagePath, { recursive: true, force: true });
    if (swapBackup && existsSync(swapBackup) && !existsSync(targetPath)) {
      try {
        renameSync(swapBackup, targetPath);
        swapBackup = null;
      } catch {
        // Fall through to full backup restore.
      }
    }
    try {
      restoreFromRawBackup(backup.backupDir);
      stateStore.updateSyncOperation(op.operationId, {
        status: "rolled-back",
        errorMessage: error.message,
      });
      return {
        ok: false,
        status: "rolled-back",
        operationId: op.operationId,
        targetPath,
        backupDir: backup.backupDir,
        error: error.message,
      };
    } catch (rollbackError) {
      stateStore.updateSyncOperation(op.operationId, {
        status: "recovery-required",
        errorMessage: `Apply failed (${error.message}); rollback failed (${rollbackError.message})`,
      });
      return {
        ok: false,
        status: "recovery-required",
        operationId: op.operationId,
        targetPath,
        backupDir: backup.backupDir,
        error: error.message,
        rollbackError: rollbackError.message,
      };
    }
  }
}

export function undoOperation({ stateStore, operationId }) {
  const op = stateStore.getSyncOperation(operationId);
  if (!op || !op.backupRef) {
    return { ok: false, status: "backup-missing", reason: "Operation or raw backup not found." };
  }
  const meta = JSON.parse(readFileSync(join(op.backupRef, "meta.json"), "utf8"));
  const current = computeLocalTargetSnapshot(meta.targetPath);

  // Defense: never overwrite user edits made after the sync apply!
  if (current.rawDigest !== op.resultDigest) {
    return {
      ok: false,
      status: "modified-since-apply",
      operationId,
      targetPath: meta.targetPath,
      reason: "File was modified after sync was applied; refusing automatic overwrite.",
    };
  }

  const restored = restoreFromRawBackup(op.backupRef);
  stateStore.updateSyncOperation(operationId, { status: "rolled-back" });
  // Keep common baseline and pause bidirectional auto-handling until user decides!
  stateStore.setResourceOverride({
    resourceId: op.resourceId,
    mode: "local-override",
    reason: "Paused after local undo; choose keep local, re-receive remote, or re-publish local.",
    operationId,
  });
  return {
    ok: true,
    status: "undone",
    operationId,
    targetPath: restored.targetPath,
    overrideSet: "local-override",
  };
}

export function rollbackRestorePoint({ stateStore, restorePointId }) {
  const rp = stateStore.getRestorePoint(restorePointId);
  if (!rp) {
    return { ok: false, status: "not-found", reason: "Restore point not found." };
  }
  const results = [];
  for (const opId of [...rp.operationIds].reverse()) {
    const res = undoOperation({ stateStore, operationId: opId });
    results.push({ operationId: opId, ...res });
  }
  const allOk = results.every((r) => r.ok);
  stateStore.updateRestorePointStatus(restorePointId, allOk ? "rolled-back" : "partial-rollback");
  return { ok: allOk, restorePointId, status: allOk ? "rolled-back" : "partial-rollback", results };
}

export function recoverIncompleteOperations({ stateStore }) {
  const incomplete = stateStore.listIncompleteOperations();
  const report = [];
  for (const op of incomplete) {
    if (!op.backupRef || !existsSync(join(op.backupRef, "meta.json"))) {
      stateStore.updateSyncOperation(op.operationId, { status: "recovery-required", errorMessage: "Backup metadata missing during startup recovery." });
      report.push({ operationId: op.operationId, decision: "recovery-required" });
      continue;
    }
    const meta = JSON.parse(readFileSync(join(op.backupRef, "meta.json"), "utf8"));
    const current = computeLocalTargetSnapshot(meta.targetPath);
    if (current.rawDigest === meta.rawDigest) {
      report.push({ operationId: op.operationId, decision: "retryable" });
    } else if (op.resultDigest && current.rawDigest === op.resultDigest) {
      report.push({ operationId: op.operationId, decision: "verify-only" });
    } else {
      stateStore.updateSyncOperation(op.operationId, {
        status: "recovery-required",
        errorMessage: "Target differs from both original backup and expected result; manual review required.",
      });
      report.push({ operationId: op.operationId, decision: "recovery-required" });
    }
  }
  return report;
}

export function pruneOldBackups({ stateStore, maxPerTarget = 10, maxAgeDays = 30, nowMs = Date.now() }) {
  const incompleteOpIds = new Set(stateStore.listIncompleteOperations().map((op) => op.operationId));
  const activeRpIds = new Set(
    stateStore.listRestorePoints().filter((rp) => rp.status === "active").map((rp) => rp.restorePointId),
  );
  const byTarget = new Map();
  for (const bak of stateStore.listBackups()) {
    if (!byTarget.has(bak.targetPath)) byTarget.set(bak.targetPath, []);
    byTarget.get(bak.targetPath).push(bak);
  }

  let removed = 0;
  let protectedCount = 0;
  for (const backups of byTarget.values()) {
    backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (let i = 0; i < backups.length; i += 1) {
      const bak = backups[i];
      const ageDays = (nowMs - Date.parse(bak.createdAt)) / (1000 * 60 * 60 * 24);
      const isProtected = incompleteOpIds.has(bak.operationId) || activeRpIds.has(bak.restorePointId);
      if (isProtected) {
        protectedCount += 1;
        continue;
      }
      if (i >= maxPerTarget || ageDays > maxAgeDays) {
        if (existsSync(bak.backupDir)) rmSync(bak.backupDir, { recursive: true, force: true });
        removed += 1;
      }
    }
  }
  return { removed, protectedCount };
}
