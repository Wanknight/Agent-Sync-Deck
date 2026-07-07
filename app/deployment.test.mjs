import test from "node:test";
import assert from "node:assert/strict";

import { createDeploymentPlan } from "./deployment.mjs";

test("creates a Windows deployment plan from tool metadata", () => {
  const readiness = {
    platform: { os: "win32", arch: "x64" },
    packageManager: { id: "winget", label: "Windows Package Manager", status: "ok", version: "v1.9.0", path: "C:\\winget.exe" },
    checks: [
      { id: "git", status: "missing", required: true, kind: "command" },
      { id: "node", status: "ok", required: true, kind: "command", path: "C:\\Program Files\\nodejs\\node.exe" },
      { id: "npm", status: "ok", required: true, kind: "command", path: "C:\\Program Files\\nodejs\\npm.cmd" },
      { id: "python", status: "missing", required: false, kind: "command" },
      { id: "claude", status: "missing", required: true, kind: "command" },
      { id: "codex", status: "warning", required: false, kind: "command", error: "spawn EPERM" },
    ],
    accounts: [
      { id: "claude_account", status: "missing" },
      { id: "codex_account", status: "ok" },
    ],
  };

  const plan = createDeploymentPlan(readiness);

  assert.equal(plan.mode, "new-machine-deploy");
  assert.equal(plan.platform.packageManager.id, "winget");
  assert.equal(plan.platform.packageManager.status, "ok");
  assert.equal(plan.platform.packageManager.version, "v1.9.0");
  assert.deepEqual(plan.summary, { total: 8, installed: 3, missing: 3, repairable: 1, manual: 1, failed: 0, blocked: 0 });

  const git = plan.steps.find((step) => step.id === "git");
  assert.equal(git.status, "missing");
  assert.equal(git.command, "winget install --id Git.Git -e");
  assert.equal(git.recommendedCommand, "winget install --id Git.Git -e");
  assert.equal(git.source.reference, "Agent-Deck metadata");
  assert.equal(git.toolCategory, "foundation");
  assert.equal(git.capabilityType, "installable");
  assert.equal(git.executionClass, "auto-safe");
  assert.equal(git.authorization.requiresSeparateConfirmation, false);

  const claude = plan.steps.find((step) => step.id === "claude");
  assert.equal(claude.recommendedCommand, "irm https://claude.ai/install.ps1 | iex");
  assert.equal(/npm install/i.test(claude.recommendedCommand), false);
  assert.match(claude.warnings.join(" "), /npm install is deprecated/i);
  assert.equal(claude.manualSteps.length > 0, true);
  assert.equal(claude.networkNotes.length > 0, true);
  assert.equal(claude.toolCategory, "agent-cli");
  assert.equal(claude.authorization.requiresIdentityOrSecret, true);

  const codex = plan.steps.find((step) => step.id === "codex");
  assert.equal(codex.status, "repairable");
  assert.match(codex.recommendedCommand, /chatgpt\.com\/codex\/install\.ps1/);
  assert.match(codex.warnings.join(" "), /Do NOT install 'codex' alone/);
  assert.deepEqual(codex.blockedBy, []);
  assert.equal(codex.toolCategory, "agent-cli");
  assert.equal(codex.authorization.requiresIdentityOrSecret, true);

  assert.equal(plan.steps.find((step) => step.id === "claude_account").status, "manual");
});

test("keeps standalone Codex install available when Node or npm are missing", () => {
  const readiness = {
    platform: { os: "darwin", arch: "arm64" },
    packageManager: { id: "homebrew", label: "Homebrew", status: "missing", installHint: "Install Homebrew." },
    checks: [
      { id: "git", status: "ok", required: true },
      { id: "node", status: "missing", required: true },
      { id: "npm", status: "missing", required: true },
      { id: "claude", status: "missing", required: true },
      { id: "codex", status: "missing", required: false },
    ],
    accounts: [
      { id: "claude_account", status: "missing" },
      { id: "codex_account", status: "missing" },
    ],
  };

  const plan = createDeploymentPlan(readiness);

  assert.equal(plan.platform.packageManager.id, "homebrew");
  assert.equal(plan.platform.packageManager.status, "missing");
  assert.equal(plan.platform.packageManager.installHint, "Install Homebrew.");
  assert.equal(plan.steps.find((step) => step.id === "node").command, "brew install node");
  assert.equal(plan.steps.find((step) => step.id === "claude").command, "curl -fsSL https://claude.ai/install.sh | bash");

  const codex = plan.steps.find((step) => step.id === "codex");
  assert.equal(codex.status, "missing");
  assert.deepEqual(codex.blockedBy, []);
  assert.match(codex.command, /chatgpt\.com\/codex\/install\.sh/);
  assert.match(codex.recommendedCommand, /chatgpt\.com\/codex\/install\.sh/);
  assert.equal(plan.summary.blocked, 0);
  assert.equal(plan.steps.find((step) => step.id === "codex_account").status, "manual");
});

test("creates repair and manual handoff steps from enhanced readiness details", () => {
  const readiness = {
    platform: { os: "win32", arch: "x64" },
    checks: [
      { id: "node", status: "ok", required: true, kind: "command" },
      { id: "npm", status: "ok", required: true, kind: "command" },
      {
        id: "claude",
        status: "warning",
        required: true,
        kind: "command",
        repairableReason: "Claude first-run settings are missing: ~/.claude/settings.json",
        installState: { installed: true, firstRunReady: false, manualRequired: false },
      },
      {
        id: "openclaw",
        status: "manual",
        required: false,
        kind: "command",
        manualHandoff: {
          required: true,
          reason: "OpenClaw onboard must run in the user's own terminal.",
          steps: ["Run openclaw onboard.", "Refresh Agent-Deck readiness."],
        },
        installState: { installed: true, firstRunReady: false, manualRequired: true },
      },
      { id: "hermes", status: "missing", required: false, kind: "command" },
    ],
    accounts: [],
  };

  const plan = createDeploymentPlan(readiness);

  const claude = plan.steps.find((step) => step.id === "claude");
  assert.equal(claude.status, "repairable");
  assert.equal(claude.command, null);
  assert.match(claude.repair, /settings\.json/);
  assert.match(claude.verifyCommand.command, /claude --version/);

  const openclaw = plan.steps.find((step) => step.id === "openclaw");
  assert.equal(openclaw.status, "manual");
  assert.equal(openclaw.command, null);
  assert.match(openclaw.detail, /own terminal/i);
  assert.deepEqual(openclaw.manualSteps, ["Run openclaw onboard.", "Refresh Agent-Deck readiness."]);

  const hermes = plan.steps.find((step) => step.id === "hermes");
  assert.equal(hermes.status, "missing");
  assert.match(hermes.installFlow.summary, /official installer/i);
  assert.match(hermes.networkMirrors.npm, /npmmirror/);
});

test("projects P1 capability classes, authorization, and lifecycle into install queue", () => {
  const readiness = {
    platform: { os: "win32", arch: "x64" },
    checks: [
      { id: "codex_desktop", status: "missing", required: false, kind: "path", evidence: "%LOCALAPPDATA%/OpenAI/Codex" },
      { id: "codegraph_mcp", status: "missing", required: false, kind: "command" },
      { id: "agentmemory_mcp", status: "manual", required: false, kind: "command" },
      { id: "kimi_webbridge_plugin", status: "manual", required: false, kind: "command" },
    ],
    accounts: [],
  };

  const plan = createDeploymentPlan(readiness);

  const codexDesktop = plan.steps.find((step) => step.id === "codex_desktop");
  assert.equal(codexDesktop.status, "missing");
  assert.equal(codexDesktop.command, null);
  assert.equal(codexDesktop.toolCategory, "desktop-app");
  assert.equal(codexDesktop.capabilityType, "manual-download");
  assert.equal(codexDesktop.executionClass, "manual-config");
  assert.equal(codexDesktop.authorization.requiresSeparateConfirmation, true);

  const codegraph = plan.steps.find((step) => step.id === "codegraph_mcp");
  assert.equal(codegraph.status, "missing");
  assert.equal(codegraph.toolCategory, "mcp");
  assert.equal(codegraph.capabilityType, "installable");
  assert.equal(codegraph.executionClass, "confirm-required");
  assert.match(codegraph.lifecycle.verified, /codegraph status/i);
  assert.equal(codegraph.authorization.requiresSeparateConfirmation, true);

  const agentmemory = plan.steps.find((step) => step.id === "agentmemory_mcp");
  assert.equal(agentmemory.status, "manual");
  assert.equal(agentmemory.command, null);
  assert.equal(agentmemory.capabilityType, "manual-config");
  assert.match(agentmemory.lifecycle.excluded, /raw memory/i);

  const kimi = plan.steps.find((step) => step.id === "kimi_webbridge_plugin");
  assert.equal(kimi.status, "manual");
  assert.equal(kimi.command, null);
  assert.equal(kimi.toolCategory, "bridge");
  assert.equal(kimi.authorization.requiresIdentityOrSecret, true);
});
