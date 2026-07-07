import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createContinuityPrompt,
  createDeckProfileExport,
  createRestorePlan,
  importDeckProfile,
  scanDeckProfile,
  validateDeckProfile,
} from "./deck-profile.mjs";

const files = new Map([
  ["C:\\Users\\Ada\\.codex\\config.toml", "model = \"gpt-5\"\n"],
  ["C:\\Users\\Ada\\.codex\\auth.json", "{\"token\":\"secret\"}"],
  ["C:\\Users\\Ada\\.codex\\cache\\state.db", "binary"],
  ["C:\\Users\\Ada\\.codex\\skills\\writer\\SKILL.md", "# Writer\n"],
  ["C:\\Users\\Ada\\.claude\\settings.json", "{\"theme\":\"dark\"}"],
  ["C:\\Users\\Ada\\.claude\\rules\\CLAUDE.md", "# Rules\n"],
  ["F:\\work\\AI\\workspace\\Agent-Deck\\.agent-deck\\handoffs\\restore.md", "# Restore\nNext: wire profile API."],
]);

const runtime = {
  platform: "win32",
  homeDir: "C:\\Users\\Ada",
  machineName: "desktop-win",
  now: () => "2026-06-30T00:00:00.000Z",
  exists: (path) => files.has(path),
  readFile: (path) => files.get(path),
  listFiles: (path) =>
    [...files.keys()].filter((candidate) => candidate.toLowerCase().startsWith(path.toLowerCase())),
  workspaces: [
    {
      name: "Agent-Deck",
      path: "F:\\work\\AI\\workspace\\Agent-Deck",
    },
  ],
};

test("scans a deck profile without exporting auth, cache, logs, databases, or raw sessions", () => {
  const profile = scanDeckProfile(runtime);

  assert.equal(profile.profile.name, "Agent-Deck default");
  assert.equal(profile.profile.source_machine, "desktop-win");
  assert.equal(profile.resources.skills.length, 1);
  assert.equal(profile.resources.rules.length, 1);
  assert.equal(profile.handoffs.length, 1);
  assert.deepEqual(
    profile.ignored.map((item) => item.reason),
    [
      "login state is machine-bound and must be recreated on the new device",
      "cache data is excluded from the P0 restore package",
    ],
  );

  const serialized = JSON.stringify(profile);
  assert.doesNotMatch(serialized, /secret/);
  assert.doesNotMatch(serialized, /auth\.json/);
  assert.doesNotMatch(serialized, /state\.db/);
});

test("validates missing fields and risky MCP declarations", () => {
  const profile = scanDeckProfile(runtime);
  profile.profile.name = "";
  profile.resources.mcp_servers.push({
    id: "memory",
    name: "Memory MCP",
    command: "node",
    args: ["server.js"],
    env: { API_KEY: "${MEMORY_API_KEY}" },
    targets: ["codex"],
    state: { restore: "manual", reason: "external auth required" },
  });
  profile.resources.prompts.push({
    id: "bad-prompt",
    name: "Bad Prompt",
    source: { type: "local", path: "C:\\Users\\Ada\\prompt.md" },
    targets: ["codex"],
    install: { mode: "copy", destination: "~/.codex/prompts/bad.md" },
  });

  const report = validateDeckProfile(profile);

  assert.equal(report.valid, false);
  assert.match(report.errors.join(" "), /profile.name/);
  assert.match(report.warnings.join(" "), /MCP env/);
  assert.match(report.warnings.join(" "), /absolute path/);
});

test("creates a restore plan with added, conflict, manual, blocked, and skipped actions", () => {
  const profile = scanDeckProfile(runtime);
  profile.resources.plugins.push({
    id: "github",
    name: "GitHub Plugin",
    source: { type: "git", url: "https://github.com/example/plugin", rev: "main" },
    targets: ["codex"],
    install: { mode: "git", destination: "~/.codex/plugins/github" },
  });
  profile.resources.mcp_servers.push({
    id: "memory",
    name: "Memory MCP",
    command: "node",
    args: ["server.js"],
    env: { API_KEY: "${MEMORY_API_KEY}" },
    targets: ["codex"],
    state: { restore: "manual", reason: "external auth required" },
  });

  const plan = createRestorePlan(profile, {
    platform: { os: "win32", arch: "x64" },
    checks: [
      { id: "git", kind: "command", status: "ok", required: true },
      { id: "node", kind: "command", status: "missing", required: true },
    ],
    accounts: [{ id: "codex_account", status: "missing" }],
  }, {
    exists: (path) => path.endsWith("CLAUDE.md"),
    readFile: () => "# Local Rules\n",
  });

  assert.equal(plan.mode, "declarative-restore");
  assert.equal(plan.steps.find((step) => step.id === "skill:codex:writer").status, "added");
  assert.equal(plan.steps.find((step) => step.id === "rule:claude-code:global-claude-rules").status, "conflict");
  assert.equal(plan.steps.find((step) => step.id === "mcp:memory").status, "manual");
  assert.equal(plan.steps.find((step) => step.id === "plugin:github").status, "blocked");
  assert.equal(plan.steps.find((step) => step.id === "ignored:codex_auth").status, "skipped");
  assert.equal(plan.summary.added, 2);
  assert.equal(plan.summary.conflict, 1);
  assert.equal(plan.summary.manual, 1);
  assert.equal(plan.summary.blocked, 1);
  assert.equal(plan.summary.skipped, 2);
});

test("creates a continuation prompt without relying on raw session files", () => {
  const handoff = scanDeckProfile(runtime).handoffs[0];
  const prompt = createContinuityPrompt(handoff, {
    currentWorkspace: "E:\\work\\Agent-Deck",
  });

  assert.match(prompt, /Continue Agent-Deck/);
  assert.match(prompt, /Source machine: desktop-win/);
  assert.match(prompt, /Mapped workspace: E:\\work\\Agent-Deck/);
  assert.doesNotMatch(prompt, /session/i);
});

test("default filesystem scanner walks nested skill files without leaking ignored content", () => {
  const root = mkdtempSync(join(tmpdir(), "agent-deck-profile-"));
  mkdirSync(join(root, ".codex", "skills", "writer"), { recursive: true });
  mkdirSync(join(root, ".codex", "cache"), { recursive: true });
  writeFileSync(join(root, ".codex", "skills", "writer", "SKILL.md"), "# Writer\n");
  writeFileSync(join(root, ".codex", "auth.json"), "{\"token\":\"secret\"}");
  writeFileSync(join(root, ".codex", "cache", "state.db"), "binary");

  const profile = scanDeckProfile({
    platform: "win32",
    homeDir: root,
    machineName: "tmp-machine",
    now: () => "2026-06-30T00:00:00.000Z",
  });

  assert.equal(profile.resources.skills[0].id, "writer");
  assert.equal(profile.ignored.length, 2);
  assert.doesNotMatch(JSON.stringify(profile), /secret/);
});

test("restore plan tolerates directory-backed local resources during preview", () => {
  const profile = scanDeckProfile(runtime);
  profile.resources.skills[0].source.path = "C:/Users/Ada/.codex/skills/writer";

  const plan = createRestorePlan(profile, { platform: { os: "win32", arch: "x64" }, checks: [], accounts: [] }, {
    exists: (path) => path === "C:/Users/Ada/.codex/skills/writer",
    readFile: () => {
      throw Object.assign(new Error("EISDIR"), { code: "EISDIR" });
    },
  });

  assert.equal(plan.steps.find((step) => step.id === "skill:codex:writer").status, "added");
});

test("exports a deck profile package with provenance and no sensitive content", () => {
  const profile = scanDeckProfile(runtime);
  const exported = createDeckProfileExport(profile, {
    transport: "git",
    exportedAt: "2026-07-08T00:00:00.000Z",
    profileLocation: "git@example.com:ada/agent-deck-profile.git",
  });

  assert.equal(exported.schema_version, "0.1");
  assert.equal(exported.kind, "agent-deck-profile-export");
  assert.equal(exported.export.transport, "git");
  assert.equal(exported.export.source_machine, "desktop-win");
  assert.equal(exported.export.profile_location, "git@example.com:ada/agent-deck-profile.git");
  assert.equal(exported.profile.profile.name, "Agent-Deck default");
  assert.deepEqual(
    exported.profile.ignored.map((item) => item.id),
    ["codex_auth", "codex_cache"],
  );
  assert.doesNotMatch(JSON.stringify(exported), /secret|auth\.json|state\.db/i);
});

test("imports a deck profile package after schema and provenance validation", () => {
  const exported = createDeckProfileExport(scanDeckProfile(runtime), {
    transport: "local-folder",
    exportedAt: "2026-07-08T00:00:00.000Z",
    profileLocation: "F:/profiles/agent-deck",
  });

  const imported = importDeckProfile(exported, {
    importedAt: "2026-07-08T01:00:00.000Z",
    destinationMachine: "laptop-mac",
  });

  assert.equal(imported.valid, true);
  assert.deepEqual(imported.errors, []);
  assert.equal(imported.profile.profile.source_machine, "desktop-win");
  assert.equal(imported.import.imported_at, "2026-07-08T01:00:00.000Z");
  assert.equal(imported.import.destination_machine, "laptop-mac");
  assert.equal(imported.import.provenance.transport, "local-folder");
  assert.equal(imported.import.provenance.profile_location, "F:/profiles/agent-deck");
});

test("rejects incompatible deck profile export versions before restore planning", () => {
  const exported = createDeckProfileExport(scanDeckProfile(runtime));
  exported.schema_version = "9.9";

  const imported = importDeckProfile(exported);

  assert.equal(imported.valid, false);
  assert.match(imported.errors.join(" "), /Unsupported Deck profile export schema/);
});
