import test from "node:test";
import assert from "node:assert/strict";

import { getReadiness } from "./readiness.mjs";

function createHarness({ platform, homeDir, env = {}, existingPaths = [], commands = {} }) {
  const existing = new Set(existingPaths);
  return {
    platform,
    arch: "x64",
    homeDir,
    env,
    exists: (path) => existing.has(path),
    findCommand: async (command) => commands[command]?.path || null,
    runCommand: async (candidate, commandPath) => {
      const entry = commands[candidate.command];
      if (!entry) {
        return {
          ok: false,
          commandPath,
          output: null,
          error: `${candidate.command} was not found in PATH`,
        };
      }
      return {
        ok: entry.ok !== false,
        commandPath: entry.path,
        output: entry.output,
        error: entry.error || null,
      };
    },
  };
}

test("detects Windows environment paths, commands, and account signals", async () => {
  const readiness = await getReadiness(
    createHarness({
      platform: "win32",
      homeDir: "C:\\Users\\Ada",
      env: { LOCALAPPDATA: "C:\\Users\\Ada\\AppData\\Local" },
      existingPaths: [
        "C:\\Users\\Ada\\.codex",
        "C:\\Users\\Ada\\.claude",
        "C:\\Users\\Ada\\AppData\\Local\\OpenAI\\Codex",
        "C:\\Users\\Ada\\.codex\\auth.json",
        "C:\\Users\\Ada\\.claude\\settings.json",
      ],
      commands: {
        git: { path: "C:\\Program Files\\Git\\cmd\\git.exe", output: "git version 2.48.1.windows.1" },
        node: { path: "C:\\Program Files\\nodejs\\node.exe", output: "v24.12.0" },
        "npm.cmd": { path: "C:\\Program Files\\nodejs\\npm.cmd", output: "11.6.2" },
        winget: { path: "C:\\Users\\Ada\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe", output: "v1.9.0" },
        claude: { path: "C:\\Users\\Ada\\AppData\\Roaming\\npm\\claude.cmd", output: "1.0.0" },
      },
    }),
  );

  assert.equal(readiness.platform.os, "win32");
  assert.equal(readiness.checks.find((check) => check.id === "codex_home").path, "C:\\Users\\Ada\\.codex");
  assert.equal(readiness.checks.find((check) => check.id === "codex_desktop").path, "C:\\Users\\Ada\\AppData\\Local\\OpenAI\\Codex");
  assert.equal(readiness.checks.find((check) => check.id === "npm").status, "ok");
  assert.equal(readiness.checks.find((check) => check.id === "claude").source.reference, "EchoBird public install metadata");
  assert.match(readiness.checks.find((check) => check.id === "npm").evidence, /npm\.cmd --version/);
  assert.equal(readiness.packageManager.id, "winget");
  assert.equal(readiness.packageManager.status, "ok");
  assert.match(readiness.packageManager.version, /v1\.9\.0/);
  assert.equal(readiness.accounts.find((check) => check.id === "codex_account").status, "ok");
});

test("detects macOS environment paths and keeps optional tools non-blocking", async () => {
  const readiness = await getReadiness(
    createHarness({
      platform: "darwin",
      homeDir: "/Users/ada",
      existingPaths: [
        "/Users/ada/.codex",
        "/Users/ada/.claude",
        "/Users/ada/Library/Application Support/OpenAI/Codex",
        "/Users/ada/.codex/config.toml",
      ],
      commands: {
        git: { path: "/usr/bin/git", output: "git version 2.45.0" },
        node: { path: "/opt/homebrew/bin/node", output: "v22.0.0" },
        npm: { path: "/opt/homebrew/bin/npm", output: "10.8.0" },
        brew: { path: "/opt/homebrew/bin/brew", output: "Homebrew 4.5.0" },
      },
    }),
  );

  assert.equal(readiness.platform.os, "darwin");
  assert.equal(readiness.checks.find((check) => check.id === "codex_home").path, "/Users/ada/.codex");
  assert.equal(readiness.checks.find((check) => check.id === "codex_desktop").path, "/Users/ada/Library/Application Support/OpenAI/Codex");
  assert.equal(readiness.checks.find((check) => check.id === "pipx").required, false);
  assert.equal(readiness.checks.find((check) => check.id === "codex").source.reference, "EchoBird public install metadata");
  assert.equal(readiness.packageManager.id, "homebrew");
  assert.equal(readiness.packageManager.status, "ok");
  assert.equal(readiness.summary.requiredMissing, 2);
});

test("marks package manager missing without blocking read-only readiness", async () => {
  const readiness = await getReadiness(
    createHarness({
      platform: "win32",
      homeDir: "C:\\Users\\Ada",
      commands: {},
    }),
  );

  assert.equal(readiness.packageManager.id, "winget");
  assert.equal(readiness.packageManager.status, "missing");
  assert.match(readiness.packageManager.installHint, /App Installer/);
});

test("marks installed Claude as repairable when first-run settings are missing", async () => {
  const readiness = await getReadiness(
    createHarness({
      platform: "win32",
      homeDir: "C:\\Users\\Ada",
      env: { APPDATA: "C:\\Users\\Ada\\AppData\\Roaming" },
      existingPaths: ["C:\\Users\\Ada\\.claude"],
      commands: {
        claude: { path: "C:\\Users\\Ada\\AppData\\Roaming\\npm\\claude.cmd", output: "1.0.0" },
      },
    }),
  );

  const claude = readiness.checks.find((check) => check.id === "claude");

  assert.equal(claude.status, "warning");
  assert.equal(claude.installState.installed, true);
  assert.equal(claude.installState.firstRunReady, false);
  assert.match(claude.repairableReason, /settings\.json/i);
  assert.equal(claude.firstRunChecks.find((check) => check.path.endsWith("\\.claude\\settings.json")).exists, false);
});

test("marks OpenClaw as manual when onboarding signal is missing", async () => {
  const readiness = await getReadiness(
    createHarness({
      platform: "darwin",
      homeDir: "/Users/ada",
      commands: {
        openclaw: { path: "/opt/homebrew/bin/openclaw", output: "openclaw 0.1.0" },
      },
    }),
  );

  const openclaw = readiness.checks.find((check) => check.id === "openclaw");

  assert.equal(openclaw.status, "manual");
  assert.equal(openclaw.installState.installed, true);
  assert.equal(openclaw.installState.manualRequired, true);
  assert.match(openclaw.manualHandoff.reason, /onboard/i);
});
