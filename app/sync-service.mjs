import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { buildObjectsForResource, createGitStorageAdapter } from "./git-adapter.mjs";
import { scanUnifiedInventory } from "./inventory.mjs";
import { projectResourceForSharing } from "./policy.mjs";
import { computeThreeWaySyncPlan } from "./sync-engine.mjs";
import {
  applyResourceChange,
  computeLocalTargetSnapshot,
  recoverIncompleteOperations,
  resolveSafeTargetPath,
  rollbackRestorePoint,
  undoOperation,
} from "./sync-executor.mjs";

export function createSyncService({
  stateStore,
  appDataDir,
  homeDir,
  platform,
  gitRunner,
  adapterFactory = createGitStorageAdapter,
  inventoryScanner = scanUnifiedInventory,
}) {
  const backupRoot = join(appDataDir, "backups");
  const syncReposRoot = join(appDataDir, "sync-repos");
  const plans = new Map();
  let lastCheckedAt = null;
  let lastRecoveryReport = [];

  // Startup crash recovery runs BEFORE any sync check or watcher!
  if (!stateStore.readOnly) {
    lastRecoveryReport = recoverIncompleteOperations({ stateStore });
    if (lastRecoveryReport.some((r) => r.decision === "recovery-required")) {
      for (const binding of stateStore.listStorageBindings()) {
        if (binding.status === "active") {
          stateStore.setBindingStatus(binding.bindingId, "paused-recovery-required");
        }
      }
    }
  }

  function getActiveBinding(bindingId = null) {
    const bindings = stateStore.listStorageBindings();
    if (bindingId) return bindings.find((b) => b.bindingId === bindingId) || null;
    return bindings.find((b) => b.status === "active") || bindings[0] || null;
  }

  function buildAdapter(binding) {
    return adapterFactory({
      remoteUrl: binding.destination,
      branch: binding.branch || "main",
      workDir: join(syncReposRoot, binding.bindingId),
      expectedRepoIdentity: binding.repoIdentity || null,
      profileId: binding.profileId || "default",
      scopeId: binding.scopeId || "global",
      gitRunner,
    });
  }

  function scanLocal() {
    const knownResources = stateStore.listResources();
    const scanned = inventoryScanner({
      homeDir,
      platform,
      knownResources,
    });
    return scanned;
  }

  function snapshotTargetDigests(resources = []) {
    const digests = {};
    for (const resource of resources) {
      for (const clientId of resource.bindings || []) {
        try {
          const targetPath = resolveSafeTargetPath({
            homeDir,
            kind: resource.kind,
            logicalName: resource.logicalName,
            clientId,
          });
          digests[`${resource.resourceId}:${clientId}`] = computeLocalTargetSnapshot(targetPath).rawDigest;
        } catch {
          digests[`${resource.resourceId}:${clientId}`] = "unresolvable";
        }
      }
    }
    return digests;
  }

  function getStatus() {
    const binding = getActiveBinding();
    const operations = stateStore.listSyncOperations(binding?.bindingId || null);
    const restorePoints = stateStore.listRestorePoints(binding?.bindingId || null);
    const overrides = stateStore.listResourceOverrides();
    return {
      readOnly: stateStore.readOnly,
      syncPaused: stateStore.syncPaused || (binding ? binding.status !== "active" : false),
      pauseReason: stateStore.readOnly
        ? stateStore.error
        : binding && binding.status !== "active"
          ? binding.status
          : null,
      binding,
      lastCheckedAt,
      recoveryReport: lastRecoveryReport,
      overrides,
      restorePoints,
      recentOperations: operations.slice(0, 20),
    };
  }

  async function bindRepository({ remoteUrl, branch = "main", profileId = "default", scopeId = "global" }) {
    if (!remoteUrl || typeof remoteUrl !== "string") {
      return { ok: false, statusCode: 400, error: "invalid_remote", message: "Repository URL or local bare repo path is required." };
    }
    const existing = getActiveBinding();
    const bindingId = `bind-${randomUUID().slice(0, 12)}`;
    const adapter = adapterFactory({
      remoteUrl,
      branch,
      workDir: join(syncReposRoot, bindingId),
      profileId,
      scopeId,
      gitRunner,
    });
    const latest = await adapter.readLatest();
    if (!latest.valid) {
      return { ok: false, statusCode: 400, error: "remote_invalid", message: (latest.errors || []).join("; ") };
    }

    let binding;
    if (existing && (existing.destination !== remoteUrl || existing.branch !== branch || (existing.repoIdentity && latest.repoIdentity && existing.repoIdentity !== latest.repoIdentity))) {
      const replaced = stateStore.replaceStorageBindingForIdentityChange({
        oldBindingId: existing.bindingId,
        newBinding: {
          bindingId,
          profileId,
          scopeId,
          backend: "git",
          destination: remoteUrl,
          repoIdentity: latest.repoIdentity,
          branch,
          transportRevision: latest.transportRevision,
          status: "active",
        },
      });
      binding = replaced.newBinding;
    } else {
      binding = stateStore.upsertStorageBinding({
        bindingId,
        profileId,
        scopeId,
        backend: "git",
        destination: remoteUrl,
        repoIdentity: latest.repoIdentity,
        branch,
        transportRevision: latest.transportRevision,
        status: "active",
      });
    }

    return { ok: true, binding, remoteEmpty: latest.empty, transportRevision: latest.transportRevision };
  }

  async function check() {
    const binding = getActiveBinding();
    if (!binding) {
      return { ok: false, statusCode: 400, error: "no_binding", message: "Connect a dedicated private Git repository first." };
    }
    const adapter = buildAdapter(binding);
    let latest;
    try {
      latest = await adapter.readLatest();
    } catch (error) {
      if (error.code === "REPO_IDENTITY_CHANGED") {
        stateStore.setBindingStatus(binding.bindingId, "paused-identity-changed");
        return { ok: false, statusCode: 409, error: "repo_identity_changed", message: error.message };
      }
      throw error;
    }
    if (!latest.valid) {
      return { ok: false, statusCode: 400, error: "remote_invalid", message: (latest.errors || []).join("; ") };
    }

    if (latest.repoIdentity && !binding.repoIdentity) {
      stateStore.upsertStorageBinding({ ...binding, repoIdentity: latest.repoIdentity });
    }

    const scanned = scanLocal();
    const device = stateStore.getDevice();
    const baselines = stateStore.listBaselines(binding.bindingId);
    const policies = stateStore.listPolicies();
    const overrides = stateStore.listResourceOverrides();

    const plan = computeThreeWaySyncPlan({
      localResources: scanned.resources,
      remoteManifest: latest.manifest,
      baselines,
      policies,
      overrides,
      device,
      completeness: scanned.completeness,
    });

    const targetDigests = snapshotTargetDigests([
      ...scanned.resources,
      ...(latest.manifest.resources || []),
    ]);

    const planId = `plan-${randomUUID().slice(0, 12)}`;
    lastCheckedAt = new Date().toISOString();
    plans.set(planId, {
      planId,
      bindingId: binding.bindingId,
      createdAt: lastCheckedAt,
      transportRevision: latest.transportRevision,
      remoteManifest: latest.manifest,
      remoteObjects: latest.objects,
      localResources: scanned.resources,
      plan,
      targetDigests,
    });

    return {
      ok: true,
      planId,
      bindingId: binding.bindingId,
      transportRevision: latest.transportRevision,
      checkedAt: lastCheckedAt,
      ...plan,
    };
  }

  async function publish({ planId, selectedIds = [], deleteIds = [] }) {
    const entry = plans.get(planId);
    if (!entry) {
      return { ok: false, statusCode: 404, error: "plan_not_found", message: "Sync plan not found; run check first." };
    }
    const binding = getActiveBinding(entry.bindingId);
    if (!binding || binding.status !== "active") {
      return { ok: false, statusCode: 423, error: "binding_paused", message: `Sync binding is paused (${binding?.status || "missing"}).` };
    }

    const scanned = scanLocal();
    const policies = stateStore.listPolicies();
    const device = stateStore.getDevice();
    const updatedResources = [];
    const addedTombstones = [];
    const objects = [];
    const expectedParentResourceDigests = {};
    const skipped = [];

    for (const id of selectedIds) {
      const local = scanned.resources.find((r) => r.resourceId === id);
      if (!local) {
        skipped.push({ resourceId: id, reason: "Resource not found locally." });
        continue;
      }
      const projection = projectResourceForSharing(local, policies, { environment: device?.environment || "home" });
      if (!projection.shareable) {
        skipped.push({ resourceId: id, reason: (projection.excludedReasons || []).join("; ") });
        continue;
      }
      const pack = buildObjectsForResource(local);
      objects.push(...pack.objects);
      updatedResources.push({
        ...projection.projected,
        contentRef: pack.contentRef,
      });
      const prevRemote = (entry.remoteManifest.resources || []).find((r) => r.resourceId === id);
      expectedParentResourceDigests[id] = prevRemote?.sharedDigest || null;
    }

    for (const id of deleteIds) {
      const prevRemote = (entry.remoteManifest.resources || []).find((r) => r.resourceId === id);
      if (!prevRemote) {
        skipped.push({ resourceId: id, reason: "Resource not present on remote." });
        continue;
      }
      addedTombstones.push({
        resourceId: id,
        kind: prevRemote.kind,
        logicalName: prevRemote.logicalName,
        deletedAtSnapshotId: entry.remoteManifest.snapshotId || null,
        lastDigest: prevRemote.sharedDigest,
      });
      expectedParentResourceDigests[id] = prevRemote.sharedDigest;
    }

    if (updatedResources.length === 0 && addedTombstones.length === 0) {
      return { ok: true, status: "noop", publishedCount: 0, skipped };
    }

    const adapter = buildAdapter(binding);
    let pub;
    try {
      pub = await adapter.publishDelta({
        expectedParentResourceDigests,
        updatedResources,
        addedTombstones,
        objects,
      });
    } catch (error) {
      if (error.code === "REPO_IDENTITY_CHANGED") {
        stateStore.setBindingStatus(binding.bindingId, "paused-identity-changed");
        return { ok: false, statusCode: 409, error: "repo_identity_changed", message: error.message };
      }
      throw error;
    }

    if (!pub.ok) {
      return { ok: false, statusCode: 409, error: pub.status, message: pub.reason || pub.error, detail: pub };
    }

    // Advance baselines ONLY for successfully published resources!
    stateStore.upsertStorageBinding({
      ...binding,
      repoIdentity: pub.repoIdentity || binding.repoIdentity,
      transportRevision: pub.transportRevision || binding.transportRevision,
    });
    for (const res of updatedResources) {
      const op = stateStore.createSyncOperation({
        idempotencyKey: `pub:${planId}:${res.resourceId}:${res.sharedDigest}`,
        resourceId: res.resourceId,
        bindingId: binding.bindingId,
        action: "publish-update",
        expectedVersion: expectedParentResourceDigests[res.resourceId] || "missing",
        inputDigest: res.sharedDigest,
        resultDigest: res.sharedDigest,
        status: "published-remote",
      });
      stateStore.completeOperationWithBaseline({
        operationId: op.operationId,
        resultDigest: res.sharedDigest,
        transportRevision: pub.transportRevision || binding.transportRevision,
        baseline: {
          bindingId: binding.bindingId,
          resourceId: res.resourceId,
          snapshotId: pub.manifest.snapshotId,
          baseDigest: res.sharedDigest,
          baseObjectRef: res.contentRef,
          localProjectionDigest: res.sharedDigest,
        },
      });
      stateStore.upsertResource(res);
    }
    for (const tomb of addedTombstones) {
      const op = stateStore.createSyncOperation({
        idempotencyKey: `pub-del:${planId}:${tomb.resourceId}:${tomb.lastDigest || "del"}`,
        resourceId: tomb.resourceId,
        bindingId: binding.bindingId,
        action: "publish-delete",
        expectedVersion: tomb.lastDigest || null,
        inputDigest: tomb.lastDigest || null,
        resultDigest: null,
        status: "completed",
      });
      void op;
    }

    plans.delete(planId);
    return {
      ok: true,
      status: pub.status,
      snapshotId: pub.manifest.snapshotId,
      transportRevision: pub.transportRevision,
      publishedCount: updatedResources.length,
      deletedCount: addedTombstones.length,
      skipped,
    };
  }

  function apply({ planId, selectedIds = [], allowBlockedAnomaly = false }) {
    const entry = plans.get(planId);
    if (!entry) {
      return { ok: false, statusCode: 404, error: "plan_not_found", message: "Sync plan not found; run check first." };
    }
    const binding = getActiveBinding(entry.bindingId);
    if (!binding || binding.status !== "active") {
      return { ok: false, statusCode: 423, error: "binding_paused", message: `Sync binding is paused (${binding?.status || "missing"}).` };
    }
    if (entry.plan.anomalies.blocked && !allowBlockedAnomaly) {
      return {
        ok: false,
        statusCode: 409,
        error: "anomaly_circuit_breaker",
        message: "Anomaly safety circuit breaker blocked batch apply.",
        alerts: entry.plan.anomalies.alerts,
      };
    }

    const restorePointId = `rp-${randomUUID().slice(0, 12)}`;
    const operationIds = [];
    const results = [];

    const allCandidates = [
      ...entry.plan.groups.pendingReceive,
      ...entry.plan.groups.needsDecision.filter((i) => i.action === "receive-delete"),
    ];

    for (const id of selectedIds) {
      const item = allCandidates.find((c) => c.resourceId === id);
      if (!item) {
        results.push({ resourceId: id, ok: false, status: "not-in-plan" });
        continue;
      }

      const remoteResource = item.remote || {
        resourceId: item.resourceId,
        kind: item.kind,
        logicalName: item.logicalName,
        bindings: item.bindings || ["codex"],
        sharedDigest: item.tombstone?.lastDigest || null,
      };
      const files = entry.remoteObjects[item.resourceId] || [];
      const targetClients = remoteResource.bindings?.length ? remoteResource.bindings : ["codex"];

      for (const clientId of targetClients) {
        const expectedLocalDigest = entry.targetDigests[`${item.resourceId}:${clientId}`];
        const res = applyResourceChange({
          stateStore,
          backupRoot,
          homeDir,
          bindingId: binding.bindingId,
          resource: remoteResource,
          clientId,
          files,
          expectedLocalDigest,
          expectedBaseline: { snapshotId: entry.remoteManifest.snapshotId },
          transportRevision: entry.transportRevision,
          restorePointId,
          action: item.action === "receive-delete" ? "receive-delete" : "receive-update",
          idempotencyKey: `plan:${planId}:${item.resourceId}:${clientId}`,
        });
        if (res.operationId) operationIds.push(res.operationId);
        if (res.ok && item.action !== "receive-delete") {
          stateStore.upsertResource({ ...remoteResource, scope: "shared" });
        }
        results.push({ resourceId: item.resourceId, clientId, ...res });
      }
    }

    if (operationIds.length > 0) {
      stateStore.recordRestorePoint({
        restorePointId,
        bindingId: binding.bindingId,
        planId,
        operationIds,
        status: "active",
      });
    }

    plans.delete(planId);
    const allOk = results.every((r) => r.ok);
    return {
      ok: allOk,
      statusCode: allOk ? 200 : 207,
      restorePointId: operationIds.length > 0 ? restorePointId : null,
      results,
    };
  }

  function undo({ operationId }) {
    return undoOperation({ stateStore, operationId });
  }

  function rollback({ restorePointId }) {
    return rollbackRestorePoint({ stateStore, restorePointId });
  }

  function pause({ bindingId = null } = {}) {
    const binding = getActiveBinding(bindingId);
    if (!binding) return { ok: false, statusCode: 404, error: "no_binding" };
    const updated = stateStore.setBindingStatus(binding.bindingId, "paused-by-user");
    return { ok: true, binding: updated };
  }

  function resume({ bindingId = null, resolveOverride = null } = {}) {
    const binding = getActiveBinding(bindingId);
    if (!binding) return { ok: false, statusCode: 404, error: "no_binding" };
    if (resolveOverride?.resourceId) {
      stateStore.clearResourceOverride(resolveOverride.resourceId);
    }
    const updated = stateStore.setBindingStatus(binding.bindingId, "active");
    return { ok: true, binding: updated };
  }

  function setAutoPublish({ resourceId, autoPublish }) {
    const policies = stateStore.listPolicies();
    const existing = policies.find((p) => p.resourceId === resourceId) || {};
    const updated = stateStore.upsertPolicy({
      resourceId,
      fieldPath: "*",
      scope: existing.scope || "local",
      publishAllowed: existing.publishAllowed || false,
      autoPublish: Boolean(autoPublish && existing.scope === "shared" && existing.publishAllowed && !existing.denyOverride),
      denyOverride: existing.denyOverride || false,
      policyVersion: String(Date.now()),
    });
    return { ok: true, policy: updated };
  }

  return {
    getStatus,
    bindRepository,
    check,
    publish,
    apply,
    undo,
    rollback,
    pause,
    resume,
    setAutoPublish,
  };
}
