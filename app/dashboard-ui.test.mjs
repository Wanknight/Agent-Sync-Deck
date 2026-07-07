import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const appRoot = dirname(fileURLToPath(import.meta.url));

function readAppFile(fileName) {
  return readFileSync(join(appRoot, fileName), "utf8");
}

test("dashboard shell exposes the P0 declarative restore information architecture", () => {
  const html = readAppFile("index.html");

  assert.match(html, /全局仪表盘/);
  assert.match(html, /环境部署/);
  assert.match(html, /甲板声明/);
  assert.match(html, /恢复计划/);
  assert.match(html, /健康与续接/);
  assert.match(html, /deck-profile-grid/);
  assert.match(html, /restore-plan-board/);
  assert.match(html, /continuity-list/);
});

test("frontend source text is readable UTF-8 and names the product principles", () => {
  const source = ["index.html", "app.js", "styles.css"].map(readAppFile).join("\n");

  assert.doesNotMatch(source, /鎬|鐜|璐|閮|妫|绛|鍋|澶|涓|寰/);
  assert.match(source, /第一性原理/);
  assert.match(source, /贝叶斯/);
  assert.match(source, /奥卡姆剃刀/);
});

test("dashboard script renders readiness, deck profile, restore plan, and continuity data", async () => {
  const nodes = new Map();
  const buttons = [
    createNode({ dataset: { view: "overview" }, id: "nav-overview" }),
    createNode({ dataset: { targetView: "restore" }, id: "target-restore" }),
    createNode({ dataset: { refreshReadiness: "" }, id: "refresh", textContent: "刷新" }),
    createNode({ dataset: { runDeployment: "" }, id: "run-deployment" }),
  ];
  const views = [
    createNode({ id: "overview" }),
    createNode({ id: "environment" }),
    createNode({ id: "profile" }),
    createNode({ id: "restore" }),
    createNode({ id: "health" }),
  ];

  function byId(selector) {
    const id = selector.replace("#", "");
    if (!nodes.has(id)) nodes.set(id, createNode({ id }));
    return nodes.get(id);
  }

  const document = {
    querySelector(selector) {
      if (selector.startsWith("#")) return byId(selector);
      if (selector === "[data-run-deployment]") return buttons.find((button) => "runDeployment" in button.dataset);
      return createNode();
    },
    querySelectorAll(selector) {
      if (selector === ".nav-item") return buttons.filter((button) => "view" in button.dataset);
      if (selector === ".view") return views;
      if (selector === "[data-refresh-readiness]") return buttons.filter((button) => "refreshReadiness" in button.dataset);
      if (selector === "[data-target-view]") return buttons.filter((button) => "targetView" in button.dataset);
      return [];
    },
  };
  const context = {
    document,
    window: { setInterval() {} },
    fetch: async (url) => ({
      ok: true,
      json: async () => responseFor(url),
    }),
  };

  vm.createContext(context);
  vm.runInContext(readAppFile("app.js"), context);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(byId("#readiness-score").textContent, "50%");
  assert.match(byId("#deck-profile-grid").innerHTML, /Ada Deck/);
  assert.match(byId("#restore-plan-board").innerHTML, /Writer/);
  assert.match(byId("#continuity-list").innerHTML, /Continue Agent-Deck/);
  assert.match(byId("#safety-boundary-list").innerHTML, /login state/);
});

function responseFor(url) {
  if (url.includes("deployment-plan")) return sampleDeploymentPlan;
  if (url.includes("deck-profile")) return sampleDeckProfile;
  if (url.includes("restore-plan")) return sampleRestorePlan;
  if (url.includes("continuity")) return sampleContinuity;
  return sampleReadiness;
}

function createNode({ id = "", dataset = {}, textContent = "" } = {}) {
  return {
    id,
    dataset,
    textContent,
    innerHTML: "",
    disabled: false,
    style: {},
    className: "",
    classList: { contains() { return false; }, toggle() {} },
    addEventListener() {},
  };
}

const sampleReadiness = {
  generatedAt: "2026-06-30T00:00:00.000Z",
  platform: { os: "win32", arch: "x64", supportedTargets: ["windows", "macos"] },
  accounts: [
    { id: "claude_account", label: "Claude Code account", status: "ok", path: "C:\\Users\\Ada\\.claude\\settings.json" },
    { id: "codex_account", label: "Codex account", status: "missing", suggestion: "Open Codex Desktop and sign in again if needed." },
  ],
  summary: { total: 4, ok: 2, missing: 2, warning: 0, manual: 0, unknown: 0, requiredMissing: 1 },
  checks: [
    { id: "git", label: "Git", kind: "command", required: true, status: "ok", version: "git 2.48.1", path: "C:\\Git\\git.exe" },
    { id: "pipx", label: "pipx", kind: "command", required: false, status: "missing", suggestion: "Install pipx." },
  ],
};

const sampleDeploymentPlan = {
  generatedAt: "2026-06-30T00:00:00.000Z",
  mode: "new-machine-deploy",
  platform: { os: "win32", arch: "x64", packageManager: { id: "winget", label: "Windows Package Manager" } },
  summary: { total: 4, installed: 2, missing: 1, repairable: 0, manual: 1, failed: 0, blocked: 0 },
  steps: [
    { id: "git", label: "Git", category: "tool", status: "installed", detail: "Detected.", fallbackCommands: [], warnings: [], blockedBy: [], networkNotes: [], manualSteps: [], source: {} },
    { id: "node", label: "Node.js", category: "tool", status: "installed", detail: "Detected.", fallbackCommands: [], warnings: [], blockedBy: [], networkNotes: [], manualSteps: [], source: {} },
    { id: "pipx", label: "pipx", category: "tool", status: "missing", detail: "Install pipx.", fallbackCommands: [], warnings: [], blockedBy: [], networkNotes: [], manualSteps: [], source: {} },
    { id: "codex_account", label: "Codex account", category: "account", status: "manual", detail: "Official login required.", fallbackCommands: [], warnings: [], blockedBy: [], networkNotes: [], manualSteps: ["Sign in."], source: {} },
  ],
};

const sampleDeckProfile = {
  schema_version: "0.1",
  profile: { id: "default", name: "Ada Deck", source_machine: "desktop-win", updated_at: "2026-06-30T00:00:00.000Z" },
  resources: {
    skills: [{ id: "writer", name: "Writer", targets: ["codex"], install: { destination: "~/.codex/skills/writer" }, source: { type: "local", path: "resources/skills/writer" } }],
    plugins: [],
    commands: [],
    prompts: [],
    rules: [],
    memories: [],
    mcp_servers: [],
  },
  handoffs: [{ id: "restore", project: "Agent-Deck", source_machine: "desktop-win", next_action: "continue restore profile work" }],
  ignored: [{ id: "codex_auth", path_hint: "login-state-file", reason: "login state is machine-bound and must be recreated on the new device" }],
};

const sampleRestorePlan = {
  mode: "declarative-restore",
  summary: { total: 2, added: 1, changed: 0, conflict: 0, skipped: 1, manual: 0, blocked: 0 },
  validation: { valid: true, errors: [], warnings: [] },
  steps: [
    { id: "skill:codex:writer", label: "Writer", category: "skills", target: "codex", status: "added", action: "copy", risk: "safe", detail: "Restore declared resource.", destination: "~/.codex/skills/writer" },
    { id: "ignored:codex_auth", label: "codex_auth", category: "ignored", target: "safety", status: "skipped", action: "exclude", risk: "excluded-sensitive-or-stateful-data", detail: "login state is machine-bound and must be recreated on the new device" },
  ],
};

const sampleContinuity = {
  generatedAt: "2026-06-30T00:00:00.000Z",
  items: [
    {
      id: "restore",
      project: "Agent-Deck",
      prompt: "Continue Agent-Deck.\nSource machine: desktop-win.\nNext action: continue restore profile work.",
    },
  ],
};
