import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  applyWorkspaceRestore,
  captureWorkspaceSnapshot,
  createCheckpointPayload,
  deriveProjectKey,
  generateContinuationPrompt,
  inspectGitProject,
  listRemoteContinuityBundles,
  previewWorkspaceRestore,
  publishContinuityBundle,
  rollbackWorkspaceRestore,
} from "./continuity.mjs";
import { openStateStore } from "./state-store.mjs";
import { scanUnifiedInventory } from "./inventory.mjs";

function makeTempDir(prefix) {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function initProjectRepo(dir, remoteUrl = "https://github.com/example/demo-app.git") {
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-b", "main", dir], { windowsHide: true });
  execFileSync("git", ["-C", dir, "config", "user.name", "Test"], { windowsHide: true });
  execFileSync("git", ["-C", dir, "config", "user.email", "test@local"], { windowsHide: true });
  execFileSync("git", ["-C", dir, "remote", "add", "origin", remoteUrl], { windowsHide: true });
  writeFileSync(join(dir, "app.txt"), "line1\nline2\n", "utf8");
  writeFileSync(join(dir, "staged.txt"), "base\n", "utf8");
  execFileSync("git", ["-C", dir, "add", "."], { windowsHide: true });
  execFileSync("git", ["-C", dir, "commit", "-m", "initial"], { windowsHide: true });
  return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8", windowsHide: true }).trim();
}

test("excludes hidden .system directory from skill inventory", (t) => {
  const home = makeTempDir("inv-sys");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, ".codex", "skills", ".system"), { recursive: true });
  mkdirSync(join(home, ".codex", "skills", "real-skill"), { recursive: true });
  writeFileSync(join(home, ".codex", "skills", ".system", "SKILL.md"), "# sys\n", "utf8");
  writeFileSync(join(home, ".codex", "skills", "real-skill", "SKILL.md"), "# real\n", "utf8");

  const inv = scanUnifiedInventory({ homeDir: home, platform: "win32" });
  assert.equal(inv.resources.some((r) => r.logicalName === ".system"), false);
  assert.equal(inv.resources.some((r) => r.logicalName === "real-skill"), true);
});

test("derives identical projectKey across different OS paths for same remote URL", () => {
  const k1 = deriveProjectKey({ repoUrl: "git@github.com:Wanknight/Pearl-Learns.git", projectName: "Pearl-Learns" });
  const k2 = deriveProjectKey({ repoUrl: "https://github.com/wanknight/pearl-learns", projectName: "pearl" });
  assert.equal(k1, k2);
});

test("blocks secrets in checkpoint and workspace diff without leaking secret values", async (t) => {
  const repo = makeTempDir("cont-secret");
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  initProjectRepo(repo);
  writeFileSync(join(repo, "app.txt"), "OPENAI_API_KEY=sk-1234567890abcdefghijklmnop\n", "utf8");
  writeFileSync(join(repo, ".env"), "SECRET_KEY=topsecret12345\n", "utf8");

  const info = await inspectGitProject(repo);
  const badSnap = await captureWorkspaceSnapshot({ repoPath: repo });
  assert.equal(badSnap.ok, false);
  assert.equal(badSnap.error, "sensitive_content_blocked");
  assert.doesNotMatch(JSON.stringify(badSnap), /sk-1234567890/);
  assert.doesNotMatch(JSON.stringify(badSnap), /topsecret12345/);

  const badCp = createCheckpointPayload({
    project: info,
    title: "Test",
    progress: "used token ghp_123456789012345678901234567890123456",
  });
  assert.equal(badCp.ok, false);
  assert.doesNotMatch(JSON.stringify(badCp), /ghp_1234567890/);
});

test("full 0.5+0.8 round-trip via bare Git repo without creating project commits, with base mismatch check and full rollback", async (t) => {
  const root = makeTempDir("cont-e2e");
  const bareSync = join(root, "sync.git");
  const repoA = join(root, "company", "demo-app");
  const repoB = join(root, "home", "demo-app");
  const workSyncA = join(root, "sync-work-a");
  const workSyncB = join(root, "sync-work-b");
  const appDataB = join(root, "data-b");
  execFileSync("git", ["init", "--bare", "-b", "main", bareSync], { windowsHide: true });

  const baseSha = initProjectRepo(repoA);
  // Mirror exact same base commit into repoB (simulating cloned repo on home PC)
  execFileSync("git", ["clone", repoA, repoB], { windowsHide: true });
  execFileSync("git", ["-C", repoB, "config", "user.name", "Test"], { windowsHide: true });
  execFileSync("git", ["-C", repoB, "config", "user.email", "test@local"], { windowsHide: true });
  execFileSync("git", ["-C", repoB, "remote", "set-url", "origin", "https://github.com/example/demo-app.git"], { windowsHide: true });

  const storeB = openStateStore({ dbPath: join(appDataB, "state.db") });
  t.after(() => {
    storeB.close();
    rmSync(root, { recursive: true, force: true });
  });

  // Machine A makes staged + unstaged + untracked changes (plus an ignored .env!)
  writeFileSync(join(repoA, "staged.txt"), "base\nstaged-line\n", "utf8");
  execFileSync("git", ["-C", repoA, "add", "staged.txt"], { windowsHide: true });
  writeFileSync(join(repoA, "app.txt"), "line1\nline2\nunstaged-edit\n", "utf8");
  writeFileSync(join(repoA, "notes.md"), "# WIP Notes\n", "utf8");
  writeFileSync(join(repoA, ".env"), "LOCAL_ONLY=1\n", "utf8");

  const snapRes = await captureWorkspaceSnapshot({ repoPath: repoA });
  assert.equal(snapRes.ok, true);
  assert.equal(snapRes.snapshot.untrackedFiles.length, 1);
  assert.equal(snapRes.snapshot.untrackedFiles[0].relPath, "notes.md");

  const infoA = await inspectGitProject(repoA);
  const cpRes = createCheckpointPayload({
    project: infoA,
    title: "重构登录验证流程",
    goal: "支持跨设备安全恢复会话",
    progress: "已完成核心校验逻辑",
    decisions: ["沿用 SQLite 记录状态", "禁止同步 .env"],
    blockers: ["待补充边界用例"],
    nextAction: "继续完成超时用例并跑回归测试",
    workspaceSnapshotId: snapRes.snapshot.snapshotId,
  });
  assert.equal(cpRes.ok, true);

  // Publish to shared sync repo (must NOT create any commit in repoA!)
  const pub = await publishContinuityBundle({
    syncWorkDir: workSyncA,
    remoteUrl: bareSync,
    checkpoint: cpRes.checkpoint,
    snapshot: snapRes.snapshot,
  });
  assert.equal(pub.ok, true);
  const headAAfter = execFileSync("git", ["-C", repoA, "rev-parse", "HEAD"], { encoding: "utf8", windowsHide: true }).trim();
  assert.equal(headAAfter, baseSha);

  // Machine B pulls continuity bundles
  const pulled = await listRemoteContinuityBundles({ syncWorkDir: workSyncB, remoteUrl: bareSync });
  assert.equal(pulled.checkpoints.length, 1);
  const remoteCp = pulled.checkpoints[0];
  const remoteSnap = pulled.workspaces[remoteCp.workspaceSnapshotId];
  assert.ok(remoteSnap);

  const prompt = generateContinuationPrompt(remoteCp, { localPath: repoB, targetAgent: "Claude Code" });
  assert.match(prompt, /重构登录验证流程/);
  assert.match(prompt, /沿用 SQLite 记录状态/);
  assert.match(prompt, /继续完成超时用例/);

  // Preview & restore on B (B has its own local edit on an unrelated file or clean tree)
  const preview = await previewWorkspaceRestore({ repoPath: repoB, snapshot: remoteSnap });
  assert.equal(preview.canApply, true);

  const restored = await applyWorkspaceRestore({
    stateStore: storeB,
    backupRoot: join(appDataB, "backups"),
    repoPath: repoB,
    snapshot: remoteSnap,
  });
  assert.equal(restored.ok, true);
  assert.equal(readFileSync(join(repoB, "app.txt"), "utf8").replace(/\r\n/g, "\n"), "line1\nline2\nunstaged-edit\n");
  assert.equal(readFileSync(join(repoB, "staged.txt"), "utf8").replace(/\r\n/g, "\n"), "base\nstaged-line\n");
  assert.equal(readFileSync(join(repoB, "notes.md"), "utf8").replace(/\r\n/g, "\n"), "# WIP Notes\n");
  assert.equal(existsSync(join(repoB, ".env")), false);
  // Zero commits created in repoB!
  const headBAfter = execFileSync("git", ["-C", repoB, "rev-parse", "HEAD"], { encoding: "utf8", windowsHide: true }).trim();
  assert.equal(headBAfter, baseSha);

  // Rollback B's workspace restore -> clean again!
  const rb = await rollbackWorkspaceRestore({ stateStore: storeB, restorePointId: restored.restorePointId });
  assert.equal(rb.ok, true);
  assert.equal(readFileSync(join(repoB, "app.txt"), "utf8").replace(/\r\n/g, "\n"), "line1\nline2\n");
  assert.equal(existsSync(join(repoB, "notes.md")), false);

  // Base commit mismatch must block unsafe restore!
  writeFileSync(join(repoB, "other.txt"), "diverged\n", "utf8");
  execFileSync("git", ["-C", repoB, "add", "."], { windowsHide: true });
  execFileSync("git", ["-C", repoB, "commit", "-m", "advance head"], { windowsHide: true });
  const mismatch = await previewWorkspaceRestore({ repoPath: repoB, snapshot: remoteSnap });
  assert.equal(mismatch.canApply, false);
  assert.ok(mismatch.blockers.some((b) => b.code === "base-commit-mismatch"));
});
