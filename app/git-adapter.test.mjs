import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildObjectsForResource, createGitStorageAdapter } from "./git-adapter.mjs";
import { sha256Ref } from "./inventory.mjs";

function makeTempDir(prefix) {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function initBareRepo(dir) {
  execFileSync("git", ["init", "--bare", "-b", "main", dir], { windowsHide: true });
}

function makeResource(id, name, text) {
  const bytes = Buffer.from(text, "utf8");
  return {
    resourceId: id,
    kind: "skill",
    logicalName: name,
    scope: "shared",
    bindings: ["codex"],
    desired: { enabled: true },
    sharedDigest: sha256Ref(`${id}:${text}`),
    files: [{ relPath: "SKILL.md", canonicalText: text, sha256: sha256Ref(bytes), size: bytes.byteLength, isScript: false }],
  };
}

test("publishes delta to bare repo, preserves .gitattributes, keeps SHA out of manifest, and merges concurrent unrelated changes", async (t) => {
  const root = makeTempDir("git-sync");
  const bare = join(root, "remote.git");
  const workA = join(root, "work-a");
  const workB = join(root, "work-b");
  initBareRepo(bare);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const adapterA = createGitStorageAdapter({ remoteUrl: bare, workDir: workA });
  const initial = await adapterA.readLatest();
  assert.equal(initial.empty, true);

  const resA1 = makeResource("skill-a", "skill-a", "# Skill A\n");
  const packA1 = buildObjectsForResource(resA1);
  const pub1 = await adapterA.publishDelta({
    updatedResources: [{ ...resA1, contentRef: packA1.contentRef, files: undefined }],
    objects: packA1.objects,
  });
  assert.equal(pub1.ok, true);
  assert.ok(pub1.transportRevision);
  assert.equal("transportRevision" in pub1.manifest, false);
  assert.match(readFileSync(join(workA, ".gitattributes"), "utf8"), /objects\/\*\* -text/);

  // Device B reads, then A pushes skill-c right before B pushes skill-b -> bounded retry merges both!
  const adapterB = createGitStorageAdapter({
    remoteUrl: bare,
    workDir: workB,
    expectedRepoIdentity: pub1.repoIdentity,
  });
  await adapterB.readLatest();

  const resB = makeResource("skill-b", "skill-b", "# Skill B\n");
  const packB = buildObjectsForResource(resB);
  const resC = makeResource("skill-c", "skill-c", "# Skill C\n");
  const packC = buildObjectsForResource(resC);

  let raced = false;
  const pubB = await adapterB.publishDelta({
    expectedParentResourceDigests: { "skill-b": null },
    updatedResources: [{ ...resB, contentRef: packB.contentRef, files: undefined }],
    objects: packB.objects,
    beforePushHook: async () => {
      if (raced) return;
      raced = true;
      await adapterA.publishDelta({
        expectedParentResourceDigests: { "skill-c": null },
        updatedResources: [{ ...resC, contentRef: packC.contentRef, files: undefined }],
        objects: packC.objects,
      });
    },
  });

  assert.equal(pubB.ok, true);
  assert.equal(pubB.retriesUsed, 1);

  const finalIds = pubB.manifest.resources.map((r) => r.resourceId).sort();
  assert.deepEqual(finalIds, ["skill-a", "skill-b", "skill-c"]);

  // No-op publish produces no empty commit
  const noop = await adapterB.publishDelta({
    updatedResources: [{ ...resB, contentRef: packB.contentRef, files: undefined }],
    objects: packB.objects,
  });
  assert.equal(noop.status, "noop");
});

test("rejects changed repository identity and blocks resurrecting tombstoned resources", async (t) => {
  const root = makeTempDir("git-guard");
  const bare = join(root, "remote.git");
  const workA = join(root, "work-a");
  initBareRepo(bare);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const adapterA = createGitStorageAdapter({ remoteUrl: bare, workDir: workA });
  const res = makeResource("skill-del", "old-skill", "# Old\n");
  const pack = buildObjectsForResource(res);
  const pub = await adapterA.publishDelta({
    updatedResources: [{ ...res, contentRef: pack.contentRef, files: undefined }],
    objects: pack.objects,
  });
  assert.equal(pub.ok, true);

  // Wrong expected identity must throw
  const spoofed = createGitStorageAdapter({
    remoteUrl: bare,
    workDir: join(root, "work-spoof"),
    expectedRepoIdentity: "repo-wrong-id",
  });
  await assert.rejects(() => spoofed.readLatest(), /identity changed/i);

  // Delete via tombstone then attempt resurrection -> blocked
  await adapterA.publishDelta({
    addedTombstones: [{ resourceId: "skill-del", kind: "skill", logicalName: "old-skill", lastDigest: res.sharedDigest }],
  });
  await assert.rejects(
    () =>
      adapterA.publishDelta({
        updatedResources: [{ ...res, contentRef: pack.contentRef, files: undefined }],
        objects: pack.objects,
      }),
    /tombstoned/i,
  );
  assert.equal(existsSync(join(workA, "manifest.json")), true);
});
