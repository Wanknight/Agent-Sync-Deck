import test from "node:test";
import assert from "node:assert/strict";

import { computeThreeWaySyncPlan } from "./sync-engine.mjs";

function makeSkill(id, name, digest, overrides = {}) {
  return {
    resourceId: id,
    kind: "skill",
    logicalName: name,
    bindings: ["codex"],
    desired: { enabled: true },
    sharedDigest: digest,
    status: "ok",
    files: [{ relPath: "SKILL.md", canonicalText: `# ${name}\n`, sha256: digest, size: name.length + 3, isScript: false }],
    ...overrides,
  };
}

function sharedPolicy(resourceId, autoPublish = false) {
  return { resourceId, scope: "shared", publishAllowed: true, autoPublish, denyOverride: false, policyVersion: "1" };
}

test("handles full 3-way matrix: no-baseline, noop, receive, publish, conflict, local-override", () => {
  const localResources = [
    makeSkill("same-id", "same-skill", "sha256:s1"),
    makeSkill("recv-id", "recv-skill", "sha256:b1"),
    makeSkill("pub-id", "pub-skill", "sha256:l2"),
    makeSkill("conf-id", "conf-skill", "sha256:l3"),
    makeSkill("unpair-id", "unpaired", "sha256:u-local"),
    makeSkill("ovr-id", "overridden", "sha256:o-local"),
  ];
  const remoteManifest = {
    resources: [
      { resourceId: "new-id", kind: "skill", logicalName: "new-skill", bindings: ["codex"], sharedDigest: "sha256:n1" },
      { resourceId: "same-id", kind: "skill", logicalName: "same-skill", bindings: ["codex"], sharedDigest: "sha256:s1" },
      { resourceId: "recv-id", kind: "skill", logicalName: "recv-skill", bindings: ["codex"], sharedDigest: "sha256:r2" },
      { resourceId: "pub-id", kind: "skill", logicalName: "pub-skill", bindings: ["codex"], sharedDigest: "sha256:b2" },
      { resourceId: "conf-id", kind: "skill", logicalName: "conf-skill", bindings: ["codex"], sharedDigest: "sha256:r3" },
      { resourceId: "unpair-id", kind: "skill", logicalName: "unpaired", bindings: ["codex"], sharedDigest: "sha256:u-remote" },
      { resourceId: "ovr-id", kind: "skill", logicalName: "overridden", bindings: ["codex"], sharedDigest: "sha256:o-remote" },
    ],
    tombstones: [],
  };
  const baselines = [
    { resourceId: "same-id", baseDigest: "sha256:s1" },
    { resourceId: "recv-id", baseDigest: "sha256:b1" },
    { resourceId: "pub-id", baseDigest: "sha256:b2" },
    { resourceId: "conf-id", baseDigest: "sha256:b3" },
    { resourceId: "ovr-id", baseDigest: "sha256:o-base" },
  ];
  const policies = ["pub-id", "conf-id", "recv-id"].map((id) => sharedPolicy(id));
  const overrides = [{ resourceId: "ovr-id", mode: "local-override" }];

  const plan = computeThreeWaySyncPlan({ localResources, remoteManifest, baselines, policies, overrides });
  assert.equal(plan.groups.pendingReceive.find((i) => i.resourceId === "new-id").action, "receive-add");
  assert.equal(plan.groups.pendingReceive.find((i) => i.resourceId === "recv-id").action, "receive-update");
  assert.equal(plan.groups.pendingPublish.find((i) => i.resourceId === "pub-id").action, "publish-update");
  assert.equal(plan.groups.pendingPublish.find((i) => i.resourceId === "pub-id").autoSelectable, false);
  assert.equal(plan.groups.needsDecision.find((i) => i.resourceId === "conf-id").action, "conflict-modify");
  assert.equal(plan.groups.needsDecision.find((i) => i.resourceId === "unpair-id").action, "conflict-unpaired");
  assert.equal(plan.groups.needsDecision.find((i) => i.resourceId === "ovr-id").action, "paused-local-override");
  assert.equal(plan.groups.localOnly.find((i) => i.resourceId === "same-id").action, "noop-aligned");
});

test("enforces tombstone precedence and prevents old device from resurrecting deleted resource", () => {
  const localUnchanged = makeSkill("del-1", "deleted-clean", "sha256:old");
  const localModified = makeSkill("del-2", "deleted-mod", "sha256:modified");
  const remoteManifest = {
    resources: [],
    tombstones: [
      { resourceId: "del-1", kind: "skill", logicalName: "deleted-clean", lastDigest: "sha256:old" },
      { resourceId: "del-2", kind: "skill", logicalName: "deleted-mod", lastDigest: "sha256:old" },
      { resourceId: "del-3", kind: "skill", logicalName: "deleted-gone", lastDigest: "sha256:old" },
    ],
  };

  const plan = computeThreeWaySyncPlan({
    localResources: [localUnchanged, localModified],
    remoteManifest,
    baselines: [],
    policies: [sharedPolicy("del-1"), sharedPolicy("del-2")],
  });

  const cleanDel = plan.groups.needsDecision.find((i) => i.resourceId === "del-1");
  assert.equal(cleanDel.action, "receive-delete");
  assert.equal(cleanDel.autoSelectable, false);

  const modDel = plan.groups.needsDecision.find((i) => i.resourceId === "del-2");
  assert.equal(modDel.action, "conflict-delete-modify");

  const gone = plan.groups.localOnly.find((i) => i.resourceId === "del-3");
  assert.equal(gone.action, "deleted-remembered");
  assert.equal(plan.groups.pendingPublish.length, 0);
});

test("trips anomaly circuit breaker on mass deletion or incomplete scan", () => {
  const locals = [1, 2, 3].map((n) => makeSkill(`d-${n}`, `skill-${n}`, "sha256:old"));
  const remoteManifest = {
    resources: [],
    tombstones: [1, 2, 3].map((n) => ({ resourceId: `d-${n}`, lastDigest: "sha256:old" })),
  };
  const plan = computeThreeWaySyncPlan({ localResources: locals, remoteManifest, baselines: [], policies: [] });
  assert.equal(plan.anomalies.blocked, true);
  assert.ok(plan.anomalies.alerts.some((a) => a.code === "mass-delete-blocked"));

  const partial = computeThreeWaySyncPlan({
    localResources: [],
    remoteManifest: { resources: [], tombstones: [] },
    completeness: "partial",
  });
  assert.equal(partial.anomalies.blocked, true);
  assert.ok(partial.anomalies.alerts.some((a) => a.code === "partial-scan"));
});
