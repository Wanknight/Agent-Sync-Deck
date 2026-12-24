import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scanUnifiedInventory } from "./inventory.mjs";
import { exportSnapshot, importSnapshot } from "./snapshot.mjs";
import { compareSnapshotWithLocal } from "./diff.mjs";

function makeTempDir(prefix) {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

test("exports content-addressed snapshot, survives source removal, and compares read-only on machine B", (t) => {
  const homeA = makeTempDir("snap-home-a");
  const homeB = makeTempDir("snap-home-b");
  const exportDir = join(makeTempDir("snap-out"), "bundle-1");
  t.after(() => {
    rmSync(homeA, { recursive: true, force: true });
    rmSync(homeB, { recursive: true, force: true });
    rmSync(join(exportDir, ".."), { recursive: true, force: true });
  });

  // Machine A: 1 skill + 1 global rule (CRLF on Windows)
  mkdirSync(join(homeA, ".codex", "skills", "review-notes"), { recursive: true });
  writeFileSync(join(homeA, ".codex", "skills", "review-notes", "SKILL.md"), "# Review Notes\r\nUse bullet points.\r\n", "utf8");
  writeFileSync(join(homeA, ".codex", "AGENTS.md"), "# Global Rules\r\nTest first.\r\n", "utf8");

  const invA = scanUnifiedInventory({ homeDir: homeA, platform: "win32" });
  const policiesA = invA.resources.map((r) => ({
    resourceId: r.resourceId,
    scope: "shared",
    publishAllowed: true,
    denyOverride: false,
    policyVersion: "1",
  }));

  const exported1 = exportSnapshot({
    resources: invA.resources,
    policies: policiesA,
    targetDir: exportDir,
    profileId: "default",
    scopeId: "global",
  });
  assert.equal(exported1.ok, true);
  assert.ok(exported1.manifest.snapshotId);
  assert.equal("gitCommitSha" in exported1.manifest, false);
  assert.equal("revision" in exported1.manifest, false);

  // Exporting identical content reuses snapshotId & contentDigest
  const exportDir2 = join(makeTempDir("snap-out2"), "bundle-2");
  t.after(() => rmSync(join(exportDir2, ".."), { recursive: true, force: true }));
  const exported2 = exportSnapshot({
    resources: invA.resources,
    policies: policiesA,
    targetDir: exportDir2,
    profileId: "default",
    scopeId: "global",
    previousManifest: exported1.manifest,
  });
  assert.equal(exported2.manifest.contentDigest, exported1.manifest.contentDigest);
  assert.equal(exported2.manifest.snapshotId, exported1.manifest.snapshotId);

  // Completely delete source machine A directory!
  rmSync(homeA, { recursive: true, force: true });

  // Machine B has the same AGENTS.md with LF (no phantom diff!) and no skill yet
  mkdirSync(join(homeB, ".codex"), { recursive: true });
  const bRulePath = join(homeB, ".codex", "AGENTS.md");
  writeFileSync(bRulePath, "# Global Rules\nTest first.\n", "utf8");
  const bBefore = readFileSync(bRulePath, "utf8");

  const imported = importSnapshot(exportDir);
  assert.equal(imported.valid, true);
  assert.equal(imported.legacyPreviewOnly, false);

  const invB = scanUnifiedInventory({ homeDir: homeB, platform: "darwin" });
  const comparison = compareSnapshotWithLocal({
    snapshot: imported,
    localResources: invB.resources,
    baselines: [],
  });

  assert.equal(comparison.groups.added.length, 1);
  assert.equal(comparison.groups.added[0].logicalName, "review-notes");
  assert.equal(comparison.groups.same.length, 1);
  assert.equal(comparison.groups.same[0].logicalName, "codex-global-rules");
  // Zero target writes!
  assert.equal(readFileSync(bRulePath, "utf8"), bBefore);
});

test("rejects overwriting an existing export directory and detects corrupted/missing objects", (t) => {
  const home = makeTempDir("snap-corrupt-home");
  const exportDir = join(makeTempDir("snap-corrupt-out"), "bundle");
  t.after(() => {
    rmSync(home, { recursive: true, force: true });
    rmSync(join(exportDir, ".."), { recursive: true, force: true });
  });

  mkdirSync(join(home, ".codex"), { recursive: true });
  writeFileSync(join(home, ".codex", "AGENTS.md"), "# Rules\nHello\n", "utf8");
  const inv = scanUnifiedInventory({ homeDir: home, platform: "win32" });
  const policies = inv.resources.map((r) => ({
    resourceId: r.resourceId,
    scope: "shared",
    publishAllowed: true,
    denyOverride: false,
    policyVersion: "1",
  }));

  exportSnapshot({ resources: inv.resources, policies, targetDir: exportDir });

  // Refuse overwrite
  assert.throws(
    () => exportSnapshot({ resources: inv.resources, policies, targetDir: exportDir }),
    /already exists/i,
  );

  // Corrupt manifest object digest
  const manifestPath = join(exportDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.resources[0].sharedDigest = "sha256:0000";
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

  const imported = importSnapshot(exportDir);
  assert.equal(imported.valid, false);
  assert.ok(imported.errors.some((e) => /contentDigest/i.test(e)));
});

test("rejects unknown major schema version and marks legacy Profile 0.1 as preview-only", (t) => {
  const dirFuture = makeTempDir("snap-future");
  const dirLegacy = makeTempDir("snap-legacy");
  t.after(() => {
    rmSync(dirFuture, { recursive: true, force: true });
    rmSync(dirLegacy, { recursive: true, force: true });
  });

  writeFileSync(join(dirFuture, "manifest.json"), JSON.stringify({ schemaVersion: "9.0", resources: [] }), "utf8");
  const resFuture = importSnapshot(dirFuture);
  assert.equal(resFuture.valid, false);
  assert.ok(resFuture.errors.some((e) => /unsupported.*schema/i.test(e)));

  writeFileSync(
    join(dirLegacy, "manifest.json"),
    JSON.stringify({ schema_version: "0.1", kind: "agent-deck-profile-export", profile: { resources: {} } }),
    "utf8",
  );
  const resLegacy = importSnapshot(dirLegacy);
  assert.equal(resLegacy.valid, false);
  assert.equal(resLegacy.legacyPreviewOnly, true);
});
