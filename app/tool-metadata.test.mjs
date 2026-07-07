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

  assert.match(codex.install.recommended.win32, /chatgpt\.com\/codex\/install\.ps1/);
  assert.match(codex.install.recommended.darwin, /chatgpt\.com\/codex\/install\.sh/);
  assert.equal(codex.install.fallbacks.win32.includes("npm install -g @openai/codex@latest"), true);
  assert.equal(codex.install.fallbacks.darwin.includes("npm install -g @openai/codex@latest"), true);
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
  assert.equal(tool.category, "foundation");
  assert.deepEqual(tool.platforms, []);
  assert.equal(tool.capabilityType, "installable");
  assert.equal(tool.executionClass, "auto-safe");
  assert.deepEqual(tool.authorization, {
    mayNeedAdmin: false,
    mayMutatePathOrSettings: false,
    requiresIdentityOrSecret: false,
    requiresSeparateConfirmation: false,
    notes: [],
  });
  assert.deepEqual(tool.lifecycle, {
    declared: "",
    dependencyInstalled: "",
    configured: "",
    verified: "",
    blocked: "",
    excluded: "",
  });
});

test("lists metadata for the P1 tool set", () => {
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
    "cc_switch",
    "cockpit_tools",
    "agentmemory_mcp",
    "codegraph_mcp",
    "kimi_webbridge_plugin",
  ]);
});

test("classifies P1 desktop apps, MCPs, and bridge plugins conservatively", () => {
  const codexDesktop = getToolMetadata("codex_desktop");
  const ccSwitch = getToolMetadata("cc_switch");
  const cockpit = getToolMetadata("cockpit_tools");
  const agentmemory = getToolMetadata("agentmemory_mcp");
  const codegraph = getToolMetadata("codegraph_mcp");
  const kimi = getToolMetadata("kimi_webbridge_plugin");

  assert.equal(codexDesktop.category, "desktop-app");
  assert.equal(codexDesktop.capabilityType, "manual-download");
  assert.equal(codexDesktop.executionClass, "manual-config");
  assert.equal(codexDesktop.authorization.requiresIdentityOrSecret, true);

  assert.equal(ccSwitch.category, "desktop-app");
  assert.equal(ccSwitch.capabilityType, "manual-download");
  assert.equal(ccSwitch.authorization.requiresSeparateConfirmation, true);

  assert.equal(cockpit.category, "desktop-app");
  assert.equal(cockpit.executionClass, "manual-config");
  assert.equal(cockpit.authorization.requiresIdentityOrSecret, true);

  assert.equal(agentmemory.category, "mcp");
  assert.equal(agentmemory.capabilityType, "manual-config");
  assert.match(agentmemory.lifecycle.excluded, /secrets|raw memory/i);

  assert.equal(codegraph.category, "mcp");
  assert.equal(codegraph.capabilityType, "installable");
  assert.equal(codegraph.executionClass, "confirm-required");
  assert.match(codegraph.lifecycle.verified, /codegraph status/i);

  assert.equal(kimi.category, "bridge");
  assert.equal(kimi.capabilityType, "manual-config");
  assert.match(kimi.lifecycle.blocked, /missing source/i);
});
