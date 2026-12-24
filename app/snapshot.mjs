import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { canonicalizeJson, sha256Ref } from "./inventory.mjs";
import { projectResourceForSharing } from "./policy.mjs";

export const SNAPSHOT_SCHEMA_VERSION = "1.0";
export const DEFAULT_SNAPSHOT_LIMITS = {
  maxFiles: 2000,
  maxFileBytes: 5 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
};

function objectPathForRef(rootDir, ref) {
  const hex = String(ref || "").replace(/^sha256:/, "");
  if (!/^[a-f0-9]{64}$/.test(hex)) {
    throw new Error(`Invalid object reference: ${ref}`);
  }
  return join(rootDir, "objects", "sha256", hex);
}

function writeObject(stageDir, ref, bytes) {
  const filePath = objectPathForRef(stageDir, ref);
  mkdirSync(dirname(filePath), { recursive: true });
  if (!existsSync(filePath)) {
    writeFileSync(filePath, bytes);
  }
}

export function computeManifestContentDigest({ schemaVersion, profileId, scopeId, resources, tombstones }) {
  const canonical = {
    schemaVersion,
    profileId,
    scopeId,
    resources: [...(resources || [])].sort((a, b) => a.resourceId.localeCompare(b.resourceId)),
    tombstones: [...(tombstones || [])].sort((a, b) => a.resourceId.localeCompare(b.resourceId)),
  };
  return sha256Ref(canonicalizeJson(canonical));
}

export function previewSnapshot({ resources = [], policies = [], device = {} }) {
  const shareable = [];
  const excluded = [];
  const blocked = [];
  const needsDecision = [];
  let totalBytes = 0;

  for (const resource of resources) {
    const result = projectResourceForSharing(resource, policies, {
      environment: device.environment || "home",
    });
    if (result.shareable) {
      const sizeBytes = (resource.files || []).reduce((sum, f) => sum + (f.size || 0), 0);
      totalBytes += sizeBytes;
      shareable.push({
        resourceId: resource.resourceId,
        kind: resource.kind,
        logicalName: resource.logicalName,
        bindings: result.projected.bindings,
        sharedDigest: result.projected.sharedDigest,
        contentRef: result.projected.contentRef,
        sizeBytes,
        fileCount: (resource.files || []).length,
      });
    } else if (result.status === "blocked") {
      blocked.push({
        resourceId: resource.resourceId,
        kind: resource.kind,
        logicalName: resource.logicalName,
        reasonCodes: result.reasonCodes,
        reasons: result.excludedReasons,
        findings: result.findings,
      });
    } else if (result.status === "needs-decision") {
      needsDecision.push({
        resourceId: resource.resourceId,
        kind: resource.kind,
        logicalName: resource.logicalName,
        reasonCodes: result.reasonCodes,
        reasons: result.excludedReasons,
        findings: result.findings,
      });
    } else {
      excluded.push({
        resourceId: resource.resourceId,
        kind: resource.kind,
        logicalName: resource.logicalName,
        status: result.status,
        reasonCodes: result.reasonCodes,
        reasons: result.excludedReasons,
      });
    }
  }

  const inputDigest = sha256Ref(
    canonicalizeJson({
      shareable: shareable.map((s) => ({ id: s.resourceId, digest: s.sharedDigest })),
      blocked: blocked.map((b) => ({ id: b.resourceId, reasons: b.reasonCodes })),
      needsDecision: needsDecision.map((n) => ({ id: n.resourceId, reasons: n.reasonCodes })),
      excluded: excluded.map((e) => ({ id: e.resourceId, reasons: e.reasonCodes })),
    }),
  );

  return {
    generatedAt: new Date().toISOString(),
    inputDigest,
    totalBytes,
    shareable,
    excluded,
    blocked,
    needsDecision,
  };
}

export function exportSnapshot({
  resources = [],
  policies = [],
  tombstones = [],
  targetDir,
  profileId = "default",
  scopeId = "global",
  previousManifest = null,
  device = {},
  limits = DEFAULT_SNAPSHOT_LIMITS,
}) {
  const resolvedTarget = resolve(targetDir);
  if (existsSync(resolvedTarget)) {
    const entries = readdirSync(resolvedTarget);
    if (entries.length > 0) {
      throw new Error(`Export target directory already exists and is not empty: ${resolvedTarget}`);
    }
  }

  mkdirSync(dirname(resolvedTarget), { recursive: true });
  const stageDir = `${resolvedTarget}.tmp-${randomUUID().slice(0, 8)}`;
  mkdirSync(join(stageDir, "objects", "sha256"), { recursive: true });

  try {
    const manifestResources = [];
    let fileCount = 0;
    let totalBytes = 0;

    for (const resource of resources) {
      const projection = projectResourceForSharing(resource, policies, {
        environment: device.environment || "home",
      });
      if (!projection.shareable) continue;

      const fileManifest = [];
      for (const file of resource.files || []) {
        const bytes = Buffer.from(file.canonicalText || "", "utf8");
        fileCount += 1;
        totalBytes += bytes.byteLength;
        if (fileCount > limits.maxFiles) {
          throw new Error(`Snapshot exceeds maxFiles limit (${limits.maxFiles}).`);
        }
        if (bytes.byteLength > limits.maxFileBytes) {
          throw new Error(`File ${file.relPath} exceeds maxFileBytes limit (${limits.maxFileBytes}).`);
        }
        if (totalBytes > limits.maxTotalBytes) {
          throw new Error(`Snapshot exceeds maxTotalBytes limit (${limits.maxTotalBytes}).`);
        }

        const fileRef = sha256Ref(bytes);
        writeObject(stageDir, fileRef, bytes);
        fileManifest.push({
          relPath: file.relPath,
          sha256: fileRef,
          size: bytes.byteLength,
          isScript: Boolean(file.isScript),
        });
      }

      fileManifest.sort((a, b) => a.relPath.localeCompare(b.relPath));
      const fileManifestBytes = Buffer.from(canonicalizeJson({ kind: "file-manifest", files: fileManifest }), "utf8");
      const contentRef = sha256Ref(fileManifestBytes);
      writeObject(stageDir, contentRef, fileManifestBytes);

      manifestResources.push({
        ...projection.projected,
        contentRef,
      });
    }

    manifestResources.sort((a, b) => a.resourceId.localeCompare(b.resourceId));
    const sortedTombstones = [...tombstones].sort((a, b) => a.resourceId.localeCompare(b.resourceId));
    const contentDigest = computeManifestContentDigest({
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      profileId,
      scopeId,
      resources: manifestResources,
      tombstones: sortedTombstones,
    });

    const unchanged =
      previousManifest && previousManifest.contentDigest === contentDigest;
    const manifest = {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      profileId,
      scopeId,
      snapshotId: unchanged ? previousManifest.snapshotId : `snap-${randomUUID()}`,
      parentSnapshotId: unchanged
        ? previousManifest.parentSnapshotId || null
        : previousManifest?.snapshotId || null,
      contentDigest,
      resources: manifestResources,
      tombstones: sortedTombstones,
    };

    writeFileSync(join(stageDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

    // Verify staged snapshot before publishing
    const verified = importSnapshot(stageDir, { limits });
    if (!verified.valid) {
      throw new Error(`Staged snapshot failed verification: ${verified.errors.join("; ")}`);
    }

    if (existsSync(resolvedTarget)) {
      rmSync(resolvedTarget, { recursive: true, force: true });
    }
    renameSync(stageDir, resolvedTarget);

    return {
      ok: true,
      snapshotDir: resolvedTarget,
      manifest,
      unchanged: Boolean(unchanged),
      fileCount,
      totalBytes,
    };
  } catch (error) {
    rmSync(stageDir, { recursive: true, force: true });
    throw error;
  }
}

function isUnsafeRelPath(relPath) {
  if (!relPath || typeof relPath !== "string") return true;
  if (relPath.startsWith("/") || /^[A-Za-z]:/.test(relPath) || relPath.includes("\\")) return true;
  return relPath.split("/").some((segment) => !segment || segment === "." || segment === "..");
}

function checkNoSymlinks(dirPath, errors, limits, state) {
  const entries = readdirSync(dirPath);
  const seen = new Map();
  for (const name of entries) {
    const lower = name.toLowerCase();
    if (seen.has(lower)) {
      errors.push(`Case-insensitive collision in snapshot: ${seen.get(lower)} vs ${name}`);
      return;
    }
    seen.set(lower, name);

    const fullPath = join(dirPath, name);
    const stat = lstatSync(fullPath);
    if (stat.isSymbolicLink()) {
      errors.push(`Symlink is forbidden in snapshot directory: ${name}`);
      return;
    }
    if (stat.isDirectory()) {
      checkNoSymlinks(fullPath, errors, limits, state);
      continue;
    }
    state.files += 1;
    state.bytes += stat.size;
    if (state.files > limits.maxFiles) {
      errors.push(`Snapshot exceeds maxFiles limit (${limits.maxFiles}).`);
      return;
    }
    if (stat.size > limits.maxFileBytes) {
      errors.push(`Snapshot file exceeds maxFileBytes limit (${limits.maxFileBytes}).`);
      return;
    }
    if (state.bytes > limits.maxTotalBytes) {
      errors.push(`Snapshot exceeds maxTotalBytes limit (${limits.maxTotalBytes}).`);
      return;
    }
  }
}

export function importSnapshot(snapshotDir, options = {}) {
  const limits = options.limits || DEFAULT_SNAPSHOT_LIMITS;
  const rootDir = resolve(snapshotDir);
  const errors = [];
  const manifestPath = join(rootDir, "manifest.json");

  if (!existsSync(rootDir) || !existsSync(manifestPath)) {
    return { valid: false, legacyPreviewOnly: false, errors: ["Snapshot manifest.json not found."], manifest: null, objects: {} };
  }

  try {
    checkNoSymlinks(rootDir, errors, limits, { files: 0, bytes: 0 });
  } catch (error) {
    errors.push(`Failed inspecting snapshot directory: ${error.message}`);
  }
  if (errors.length > 0) {
    return { valid: false, legacyPreviewOnly: false, errors, manifest: null, objects: {} };
  }

  let manifest;
  try {
    const raw = readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, "");
    manifest = JSON.parse(raw);
  } catch (error) {
    return { valid: false, legacyPreviewOnly: false, errors: [`Invalid manifest.json: ${error.message}`], manifest: null, objects: {} };
  }

  // Legacy Profile 0.1 detection
  if (manifest?.schema_version === "0.1" && manifest?.kind === "agent-deck-profile-export") {
    return {
      valid: false,
      legacyPreviewOnly: true,
      errors: ["Legacy Profile 0.1 contains metadata paths only; re-export from source machine with content snapshot."],
      manifest,
      objects: {},
    };
  }

  const version = String(manifest?.schemaVersion || "");
  const major = version.split(".")[0];
  if (major !== "1") {
    return {
      valid: false,
      legacyPreviewOnly: false,
      errors: [`Unsupported snapshot schema version: ${version || "missing"}`],
      manifest: null,
      objects: {},
    };
  }

  const expectedContentDigest = computeManifestContentDigest({
    schemaVersion: manifest.schemaVersion,
    profileId: manifest.profileId,
    scopeId: manifest.scopeId,
    resources: manifest.resources || [],
    tombstones: manifest.tombstones || [],
  });
  if (manifest.contentDigest !== expectedContentDigest) {
    errors.push("Snapshot contentDigest mismatch.");
  }

  const objects = {};
  for (const resource of manifest.resources || []) {
    if (!resource.contentRef) {
      errors.push(`Resource ${resource.resourceId} is missing contentRef.`);
      continue;
    }
    let fmPath;
    try {
      fmPath = objectPathForRef(rootDir, resource.contentRef);
    } catch (error) {
      errors.push(error.message);
      continue;
    }
    if (!existsSync(fmPath)) {
      errors.push(`Missing file-manifest object for ${resource.resourceId}: ${resource.contentRef}`);
      continue;
    }
    const fmBytes = readFileSync(fmPath);
    if (sha256Ref(fmBytes) !== resource.contentRef) {
      errors.push(`Digest mismatch for file-manifest object: ${resource.contentRef}`);
      continue;
    }
    const fileManifest = JSON.parse(fmBytes.toString("utf8"));
    const seenPaths = new Map();
    const loadedFiles = [];
    for (const file of fileManifest.files || []) {
      if (isUnsafeRelPath(file.relPath)) {
        errors.push(`Unsafe relative path in ${resource.resourceId}: ${file.relPath}`);
        continue;
      }
      const lower = file.relPath.toLowerCase();
      if (seenPaths.has(lower)) {
        errors.push(`Case collision in ${resource.resourceId}: ${seenPaths.get(lower)} vs ${file.relPath}`);
        continue;
      }
      seenPaths.set(lower, file.relPath);
      let fileObjPath;
      try {
        fileObjPath = objectPathForRef(rootDir, file.sha256);
      } catch (error) {
        errors.push(error.message);
        continue;
      }
      if (!existsSync(fileObjPath)) {
        errors.push(`Missing object ${file.sha256} referenced by ${resource.resourceId}/${file.relPath}`);
        continue;
      }
      const fileBytes = readFileSync(fileObjPath);
      if (sha256Ref(fileBytes) !== file.sha256 || fileBytes.byteLength !== file.size) {
        errors.push(`Digest or size mismatch for object ${file.sha256}`);
        continue;
      }
      loadedFiles.push({
        relPath: file.relPath,
        sha256: file.sha256,
        size: file.size,
        isScript: Boolean(file.isScript),
        content: fileBytes.toString("utf8"),
      });
    }
    objects[resource.resourceId] = loadedFiles;
  }

  return {
    valid: errors.length === 0,
    legacyPreviewOnly: false,
    errors,
    manifest,
    objects,
  };
}
