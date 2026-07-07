import test from "node:test";
import assert from "node:assert/strict";

import { createInstallRun } from "./install-executor.mjs";

const plan = {
  mode: "new-machine-deploy",
  steps: [
    {
      id: "git",
      label: "Git",
      status: "missing",
      capabilityType: "installable",
      executionClass: "auto-safe",
      command: "winget install --id Git.Git -e",
      verifyCommand: { command: "git --version" },
    },
    {
      id: "codex_desktop",
      label: "Codex Desktop",
      status: "missing",
      capabilityType: "manual-download",
      executionClass: "manual-config",
      command: null,
    },
    {
      id: "codegraph_mcp",
      label: "CodeGraph MCP",
      status: "missing",
      capabilityType: "installable",
      executionClass: "confirm-required",
      command: "irm https://example.test/codegraph.ps1 | iex",
    },
    {
      id: "node",
      label: "Node.js",
      status: "installed",
      capabilityType: "installable",
      executionClass: "auto-safe",
      command: "winget install OpenJS.NodeJS.LTS",
    },
  ],
};

test("does not execute install queue without batch approval", async () => {
  const calls = [];
  const report = await createInstallRun(plan, {
    approved: false,
    execute: true,
    runCommand: async (command) => {
      calls.push(command);
      return { exitCode: 0, stdout: "ok", stderr: "" };
    },
  });

  assert.equal(report.approved, false);
  assert.equal(report.summary.executed, 0);
  assert.equal(report.summary.skipped, 4);
  assert.deepEqual(calls, []);
  assert.equal(report.steps.find((step) => step.id === "git").status, "skipped");
  assert.match(report.steps.find((step) => step.id === "git").reason, /batch approval/i);
});

test("executes only auto-safe installable missing steps when approved", async () => {
  const calls = [];
  const report = await createInstallRun(plan, {
    approved: true,
    execute: true,
    now: () => "2026-07-08T02:00:00.000Z",
    runCommand: async (command) => {
      calls.push(command);
      return { exitCode: 0, stdout: "installed", stderr: "" };
    },
  });

  assert.deepEqual(calls, ["winget install --id Git.Git -e", "git --version"]);
  assert.equal(report.summary.executed, 1);
  assert.equal(report.summary.succeeded, 1);
  assert.equal(report.summary.verified, 1);
  assert.equal(report.summary.skipped, 3);
  assert.equal(report.steps.find((step) => step.id === "git").status, "succeeded");
  assert.equal(report.steps.find((step) => step.id === "git").finishedAt, "2026-07-08T02:00:00.000Z");
  assert.equal(report.steps.find((step) => step.id === "codex_desktop").status, "skipped");
  assert.match(report.steps.find((step) => step.id === "codex_desktop").reason, /manual-config|manual-download/);
  assert.equal(report.steps.find((step) => step.id === "codegraph_mcp").status, "skipped");
  assert.match(report.steps.find((step) => step.id === "codegraph_mcp").reason, /confirm-required/);
  assert.equal(report.steps.find((step) => step.id === "node").status, "skipped");
  assert.match(report.steps.find((step) => step.id === "node").reason, /status installed/);
});

test("continues after independent install failures and records logs", async () => {
  const twoStepPlan = {
    mode: "new-machine-deploy",
    steps: [
      { id: "git", label: "Git", status: "missing", capabilityType: "installable", executionClass: "auto-safe", command: "install git" },
      { id: "uv", label: "uv", status: "missing", capabilityType: "installable", executionClass: "auto-safe", command: "install uv" },
    ],
  };
  const report = await createInstallRun(twoStepPlan, {
    approved: true,
    execute: true,
    runCommand: async (command) => {
      if (command === "install git") {
        return { exitCode: 1, stdout: "", stderr: "network failed" };
      }
      return { exitCode: 0, stdout: "uv installed", stderr: "" };
    },
  });

  assert.equal(report.summary.executed, 2);
  assert.equal(report.summary.failed, 1);
  assert.equal(report.summary.succeeded, 1);
  assert.equal(report.steps.find((step) => step.id === "git").status, "failed");
  assert.match(report.steps.find((step) => step.id === "git").stderr, /network failed/);
  assert.equal(report.steps.find((step) => step.id === "uv").status, "succeeded");
  assert.match(report.steps.find((step) => step.id === "uv").stdout, /uv installed/);
});

test("runs verify command after a successful install when available", async () => {
  const calls = [];
  const report = await createInstallRun(
    {
      mode: "new-machine-deploy",
      steps: [
        {
          id: "git",
          label: "Git",
          status: "missing",
          capabilityType: "installable",
          executionClass: "auto-safe",
          command: "install git",
          verifyCommand: { command: "git --version" },
        },
      ],
    },
    {
      approved: true,
      execute: true,
      runCommand: async (command) => {
        calls.push(command);
        if (command === "git --version") {
          return { exitCode: 0, stdout: "git version 2.50.0", stderr: "" };
        }
        return { exitCode: 0, stdout: "installed", stderr: "" };
      },
    },
  );

  const git = report.steps[0];
  assert.deepEqual(calls, ["install git", "git --version"]);
  assert.equal(git.status, "succeeded");
  assert.equal(git.verified, true);
  assert.equal(git.verifyExitCode, 0);
  assert.match(git.verifyStdout, /git version/);
  assert.equal(report.summary.verified, 1);
  assert.equal(report.summary.verifyFailed, 0);
});

test("marks install failed when post-install verification fails", async () => {
  const report = await createInstallRun(
    {
      mode: "new-machine-deploy",
      steps: [
        {
          id: "git",
          label: "Git",
          status: "missing",
          capabilityType: "installable",
          executionClass: "auto-safe",
          command: "install git",
          verifyCommand: { command: "git --version" },
        },
      ],
    },
    {
      approved: true,
      execute: true,
      runCommand: async (command) => {
        if (command === "git --version") {
          return { exitCode: 1, stdout: "", stderr: "git missing" };
        }
        return { exitCode: 0, stdout: "installed", stderr: "" };
      },
    },
  );

  const git = report.steps[0];
  assert.equal(git.status, "verify-failed");
  assert.equal(git.verified, false);
  assert.equal(git.verifyExitCode, 1);
  assert.match(git.verifyStderr, /git missing/);
  assert.equal(report.summary.succeeded, 0);
  assert.equal(report.summary.verifyFailed, 1);
});

test("supports dry-run planning without executing commands", async () => {
  const report = await createInstallRun(plan, {
    approved: true,
    execute: false,
    runCommand: async () => {
      throw new Error("must not run");
    },
  });

  assert.equal(report.summary.planned, 1);
  assert.equal(report.summary.executed, 0);
  assert.equal(report.steps.find((step) => step.id === "git").status, "planned");
});
