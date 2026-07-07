import test from "node:test";
import assert from "node:assert/strict";

import { getToolMetadata, listToolMetadata, normalizeInstallMetadata } from "./tool-metadata.mjs";

test("loads install metadata with EchoBird-style fields", () => {
  const claude = getToolMetadata("claude");

  assert.equal(claude.id, "claude");
  assert.equal(claude.install.recommended.win32, "irm https://claude.ai/install.ps1 | iex");
  assert.equal(claude.install.recommended.darwin, "curl -fsSL https://claude.ai/install.sh | bash");
  assert.match(claude.install.warnings[0], /npm install is deprecated/i);
  assert.equal(claude.firstRun.manualSteps.length > 0, true);
  assert.equal(claude.paths.command, "claude");
  assert.equal(claude.source.reference, "EchoBird public install metadata");
});

test("keeps Codex package identity exact and exposes network notes", () => {
  const codex = getToolMetadata("codex");

  assert.equal(codex.install.recommended.win32, "npm install -g @openai/codex@latest");
  assert.equal(codex.install.recommended.darwin, "npm install -g @openai/codex@latest");
  assert.match(codex.identityGuard.warnings.join(" "), /Do NOT install 'codex' alone/);
  assert.deepEqual(codex.networkRequirements.testUrls, [
    "https://registry.npmjs.org/@openai/codex",
    "https://github.com/openai/codex",
  ]);
});

test("loads repair-oriented metadata for OpenClaw and Hermes", () => {
  const openclaw = getToolMetadata("openclaw");
  const hermes = getToolMetadata("hermes");

  assert.equal(openclaw.manualHandoff.required, true);
  assert.match(openclaw.manualHandoff.reason, /onboard/i);
  assert.match(openclaw.verifyCommand.command, /openclaw --version/);
  assert.match(openclaw.install.flow.agentSteps.join(" "), /Do NOT attempt to run `openclaw onboard`/i);

  assert.equal(hermes.manualHandoff.required, true);
  assert.match(hermes.install.flow.summary, /official installer/i);
  assert.match(hermes.networkRequirements.mirrors.npm, /npmmirror/);
  assert.match(hermes.networkRequirements.mirrors.pypi, /tuna/);
  assert.match(hermes.verifyCommand.command, /hermes --version/);
});

test("normalizes sparse metadata without crashing", () => {
  const tool = normalizeInstallMetadata({
    id: "tiny",
    displayName: "Tiny Tool",
    paths: { command: "tiny" },
  });

  assert.equal(tool.id, "tiny");
  assert.deepEqual(tool.install.fallbacks, {});
  assert.deepEqual(tool.networkRequirements.testUrls, []);
  assert.deepEqual(tool.networkRequirements.mirrors, {});
  assert.deepEqual(tool.firstRun.manualSteps, []);
  assert.equal(tool.verifyCommand.command, "");
  assert.equal(tool.manualHandoff.required, false);
});

test("lists metadata for the P0 tool set", () => {
  const ids = listToolMetadata().map((tool) => tool.id);

  assert.deepEqual(ids, [
    "git",
    "node",
    "npm",
    "python",
    "uv",
    "pipx",
    "claude",
    "codex",
    "openclaw",
    "hermes",
    "codex_desktop",
  ]);
});
