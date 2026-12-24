import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  CURRENT_SCHEMA_VERSION,
  openStateStore,
  resolveDefaultAppDataDir,
} from "./state-store.mjs";

function makeTempDir(prefix) {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

test("resolves default app data dir outside common scan roots", () => {
  const winDir = resolveDefaultAppDataDir({ platform: "win32", homeDir: "C:\\Users\\Ada", env: { LOCALAPPDATA: "C:\\Users\\Ada\\AppData\\Local" } });
  const macDir = resolveDefaultAppDataDir({ platform: "darwin", homeDir: "/Users/ada", env: {} });
  const linuxDir = resolveDefaultAppDataDir({ platform: "linux", homeDir: "/home/ada", env: {} });

  assert.match(winDir, /AppData[\\/]Local[\\/]Agent-Deck$/i);
  assert.doesNotMatch(winDir, /\.codex|\.claude/i);
  assert.equal(macDir, "/Users/ada/Library/Application Support/Agent-Deck");
  assert.equal(linuxDir, "/home/ada/.local/share/agent-deck");
});

test("creates SQLite schema, persists random deviceId independent of hostname", (t) => {
  const dir = makeTempDir("agent-deck-store");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "state.db");

  const store1 = openStateStore({ dbPath, platform: "win32", environment: "company", now: () => "2026-12-25T00:00:00.000Z" });
  assert.equal(store1.readOnly, false);
  assert.equal(store1.syncPaused, false);
  assert.equal(store1.schemaVersion, CURRENT_SCHEMA_VERSION);

  const device1 = store1.getDevice();
  assert.ok(device1.deviceId);
  assert.equal(device1.environment, "company");
  assert.notEqual(device1.deviceId, "DESKTOP-TEST");
  store1.close();

  const store2 = openStateStore({ dbPath, platform: "win32", machineName: "RENAMED-HOST", now: () => "2026-12-25T01:00:00.000Z" });
  const device2 = store2.getDevice();
  assert.equal(device2.deviceId, device1.deviceId);
  assert.equal(device2.environment, "company");
  store2.close();
});

test("backs up DB before migrating older schema version", (t) => {
  const dir = makeTempDir("agent-deck-migrate");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "state.db");

  const legacy = new DatabaseSync(dbPath);
  legacy.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta(key, value) VALUES ('schema_version', '0');");
  legacy.close();

  const store = openStateStore({ dbPath, now: () => "2026-12-25T02:00:00.000Z" });
  assert.equal(store.readOnly, false);
  assert.equal(store.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.ok(store.backupPath && existsSync(store.backupPath));
  assert.ok(readdirSync(dir).some((name) => name.startsWith("state.db.backup-v0-")));
  store.close();
});

test("enters read-only and pauses sync when encountering newer unsupported schema version", (t) => {
  const dir = makeTempDir("agent-deck-future");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "state.db");

  const future = new DatabaseSync(dbPath);
  future.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta(key, value) VALUES ('schema_version', '${CURRENT_SCHEMA_VERSION + 5}');`);
  future.close();

  const store = openStateStore({ dbPath });
  assert.equal(store.readOnly, true);
  assert.equal(store.syncPaused, true);
  assert.match(store.error, /newer schema version/i);
  assert.throws(() => store.updateDeviceEnvironment("home"), /read-only/i);
  store.close();
});

test("enforces idempotency keys on sync operations and isolates changed storage bindings", (t) => {
  const dir = makeTempDir("agent-deck-ops");
  const store = openStateStore({ dbPath: join(dir, "state.db"), now: () => "2026-12-25T03:00:00.000Z" });
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const binding1 = store.upsertStorageBinding({
    bindingId: "bind-1",
    profileId: "default",
    scopeId: "global",
    backend: "git",
    destination: "git@example.com:user/deck.git",
    repoIdentity: "repo-uuid-1",
    branch: "main",
  });
  assert.equal(binding1.status, "active");

  store.upsertBaseline({
    bindingId: "bind-1",
    resourceId: "skill-1",
    snapshotId: "snap-1",
    baseDigest: "sha256:abc",
    baseObjectRef: "sha256:obj",
    localProjectionDigest: "sha256:proj",
  });

  store.saveApproval({
    approvalId: "app-1",
    bindingId: "bind-1",
    action: "publish",
    resourceId: "skill-1",
    contentDigest: "sha256:abc",
    destination: "git@example.com:user/deck.git",
    policyVersion: "1",
    source: "user",
  });

  const opInput = {
    operationId: "op-1",
    idempotencyKey: "idem-1",
    resourceId: "skill-1",
    bindingId: "bind-1",
    action: "publish",
    expectedVersion: "snap-0",
    inputDigest: "sha256:in",
    resultDigest: null,
    approvalRef: "app-1",
    status: "planned",
  };
  const created = store.createSyncOperation(opInput);
  const replayed = store.createSyncOperation(opInput);
  assert.equal(replayed.operationId, created.operationId);

  assert.throws(
    () => store.createSyncOperation({ ...opInput, operationId: "op-2", inputDigest: "sha256:different" }),
    /idempotency/i,
  );

  // Replacing binding with a changed repo identity pauses old queue and revokes old approvals.
  const replacement = store.replaceStorageBindingForIdentityChange({
    oldBindingId: "bind-1",
    newBinding: {
      bindingId: "bind-2",
      profileId: "default",
      scopeId: "global",
      backend: "git",
      destination: "git@example.com:user/deck.git",
      repoIdentity: "repo-uuid-2",
      branch: "main",
    },
  });
  assert.equal(replacement.oldBinding.status, "paused-identity-changed");
  assert.equal(replacement.newBinding.bindingId, "bind-2");
  assert.equal(store.getApproval("app-1").status, "revoked");
  assert.equal(store.getBaseline("bind-2", "skill-1"), null);
  assert.equal(store.getBaseline("bind-1", "skill-1").baseDigest, "sha256:abc");
});
