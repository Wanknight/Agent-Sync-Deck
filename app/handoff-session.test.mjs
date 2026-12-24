import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadProjectHandoff, parseHandoffMarkdown } from "./handoff-parser.mjs";
import { extractLatestSessionDraft } from "./session-digest.mjs";
import { autoSummarizeProject } from "./continuity.mjs";
import { execFileSync } from "node:child_process";

function makeTempDir(prefix) {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

test("parses structured handoff markdown files cleanly", (t) => {
  const repo = makeTempDir("handoff-repo");
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(join(repo, ".agent-deck", "handoffs"), { recursive: true });
  writeFileSync(
    join(repo, ".agent-deck", "handoffs", "2026-12-25.md"),
    [
      "# 重构支付回调校验",
      "Goal: 统一签名校验并补充重放攻击防护",
      "Progress: 已完成验签函数，正在写单元测试",
      "## 关键决策",
      "- 使用 HMAC-SHA256 恒定时间比对",
      "## 阻塞",
      "- 测试沙箱回调地址待确认",
      "Next: 补齐重放窗口用例后跑回归",
    ].join("\n"),
    "utf8",
  );

  const loaded = loadProjectHandoff(repo);
  assert.ok(loaded);
  assert.equal(loaded.title, "重构支付回调校验");
  assert.match(loaded.goal, /统一签名校验/);
  assert.match(loaded.progress, /已完成验签函数/);
  assert.equal(loaded.decisions.length, 1);
  assert.equal(loaded.blockers.length, 1);
  assert.match(loaded.nextAction, /补齐重放窗口用例/);

  const inline = parseHandoffMarkdown("目标：做完登录\n下一步：补单测", "HANDOFF.md");
  assert.equal(inline.goal, "做完登录");
  assert.equal(inline.nextAction, "补单测");
});

test("extracts and redacts local Codex and Claude session drafts strictly for matching repo path", (t) => {
  const root = makeTempDir("session-digest");
  const fakeHome = join(root, "home");
  const repo = join(root, "work", "my-app");
  mkdirSync(repo, { recursive: true });
  mkdirSync(join(fakeHome, ".codex", "sessions", "2026"), { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const codexSession = [
    JSON.stringify({ type: "session_meta", payload: { cwd: repo } }),
    JSON.stringify({ type: "response_item", payload: { role: "user", content: [{ type: "input_text", text: "帮我重构登录流程，密钥是 sk-1234567890abcdefghijklmnop" }] } }),
    JSON.stringify({ type: "response_item", payload: { role: "assistant", content: [{ type: "output_text", text: "已完成 token 刷新函数，下一步需要补充超时测试用例。" }] } }),
  ].join("\n");
  writeFileSync(join(fakeHome, ".codex", "sessions", "2026", "rollout-1.jsonl"), codexSession, "utf8");

  const draft = extractLatestSessionDraft(repo, { homeDir: fakeHome });
  assert.ok(draft);
  assert.equal(draft.source, "codex-session");
  assert.match(draft.goalDraft, /重构登录流程/);
  assert.match(draft.goalDraft, /\[已脱敏\]/);
  assert.doesNotMatch(draft.goalDraft, /sk-1234567890/);
  assert.match(draft.progressDraft, /token 刷新函数/);
  assert.equal(draft.redactedCount, 1);

  // Unrelated repo must NOT match!
  assert.equal(extractLatestSessionDraft(join(root, "other-repo"), { homeDir: fakeHome }), null);
});

test("extracts and redacts local Antigravity transcript.jsonl strictly matching workspace path", (t) => {
  const root = makeTempDir("anti-digest");
  const fakeHome = join(root, "home");
  const repo = join(root, "work", "anti-app");
  const logsDir = join(fakeHome, ".gemini", "antigravity", "brain", "conv-1", ".system_generated", "logs");
  mkdirSync(repo, { recursive: true });
  mkdirSync(logsDir, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const transcript = [
    JSON.stringify({
      type: "USER_INPUT",
      source: "USER_EXPLICIT",
      content: `Active Workspaces:\n- ${repo}\n帮我补齐同步回滚，token=ghp_123456789012345678901234567890123456`,
    }),
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      source: "MODEL",
      content: "已完成回滚函数和单测，下一步接入界面按钮。",
      thinking: "private reasoning should be ignored",
    }),
  ].join("\n");
  writeFileSync(join(logsDir, "transcript.jsonl"), transcript, "utf8");

  const draft = extractLatestSessionDraft(repo, { homeDir: fakeHome });
  assert.ok(draft);
  assert.equal(draft.source, "antigravity-session");
  assert.match(draft.goalDraft, /补齐同步回滚/);
  assert.match(draft.goalDraft, /\[已脱敏\]/);
  assert.doesNotMatch(draft.goalDraft, /ghp_1234567890/);
  assert.match(draft.progressDraft, /回滚函数和单测/);
  assert.doesNotMatch(draft.progressDraft, /private reasoning/);
  assert.equal(draft.redactedCount, 1);

  assert.equal(extractLatestSessionDraft(join(root, "work", "different-app"), { homeDir: fakeHome }), null);
});

test("autoSummarizeProject prioritizes handoff and session draft even with zero git commits", async (t) => {
  const root = makeTempDir("autosum-src");
  const fakeHome = join(root, "home");
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  mkdirSync(join(fakeHome, ".codex", "sessions"), { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  execFileSync("git", ["init", "-b", "main", repo], { windowsHide: true });
  execFileSync("git", ["-C", repo, "config", "user.name", "T"], { windowsHide: true });
  execFileSync("git", ["-C", repo, "config", "user.email", "t@l"], { windowsHide: true });
  writeFileSync(join(repo, "index.js"), "console.log(1);\n", "utf8");
  execFileSync("git", ["-C", repo, "add", "."], { windowsHide: true });
  execFileSync("git", ["-C", repo, "commit", "-m", "init"], { windowsHide: true });

  // No new git commit! Only an uncommitted file + recent Codex session!
  writeFileSync(join(repo, "wip.js"), "// half done\n", "utf8");
  const codexSession = [
    JSON.stringify({ type: "session_meta", payload: { cwd: repo } }),
    JSON.stringify({ type: "response_item", payload: { role: "user", content: [{ type: "input_text", text: "实现离线缓存队列" }] } }),
    JSON.stringify({ type: "response_item", payload: { role: "assistant", content: [{ type: "output_text", text: "已完成队列结构，待补重试退避逻辑" }] } }),
  ].join("\n");
  writeFileSync(join(fakeHome, ".codex", "sessions", "rollout-a.jsonl"), codexSession, "utf8");

  const withSession = await autoSummarizeProject(repo, { includeSessionDraft: true, homeDir: fakeHome });
  assert.equal(withSession.summarySource, "session+git");
  assert.match(withSession.goal, /实现离线缓存队列/);
  assert.match(withSession.progress, /待补重试退避逻辑/);

  // Adding explicit HANDOFF.md takes highest precedence
  writeFileSync(join(repo, "HANDOFF.md"), "# 离线队列交付\nGoal: 完成离线队列\nProgress: 只差单测\nNext: 跑 npm test\n", "utf8");
  const withHandoff = await autoSummarizeProject(repo, { includeSessionDraft: true, homeDir: fakeHome });
  assert.equal(withHandoff.summarySource, "handoff");
  assert.equal(withHandoff.title, "离线队列交付");
  assert.equal(withHandoff.nextAction, "跑 npm test");
});
