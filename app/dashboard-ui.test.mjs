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

test("dashboard shell opens directly on Sync Center without legacy P0 philosophical jargon", () => {
  const html = readAppFile("index.html");

  assert.match(html, /项目续接/);
  assert.match(html, /同步中心/);
  assert.match(html, /资源与快照/);
  assert.match(html, /备份与还原/);
  assert.match(html, /环境检测/);
  assert.match(html, /btn-cont-save/);
  assert.match(html, /btn-sync-check/);
  assert.match(html, /btn-sync-publish/);
  assert.match(html, /btn-sync-apply/);
  assert.match(html, /sync-restore-points/);
  assert.match(html, /inventory-list/);

  assert.doesNotMatch(html, /第一性原理/);
  assert.doesNotMatch(html, /贝叶斯/);
  assert.doesNotMatch(html, /奥卡姆剃刀/);
  assert.doesNotMatch(html, /P0 推理约束/);
  assert.doesNotMatch(html, /P0 不做云同步/);
});

test("frontend source text is clean UTF-8 without garbled characters", () => {
  const source = ["index.html", "app.js", "styles.css"].map(readAppFile).join("\n");
  assert.doesNotMatch(source, /鎬|鐜|璐|閮|妫|绛|鍋|澶|涓|寰/);
});

test("dashboard script renders sync center, inventory, safety boundary, and continuity data", async () => {
  const nodes = new Map();
  const navButtons = ["continuity", "sync", "profile", "backups", "environment"].map((v) =>
    createNode({ dataset: { view: v }, id: `nav-${v}` }),
  );
  const views = ["continuity", "sync", "profile", "backups", "environment"].map((v) =>
    createNode({ id: v }),
  );

  function byId(selector) {
    const id = selector.replace("#", "");
    if (!nodes.has(id)) nodes.set(id, createNode({ id }));
    return nodes.get(id);
  }

  const document = {
    activeElement: null,
    querySelector(selector) {
      if (selector.startsWith("#")) return byId(selector);
      return null;
    },
    querySelectorAll(selector) {
      if (selector === ".nav-item") return navButtons;
      if (selector === ".view") return views;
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

  assert.equal(byId("#view-title").textContent, "项目续接");
  assert.match(byId("#sync-status-meta").textContent, /demo\.git/);
  assert.match(byId("#inventory-list").innerHTML, /review-skill/);
  assert.match(byId("#continuity-list").innerHTML, /Continue Agent-Deck/);
  assert.match(byId("#safety-boundary-list").innerHTML, /auth\.json/);
});

function responseFor(url) {
  if (url.includes("/api/sync/status")) return sampleSyncStatus;
  if (url.includes("/api/inventory")) return sampleInventory;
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
    value: "",
    disabled: false,
    style: {},
    className: "",
    classList: { contains() { return false; }, toggle() {} },
    addEventListener() {},
  };
}

const sampleSyncStatus = {
  readOnly: false,
  syncPaused: false,
  binding: { bindingId: "bind-1", destination: "https://example.com/demo.git", branch: "main", status: "active" },
  lastCheckedAt: null,
  recoveryReport: [],
  restorePoints: [],
  recentOperations: [],
};

const sampleInventory = {
  device: { deviceId: "dev-1", environment: "company" },
  completeness: "complete",
  snapshotsAvailable: [],
  summary: { total: 1, shareable: 0, localOnly: 1, blocked: 0, needsDecision: 0, excluded: 0 },
  resources: [
    {
      resourceId: "skill-1",
      kind: "skill",
      logicalName: "review-skill",
      scope: "local",
      bindings: ["codex"],
      shareable: false,
      projectionStatus: "local-only",
      excludedReasons: ["默认仅本机"],
      fileCount: 1,
    },
  ],
};

const sampleReadiness = {
  generatedAt: "2026-06-30T00:00:00.000Z",
  platform: { os: "win32", arch: "x64", supportedTargets: ["windows", "macos"] },
  accounts: [{ id: "claude_account", label: "Claude Code account", status: "ok" }],
  summary: { total: 2, ok: 2, missing: 0, warning: 0, manual: 0, unknown: 0, requiredMissing: 0 },
  checks: [{ id: "git", label: "Git", kind: "command", required: true, status: "ok", version: "git 2.48.1" }],
};

const sampleDeploymentPlan = {
  generatedAt: "2026-06-30T00:00:00.000Z",
  summary: { total: 1, installed: 1, missing: 0, repairable: 0, manual: 0, failed: 0, blocked: 0 },
  steps: [{ id: "git", label: "Git", category: "tool", status: "installed", detail: "Detected." }],
};

const sampleDeckProfile = {
  schema_version: "0.1",
  profile: { id: "default", name: "Ada Deck", source_machine: "desktop-win" },
  resources: { skills: [], plugins: [], commands: [], prompts: [], rules: [], memories: [], mcp_servers: [] },
  handoffs: [],
  ignored: [{ id: "codex_auth", reason: "login state is excluded" }],
};

const sampleRestorePlan = {
  summary: { total: 0, added: 0, changed: 0, conflict: 0, skipped: 0, manual: 0, blocked: 0 },
  validation: { valid: true, errors: [], warnings: [] },
  steps: [],
};

const sampleContinuity = {
  items: [{ id: "restore", project: "Agent-Deck", prompt: "Continue Agent-Deck." }],
};
