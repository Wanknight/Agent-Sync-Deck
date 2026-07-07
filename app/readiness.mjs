import { exec, execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";
import { arch, homedir, platform } from "node:os";
import { promisify } from "node:util";
import { listToolMetadata } from "./tool-metadata.mjs";

const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);

function commandTokens(commandLine) {
  return commandLine.split(/\s+/).filter(Boolean);
}

function candidateFromAlias(alias, versionArgs) {
  const [command, ...args] = commandTokens(alias);
  return { command, args: [...args, ...versionArgs] };
}

function suggestionForTool(tool) {
  const warnings = [...tool.install.warnings, ...tool.identityGuard.warnings];
  return warnings[0] || `Install ${tool.displayName} and make sure ${tool.paths.command} is available in PATH.`;
}

function commandChecksFromMetadata() {
  return listToolMetadata()
    .filter((tool) => tool.paths.command)
    .map((tool) => ({
      id: tool.id,
      label: tool.displayName,
      required: tool.required,
      source: tool.source,
      pathMetadata: tool.paths,
      firstRun: tool.firstRun,
      manualHandoff: tool.manualHandoff,
      verifyCommand: tool.verifyCommand,
      candidates: (runtime) => {
        const versionArgs = tool.paths.versionArgs.length ? tool.paths.versionArgs : ["--version"];
        const aliases = tool.paths.commandAliases[runtime.platform] || [tool.paths.command];
        return aliases.map((alias) => candidateFromAlias(alias, versionArgs));
      },
      suggestion: suggestionForTool(tool),
    }));
}

const pathChecks = [
  {
    id: "codex_home",
    label: "Codex home",
    required: true,
    paths: (runtime) => ({
      win32: pathJoin(runtime, runtime.homeDir, ".codex"),
      darwin: pathJoin(runtime, runtime.homeDir, ".codex"),
    }),
    suggestion: "Open Codex Desktop or run Codex once to create ~/.codex.",
  },
  {
    id: "claude_home",
    label: "Claude home",
    required: true,
    paths: (runtime) => ({
      win32: pathJoin(runtime, runtime.homeDir, ".claude"),
      darwin: pathJoin(runtime, runtime.homeDir, ".claude"),
    }),
    suggestion: "Open Claude Code or run Claude once to create ~/.claude.",
  },
  {
    id: "codex_desktop",
    label: "Codex Desktop data",
    required: false,
    paths: (runtime) => ({
      win32: runtime.env.LOCALAPPDATA ? pathJoin(runtime, runtime.env.LOCALAPPDATA, "OpenAI", "Codex") : null,
      darwin: pathJoin(runtime, runtime.homeDir, "Library", "Application Support", "OpenAI", "Codex"),
    }),
    suggestion: "Install or open Codex Desktop if desktop restore support is needed.",
  },
  {
    id: "claude_desktop",
    label: "Claude data",
    required: false,
    paths: (runtime) => ({
      win32: pathJoin(runtime, runtime.homeDir, ".claude"),
      darwin: pathJoin(runtime, runtime.homeDir, ".claude"),
    }),
    suggestion: "Open Claude Code or Claude Desktop if you want account state to exist locally.",
  },
];

const accountChecks = [
  {
    id: "claude_account",
    label: "Claude Code account",
    required: true,
    signals: (runtime) => [
      {
        platform: "win32",
        paths: [pathJoin(runtime, runtime.homeDir, ".claude", "settings.json")],
      },
      {
        platform: "darwin",
        paths: [pathJoin(runtime, runtime.homeDir, ".claude", "settings.json")],
      },
    ],
    suggestion: "Open Claude Code and sign in with your account.",
  },
  {
    id: "codex_account",
    label: "Codex account",
    required: true,
    signals: (runtime) => [
      {
        platform: "win32",
        paths: [
          pathJoin(runtime, runtime.homeDir, ".codex", "auth.json"),
          pathJoin(runtime, runtime.homeDir, ".codex", "config.toml"),
        ],
      },
      {
        platform: "darwin",
        paths: [
          pathJoin(runtime, runtime.homeDir, ".codex", "auth.json"),
          pathJoin(runtime, runtime.homeDir, ".codex", "config.toml"),
        ],
      },
    ],
    suggestion: "Open Codex Desktop and sign in again if needed.",
  },
];

const packageManagers = {
  win32: {
    id: "winget",
    label: "Windows Package Manager",
    candidate: { command: "winget", args: ["--version"] },
    installHint: "Install App Installer from Microsoft Store to enable winget.",
  },
  darwin: {
    id: "homebrew",
    label: "Homebrew",
    candidate: { command: "brew", args: ["--version"] },
    installHint: "Install Homebrew from https://brew.sh before running automated installs.",
  },
};

function pathJoin(runtime, ...segments) {
  return runtime.platform === "win32" ? win32.join(...segments) : posix.join(...segments);
}

function candidatesFor(definition, runtime) {
  return typeof definition.candidates === "function" ? definition.candidates(runtime) : definition.candidates;
}

function createRuntime(overrides = {}) {
  return {
    platform: overrides.platform || platform(),
    arch: overrides.arch || arch(),
    homeDir: overrides.homeDir || homedir(),
    env: overrides.env || process.env,
    exists: overrides.exists || existsSync,
    findCommand: overrides.findCommand || defaultFindCommand,
    runCommand: overrides.runCommand || defaultRunCommand,
  };
}

async function defaultFindCommand(command, runtime = createRuntime()) {
  if (runtime.platform === "win32" && command === "cmd") {
    return "C:\\Windows\\System32\\cmd.exe";
  }

  const finder = runtime.platform === "win32" ? "where" : "which";
  try {
    const { stdout } = await execFileAsync(finder, [command], {
      windowsHide: true,
      timeout: 2500,
    });
    const paths = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (runtime.platform !== "win32") {
      return paths[0] || null;
    }

    return paths.find((candidate) => /\.(exe|cmd|bat)$/i.test(candidate)) || paths[0] || null;
  } catch {
    return null;
  }
}

async function defaultRunCommand(candidate, commandPath, runtime = createRuntime()) {
  if (!commandPath) {
    return {
      ok: false,
      commandPath: null,
      output: null,
      error: `${candidate.command} was not found in PATH`,
    };
  }

  try {
    const isWindowsScript = runtime.platform === "win32" && /\.(cmd|bat)$/i.test(commandPath);
    const { stdout, stderr } = isWindowsScript
      ? await execAsync(`"${commandPath}" ${candidate.args.join(" ")}`, {
          windowsHide: true,
          timeout: 5000,
        })
      : await execFileAsync(commandPath, candidate.args, {
          windowsHide: true,
          timeout: 5000,
        });

    return {
      ok: true,
      commandPath,
      output: `${stdout || stderr}`.trim(),
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      commandPath,
      output: `${error.stdout || error.stderr || ""}`.trim(),
      error: error.message,
    };
  }
}

async function runCandidate(candidate, runtime) {
  const commandPath = await runtime.findCommand(candidate.command, runtime);
  return runtime.runCommand(candidate, commandPath, runtime);
}

async function checkCommand(definition, runtime) {
  const attempts = [];
  const candidates = candidatesFor(definition, runtime);

  for (const candidate of candidates) {
    const result = await runCandidate(candidate, runtime);
    attempts.push({
      command: [candidate.command, ...candidate.args].join(" "),
      path: result.commandPath,
      output: result.output,
      error: result.error,
    });

    if (result.ok) {
      const state = evaluateInstalledCommand(definition, runtime);
      return {
        id: definition.id,
        label: definition.label,
        kind: "command",
        required: definition.required,
        status: state.status,
        version: result.output || "detected",
        path: result.commandPath,
        evidence: [candidate.command, ...candidate.args].join(" "),
        error: state.error,
        suggestion: state.suggestion,
        attempts,
        source: definition.source,
        pathMetadata: definition.pathMetadata,
        installState: state.installState,
        firstRunChecks: state.firstRunChecks,
        manualHandoff: state.manualHandoff,
        repairableReason: state.repairableReason,
        verifyCommand: definition.verifyCommand,
      };
    }
  }

  const foundButFailed = attempts.find((attempt) => attempt.path);
  return {
    id: definition.id,
    label: definition.label,
    kind: "command",
    required: definition.required,
    status: foundButFailed ? "warning" : "missing",
    version: null,
    path: foundButFailed?.path || null,
    evidence: candidates.map((candidate) => [candidate.command, ...candidate.args].join(" ")).join(" | "),
    error: foundButFailed?.error || attempts.at(-1)?.error || "not found",
    suggestion: definition.suggestion,
    attempts,
    source: definition.source,
    pathMetadata: definition.pathMetadata,
    installState: {
      installed: false,
      configured: false,
      firstRunReady: false,
      manualRequired: false,
    },
    firstRunChecks: [],
    manualHandoff: definition.manualHandoff,
    repairableReason: null,
    verifyCommand: definition.verifyCommand,
  };
}

function resolvePlatformPath(definition, runtime) {
  const paths = typeof definition.paths === "function" ? definition.paths(runtime) : definition.paths;
  return paths?.[runtime.platform] || paths?.default || null;
}

function checkPath(definition, runtime) {
  const path = resolvePlatformPath(definition, runtime);
  if (!path) {
    return {
      id: definition.id,
      label: definition.label,
      kind: "path",
      required: definition.required,
      status: "unknown",
      version: null,
      path: null,
      evidence: "path not available on this platform",
      error: "path could not be resolved",
      suggestion: definition.suggestion,
    };
  }

  const exists = runtime.exists(path);
  return {
    id: definition.id,
    label: definition.label,
    kind: "path",
    required: definition.required,
    status: exists ? "ok" : "missing",
    version: null,
    path,
    evidence: path,
    error: exists ? null : "path does not exist",
    suggestion: exists ? null : definition.suggestion,
  };
}

function expandUserPath(rawPath, runtime) {
  if (!rawPath) return null;
  if (rawPath === "~") return runtime.homeDir;
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return pathJoin(runtime, runtime.homeDir, rawPath.slice(2));
  }
  return rawPath;
}

function firstRunPaths(definition) {
  const paths = definition.firstRun?.signals?.paths || [];
  if (definition.id === "claude") {
    return [...new Set([...paths, "~/.claude.json", "~/.claude/settings.json"])];
  }
  if (definition.id === "openclaw") {
    return [...new Set([...paths, "~/.openclaw", "~/.config/openclaw"])];
  }
  return paths;
}

function evaluateInstalledCommand(definition, runtime) {
  const firstRunChecks = firstRunPaths(definition)
    .map((rawPath) => {
      const path = expandUserPath(rawPath, runtime);
      return {
        path,
        exists: Boolean(path && runtime.exists(path)),
      };
    })
    .filter((entry) => entry.path);
  const missingFirstRun = firstRunChecks.filter((entry) => !entry.exists);
  const manualRequired =
    Boolean(definition.manualHandoff?.required) && firstRunChecks.length > 0 && missingFirstRun.length > 0;

  if (manualRequired) {
    return {
      status: "manual",
      installState: {
        installed: true,
        configured: firstRunChecks.length === 0 || missingFirstRun.length === 0,
        firstRunReady: missingFirstRun.length === 0,
        manualRequired: true,
      },
      firstRunChecks,
      manualHandoff: definition.manualHandoff,
      repairableReason: definition.manualHandoff.reason || "Manual first-run step is required.",
      error: null,
      suggestion: definition.manualHandoff.reason || definition.suggestion,
    };
  }

  if (missingFirstRun.length > 0) {
    const missing = missingFirstRun.map((entry) => entry.path).join(", ");
    return {
      status: "warning",
      installState: {
        installed: true,
        configured: false,
        firstRunReady: false,
        manualRequired: false,
      },
      firstRunChecks,
      manualHandoff: definition.manualHandoff,
      repairableReason: `${definition.label} first-run settings are missing: ${missing}`,
      error: `${definition.label} first-run settings are missing: ${missing}`,
      suggestion: definition.firstRun?.manualSteps?.join(" ") || definition.suggestion,
    };
  }

  return {
    status: "ok",
    installState: {
      installed: true,
      configured: true,
      firstRunReady: true,
      manualRequired: false,
    },
    firstRunChecks,
    manualHandoff: definition.manualHandoff,
    repairableReason: null,
    error: null,
    suggestion: null,
  };
}

function checkAccount(definition, runtime) {
  const signals = typeof definition.signals === "function" ? definition.signals(runtime) : definition.signals;
  const signal = signals.find((entry) => entry.platform === runtime.platform) || signals[0];
  const existing = signal?.paths.filter((candidate) => candidate && runtime.exists(candidate)) || [];
  const status = existing.length > 0 ? "ok" : "missing";

  return {
    id: definition.id,
    label: definition.label,
    kind: "account",
    required: definition.required,
    status,
    version: null,
    path: existing[0] || null,
    evidence: signal?.paths.join(" | ") || "no signal",
    error: status === "ok" ? null : "account signal not found",
    suggestion: status === "ok" ? null : definition.suggestion,
    signal: signal || null,
  };
}

async function checkPackageManager(runtime) {
  const definition = packageManagers[runtime.platform] || {
    id: "manual",
    label: "Manual install",
    candidate: null,
    installHint: "This platform is not supported by the first deployment preview.",
  };

  if (!definition.candidate) {
    return {
      id: definition.id,
      label: definition.label,
      status: "manual",
      version: null,
      path: null,
      evidence: "no package manager probe for this platform",
      installHint: definition.installHint,
    };
  }

  const result = await runCandidate(definition.candidate, runtime);
  return {
    id: definition.id,
    label: definition.label,
    status: result.ok ? "ok" : "missing",
    version: result.output || null,
    path: result.commandPath,
    evidence: [definition.candidate.command, ...definition.candidate.args].join(" "),
    error: result.error,
    installHint: result.ok ? null : definition.installHint,
  };
}

export async function getReadiness(overrides = {}) {
  const runtime = createRuntime(overrides);
  const commandChecks = commandChecksFromMetadata();
  const commandResults = await Promise.all(commandChecks.map((definition) => checkCommand(definition, runtime)));
  const pathResults = pathChecks.map((definition) => checkPath(definition, runtime));
  const accountResults = accountChecks.map((definition) => checkAccount(definition, runtime));
  const packageManager = await checkPackageManager(runtime);
  const checks = [...commandResults, ...pathResults, ...accountResults];
  const summary = checks.reduce(
    (accumulator, check) => {
      accumulator.total += 1;
      accumulator[check.status] = (accumulator[check.status] || 0) + 1;
      if (check.required && check.status !== "ok") {
        accumulator.requiredMissing += 1;
      }
      return accumulator;
    },
    { total: 0, ok: 0, missing: 0, warning: 0, manual: 0, unknown: 0, requiredMissing: 0 },
  );

  return {
    generatedAt: new Date().toISOString(),
    platform: {
      os: runtime.platform,
      arch: runtime.arch,
      homeDir: runtime.homeDir,
      supportedTargets: ["windows", "macos"],
    },
    packageManager,
    accounts: accountResults,
    summary,
    checks,
  };
}
