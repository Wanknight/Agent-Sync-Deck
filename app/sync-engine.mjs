import { projectResourceForSharing } from "./policy.mjs";

export const DEFAULT_ANOMALY_LIMITS = {
  maxDeletesPerBatch: 3,
  maxDeleteRatio: 0.5,
  maxOverwritesPerBatch: 5,
};

function findLocalMatch(remote, localResources) {
  const byId = localResources.find((item) => item.resourceId === remote.resourceId);
  if (byId) return { resource: byId, matchedBy: "resourceId" };
  const byLogical = localResources.find(
    (item) => item.kind === remote.kind && item.logicalName === remote.logicalName,
  );
  if (byLogical) return { resource: byLogical, matchedBy: "logicalName" };
  return null;
}

function classifyWithBaseline(local, remote, baseline, effectivePolicy) {
  const l = local.sharedDigest;
  const r = remote.sharedDigest;
  const b = baseline.baseDigest;

  if (l === r) {
    return {
      group: "localOnly",
      action: "noop-aligned",
      autoSelectable: false,
      reason: "Local and remote projections match; align baseline without empty commit.",
    };
  }
  if (l === b && r !== b) {
    return {
      group: "pendingReceive",
      action: "receive-update",
      autoSelectable: true,
      reason: "Remote changed since baseline while local remained unchanged.",
    };
  }
  if (r === b && l !== b) {
    return {
      group: "pendingPublish",
      action: "publish-update",
      autoSelectable: Boolean(effectivePolicy?.autoPublish),
      reason: effectivePolicy?.autoPublish
        ? "Local changed since baseline; eligible for auto-publish."
        : "Local changed since baseline; ready for one-click publish.",
    };
  }
  return {
    group: "needsDecision",
    action: "conflict-modify",
    autoSelectable: false,
    reason: "Both local and remote changed since baseline; choose local, remote, or manual merge.",
  };
}

export function detectSyncAnomalies(items = [], { totalTracked = 0, completeness = "complete", limits = DEFAULT_ANOMALY_LIMITS } = {}) {
  const alerts = [];
  if (completeness !== "complete") {
    alerts.push({
      code: "partial-scan",
      severity: "block",
      message: "Local scan was incomplete (permission or read error); automatic sync and deletions are paused.",
    });
  }

  const deletes = items.filter((item) => item.action === "receive-delete" || item.action === "publish-delete");
  if (deletes.length >= limits.maxDeletesPerBatch) {
    alerts.push({
      code: "mass-delete-blocked",
      severity: "block",
      message: `Planned deletion count (${deletes.length}) reached safety threshold (${limits.maxDeletesPerBatch}); manual review required.`,
    });
  } else if (totalTracked >= 2 && deletes.length > 0 && deletes.length / totalTracked > limits.maxDeleteRatio) {
    alerts.push({
      code: "mass-delete-ratio-blocked",
      severity: "block",
      message: `Planned deletion ratio (${Math.round((deletes.length / totalTracked) * 100)}%) exceeds safety threshold; manual review required.`,
    });
  }

  const overwrites = items.filter((item) => item.action === "receive-update");
  if (overwrites.length >= limits.maxOverwritesPerBatch) {
    alerts.push({
      code: "mass-overwrite-blocked",
      severity: "warning",
      message: `Batch updates ${overwrites.length} existing local items; review carefully and ensure restore point is enabled.`,
    });
  }

  return {
    blocked: alerts.some((alert) => alert.severity === "block"),
    alerts,
  };
}

export function computeThreeWaySyncPlan({
  localResources = [],
  remoteManifest = { resources: [], tombstones: [] },
  baselines = [],
  policies = [],
  overrides = [],
  device = {},
  completeness = "complete",
  anomalyLimits = DEFAULT_ANOMALY_LIMITS,
}) {
  const groups = {
    pendingReceive: [],
    pendingPublish: [],
    needsDecision: [],
    localOnly: [],
    failed: [],
  };

  const baselineMap = new Map(baselines.map((b) => [b.resourceId, b]));
  const overrideMap = new Map(overrides.map((o) => [o.resourceId, o]));
  const tombstoneMap = new Map((remoteManifest?.tombstones || []).map((t) => [t.resourceId, t]));
  const handledLocalIds = new Set();

  // 1. Tombstones take strict precedence over ordinary add/publish so old devices never resurrect deleted items.
  for (const tombstone of remoteManifest?.tombstones || []) {
    const local = localResources.find((item) => item.resourceId === tombstone.resourceId);
    const baseline = baselineMap.get(tombstone.resourceId) || null;
    if (!local || local.status === "missing") {
      groups.localOnly.push({
        resourceId: tombstone.resourceId,
        kind: tombstone.kind || "skill",
        logicalName: tombstone.logicalName || tombstone.resourceId,
        action: "deleted-remembered",
        autoSelectable: false,
        reason: "Deletion tombstone remembered; resource will not be resurrected.",
        tombstone,
      });
      if (local) handledLocalIds.add(local.resourceId);
      continue;
    }

    handledLocalIds.add(local.resourceId);
    const unchangedSinceDelete =
      (tombstone.lastDigest && local.sharedDigest === tombstone.lastDigest) ||
      (baseline && local.sharedDigest === baseline.baseDigest);

    if (unchangedSinceDelete) {
      groups.needsDecision.push({
        resourceId: local.resourceId,
        kind: local.kind,
        logicalName: local.logicalName,
        action: "receive-delete",
        autoSelectable: false, // Deletions are NEVER pre-selected!
        reason: "Deleted remotely while unchanged locally; confirm deletion (backup will be kept) or keep locally.",
        tombstone,
      });
    } else {
      groups.needsDecision.push({
        resourceId: local.resourceId,
        kind: local.kind,
        logicalName: local.logicalName,
        action: "conflict-delete-modify",
        autoSelectable: false,
        reason: "Deleted remotely but modified locally; blocked to prevent silent data loss.",
        tombstone,
      });
    }
  }

  // 2. Compare remote active resources against local and baseline.
  for (const remote of remoteManifest?.resources || []) {
    if (tombstoneMap.has(remote.resourceId)) continue;
    const match = findLocalMatch(remote, localResources);
    const baseline = baselineMap.get(remote.resourceId) || null;
    const override = overrideMap.get(remote.resourceId) || null;

    if (override?.mode === "local-override") {
      if (match) handledLocalIds.add(match.resource.resourceId);
      groups.needsDecision.push({
        resourceId: remote.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        action: "paused-local-override",
        autoSelectable: false,
        reason: "Paused after local undo; choose keep local, re-receive remote, or re-publish local.",
        remote,
      });
      continue;
    }

    if (!match || match.resource.status === "missing") {
      if (match) handledLocalIds.add(match.resource.resourceId);
      groups.pendingReceive.push({
        resourceId: remote.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        bindings: remote.bindings,
        action: baseline ? "receive-restore-missing" : "receive-add",
        autoSelectable: !baseline, // New device init can safely select new resources; missing tracked asks review.
        reason: baseline
          ? "Previously synced resource is missing locally (missing never triggers deletion); available to restore."
          : "New resource from remote repository; ready to receive after confirmation.",
        remote,
        baseline,
      });
      continue;
    }

    const local = match.resource;
    handledLocalIds.add(local.resourceId);

    if (local.status === "blocked") {
      groups.failed.push({
        resourceId: local.resourceId,
        kind: local.kind,
        logicalName: local.logicalName,
        action: "blocked-local",
        autoSelectable: false,
        reason: local.blockReason || "Local resource is blocked.",
      });
      continue;
    }

    if (local.driftStatus === "local-drift") {
      groups.needsDecision.push({
        resourceId: local.resourceId,
        kind: local.kind,
        logicalName: local.logicalName,
        action: "resolve-local-drift",
        autoSelectable: false,
        reason: "Single-machine dual bindings diverged; select canonical side before syncing.",
      });
      continue;
    }

    const projection = projectResourceForSharing(local, policies, {
      environment: device?.environment || "home",
    });

    if (local.sharedDigest && remote.sharedDigest && local.sharedDigest === remote.sharedDigest) {
      groups.localOnly.push({
        resourceId: remote.resourceId,
        localResourceId: local.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        action: baseline ? "noop-aligned" : "link-same",
        matchedBy: match.matchedBy,
        autoSelectable: false,
        reason: baseline
          ? "Local and remote match; no action needed."
          : "Identical content without baseline; safe to link IDs and establish baseline.",
        remote,
      });
      continue;
    }

    if (!baseline) {
      groups.needsDecision.push({
        resourceId: remote.resourceId,
        localResourceId: local.resourceId,
        kind: remote.kind,
        logicalName: remote.logicalName,
        action: "conflict-unpaired",
        matchedBy: match.matchedBy,
        autoSelectable: false,
        reason: "Same name exists on both sides with different content and no baseline; manual match required.",
        remote,
        localDigest: local.sharedDigest,
      });
      continue;
    }

    const decision = classifyWithBaseline(local, remote, baseline, projection.policy);
    if (decision.group === "pendingPublish" && !projection.shareable) {
      groups.failed.push({
        resourceId: local.resourceId,
        kind: local.kind,
        logicalName: local.logicalName,
        action: "publish-blocked",
        autoSelectable: false,
        reason: (projection.excludedReasons || []).join("; ") || "Blocked by policy or safety scan.",
        reasonCodes: projection.reasonCodes,
        findings: projection.findings,
      });
      continue;
    }

    groups[decision.group].push({
      resourceId: remote.resourceId,
      kind: remote.kind,
      logicalName: remote.logicalName,
      bindings: remote.bindings,
      action: decision.action,
      autoSelectable: decision.autoSelectable,
      reason: decision.reason,
      baseDigest: baseline.baseDigest,
      localDigest: local.sharedDigest,
      remoteDigest: remote.sharedDigest,
      remote,
      baseline,
      findings: projection.findings,
    });
  }

  // 3. Local-only resources not present in remote manifest.
  for (const local of localResources) {
    if (handledLocalIds.has(local.resourceId)) continue;
    const baseline = baselineMap.get(local.resourceId) || null;
    const projection = projectResourceForSharing(local, policies, {
      environment: device?.environment || "home",
    });

    if (local.status === "missing" && baseline) {
      groups.needsDecision.push({
        resourceId: local.resourceId,
        kind: local.kind,
        logicalName: local.logicalName,
        action: "missing-candidate",
        autoSelectable: false,
        reason: "Tracked resource disappeared locally; choose local-disable, stop-sharing, or confirm shared delete.",
        baseline,
      });
      continue;
    }

    if (local.status === "blocked") {
      groups.failed.push({
        resourceId: local.resourceId,
        kind: local.kind,
        logicalName: local.logicalName,
        action: "blocked-local",
        autoSelectable: false,
        reason: local.blockReason || "Local resource is blocked.",
      });
      continue;
    }

    if (projection.shareable) {
      groups.pendingPublish.push({
        resourceId: local.resourceId,
        kind: local.kind,
        logicalName: local.logicalName,
        bindings: local.bindings,
        action: baseline ? "publish-update" : "publish-add",
        autoSelectable: Boolean(projection.policy.autoPublish),
        reason: baseline
          ? "Local resource changed; ready to publish."
          : "Authorized local resource not yet on remote; ready to publish.",
        localDigest: local.sharedDigest,
        findings: projection.findings,
      });
    } else if (projection.status === "blocked" || projection.status === "needs-decision") {
      groups.failed.push({
        resourceId: local.resourceId,
        kind: local.kind,
        logicalName: local.logicalName,
        action: "publish-blocked",
        autoSelectable: false,
        reason: (projection.excludedReasons || []).join("; "),
        reasonCodes: projection.reasonCodes,
        findings: projection.findings,
      });
    } else {
      groups.localOnly.push({
        resourceId: local.resourceId,
        kind: local.kind,
        logicalName: local.logicalName,
        action: "local-only",
        autoSelectable: false,
        reason: (projection.excludedReasons || []).join("; ") || "Kept local-only by default.",
      });
    }
  }

  const allItems = [
    ...groups.pendingReceive,
    ...groups.pendingPublish,
    ...groups.needsDecision,
    ...groups.localOnly,
    ...groups.failed,
  ];
  const anomalies = detectSyncAnomalies(allItems, {
    totalTracked: baselines.length + (remoteManifest?.resources || []).length,
    completeness,
    anomalyLimits,
  });

  return {
    groups,
    anomalies,
    summary: Object.fromEntries(
      Object.entries(groups).map(([key, items]) => [key, items.length]),
    ),
  };
}
