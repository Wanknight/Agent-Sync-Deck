import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

import { canonicalizeJson, sha256Ref } from "./inventory.mjs";
import { computeManifestContentDigest, importSnapshot, SNAPSHOT_SCHEMA_VERSION } from "./snapshot.mjs";

const execFileAsync = promisify(execFile);

const GIT_SAFE_CONFIG = [
  "-c", "core.hooksPath=/dev/null",
  "-c", "core.autocrlf=false",
  "-c", "core.symlinks=false",
  "-c", "protocol.file.allow=always",
];

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function objectPathForRef(repoDir, ref) {
  const hex = String(ref || "").replace(/^sha256:/, "");
  if (!/^[a-f0-9]{64}$/.test(hex)) {
    throw new Error(`Invalid object reference: ${ref}`);
  }
  return join(repoDir, "objects", "sha256", hex);
}

export async function runGit(args, { cwd, env, raw = false, keepAutocrlf = false } = {}) {
  const safeConfig = keepAutocrlf
    ? ["-c", "core.hooksPath=/dev/null", "-c", "core.symlinks=false", "-c", "protocol.file.allow=always"]
    : GIT_SAFE_CONFIG;
  try {
    const { stdout, stderr } = await execFileAsync("git", [...safeConfig, ...args], {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...(env || {}) },
      windowsHide: true,
      timeout: 30_000,
    });
    return { ok: true, stdout: raw ? stdout : stdout.trim(), stderr: stderr.trim() };
  } catch (error) {
    return {
      ok: false,
      stdout: raw ? String(error.stdout || "") : String(error.stdout || "").trim(),
      stderr: String(error.stderr || error.message || "").trim(),
      code: error.code,
    };
  }
}

export function createGitStorageAdapter({
  remoteUrl,
  branch = "main",
  workDir,
  expectedRepoIdentity = null,
  profileId = "default",
  scopeId = "global",
  gitRunner = runGit,
  maxRetries = 3,
} = {}) {
  const resolvedWorkDir = resolve(workDir);
  const identityFile = join(resolvedWorkDir, ".agent-deck-repo.json");
  const gitAttributesFile = join(resolvedWorkDir, ".gitattributes");
  const manifestFile = join(resolvedWorkDir, "manifest.json");

  async function ensureInitialized() {
    if (!existsSync(join(resolvedWorkDir, ".git"))) {
      mkdirSync(dirname(resolvedWorkDir), { recursive: true });
      const cloneRes = await gitRunner(["clone", "--branch", branch, "--single-branch", remoteUrl, resolvedWorkDir]);
      if (!cloneRes.ok) {
        // Remote repository may be empty: initialize locally and attach remote.
        mkdirSync(resolvedWorkDir, { recursive: true });
        const initRes = await gitRunner(["init", "-b", branch], { cwd: resolvedWorkDir });
        if (!initRes.ok) throw new Error(`Failed to initialize sync working tree: ${initRes.stderr}`);
        await gitRunner(["remote", "add", "origin", remoteUrl], { cwd: resolvedWorkDir });
      }
    }
    await gitRunner(["config", "user.name", "Agent-Deck"], { cwd: resolvedWorkDir });
    await gitRunner(["config", "user.email", "agent-deck@local"], { cwd: resolvedWorkDir });
  }

  async function fetchAndFastForward() {
    const fetchRes = await gitRunner(["fetch", "origin", branch], { cwd: resolvedWorkDir });
    if (!fetchRes.ok) {
      // Empty remote branch is allowed before first publish.
      if (/couldn't find remote ref/i.test(fetchRes.stderr)) {
        return { remoteEmpty: true, transportRevision: null };
      }
      throw new Error(`Git fetch failed: ${fetchRes.stderr}`);
    }
    const localHead = await gitRunner(["rev-parse", "HEAD"], { cwd: resolvedWorkDir });
    const remoteHead = await gitRunner(["rev-parse", `origin/${branch}`], { cwd: resolvedWorkDir });
    if (!remoteHead.ok) return { remoteEmpty: true, transportRevision: null };

    if (!localHead.ok) {
      const checkout = await gitRunner(["checkout", "-B", branch, `origin/${branch}`], { cwd: resolvedWorkDir });
      if (!checkout.ok) throw new Error(`Git checkout failed: ${checkout.stderr}`);
    } else if (localHead.stdout !== remoteHead.stdout) {
      const merge = await gitRunner(["reset", "--hard", `origin/${branch}`], { cwd: resolvedWorkDir });
      if (!merge.ok) throw new Error(`Git sync to remote failed: ${merge.stderr}`);
    }
    return { remoteEmpty: false, transportRevision: remoteHead.stdout };
  }

  function verifyRepoIdentity() {
    if (!existsSync(identityFile)) return null;
    const data = JSON.parse(readFileSync(identityFile, "utf8"));
    if (expectedRepoIdentity && data.repoIdentity && data.repoIdentity !== expectedRepoIdentity) {
      const err = new Error(`Repository identity changed (expected ${expectedRepoIdentity}, got ${data.repoIdentity}).`);
      err.code = "REPO_IDENTITY_CHANGED";
      throw err;
    }
    return data.repoIdentity || null;
  }

  async function readLatest() {
    await ensureInitialized();
    const { remoteEmpty, transportRevision } = await fetchAndFastForward();
    const repoIdentity = verifyRepoIdentity();

    if (remoteEmpty || !existsSync(manifestFile)) {
      return {
        empty: true,
        repoIdentity,
        transportRevision: null,
        valid: true,
        manifest: {
          schemaVersion: SNAPSHOT_SCHEMA_VERSION,
          profileId,
          scopeId,
          snapshotId: null,
          parentSnapshotId: null,
          contentDigest: null,
          resources: [],
          tombstones: [],
        },
        objects: {},
      };
    }

    const imported = importSnapshot(resolvedWorkDir);
    return {
      empty: false,
      repoIdentity,
      transportRevision,
      valid: imported.valid,
      errors: imported.errors,
      manifest: imported.manifest,
      objects: imported.objects,
    };
  }

  async function reconcilePushReceipt({ snapshotId, contentDigest }) {
    if (!snapshotId || !contentDigest) return null;
    const fetchRes = await gitRunner(["fetch", "origin", branch], { cwd: resolvedWorkDir });
    if (!fetchRes.ok) return null;
    const logRes = await gitRunner(["log", `origin/${branch}`, "-n", "20", "--format=%H"], { cwd: resolvedWorkDir });
    if (!logRes.ok || !logRes.stdout) return null;
    for (const sha of logRes.stdout.split(/\r?\n/).filter(Boolean)) {
      const showRes = await gitRunner(["show", `${sha}:manifest.json`], { cwd: resolvedWorkDir });
      if (!showRes.ok) continue;
      try {
        const parsed = JSON.parse(showRes.stdout);
        if (parsed.snapshotId === snapshotId && parsed.contentDigest === contentDigest) {
          return { found: true, transportRevision: sha };
        }
      } catch {
        // Ignore unparseable historical commits.
      }
    }
    return { found: false, transportRevision: null };
  }

  function applyDeltaToManifest(baseManifest, { updatedResources = [], addedTombstones = [], snapshotIdOverride = null }) {
    const resourceMap = new Map((baseManifest.resources || []).map((r) => [r.resourceId, r]));
    const tombstoneMap = new Map((baseManifest.tombstones || []).map((t) => [t.resourceId, t]));

    for (const tomb of addedTombstones) {
      resourceMap.delete(tomb.resourceId);
      tombstoneMap.set(tomb.resourceId, tomb);
    }

    for (const resource of updatedResources) {
      // Never resurrect a tombstoned resourceId!
      if (tombstoneMap.has(resource.resourceId)) {
        const err = new Error(`Refusing to resurrect tombstoned resourceId ${resource.resourceId}.`);
        err.code = "TOMBSTONE_CONFLICT";
        throw err;
      }
      resourceMap.set(resource.resourceId, resource);
    }

    const resources = [...resourceMap.values()].sort((a, b) => a.resourceId.localeCompare(b.resourceId));
    const tombstones = [...tombstoneMap.values()].sort((a, b) => a.resourceId.localeCompare(b.resourceId));
    const contentDigest = computeManifestContentDigest({
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      profileId,
      scopeId,
      resources,
      tombstones,
    });

    if (baseManifest.contentDigest && baseManifest.contentDigest === contentDigest) {
      return { unchanged: true, manifest: baseManifest };
    }

    const manifest = {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      profileId,
      scopeId,
      snapshotId: snapshotIdOverride || `snap-${randomUUID()}`,
      parentSnapshotId: baseManifest.snapshotId || null,
      contentDigest,
      resources,
      tombstones,
    };
    return { unchanged: false, manifest };
  }

  function writeObjects(objectEntries = []) {
    mkdirSync(join(resolvedWorkDir, "objects", "sha256"), { recursive: true });
    for (const entry of objectEntries) {
      const bytes = Buffer.isBuffer(entry.bytes) ? entry.bytes : Buffer.from(entry.content || "", "utf8");
      const actualRef = sha256Ref(bytes);
      if (entry.ref && entry.ref !== actualRef) {
        throw new Error(`Object digest mismatch before publish: expected ${entry.ref}, got ${actualRef}`);
      }
      const targetPath = objectPathForRef(resolvedWorkDir, actualRef);
      if (!existsSync(targetPath)) {
        writeFileSync(targetPath, bytes);
      }
    }
  }

  async function publishDelta({
    expectedParentResourceDigests = {},
    updatedResources = [],
    addedTombstones = [],
    objects = [],
    commitMessage = "chore(agent-deck): sync approved environment delta",
    beforePushHook = null,
  }) {
    const touchedIds = new Set([
      ...updatedResources.map((r) => r.resourceId),
      ...addedTombstones.map((t) => t.resourceId),
    ]);

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const latest = await readLatest();
      if (!latest.valid) {
        throw new Error(`Remote repository failed integrity verification: ${(latest.errors || []).join("; ")}`);
      }

      // Check whether any touched resource changed concurrently on remote.
      for (const id of touchedIds) {
        if (!(id in expectedParentResourceDigests)) continue;
        const remoteItem = (latest.manifest.resources || []).find((r) => r.resourceId === id);
        const remoteDigest = remoteItem?.sharedDigest || null;
        if (remoteDigest !== expectedParentResourceDigests[id]) {
          return {
            ok: false,
            status: "conflict-on-push",
            resourceId: id,
            reason: `Remote resource ${id} changed since plan was generated; re-preview required.`,
          };
        }
      }

      const { unchanged, manifest } = applyDeltaToManifest(latest.manifest, {
        updatedResources,
        addedTombstones,
      });

      if (unchanged) {
        return {
          ok: true,
          status: "noop",
          manifest,
          repoIdentity: latest.repoIdentity,
          transportRevision: latest.transportRevision,
        };
      }

      // Ensure .gitattributes forces binary/LF preservation for objects
      if (!existsSync(gitAttributesFile)) {
        writeFileSync(gitAttributesFile, "objects/** -text\n", "utf8");
      }

      // Persist repo identity marker on first initialization
      let activeIdentity = latest.repoIdentity;
      if (!existsSync(identityFile)) {
        activeIdentity = expectedRepoIdentity || `repo-${randomUUID()}`;
        writeFileSync(
          identityFile,
          JSON.stringify({ repoIdentity: activeIdentity, schemaVersion: "1.0" }, null, 2),
          "utf8",
        );
      }

      writeObjects(objects);
      writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), "utf8");

      const verifyLocal = importSnapshot(resolvedWorkDir);
      if (!verifyLocal.valid) {
        throw new Error(`Local staging failed verification before push: ${verifyLocal.errors.join("; ")}`);
      }

      await gitRunner(["add", ".gitattributes", ".agent-deck-repo.json", "manifest.json", "objects"], {
        cwd: resolvedWorkDir,
      });
      const commitRes = await gitRunner(["commit", "-m", commitMessage], { cwd: resolvedWorkDir });
      if (!commitRes.ok) {
        throw new Error(`Git commit failed: ${commitRes.stderr}`);
      }
      const localSha = (await gitRunner(["rev-parse", "HEAD"], { cwd: resolvedWorkDir })).stdout;

      if (beforePushHook) await beforePushHook({ attempt, localSha, manifest });

      // Never force-push!
      const pushRes = await gitRunner(["push", "origin", `HEAD:${branch}`], { cwd: resolvedWorkDir });
      if (pushRes.ok) {
        return {
          ok: true,
          status: "published",
          manifest,
          repoIdentity: activeIdentity,
          transportRevision: localSha,
          retriesUsed: attempt,
        };
      }

      // Check lost receipt before retrying
      const receipt = await reconcilePushReceipt({
        snapshotId: manifest.snapshotId,
        contentDigest: manifest.contentDigest,
      });
      if (receipt?.found) {
        return {
          ok: true,
          status: "published-reconciled",
          manifest,
          repoIdentity: activeIdentity,
          transportRevision: receipt.transportRevision,
          retriesUsed: attempt,
        };
      }

      const rejectedNonFf = /non-fast-forward|fetch first|rejected|failed to push/i.test(pushRes.stderr);
      if (!rejectedNonFf || attempt === maxRetries) {
        return {
          ok: false,
          status: attempt === maxRetries ? "retry-exhausted" : "push-failed",
          error: pushRes.stderr,
          pendingSnapshotId: manifest.snapshotId,
          pendingContentDigest: manifest.contentDigest,
          retriesUsed: attempt,
        };
      }

      // Bounded jitter backoff before fetching remote and re-applying delta
      await sleep(25 + Math.floor(Math.random() * 50));
    }

    return { ok: false, status: "retry-exhausted" };
  }

  return {
    remoteUrl,
    branch,
    workDir: resolvedWorkDir,
    readLatest,
    publishDelta,
    reconcilePushReceipt,
  };
}

export function buildObjectsForResource(resource) {
  const fileEntries = [];
  const objects = [];
  for (const file of resource.files || []) {
    const bytes = Buffer.from(file.canonicalText || "", "utf8");
    const ref = sha256Ref(bytes);
    objects.push({ ref, bytes });
    fileEntries.push({
      relPath: file.relPath,
      sha256: ref,
      size: bytes.byteLength,
      isScript: Boolean(file.isScript),
    });
  }
  fileEntries.sort((a, b) => a.relPath.localeCompare(b.relPath));
  const fmBytes = Buffer.from(canonicalizeJson({ kind: "file-manifest", files: fileEntries }), "utf8");
  const contentRef = sha256Ref(fmBytes);
  objects.push({ ref: contentRef, bytes: fmBytes });
  return { contentRef, objects };
}
