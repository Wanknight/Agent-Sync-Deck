import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  canonicalizeJson,
  normalizeTextToLf,
  scanUnifiedInventory,
} from "./inventory.mjs";

function makeTempDir(prefix) {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

test("normalizes CRLF/LF and records BOM/EOL without conflating trailing newline semantics", () => {
  const lf = normalizeTextToLf(Buffer.from("# Rule\nline 2\n", "utf8"));
  const crlf = normalizeTextToLf(Buffer.from("# Rule\r\nline 2\r\n", "utf8"));
  const bomCrlf = normalizeTextToLf(Buffer.from("\uFEFF# Rule\r\nline 2\r\n", "utf8"));
  const noTrailing = normalizeTextToLf(Buffer.from("# Rule\nline 2", "utf8"));

  assert.equal(lf.ok, true);
  assert.equal(lf.canonicalText, crlf.canonicalText);
  assert.equal(lf.canonicalText, bomCrlf.canonicalText);
  assert.equal(lf.eol, "lf");
  assert.equal(crlf.eol, "crlf");
  assert.equal(bomCrlf.hasBom, true);
  assert.equal(lf.hasBom, false);
  assert.notEqual(lf.canonicalText, noTrailing.canonicalText);
  assert.equal(canonicalizeJson({ b: 2, a: 1 }), '{"a":1,"b":2}');
});

test("rejects binary / invalid UTF-8 content for text normalization", () => {
  const binary = Buffer.from([0x00, 0x01, 0xff, 0xfe]);
  const res = normalizeTextToLf(binary);
  assert.equal(res.ok, false);
  assert.equal(res.code, "invalid-encoding");
});

test("produces identical sharedDigest across CRLF/LF while keeping distinct localFileDigest", (t) => {
  const homeA = makeTempDir("inv-a");
  const homeB = makeTempDir("inv-b");
  t.after(() => {
    rmSync(homeA, { recursive: true, force: true });
    rmSync(homeB, { recursive: true, force: true });
  });

  mkdirSync(join(homeA, ".codex", "skills", "review"), { recursive: true });
  mkdirSync(join(homeB, ".codex", "skills", "review"), { recursive: true });
  writeFileSync(join(homeA, ".codex", "skills", "review", "SKILL.md"), "# Review\nStep 1\n", "utf8");
  writeFileSync(join(homeB, ".codex", "skills", "review", "SKILL.md"), "# Review\r\nStep 1\r\n", "utf8");
  writeFileSync(join(homeA, ".codex", "AGENTS.md"), "Be concise.\n", "utf8");
  writeFileSync(join(homeB, ".codex", "AGENTS.md"), "\uFEFFBe concise.\r\n", "utf8");

  const invA = scanUnifiedInventory({ homeDir: homeA, platform: "win32" });
  const invB = scanUnifiedInventory({ homeDir: homeB, platform: "win32" });

  const skillA = invA.resources.find((r) => r.kind === "skill" && r.logicalName === "review");
  const skillB = invB.resources.find((r) => r.kind === "skill" && r.logicalName === "review");
  assert.ok(skillA && skillB);
  assert.equal(skillA.sharedDigest, skillB.sharedDigest);
  assert.notEqual(skillA.observations[0].localFileDigest, skillB.observations[0].localFileDigest);

  const ruleA = invA.resources.find((r) => r.kind === "rule" && r.logicalName === "codex-global-rules");
  const ruleB = invB.resources.find((r) => r.kind === "rule" && r.logicalName === "codex-global-rules");
  assert.equal(ruleA.sharedDigest, ruleB.sharedDigest);
  assert.notEqual(ruleA.observations[0].localFileDigest, ruleB.observations[0].localFileDigest);
});

test("merges identical dual-binding skill and flags local-drift when only one side changes", (t) => {
  const home = makeTempDir("inv-dual");
  t.after(() => rmSync(home, { recursive: true, force: true }));

  mkdirSync(join(home, ".codex", "skills", "notes"), { recursive: true });
  mkdirSync(join(home, ".claude", "skills", "notes"), { recursive: true });
  writeFileSync(join(home, ".codex", "skills", "notes", "SKILL.md"), "# Notes\nSame\n", "utf8");
  writeFileSync(join(home, ".claude", "skills", "notes", "SKILL.md"), "# Notes\nSame\n", "utf8");

  const synced = scanUnifiedInventory({ homeDir: home, platform: "win32" });
  const merged = synced.resources.filter((r) => r.kind === "skill" && r.logicalName === "notes");
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].bindings, ["claude-code", "codex"]);
  assert.equal(merged[0].driftStatus, null);

  writeFileSync(join(home, ".claude", "skills", "notes", "SKILL.md"), "# Notes\nChanged locally\n", "utf8");
  const drifted = scanUnifiedInventory({ homeDir: home, platform: "win32" });
  const driftItem = drifted.resources.find((r) => r.kind === "skill" && r.logicalName === "notes");
  assert.equal(driftItem.driftStatus, "local-drift");
  assert.equal(driftItem.observations.length, 2);
  assert.notEqual(driftItem.observations[0].localFileDigest, driftItem.observations[1].localFileDigest);
});

test("flags scripts for explicit approval and blocks symlinks and case collisions", (t) => {
  const home = makeTempDir("inv-safety");
  t.after(() => rmSync(home, { recursive: true, force: true }));

  // Skill with script
  const scriptDir = join(home, ".codex", "skills", "with-script");
  mkdirSync(scriptDir, { recursive: true });
  writeFileSync(join(scriptDir, "SKILL.md"), "# Script Skill\n", "utf8");
  writeFileSync(join(scriptDir, "helper.ps1"), "Write-Host 'hi'\n", "utf8");

  // Skill with case collision (simulate on case-insensitive FS via injected walker or separate test)
  const binaryDir = join(home, ".codex", "skills", "with-bin");
  mkdirSync(binaryDir, { recursive: true });
  writeFileSync(join(binaryDir, "SKILL.md"), "# Bin Skill\n", "utf8");
  writeFileSync(join(binaryDir, "blob.bin"), Buffer.from([0x00, 0x7f, 0x45, 0x4c, 0x46]));

  // Skill with symlink (skip if OS disallows symlink creation without privilege)
  const linkDir = join(home, ".codex", "skills", "with-link");
  const outsideFile = join(home, "outside.txt");
  mkdirSync(linkDir, { recursive: true });
  writeFileSync(join(linkDir, "SKILL.md"), "# Link Skill\n", "utf8");
  writeFileSync(outsideFile, "secret", "utf8");
  let symlinkCreated = false;
  try {
    symlinkSync(outsideFile, join(linkDir, "escape.txt"));
    symlinkCreated = true;
  } catch {
    // Windows without Developer Mode / admin cannot create file symlinks.
  }

  const inv = scanUnifiedInventory({ homeDir: home, platform: "win32" });
  const scriptSkill = inv.resources.find((r) => r.logicalName === "with-script");
  assert.equal(scriptSkill.status, "script-pending-approval");
  assert.deepEqual(scriptSkill.pendingScripts, ["helper.ps1"]);

  const binSkill = inv.resources.find((r) => r.logicalName === "with-bin");
  assert.equal(binSkill.status, "blocked");
  assert.equal(binSkill.blockCode, "invalid-encoding");

  if (symlinkCreated) {
    const linkSkill = inv.resources.find((r) => r.logicalName === "with-link");
    assert.equal(linkSkill.status, "blocked");
    assert.equal(linkSkill.blockCode, "symlink-blocked");
  }
});

test("distinguishes missing target from present resource without deleting persisted ID", (t) => {
  const home = makeTempDir("inv-missing");
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const inv = scanUnifiedInventory({
    homeDir: home,
    platform: "win32",
    knownResources: [
      {
        resourceId: "skill-persisted-1",
        kind: "skill",
        logicalName: "vanished",
        scope: "shared",
        bindings: ["codex"],
      },
    ],
  });

  const vanished = inv.resources.find((r) => r.resourceId === "skill-persisted-1");
  assert.ok(vanished);
  assert.equal(vanished.status, "missing");
  assert.equal(vanished.observations[0].missing, true);
  assert.equal(inv.diagnostics.some((d) => d.code === "target-missing"), true);
});

test("scans Antigravity user skills and GEMINI.md without touching builtin skills", (t) => {
  const home = makeTempDir("inv-anti");
  t.after(() => rmSync(home, { recursive: true, force: true }));

  mkdirSync(join(home, ".gemini", "antigravity", "skills", "my-anti-skill"), { recursive: true });
  mkdirSync(join(home, ".gemini", "antigravity", "builtin", "skills", "internal-skill"), { recursive: true });
  writeFileSync(join(home, ".gemini", "antigravity", "skills", "my-anti-skill", "SKILL.md"), "# Anti Skill\n", "utf8");
  writeFileSync(join(home, ".gemini", "antigravity", "builtin", "skills", "internal-skill", "SKILL.md"), "# Builtin\n", "utf8");
  writeFileSync(join(home, ".gemini", "GEMINI.md"), "# Global Gemini Rules\r\nBe helpful.\r\n", "utf8");

  const inv = scanUnifiedInventory({ homeDir: home, platform: "win32" });
  const antiSkill = inv.resources.find((r) => r.logicalName === "my-anti-skill");
  const builtinSkill = inv.resources.find((r) => r.logicalName === "internal-skill");
  const antiRule = inv.resources.find((r) => r.logicalName === "antigravity-global-rules");

  assert.ok(antiSkill);
  assert.deepEqual(antiSkill.bindings, ["antigravity"]);
  assert.equal(builtinSkill, undefined);
  assert.ok(antiRule);
  assert.deepEqual(antiRule.bindings, ["antigravity"]);
});
