function canonicalContentSignature(files = []) {
  return [...files]
    .map((f) => `${f.relPath}:${f.sha256}:${f.size}`)
    .sort()
    .join("|");
}

function findLocalCandidate(remote, localResources) {
  const byId = localResources.find((item) => item.resourceId === remote.resourceId);
  if (byId) return { match: byId, by: "resourceId" };
  const byLogical = localResources.find(
    (item) => item.kind === remote.kind && item.logicalName === remote.logicalName,
  );
  if (byLogical) return { match: byLogical, by: "logicalName" };
  return null;
}

export function compareSnapshotWithLocal({
  snapshot,
  localResources = [],
  baselines = [],
}) {
  const groups = {
    added: [],
    same: [],
    changed: [],
    conflict: [],
    manualConfig: [],
    blocked: [],
    excluded: [],
    candidateMatch: [],
  };

  if (!snapshot?.valid) {
    groups.blocked.push({
      resourceId: null,
      logicalName: "snapshot",
      reason: snapshot?.legacyPreviewOnly
        ? "Legacy Profile 0.1 preview only; re-export with content from source machine."
        : (snapshot?.errors || ["Invalid snapshot"]).join("; "),
    });
    return { readOnly: true, groups, summary: summarizeGroups(groups) };
  }

  const matchedLocalIds = new Set();
  const baselineById = new Map(baselines.map((b) => [b.resourceId, b]));

  for (const remote of snapshot.manifest.resources || []) {
    const candidate = findLocalCandidate(remote, localResources);
    const baseline = baselineById.get(remote.resourceId) || null;
    const remoteFiles = snapshot.objects?.[remote.resourceId] || [];

    if (!candidate) {
      if (baseline) {
        // Previously tracked resource missing locally -> never auto-delete; treat as added/re-restore candidate
        groups.added.push({
          resourceId: remote.resourceId,
          kind: remote.kind,
          logicalName: remote.logicalName,
          bindings: remote.bindings,
          remoteDigest: remote.sharedDigest,
          reason: "Missing locally (missing never triggers deletion); available to restore.",
          fileCount: remoteFiles.length,
        });
      } else {
        groups.added.push({
          resourceId: remote.resourceId,
          kind: remote.kind,
          logicalName: remote.logicalName,
          bindings: remote.bindings,
          remoteDigest: remote.sharedDigest,
          reason: "New resource from snapshot; ready to preview and apply after approval.",
          fileCount: remoteFiles.length,
        });
      }
      continue;
    }

    const local = candidate.match;
    matchedLocalIds.add(local.resourceId);

    if (local.status === "blocked") {
      groups.blocked.push({
        resourceId: remote.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        reason: local.blockReason || "Local resource is blocked.",
      });
      continue;
    }

    if (local.driftStatus === "local-drift") {
      groups.conflict.push({
        resourceId: remote.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        reason: "Local dual-binding drift detected; resolve local canonical side first.",
      });
      continue;
    }

    const sameContent =
      canonicalContentSignature(remoteFiles) === canonicalContentSignature(local.files || []);

    if (sameContent) {
      groups.same.push({
        resourceId: remote.resourceId,
        localResourceId: local.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        matchedBy: candidate.by,
        reason:
          candidate.by === "resourceId"
            ? "Identical content (LF-normalized)."
            : "Identical content matched by logical name; safe to link IDs.",
      });
      continue;
    }

    if (!baseline) {
      groups.conflict.push({
        resourceId: remote.resourceId,
        localResourceId: local.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        matchedBy: candidate.by,
        reason: "Same name exists on both sides with different content and no baseline; manual match required.",
      });
      continue;
    }

    const localChanged = local.sharedDigest !== baseline.baseDigest;
    const remoteChanged = remote.sharedDigest !== baseline.baseDigest;
    if (!localChanged && remoteChanged) {
      groups.changed.push({
        resourceId: remote.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        reason: "Remote updated since baseline; local unchanged.",
      });
    } else if (localChanged && remoteChanged) {
      groups.conflict.push({
        resourceId: remote.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        reason: "Both local and remote changed since baseline.",
      });
    } else {
      groups.same.push({
        resourceId: remote.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        reason: "Local has unpublished changes ahead of snapshot.",
      });
    }
  }

  for (const local of localResources) {
    if (matchedLocalIds.has(local.resourceId)) continue;
    groups.excluded.push({
      resourceId: local.resourceId,
      kind: local.kind,
      logicalName: local.logicalName,
      reason: "Only present locally; not in snapshot (never auto-deleted).",
    });
  }

  return {
    readOnly: true,
    snapshotId: snapshot.manifest.snapshotId,
    contentDigest: snapshot.manifest.contentDigest,
    groups,
    summary: summarizeGroups(groups),
  };
}

function summarizeGroups(groups) {
  return Object.fromEntries(
    Object.entries(groups).map(([key, items]) => [key, items.length]),
  );
}
