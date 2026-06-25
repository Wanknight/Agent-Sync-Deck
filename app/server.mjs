import { exec, execFile } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { arch, homedir, platform } from "node:os";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);
const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function resolvePath(url) {
  const parsed = new URL(url, `http://localhost:${port}`);
  const requested = decodeURIComponent(parsed.pathname === "/" ? "/index.html" : parsed.pathname);
  const normalized = normalize(requested).replace(/^(\.\.[/\\])+/, "");
  return join(root, normalized);
}

const commandChecks = [
  {
    id: "git",
    label: "Git",
    required: true,
    candidates: [{ command: "git", args: ["--version"] }],
    suggestion: "Install Git and make sure it is available in PATH.",
  },
  {
    id: "node",
    label: "Node.js",
    required: true,
    candidates: [{ command: "node", args: ["--version"] }],
    suggestion: "Install Node.js LTS or newer.",
  },
  {
    id: "npm",
    label: "npm",
    required: true,
    candidates:
      process.platform === "win32"
        ? [
            { command: "npm.cmd", args: ["--version"] },
            { command: "cmd", args: ["/c", "npm", "--version"] },
            { command: "npm", args: ["--version"] },
          ]
        : [{ command: "npm", args: ["--version"] }],
    suggestion: "Install npm with Node.js or repair your Node.js installation.",
  },
  {
    id: "python",
    label: "Python",
    required: false,
    candidates: [
      { command: "python", args: ["--version"] },
      { command: "py", args: ["--version"] },
      { command: "python3", args: ["--version"] },
    ],
    suggestion: "Install Python, uv, or pipx if your MCP tools need Python.",
  },
  {
    id: "uv",
    label: "uv",
    required: false,
    candidates: [{ command: "uv", args: ["--version"] }],
    suggestion: "Install uv if Python MCP servers or tools require it.",
  },
  {
    id: "pipx",
    label: "pipx",
    required: false,
    candidates: [{ command: "pipx", args: ["--version"] }],
    suggestion: "Install pipx if you manage Python CLI tools with it.",
  },
  {
    id: "claude",
    label: "Claude Code / Claude CLI",
    required: true,
    candidates: [{ command: "claude", args: ["--version"] }],
    suggestion: "Install Claude Code or ensure the claude command is in PATH.",
  },
  {
    id: "codex",
    label: "Codex CLI",
    required: false,
    candidates: [{ command: "codex", args: ["--version"] }],
    suggestion: "Install Codex CLI if you want command-line Codex restore support.",
  },
];

const pathChecks = [
  {
    id: "codex_home",
    label: "Codex home",
    required: true,
    paths: {
      win32: join(homedir(), ".codex"),
      darwin: join(homedir(), ".codex"),
    },
    suggestion: "Open Codex Desktop or run Codex once to create ~/.codex.",
  },
  {
    id: "claude_home",
    label: "Claude home",
    required: true,
    paths: {
      win32: join(homedir(), ".claude"),
      darwin: join(homedir(), ".claude"),
    },
    suggestion: "Open Claude Code or run Claude once to create ~/.claude.",
  },
  {
    id: "codex_desktop",
    label: "Codex Desktop data",
    required: false,
    paths: {
      win32: process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "OpenAI", "Codex") : null,
      darwin: join(homedir(), "Library", "Application Support", "OpenAI", "Codex"),
    },
    suggestion: "Install or open Codex Desktop if desktop restore support is needed.",
  },
  {
    id: "claude_desktop",
    label: "Claude data",
    required: false,
    paths: {
      win32: join(homedir(), ".claude"),
      darwin: join(homedir(), ".claude"),
    },
    suggestion: "Open Claude Code or Claude Desktop if you want account state to exist locally.",
  },
];

const accountChecks = [
  {
    id: "claude_account",
    label: "Claude Code account",
    required: true,
    signals: [
      {
        platform: "win32",
        paths: [join(homedir(), ".claude", "settings.json")],
      },
      {
        platform: "darwin",
        paths: [join(homedir(), ".claude", "settings.json")],
      },
    ],
    suggestion: "Open Claude Code and sign in with your account.",
  },
  {
    id: "codex_account",
    label: "Codex account",
    required: true,
    signals: [
      {
        platform: "win32",
        paths: [join(homedir(), ".codex", "auth.json"), join(homedir(), ".codex", "config.toml")],
      },
      {
        platform: "darwin",
        paths: [join(homedir(), ".codex", "auth.json"), join(homedir(), ".codex", "config.toml")],
      },
    ],
    suggestion: "Open Codex Desktop and sign in again if needed.",
  },
];

async function findCommand(command) {
  if (process.platform === "win32" && command === "cmd") {
    return "C:\\Windows\\System32\\cmd.exe";
  }
  const finder = process.platform === "win32" ? "where" : "which";
  try {
    const { stdout } = await execFileAsync(finder, [command], {
      windowsHide: true,
      timeout: 2500,
    });
    const paths = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (process.platform !== "win32") {
      return paths[0] || null;
    }

    return (
      paths.find((candidate) => /\.(exe|cmd|bat)$/i.test(candidate)) ||
      paths[0] ||
      null
    );
  } catch {
    return null;
  }
}

async function runCandidate(candidate) {
  const commandPath = await findCommand(candidate.command);
  if (!commandPath) {
    return {
      ok: false,
      commandPath: null,
      output: null,
      error: `${candidate.command} was not found in PATH`,
    };
  }

  try {
    const executable = commandPath || candidate.command;
    const isWindowsScript = process.platform === "win32" && /\.(cmd|bat)$/i.test(executable);
    const { stdout, stderr } = isWindowsScript
      ? await execAsync(`"${executable}" ${candidate.args.join(" ")}`, {
          windowsHide: true,
          timeout: 5000,
        })
      : await execFileAsync(executable, candidate.args, {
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

async function checkCommand(definition) {
  const attempts = [];
  for (const candidate of definition.candidates) {
    const result = await runCandidate(candidate);
    attempts.push({
      command: [candidate.command, ...candidate.args].join(" "),
      path: result.commandPath,
      output: result.output,
      error: result.error,
    });

    if (result.ok) {
      return {
        id: definition.id,
        label: definition.label,
        kind: "command",
        required: definition.required,
        status: "ok",
        version: result.output || "detected",
        path: result.commandPath,
        evidence: [candidate.command, ...candidate.args].join(" "),
        error: null,
        suggestion: null,
        attempts,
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
    evidence: definition.candidates.map((candidate) => [candidate.command, ...candidate.args].join(" ")).join(" | "),
    error: foundButFailed?.error || attempts.at(-1)?.error || "not found",
    suggestion: definition.suggestion,
    attempts,
  };
}

function resolvePlatformPath(definition) {
  if (!definition.paths) {
    return null;
  }

  return definition.paths[process.platform] || definition.paths.default || null;
}

function checkPath(definition) {
  const path = resolvePlatformPath(definition);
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

  const exists = existsSync(path);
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

function checkAccount(definition) {
  const signal = definition.signals.find((entry) => entry.platform === process.platform) || definition.signals[0];
  const existing = signal?.paths.filter((candidate) => candidate && existsSync(candidate)) || [];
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

async function getReadiness() {
  const currentPlatform = platform();
  const commandResults = await Promise.all(commandChecks.map(checkCommand));
  const pathResults = pathChecks.map(checkPath);
  const accountResults = accountChecks.map(checkAccount);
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
    { total: 0, ok: 0, missing: 0, warning: 0, unknown: 0, requiredMissing: 0 },
  );

  return {
    generatedAt: new Date().toISOString(),
    platform: {
      os: currentPlatform,
      arch: arch(),
      homeDir: homedir(),
      supportedTargets: ["windows", "macos"],
    },
    accounts: accountResults,
    summary,
    checks,
  };
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload, null, 2));
}

createServer(async (request, response) => {
  const parsed = new URL(request.url || "/", `http://localhost:${port}`);
  if (parsed.pathname === "/api/readiness") {
    try {
      sendJson(response, 200, await getReadiness());
    } catch (error) {
      sendJson(response, 500, {
        error: "readiness_check_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  const filePath = resolvePath(request.url || "/");
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }

  response.writeHead(200, {
    "content-type": types[extname(filePath)] || "application/octet-stream",
    "cache-control": "no-store",
  });
  createReadStream(filePath).pipe(response);
}).listen(port, () => {
  console.log(`Agent-Deck UI running at http://localhost:${port}`);
});
