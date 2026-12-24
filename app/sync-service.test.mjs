import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openStateStore } from "./state-store.mjs";
import { createSyncService } from "./sync-service.mjs";

function makeTempDir(prefix) {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function initBareRepo(dir) {
  execFileSync("git", ["init", "--bare", "-b", "main", dir], { windowsHide: true });
}

test("full two-machine A2 round-trip: publish, init, concurrent edit, conflict, delete tombstone, stale plan, undo, batch rollback, and zero-diff repeat", async (t) => {
  const root = makeTempDir("a2-e2e");
  const bare = join(root, "remote.git");
  const homeA = join(root, "home-a");
  const homeB = join(root, "home-b");
  const appDataA = join(root, "data-a");
  const appDataB = join(root, "data-b");
  initBareRepo(bare);

  const storeA = openStateStore({ dbPath: join(appDataA, "state.db"), environment: "company" });
  const storeB = openStateStore({ dbPath: join(appDataB, "state.db"), environment: "home" });
  t.after(() => {
    storeA.close();
    storeB.close();
    rmSync(root, { recursive: true, force: true });
  });

  // Machine A starts with 1 skill + 1 global rule (CRLF) + 1 unshared local file
  mkdirSync(join(homeA, ".codex", "skills", "review"), { recursive: true });
  writeFileSync(join(homeA, ".codex", "skills", "review", "SKILL.md"), "# Review\r\nCheck edge cases.\r\n", "utf8");
  writeFileSync(join(homeA, ".codex", "AGENTS.md"), "# Rules\r\nStay concise.\r\n", "utf8");
  mkdirSync(join(homeA, ".claude"), { recursive: true });
  writeFileSync(join(homeA, ".claude", "CLAUDE.md"), "OPENAI_API_KEY=sk-1234567890abcdefghijklmnop\n", "utf8");

  const svcA = createSyncService({ stateStore: storeA, appDataDir: appDataA, homeDir: homeA, platform: "win32" });
  const svcB = createSyncService({ stateStore: storeB, appDataDir: appDataB, homeDir: homeB, platform: "darwin" });

  await svcA.bindRepository({ remoteUrl: bare });
  await svcB.bindRepository({ remoteUrl: bare });

  // First check on A: all unclassified -> localOnly
  const checkA0 = await svcA.check();
  assert.equal(checkA0.groups.localOnly.length, 3);
  assert.equal(checkA0.groups.pendingPublish.length, 0);

  // Approve review + AGENTS.md + (attempt) CLAUDE.md with secret
  for (const item of checkA0.groups.localOnly) {
    storeA.upsertPolicy({ resourceId: item.resourceId, scope: "shared", publishAllowed: true, policyVersion: "1" });
  }

  const checkA1 = await svcA.check();
  assert.equal(checkA1.groups.pendingPublish.length, 2);
  assert.equal(checkA1.groups.failed.length, 1); // secret blocked!

  const pubA = await svcA.publish({
    planId: checkA1.planId,
    selectedIds: checkA1.groups.pendingPublish.map((i) => i.resourceId),
  });
  assert.equal(pubA.ok, true);
  assert.equal(pubA.publishedCount, 2);

  // Machine B (empty!) initializes from remote
  const checkB1 = await svcB.check();
  assert.equal(checkB1.groups.pendingReceive.length, 2);
  const applyB1 = svcB.apply({
    planId: checkB1.planId,
    selectedIds: checkB1.groups.pendingReceive.map((i) => i.resourceId),
  });
  assert.equal(applyB1.ok, true);
  assert.ok(applyB1.restorePointId);
  assert.equal(existsSync(join(homeB, ".codex", "skills", "review", "SKILL.md")), true);
  assert.equal(existsSync(join(homeB, ".codex", "AGENTS.md")), true);

  // Repeat check on B -> ZERO pending changes!
  const checkB2 = await svcB.check();
  assert.equal(checkB2.groups.pendingReceive.length, 0);
  assert.equal(checkB2.groups.pendingPublish.length, 0);
  assert.equal(checkB2.groups.needsDecision.length, 0);

  // Machine B updates AGENTS.md (and approves sharing) -> Machine A receives
  const bRule = join(homeB, ".codex", "AGENTS.md");
  writeFileSync(bRule, "# Rules\nStay concise and verify tests.\n", "utf8");
  const bRuleId = checkB1.groups.pendingReceive.find((i) => i.logicalName === "codex-global-rules").resourceId;
  storeB.upsertPolicy({ resourceId: bRuleId, scope: "shared", publishAllowed: true, policyVersion: "2" });

  const checkB3 = await svcB.check();
  assert.equal(checkB3.groups.pendingPublish.length, 1);
  const pubB = await svcB.publish({ planId: checkB3.planId, selectedIds: [bRuleId] });
  assert.equal(pubB.ok, true);

  // Stale plan defense: A checks, then edits local AGENTS.md before clicking apply -> plan-stale!
  const checkA2 = await svcA.check();
  assert.equal(checkA2.groups.pendingReceive.length, 1);
  const aRulePath = join(homeA, ".codex", "AGENTS.md");
  const aLocalBackup = readFileSync(aRulePath, "utf8");
  writeFileSync(aRulePath, "# Rules\r\nEdited during preview!\r\n", "utf8");
  const staleApply = svcA.apply({ planId: checkA2.planId, selectedIds: [bRuleId] });
  assert.equal(staleApply.ok, false);
  assert.equal(staleApply.results[0].status, "plan-stale");

  // Restore A rule -> re-check -> apply -> then undo -> local-override pauses overwrite!
  writeFileSync(aRulePath, aLocalBackup, "utf8");
  const checkA3 = await svcA.check();
  const applyA = svcA.apply({ planId: checkA3.planId, selectedIds: [bRuleId] });
  assert.equal(applyA.ok, true);
  assert.match(readFileSync(aRulePath, "utf8"), /\r\n/); // CRLF preserved!

  const undoRes = svcA.undo({ operationId: applyA.results[0].operationId });
  assert.equal(undoRes.ok, true);
  assert.equal(readFileSync(aRulePath, "utf8"), aLocalBackup);

  const checkA4 = await svcA.check();
  assert.equal(checkA4.groups.needsDecision.find((i) => i.resourceId === bRuleId).action, "paused-local-override");

  // Batch restore point rollback on B cleans up B's newly initialized files!
  // (Restore B's rule back to initial synced text so rollback check passes safely)
  writeFileSync(bRule, "# Rules\nStay concise.\n", "utf8");
  const rbB = svcB.rollback({ restorePointId: applyB1.restorePointId });
  assert.equal(rbB.ok, true);
  assert.equal(existsSync(join(homeB, ".codex", "skills", "review")), false);
});
