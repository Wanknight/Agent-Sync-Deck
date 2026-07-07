import test from "node:test";
import assert from "node:assert/strict";

import { createDeploymentPlan } from "./deployment.mjs";

test("creates a Windows deployment plan from tool metadata", () => {
  const readiness = {
    platform: { os: "win32", arch: "x64" },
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
  assert.deepEqual(plan.summary, { total: 8, installed: 3, missing: 3, repairable: 1, manual: 1, failed: 0, blocked: 0 });

  const git = plan.steps.find((step) => step.id === "git");
  assert.equal(git.status, "missing");
  assert.equal(git.command, "winget install --id Git.Git -e");
  assert.equal(git.recommendedCommand, "winget install --id Git.Git -e");
  assert.equal(git.source.reference, "Agent-Deck metadata");

  const claude = plan.steps.find((step) => step.id === "claude");
  assert.equal(claude.recommendedCommand, "irm https://claude.ai/install.ps1 | iex");
  assert.equal(/npm install/i.test(claude.recommendedCommand), false);
  assert.match(claude.warnings.join(" "), /npm install is deprecated/i);
  assert.equal(claude.manualSteps.length > 0, true);
  assert.equal(claude.networkNotes.length > 0, true);

  const codex = plan.steps.find((step) => step.id === "codex");
  assert.equal(codex.status, "repairable");
  assert.equal(codex.recommendedCommand, "npm install -g @openai/codex@latest");
  assert.match(codex.warnings.join(" "), /Do NOT install 'codex' alone/);
  assert.deepEqual(codex.blockedBy, []);

  assert.equal(plan.steps.find((step) => step.id === "claude_account").status, "manual");
});

test("blocks Codex install when Node or npm are missing", () => {
  const readiness = {
    platform: { os: "darwin", arch: "arm64" },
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
  assert.equal(plan.steps.find((step) => step.id === "node").command, "brew install node");
  assert.equal(plan.steps.find((step) => step.id === "claude").command, "curl -fsSL https://claude.ai/install.sh | bash");

  const codex = plan.steps.find((step) => step.id === "codex");
  assert.equal(codex.status, "blocked");
  assert.deepEqual(codex.blockedBy, ["node", "npm"]);
  assert.equal(codex.command, null);
  assert.equal(codex.recommendedCommand, "npm install -g @openai/codex@latest");
  assert.equal(plan.summary.blocked, 1);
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
