import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openStateStore } from "./state-store.mjs";
import {
  applyResourceChange,
  computeLocalTargetSnapshot,
  pruneOldBackups,
  recoverIncompleteOperations,
  resolveSafeTargetPath,
  rollbackRestorePoint,
  undoOperation,
} from "./sync-executor.mjs";

function makeTempDir(prefix) {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

test("blocks protected files and path traversal in target resolution", () => {
  const home = makeTempDir("exec-home");
  assert.throws(() => resolveSafeTargetPath({ homeDir: home, kind: "rule", logicalName: "auth.json", clientId: "codex" }), /protected/i);
  assert.throws(() => resolveSafeTargetPath({ homeDir: home, kind: "rule", logicalName: "antigravity-unified-session", clientId: "antigravity" }), /protected/i);
  assert.throws(() => resolveSafeTargetPath({ homeDir: home, kind: "rule", logicalName: "mcp_config.json", clientId: "antigravity" }), /protected/i);
  assert.throws(() => resolveSafeTargetPath({ homeDir: home, kind: "skill", logicalName: "../escape", clientId: "codex" }), /unsafe/i);
  const antiSkillPath = resolveSafeTargetPath({ homeDir: home, kind: "skill", logicalName: "my-skill", clientId: "antigravity" });
  assert.match(antiSkillPath, /\.gemini[\\/]antigravity[\\/]skills[\\/]my-skill$/);
  const antiRulePath = resolveSafeTargetPath({ homeDir: home, kind: "rule", logicalName: "antigravity-global-rules", clientId: "antigravity" });
  assert.match(antiRulePath, /\.gemini[\\/]GEMINI\.md$/);
  rmSync(home, { recursive: true, force: true });
});

test("backs up raw bytes, preserves CRLF/BOM on rule update, rolls back automatically on failure, and supports undo with local-override", (t) => {
  const root = makeTempDir("exec-safe");
  const home = join(root, "home");
  const backupRoot = join(root, "backups");
  const store = openStateStore({ dbPath: join(root, "state.db") });
  t.after(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });

  mkdirSync(join(home, ".codex"), { recursive: true });
  const rulePath = join(home, ".codex", "AGENTS.md");
  const originalRaw = Buffer.from("\uFEFF# Old Rule\r\nLine 1\r\n", "utf8");
  writeFileSync(rulePath, originalRaw);
  const origSnap = computeLocalTargetSnapshot(rulePath);

  const ruleResource = {
    resourceId: "rule-codex",
    kind: "rule",
    logicalName: "codex-global-rules",
    sharedDigest: "sha256:new-rule",
    contentRef: "sha256:obj-new",
  };

  // Simulated failure mid-apply -> auto rollback restores exact original raw bytes!
  const failed = applyResourceChange({
    stateStore: store,
    backupRoot,
    homeDir: home,
    bindingId: "bind-1",
    resource: ruleResource,
    clientId: "codex",
    files: [{ relPath: "AGENTS.md", content: "# Broken\n" }],
    expectedLocalDigest: origSnap.rawDigest,
    expectedBaseline: { snapshotId: "snap-1" },
    idempotencyKey: "op-fail-1",
    injectFailureAfterBackup: ({ targetPath }) => {
      writeFileSync(targetPath, "CORRUPTED", "utf8");
      throw new Error("simulated crash mid-write");
    },
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.status, "rolled-back");
  assert.deepEqual(readFileSync(rulePath), originalRaw);

  // Stale plan rejected without writing
  const stale = applyResourceChange({
    stateStore: store,
    backupRoot,
    homeDir: home,
    bindingId: "bind-1",
    resource: ruleResource,
    clientId: "codex",
    files: [{ relPath: "AGENTS.md", content: "# New\n" }],
    expectedLocalDigest: "sha256:wrong",
    idempotencyKey: "op-stale-1",
  });
  assert.equal(stale.status, "plan-stale");

  // Clean apply preserves original BOM + CRLF!
  const applied = applyResourceChange({
    stateStore: store,
    backupRoot,
    homeDir: home,
    bindingId: "bind-1",
    resource: ruleResource,
    clientId: "codex",
    files: [{ relPath: "AGENTS.md", content: "# New Rule\nLine 2\n" }],
    expectedLocalDigest: origSnap.rawDigest,
    expectedBaseline: { snapshotId: "snap-1" },
    idempotencyKey: "op-apply-1",
  });
  assert.equal(applied.ok, true);
  assert.deepEqual(readFileSync(rulePath), Buffer.from("\uFEFF# New Rule\r\nLine 2\r\n", "utf8"));

  // Undo restores exact original raw bytes and sets local-override
  const undone = undoOperation({ stateStore: store, operationId: applied.operationId });
  assert.equal(undone.ok, true);
  assert.equal(undone.overrideSet, "local-override");
  assert.deepEqual(readFileSync(rulePath), originalRaw);
  assert.equal(store.listResourceOverrides()[0].mode, "local-override");
});

test("refuses undo overwrite when user modified file after sync, and supports batch restore point rollback", (t) => {
  const root = makeTempDir("exec-rp");
  const home = join(root, "home");
  const backupRoot = join(root, "backups");
  const store = openStateStore({ dbPath: join(root, "state.db") });
  t.after(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });

  const rp = store.recordRestorePoint({ bindingId: "bind-1", planId: "plan-1", operationIds: [] });
  const skillRes = {
    resourceId: "skill-new",
    kind: "skill",
    logicalName: "new-skill",
    sharedDigest: "sha256:s-new",
  };
  const applied = applyResourceChange({
    stateStore: store,
    backupRoot,
    homeDir: home,
    bindingId: "bind-1",
    resource: skillRes,
    clientId: "codex",
    files: [{ relPath: "SKILL.md", content: "# Synced\n" }],
    expectedLocalDigest: null,
    restorePointId: rp.restorePointId,
    idempotencyKey: "op-rp-1",
  });
  assert.equal(applied.ok, true);
  assert.equal(existsSync(applied.targetPath), true);

  // Update restore point record with actual op ID
  store.recordRestorePoint({
    restorePointId: "rp-batch",
    bindingId: "bind-1",
    planId: "plan-1",
    operationIds: [applied.operationId],
  });

  // User edits file after sync -> undo refuses overwrite!
  writeFileSync(join(applied.targetPath, "SKILL.md"), "# User Edit\n", "utf8");
  const refused = undoOperation({ stateStore: store, operationId: applied.operationId });
  assert.equal(refused.ok, false);
  assert.equal(refused.status, "modified-since-apply");

  // Restore exact synced content -> rollback removes newly created skill cleanly!
  writeFileSync(join(applied.targetPath, "SKILL.md"), "# Synced\n", "utf8");
  const rolled = rollbackRestorePoint({ stateStore: store, restorePointId: "rp-batch" });
  assert.equal(rolled.ok, true);
  assert.equal(existsSync(applied.targetPath), false);
});

test("startup crash recovery classifies incomplete operations and backup pruner protects active backups", (t) => {
  const root = makeTempDir("exec-rec");
  const home = join(root, "home");
  const backupRoot = join(root, "backups");
  const store = openStateStore({ dbPath: join(root, "state.db") });
  t.after(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });

  mkdirSync(join(home, ".codex"), { recursive: true });
  const rulePath = join(home, ".codex", "AGENTS.md");
  writeFileSync(rulePath, "# Base\n", "utf8");
  const baseSnap = computeLocalTargetSnapshot(rulePath);

  const backupDir = join(backupRoot, "ops", "op-crash", "bak-1");
  mkdirSync(backupDir, { recursive: true });
  writeFileSync(join(backupDir, "payload"), "# Base\n", "utf8");
  writeFileSync(
    join(backupDir, "meta.json"),
    JSON.stringify({ targetPath: rulePath, existed: true, isDir: false, rawDigest: baseSnap.rawDigest }),
    "utf8",
  );
  store.createSyncOperation({
    operationId: "op-crash",
    idempotencyKey: "k-crash",
    resourceId: "rule-1",
    bindingId: "bind-1",
    action: "receive-update",
    status: "prepared",
    backupRef: backupDir,
  });
  store.recordBackup({
    backupId: "bak-1",
    operationId: "op-crash",
    targetPath: rulePath,
    backupDir,
    rawSha256: baseSnap.rawDigest,
    existed: true,
  });

  const rec1 = recoverIncompleteOperations({ stateStore: store });
  assert.equal(rec1[0].decision, "retryable");

  const pruned = pruneOldBackups({ stateStore: store, maxPerTarget: 0, maxAgeDays: 0 });
  assert.equal(pruned.removed, 0);
  assert.equal(pruned.protectedCount, 1);

  // If file was modified mysteriously during crash -> recovery-required!
  writeFileSync(rulePath, "# Unknown Half-Written State\n", "utf8");
  const rec2 = recoverIncompleteOperations({ stateStore: store });
  assert.equal(rec2[0].decision, "recovery-required");
  assert.equal(store.getSyncOperation("op-crash").status, "recovery-required");
});
