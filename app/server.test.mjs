import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { handleApi } from "./server.mjs";

test("serves deployment plan from readiness data", async () => {
  const payload = await handleApi("/api/deployment-plan", {
    getReadiness: async () => ({
      platform: { os: "win32", arch: "x64" },
      checks: [
        { id: "git", status: "ok", required: true },
        { id: "node", status: "missing", required: true },
      ],
      accounts: [{ id: "claude_account", status: "missing" }],
    }),
  });

  assert.equal(payload.statusCode, 200);
  assert.equal(payload.body.mode, "new-machine-deploy");
  assert.equal(payload.body.steps.find((step) => step.id === "node").command, "winget install --id OpenJS.NodeJS.LTS -e");
  assert.equal(payload.body.steps.find((step) => step.id === "claude_account").status, "manual");
});

test("serves deck profile, declarative restore plan, and continuity prompts", async () => {
  const profile = {
    schema_version: "0.1",
    profile: { id: "default", name: "Ada Deck", source_machine: "desktop-win" },
    resources: {
      skills: [
        {
          id: "writer",
          name: "Writer",
          source: { type: "local", path: "resources/skills/writer/SKILL.md" },
          targets: ["codex"],
          install: { mode: "copy", destination: "~/.codex/skills/writer" },
        },
      ],
      plugins: [],
      commands: [],
      prompts: [],
      rules: [],
      memories: [],
      mcp_servers: [],
    },
    handoffs: [
      {
        id: "restore",
        project: "Agent-Deck",
        source_machine: "desktop-win",
        source_workspace: "F:/work/AI/workspace/Agent-Deck",
        path: "handoffs/restore.md",
        status: "in_progress",
        next_action: "continue restore profile work",
      },
    ],
    ignored: [],
  };

  const services = {
    scanDeckProfile: () => profile,
    getReadiness: async () => ({
      platform: { os: "win32", arch: "x64" },
      checks: [{ id: "git", kind: "command", status: "ok", required: true }],
      accounts: [],
    }),
  };

  const deckPayload = await handleApi("/api/deck-profile", services);
  const restorePayload = await handleApi("/api/restore-plan", services);
  const continuityPayload = await handleApi("/api/continuity", services);
  const exportPayload = await handleApi("/api/deck-profile-export", services);
  const importPayload = await handleApi("/api/deck-profile-import", {
    ...services,
    readImportedDeckProfile: () => exportPayload.body,
  });

  assert.equal(deckPayload.statusCode, 200);
  assert.equal(deckPayload.body.profile.name, "Ada Deck");
  assert.equal(restorePayload.statusCode, 200);
  assert.equal(restorePayload.body.mode, "declarative-restore");
  assert.equal(restorePayload.body.steps.find((step) => step.id === "skill:codex:writer").status, "added");
  assert.equal(continuityPayload.statusCode, 200);
  assert.match(continuityPayload.body.items[0].prompt, /Continue Agent-Deck/);
  assert.doesNotMatch(continuityPayload.body.items[0].prompt, /session/i);
  assert.equal(exportPayload.statusCode, 200);
  assert.equal(exportPayload.body.kind, "agent-deck-profile-export");
  assert.equal(exportPayload.body.export.source_machine, "desktop-win");
  assert.equal(importPayload.statusCode, 200);
  assert.equal(importPayload.body.valid, true);
  assert.equal(importPayload.body.profile.profile.name, "Ada Deck");
  assert.equal(importPayload.body.import.provenance.source_machine, "desktop-win");
});

test("imports a deck profile export from an explicit local path before restore planning", async () => {
  const root = join(tmpdir(), `agent-deck-import-${Date.now()}`);
  mkdirSync(root, { recursive: true });
  const exportPath = join(root, "deck-profile-export.json");
  const profileExport = {
    schema_version: "0.1",
    kind: "agent-deck-profile-export",
    export: {
      exported_at: "2026-07-08T00:00:00.000Z",
      transport: "local-folder",
      profile_location: exportPath,
      source_machine: "desktop-win",
      profile_id: "default",
      profile_name: "Ada Deck",
    },
    profile: {
      schema_version: "0.1",
      profile: { id: "default", name: "Ada Deck", source_machine: "desktop-win" },
      resources: {
        skills: [],
        plugins: [],
        commands: [],
        prompts: [],
        rules: [],
        memories: [],
        mcp_servers: [],
      },
      handoffs: [],
      ignored: [{ id: "codex_auth", reason: "login state is excluded" }],
    },
  };
  writeFileSync(exportPath, JSON.stringify(profileExport), "utf8");

  const payload = await handleApi(`/api/deck-profile-import?path=${encodeURIComponent(exportPath)}`, {
    importNow: () => "2026-07-08T01:00:00.000Z",
    destinationMachine: () => "laptop-mac",
  });

  assert.equal(payload.statusCode, 200);
  assert.equal(payload.body.valid, true);
  assert.equal(payload.body.profile.profile.name, "Ada Deck");
  assert.equal(payload.body.import.imported_at, "2026-07-08T01:00:00.000Z");
  assert.equal(payload.body.import.destination_machine, "laptop-mac");
  assert.equal(payload.body.import.provenance.profile_location, exportPath);
  assert.equal(payload.body.profile.ignored[0].id, "codex_auth");
});

test("imports a UTF-8 BOM deck profile export written by Windows tools", async () => {
  const root = join(tmpdir(), `agent-deck-import-bom-${Date.now()}`);
  mkdirSync(root, { recursive: true });
  const exportPath = join(root, "deck-profile-export.json");
  const profileExport = {
    schema_version: "0.1",
    kind: "agent-deck-profile-export",
    export: {
      exported_at: "2026-07-08T00:00:00.000Z",
      transport: "local-folder",
      profile_location: exportPath,
      source_machine: "desktop-win",
      profile_id: "default",
      profile_name: "Ada Deck",
    },
    profile: {
      schema_version: "0.1",
      profile: { id: "default", name: "Ada Deck", source_machine: "desktop-win" },
      resources: {
        skills: [],
        plugins: [],
        commands: [],
        prompts: [],
        rules: [],
        memories: [],
        mcp_servers: [],
      },
      handoffs: [],
      ignored: [],
    },
  };
  writeFileSync(exportPath, `\uFEFF${JSON.stringify(profileExport)}`, "utf8");

  const payload = await handleApi(`/api/deck-profile-import?path=${encodeURIComponent(exportPath)}`);

  assert.equal(payload.statusCode, 200);
  assert.equal(payload.body.valid, true);
  assert.equal(payload.body.profile.profile.name, "Ada Deck");
});
