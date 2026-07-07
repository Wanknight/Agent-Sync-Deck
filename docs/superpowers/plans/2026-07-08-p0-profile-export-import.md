# P0.5/P0.6 Profile Export Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Stabilize the current P0 prototype and add a minimal Deck profile export/import bridge so a source-machine profile can be reviewed and used on a destination machine.

**Architecture:** Keep profile concerns in `app/deck-profile.mjs`, HTTP routing in `app/server.mjs`, and user-facing scope in `README.md`. The P0.6 bridge is intentionally inspectable JSON: export wraps the scanned profile with provenance metadata; import validates schema and returns an imported profile summary without executing restore actions.

**Tech Stack:** Node.js ESM, built-in `node:test`, built-in `fs`, `http`, and existing static UI server.

---

### Task 1: Add Deck Profile Package Tests

**Files:**
- Modify: `app/deck-profile.test.mjs`
- Modify later: `app/deck-profile.mjs`

- [x] **Step 1: Write failing tests**

Add tests that expect `createDeckProfileExport()` to wrap a scanned profile with transfer metadata and `importDeckProfile()` to validate imported profile payloads.

```js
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
  assert.equal(exported.profile.profile.name, "Agent-Deck default");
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
  assert.equal(imported.profile.profile.source_machine, "desktop-win");
  assert.equal(imported.import.provenance.transport, "local-folder");
  assert.equal(imported.import.destination_machine, "laptop-mac");
});

test("rejects incompatible deck profile export versions before restore planning", () => {
  const exported = createDeckProfileExport(scanDeckProfile(runtime));
  exported.schema_version = "9.9";

  const imported = importDeckProfile(exported);

  assert.equal(imported.valid, false);
  assert.match(imported.errors.join(" "), /Unsupported Deck profile export schema/);
});
```

- [x] **Step 2: Run tests and verify RED**

Run: `node --test app/deck-profile.test.mjs`

Expected: FAIL because `createDeckProfileExport` and `importDeckProfile` are not exported yet.

### Task 2: Implement Deck Profile Export/Import

**Files:**
- Modify: `app/deck-profile.mjs`
- Test: `app/deck-profile.test.mjs`

- [x] **Step 1: Add minimal implementation**

Add:

```js
const supportedExportSchemaVersion = "0.1";

export function createDeckProfileExport(profile, options = {}) {
  return {
    schema_version: supportedExportSchemaVersion,
    kind: "agent-deck-profile-export",
    export: {
      exported_at: options.exportedAt || new Date().toISOString(),
      transport: options.transport || "local-folder",
      profile_location: options.profileLocation || null,
      source_machine: profile?.profile?.source_machine || null,
      profile_id: profile?.profile?.id || null,
      profile_name: profile?.profile?.name || null,
    },
    profile,
  };
}

export function importDeckProfile(payload, options = {}) {
  const errors = [];
  if (payload?.kind !== "agent-deck-profile-export") errors.push("Deck profile export kind is required");
  if (payload?.schema_version !== supportedExportSchemaVersion) {
    errors.push(`Unsupported Deck profile export schema: ${payload?.schema_version || "missing"}`);
  }
  const validation = validateDeckProfile(payload?.profile);
  errors.push(...validation.errors);

  return {
    valid: errors.length === 0,
    errors,
    warnings: validation.warnings,
    profile: payload?.profile || null,
    import: {
      imported_at: options.importedAt || new Date().toISOString(),
      destination_machine: options.destinationMachine || hostname(),
      provenance: payload?.export || null,
    },
  };
}
```

- [x] **Step 2: Run deck profile tests and verify GREEN**

Run: `node --test app/deck-profile.test.mjs`

Expected: PASS for all deck profile tests.

### Task 3: Add API Route Tests

**Files:**
- Modify: `app/server.test.mjs`
- Modify later: `app/server.mjs`

- [x] **Step 1: Write failing API tests**

Add assertions for:

```js
const exportPayload = await handleApi("/api/deck-profile-export", services);
const importPayload = await handleApi("/api/deck-profile-import", {
  ...services,
  readImportedDeckProfile: () => exportPayload.body,
});

assert.equal(exportPayload.statusCode, 200);
assert.equal(exportPayload.body.kind, "agent-deck-profile-export");
assert.equal(importPayload.statusCode, 200);
assert.equal(importPayload.body.valid, true);
assert.equal(importPayload.body.profile.profile.name, "Ada Deck");
```

- [x] **Step 2: Run server tests and verify RED**

Run: `node --test app/server.test.mjs`

Expected: FAIL because the new routes are unsupported.

### Task 4: Implement API Routes

**Files:**
- Modify: `app/server.mjs`
- Test: `app/server.test.mjs`

- [x] **Step 1: Add imports and routes**

Import `createDeckProfileExport` and `importDeckProfile`. Add:

```js
if (pathname === "/api/deck-profile-export") {
  return {
    statusCode: 200,
    body: createDeckProfileExport(readDeckProfile(), { transport: "local-folder" }),
  };
}

if (pathname === "/api/deck-profile-import") {
  const readImportedDeckProfile = services.readImportedDeckProfile || (() => createDeckProfileExport(readDeckProfile()));
  return {
    statusCode: 200,
    body: importDeckProfile(readImportedDeckProfile()),
  };
}
```

- [x] **Step 2: Run server tests and verify GREEN**

Run: `node --test app/server.test.mjs`

Expected: PASS for all server tests.

### Task 5: Align README With P0.5/P0.6

**Files:**
- Modify: `README.md`

- [x] **Step 1: Update scope text**

Document that the prototype now includes local read-only APIs, Deck profile export/import preview, restore preview, and continuity handoff generation. State that real install/restore execution remains later.

- [x] **Step 2: No code test required**

Run: `node --test app/*.test.mjs`

Expected: PASS for all tests.

### Task 6: Final Verification

**Files:**
- Verify: `app/*.test.mjs`
- Verify: `app/server.mjs`
- Verify: `README.md`

- [x] **Step 1: Run full tests**

Run: `node --test app/*.test.mjs`

Expected: all tests pass.

- [x] **Step 2: Check syntax**

Run: `node --check app/deck-profile.mjs`

Expected: exit 0.

Run: `node --check app/server.mjs`

Expected: exit 0.

- [x] **Step 3: Inspect git diff**

Run: `git diff --stat`

Expected: changes are limited to the plan, deck profile, server, tests, and README unless pre-existing unrelated work remains unstaged.
