import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createAgentDeckServer, handleApi } from "./server.mjs";
import { openStateStore } from "./state-store.mjs";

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
    allowedImportRoots: [root],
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

  const payload = await handleApi(`/api/deck-profile-import?path=${encodeURIComponent(exportPath)}`, {
    allowedImportRoots: [root],
  });

  assert.equal(payload.statusCode, 200);
  assert.equal(payload.body.valid, true);
  assert.equal(payload.body.profile.profile.name, "Ada Deck");
});

test("rejects arbitrary import?path= outside allowed directories", async (t) => {
  const root = join(tmpdir(), `agent-deck-forbid-${Date.now()}`);
  const allowed = join(root, "allowed");
  mkdirSync(allowed, { recursive: true });
  const secretPath = join(root, "outside.json");
  writeFileSync(secretPath, "{}", "utf8");
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const payload = await handleApi(`/api/deck-profile-import?path=${encodeURIComponent(secretPath)}`, {
    allowedImportRoots: [allowed],
  });
  assert.equal(payload.statusCode, 403);
  assert.equal(payload.body.error, "import_path_forbidden");
});

test("enforces loopback binding, origin check, session token, stale preview rejection, and zero-write compare", async (t) => {
  const root = join(tmpdir(), `agent-deck-a1-api-${Date.now()}`);
  const homeA = join(root, "home-a");
  const homeB = join(root, "home-b");
  const appData = join(root, "appdata");
  const snapshotsRoot = join(appData, "snapshots");
  mkdirSync(join(homeA, ".codex", "skills", "clean-skill"), { recursive: true });
  mkdirSync(join(homeB, ".codex"), { recursive: true });
  writeFileSync(join(homeA, ".codex", "skills", "clean-skill", "SKILL.md"), "# Clean\r\nSafe text.\r\n", "utf8");
  writeFileSync(join(homeA, ".codex", "AGENTS.md"), "OPENAI_API_KEY=sk-1234567890abcdefghijklmnop\n", "utf8");
  const bRule = join(homeB, ".codex", "AGENTS.md");
  writeFileSync(bRule, "# B Rules\nKeep intact.\n", "utf8");

  const store = openStateStore({ dbPath: join(appData, "state.db"), environment: "company" });
  const context = {
    appDataDir: appData,
    snapshotsRoot,
    stateStore: store,
    allowedImportRoots: [snapshotsRoot],
    sessionToken: "test-secret-token-123",
    previews: new Map(),
    lastManifest: null,
  };
  const server = createAgentDeckServer({
    context,
    services: { inventoryOptions: { homeDir: homeA, platform: "win32" } },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    rmSync(root, { recursive: true, force: true });
  });

  const addr = server.address();
  assert.equal(addr.address, "127.0.0.1");
  const base = `http://127.0.0.1:${addr.port}`;

  // Reject missing token
  const noTok = await fetch(`${base}/api/device`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ environment: "home" }),
  });
  assert.equal(noTok.status, 403);

  // Reject cross-origin even with token
  const badOrigin = await fetch(`${base}/api/device`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://evil.example",
      "x-agent-deck-token": "test-secret-token-123",
    },
    body: JSON.stringify({ environment: "home" }),
  });
  assert.equal(badOrigin.status, 403);

  // Token works, inventory hides secrets
  const invRes = await fetch(`${base}/api/inventory`);
  assert.equal(invRes.status, 200);
  const inv = await invRes.json();
  assert.doesNotMatch(JSON.stringify(inv), /sk-1234567890/);
  const skill = inv.resources.find((r) => r.logicalName === "clean-skill");
  const rule = inv.resources.find((r) => r.logicalName === "codex-global-rules");
  assert.ok(skill && rule);
  assert.equal(skill.scope, "local");

  // Approve both for sharing; rule must be blocked by secret scan!
  for (const r of [skill, rule]) {
    const res = await fetch(`${base}/api/device`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-agent-deck-token": "test-secret-token-123",
      },
      body: JSON.stringify({
        action: "set-policy",
        resourceId: r.resourceId,
        scope: "shared",
        publishAllowed: true,
      }),
    });
    assert.equal(res.status, 200);
  }

  const previewRes = await fetch(`${base}/api/snapshots/preview`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agent-deck-token": "test-secret-token-123",
    },
    body: "{}",
  });
  const preview = await previewRes.json();
  assert.equal(preview.shareable.length, 1);
  assert.equal(preview.blocked.length, 1);
  assert.doesNotMatch(JSON.stringify(preview), /sk-1234567890/);

  // Export succeeds
  const exportRes = await fetch(`${base}/api/snapshots/export`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agent-deck-token": "test-secret-token-123",
    },
    body: JSON.stringify({ previewId: preview.previewId, snapshotName: "snap-a1" }),
  });
  assert.equal(exportRes.status, 200);
  const exported = await exportRes.json();
  assert.equal(exported.resourceCount, 1);

  // Stale preview detection
  const preview2 = await (
    await fetch(`${base}/api/snapshots/preview`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-agent-deck-token": "test-secret-token-123",
      },
      body: "{}",
    })
  ).json();
  await fetch(`${base}/api/device`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agent-deck-token": "test-secret-token-123",
    },
    body: JSON.stringify({
      action: "set-policy",
      resourceId: skill.resourceId,
      scope: "local",
      publishAllowed: false,
      denyOverride: true,
    }),
  });
  const staleRes = await fetch(`${base}/api/snapshots/export`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agent-deck-token": "test-secret-token-123",
    },
    body: JSON.stringify({ previewId: preview2.previewId, snapshotName: "snap-stale" }),
  });
  assert.equal(staleRes.status, 409);

  // Compare on machine B after deleting source homeA
  rmSync(homeA, { recursive: true, force: true });
  const cmpRes = await handleApi("/api/snapshots/compare", {
    context,
    method: "POST",
    headers: { "x-agent-deck-token": "test-secret-token-123" },
    body: { snapshotName: "snap-a1" },
    inventoryOptions: { homeDir: homeB, platform: "darwin" },
  });
  assert.equal(cmpRes.statusCode, 200);
  assert.equal(cmpRes.body.valid, true);
  assert.equal(cmpRes.body.groups.added.length, 1);
  assert.equal(cmpRes.body.groups.added[0].logicalName, "clean-skill");
  assert.equal(readFileSync(bRule, "utf8"), "# B Rules\nKeep intact.\n");
});
