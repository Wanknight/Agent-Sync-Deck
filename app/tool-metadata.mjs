const rawTools = [
  {
    id: "git",
    displayName: "Git",
    required: true,
    install: {
      recommended: {
        win32: "winget install --id Git.Git -e",
        darwin: "brew install git",
      },
      fallbacks: {
        win32: ["Download Git for Windows from https://git-scm.com/download/win"],
        darwin: ["Install Xcode Command Line Tools with xcode-select --install"],
      },
    },
    paths: {
      command: "git",
      versionArgs: ["--version"],
      candidates: {
        win32: ["%ProgramFiles%/Git/cmd/git.exe", "%LOCALAPPDATA%/Programs/Git/cmd/git.exe"],
        darwin: ["/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git"],
      },
    },
  },
  {
    id: "node",
    displayName: "Node.js",
    required: true,
    install: {
      recommended: {
        win32: "winget install --id OpenJS.NodeJS.LTS -e",
        darwin: "brew install node",
      },
      fallbacks: {
        win32: ["Download Node.js LTS from https://nodejs.org"],
        darwin: ["Use the official macOS installer from https://nodejs.org"],
      },
      warnings: ["Codex CLI requires Node.js before npm can install @openai/codex."],
    },
    paths: {
      command: "node",
      versionArgs: ["--version"],
      candidates: {
        win32: ["%ProgramFiles%/nodejs/node.exe"],
        darwin: ["/opt/homebrew/bin/node", "/usr/local/bin/node"],
      },
    },
  },
  {
    id: "npm",
    displayName: "npm",
    required: true,
    install: {
      recommended: {
        win32: "Installed with Node.js LTS",
        darwin: "Installed with Node.js",
      },
      warnings: ["Repair Node.js if npm is missing after Node.js installation."],
    },
    paths: {
      command: "npm",
      versionArgs: ["--version"],
      commandAliases: {
        win32: ["npm.cmd", "cmd /c npm"],
      },
      candidates: {
        win32: ["%ProgramFiles%/nodejs/npm.cmd", "%APPDATA%/npm/npm.cmd"],
        darwin: ["/opt/homebrew/bin/npm", "/usr/local/bin/npm"],
      },
    },
  },
  {
    id: "python",
    displayName: "Python",
    required: false,
    install: {
      recommended: {
        win32: "winget install --id Python.Python.3.12 -e",
        darwin: "brew install python",
      },
      fallbacks: {
        win32: ["Install Python from https://www.python.org/downloads/windows/"],
        darwin: ["Use python.org macOS installer if Homebrew is unavailable"],
      },
    },
    paths: {
      command: "python",
      versionArgs: ["--version"],
      commandAliases: {
        win32: ["python", "py", "python3"],
        darwin: ["python3", "python"],
      },
      candidates: {
        win32: ["%LOCALAPPDATA%/Programs/Python/Python312/python.exe"],
        darwin: ["/opt/homebrew/bin/python3", "/usr/local/bin/python3"],
      },
    },
  },
  {
    id: "uv",
    displayName: "uv",
    required: false,
    install: {
      recommended: {
        win32: "powershell -ExecutionPolicy Bypass -c \"irm https://astral.sh/uv/install.ps1 | iex\"",
        darwin: "brew install uv",
      },
    },
    paths: {
      command: "uv",
      versionArgs: ["--version"],
      candidates: {
        win32: ["%USERPROFILE%/.local/bin/uv.exe"],
        darwin: ["/opt/homebrew/bin/uv", "/usr/local/bin/uv", "~/.local/bin/uv"],
      },
    },
  },
  {
    id: "pipx",
    displayName: "pipx",
    required: false,
    install: {
      recommended: {
        win32: "py -m pip install --user pipx",
        darwin: "brew install pipx",
      },
      installFlow: {
        summary: "Install pipx only when Python CLI tools need isolated environments.",
        agentSteps: ["Verify Python first.", "Install pipx.", "Restart shell if pipx is not on PATH."],
      },
    },
    paths: {
      command: "pipx",
      versionArgs: ["--version"],
      candidates: {
        win32: ["%USERPROFILE%/.local/bin/pipx.exe"],
        darwin: ["/opt/homebrew/bin/pipx", "/usr/local/bin/pipx"],
      },
    },
  },
  {
    id: "claude",
    displayName: "Claude Code / Claude CLI",
    required: true,
    install: {
      recommended: {
        win32: "irm https://claude.ai/install.ps1 | iex",
        darwin: "curl -fsSL https://claude.ai/install.sh | bash",
      },
      fallbacks: {
        win32: ["winget install Anthropic.ClaudeCode"],
        darwin: ["brew install --cask claude-code"],
      },
      warnings: [
        "npm install is deprecated for Claude Code. Do not use npm install -g @anthropic-ai/claude-code.",
      ],
    },
    networkRequirements: {
      testUrls: ["https://claude.ai", "https://github.com/anthropics/claude-code"],
      notes: [
        "Claude Code requires direct access to claude.ai. If the network cannot reach it, installation will likely fail.",
      ],
    },
    firstRun: {
      manualSteps: [
        "Run claude once and complete the official login flow.",
        "Confirm ~/.claude/settings.json exists after login.",
      ],
    },
    verifyCommand: {
      command: "claude --version",
    },
    paths: {
      command: "claude",
      versionArgs: ["--version"],
      configDir: "~/.claude",
      configFile: "~/.claude/settings.json",
      candidates: {
        win32: [
          "%USERPROFILE%/.local/bin/claude.exe",
          "%APPDATA%/npm/claude.cmd",
          "%LOCALAPPDATA%/Microsoft/WinGet/Links/claude.exe",
        ],
        darwin: ["/usr/local/bin/claude", "/opt/homebrew/bin/claude", "~/.local/bin/claude"],
      },
    },
    source: {
      reference: "EchoBird public install metadata",
      files: ["docs/api/tools/install/claudecode.json", "tools/claudecode/paths.json"],
    },
  },
  {
    id: "codex",
    displayName: "Codex CLI",
    required: false,
    dependsOn: ["node", "npm"],
    install: {
      recommended: {
        win32: "npm install -g @openai/codex@latest",
        darwin: "npm install -g @openai/codex@latest",
      },
      fallbacks: {
        win32: ["npm install -g @openai/codex@latest --registry=https://registry.npmmirror.com"],
        darwin: ["bun add -g @openai/codex"],
      },
      warnings: [
        "The npm package name is exactly @openai/codex. Do NOT install 'codex' alone.",
        "Codex CLI requires Node.js and npm before installation.",
      ],
    },
    networkRequirements: {
      testUrls: ["https://registry.npmjs.org/@openai/codex", "https://github.com/openai/codex"],
      notes: ["Use an npm mirror only when npm registry access is slow or blocked."],
    },
    identityGuard: {
      warnings: [
        "Do NOT install 'codex' alone.",
        "Codex CLI is OpenAI, not Claude Code, OpenCode, or GitHub Copilot.",
      ],
    },
    verifyCommand: {
      command: "codex --version",
    },
    paths: {
      command: "codex",
      versionArgs: ["--version"],
      configDir: "~/.codex",
      configFile: "~/.codex/config.toml",
      candidates: {
        win32: [
          "%APPDATA%/npm/codex.cmd",
          "%USERPROFILE%/scoop/shims/codex.exe",
          "%USERPROFILE%/.local/bin/codex.exe",
          "%LOCALAPPDATA%/pnpm/codex.exe",
        ],
        darwin: [
          "/usr/local/bin/codex",
          "/opt/homebrew/bin/codex",
          "~/.bun/bin/codex",
          "~/.local/bin/codex",
          "~/.npm-global/bin/codex",
        ],
      },
    },
    source: {
      reference: "EchoBird public install metadata",
      files: ["docs/api/tools/install/codex.json", "tools/codex/paths.json"],
    },
  },
  {
    id: "openclaw",
    displayName: "OpenClaw",
    required: false,
    dependsOn: ["node", "npm"],
    install: {
      recommended: {
        win32: "npm install -g openclaw@latest",
        darwin: "npm install -g openclaw@latest",
      },
      fallbacks: {
        win32: ["npm install -g openclaw@latest --registry=https://registry.npmmirror.com"],
        darwin: ["npm install -g openclaw@latest --registry=https://registry.npmmirror.com"],
      },
      warnings: [
        "OpenClaw requires Node.js >= 22.14.0. Verify Node before installing.",
        "Do not run interactive onboarding from Agent-Deck; hand it to the user's terminal.",
      ],
      installFlow: {
        summary: "Install the npm package, then complete OpenClaw's own interactive onboarding manually.",
        agentSteps: [
          "Verify Node.js is >= 22.14.0 before install.",
          "Install openclaw with npm.",
          "Do NOT attempt to run `openclaw onboard` from Agent-Deck because it is interactive and can hang.",
          "Tell the user to run `openclaw onboard` once in their own terminal, then refresh readiness.",
        ],
        tellUser: [
          "OpenClaw installation is not complete until onboarding has run.",
          "Onboarding must happen in the user's own terminal.",
        ],
      },
    },
    networkRequirements: {
      testUrls: ["https://registry.npmjs.org", "https://github.com/openclaw/openclaw"],
      mirrors: {
        npm: "npm install -g openclaw@latest --registry=https://registry.npmmirror.com",
      },
    },
    firstRun: {
      manualSteps: ["Run openclaw onboard in your own terminal.", "Refresh Agent-Deck readiness."],
      signals: {
        paths: ["~/.openclaw", "~/.config/openclaw"],
      },
    },
    manualHandoff: {
      required: true,
      reason: "OpenClaw onboard is interactive and must run in the user's own terminal.",
      steps: ["Run openclaw onboard.", "Complete the prompts.", "Refresh Agent-Deck readiness."],
    },
    verifyCommand: {
      command: "openclaw --version",
    },
    paths: {
      command: "openclaw",
      versionArgs: ["--version"],
      commandAliases: {
        win32: ["openclaw.cmd", "openclaw"],
      },
      configDir: "~/.openclaw",
      candidates: {
        win32: ["%APPDATA%/npm/openclaw.cmd", "%USERPROFILE%/.bun/bin/openclaw.exe", "%LOCALAPPDATA%/pnpm/openclaw.exe"],
        darwin: ["/opt/homebrew/bin/openclaw", "/usr/local/bin/openclaw", "~/.bun/bin/openclaw", "~/.npm-global/bin/openclaw"],
      },
    },
    source: {
      reference: "EchoBird public install metadata",
      files: ["docs/api/tools/install/openclaw.json", "tools/openclaw/paths.json"],
    },
  },
  {
    id: "hermes",
    displayName: "Hermes Desktop",
    required: false,
    install: {
      recommended: {
        win32: "Install Hermes Desktop from https://hermes-agent.nousresearch.com/desktop",
        darwin: "Install Hermes Desktop from https://hermes-agent.nousresearch.com/desktop",
      },
      fallbacks: {
        win32: ["Use the China-mirror fallback only after the official installer fails or hangs."],
        darwin: ["Use the China-mirror fallback only after the official installer fails or hangs."],
      },
      warnings: [
        "Hermes' official installer is a bootstrapper; in restricted networks it can hang while fetching dependencies.",
        "Default to the official installer and switch to mirrors only after a user-reported failure.",
      ],
      installFlow: {
        summary: "Default to the official installer; if it fails or hangs, re-run via the documented mirror fallback.",
        agentSteps: [
          "Use the official Hermes installer first.",
          "Tell the user to report a failure or hang so Agent-Deck can switch to mirror instructions.",
          "For fallback, mirror PyPI, uv Python, npm, Node, Electron, Playwright, and GitHub raw/clone access.",
        ],
        tellUser: [
          "One Hermes install provides both the desktop GUI and the hermes CLI.",
          "If the installer hangs, use the mirror fallback instead of retrying blindly.",
        ],
      },
    },
    networkRequirements: {
      testUrls: ["https://hermes-agent.nousresearch.com/desktop", "https://github.com/NousResearch/hermes-agent"],
      notes: [
        "Do not gate installation on probing these hosts; they explain which fallback mirrors map to which download hop.",
      ],
      mirrors: {
        github_raw: "https://cdn.jsdelivr.net/gh/NousResearch/hermes-agent@main/",
        github_clone: "Use a verified ghproxy-class proxy with git insteadOf.",
        pypi: "https://pypi.tuna.tsinghua.edu.cn/simple",
        npm: "https://registry.npmmirror.com",
        node: "https://registry.npmmirror.com/-/binary/node/",
        electron: "https://registry.npmmirror.com/-/binary/electron/",
        playwright: "https://registry.npmmirror.com/-/binary/playwright",
        pythonBuildStandalone: "https://registry.npmmirror.com/-/binary/python-build-standalone",
      },
    },
    firstRun: {
      manualSteps: ["Launch Hermes Desktop and complete its first-run flow.", "Refresh Agent-Deck readiness."],
    },
    manualHandoff: {
      required: true,
      reason: "Hermes Desktop uses a GUI installer and first-run flow that the user must complete.",
      steps: ["Run the official Hermes installer.", "Complete the GUI flow.", "Refresh Agent-Deck readiness."],
    },
    verifyCommand: {
      command: "hermes --version",
    },
    paths: {
      command: "hermes",
      versionArgs: ["--version"],
      commandAliases: {
        win32: ["hermes.cmd", "hermes"],
      },
      candidates: {
        win32: ["%LOCALAPPDATA%/hermes/hermes.cmd", "%APPDATA%/npm/hermes.cmd"],
        darwin: ["/opt/homebrew/bin/hermes", "/usr/local/bin/hermes"],
      },
    },
    source: {
      reference: "EchoBird public install metadata",
      files: ["docs/api/tools/install/hermes.json", "tools/hermes/paths.json"],
    },
  },
  {
    id: "codex_desktop",
    displayName: "Codex Desktop",
    required: false,
    install: {
      recommended: {
        win32: "Install Codex Desktop from Microsoft Store or https://openai.com/codex",
        darwin: "Install Codex Desktop from https://openai.com/codex",
      },
      warnings: ["Codex Desktop shares ~/.codex config with Codex CLI."],
    },
    firstRun: {
      manualSteps: ["Open Codex Desktop and complete official login."],
    },
    paths: {
      command: "",
      configDir: "~/.codex",
      configFile: "~/.codex/config.toml",
      candidates: {
        win32: ["%LOCALAPPDATA%/OpenAI/Codex", "%LOCALAPPDATA%/Programs/Codex/Codex.exe"],
        darwin: ["~/Library/Application Support/OpenAI/Codex", "/Applications/Codex.app/Contents/MacOS/Codex"],
      },
    },
    source: {
      reference: "EchoBird public install metadata",
      files: ["docs/api/tools/install/codexdesktop.json", "tools/codexdesktop/paths.json"],
    },
  },
];

function emptyObject(value) {
  return value && typeof value === "object" ? value : {};
}

function emptyArray(value) {
  return Array.isArray(value) ? value : [];
}

export function normalizeInstallMetadata(raw) {
  const install = emptyObject(raw.install);
  const network = emptyObject(raw.networkRequirements || raw.network_requirements);
  const identity = emptyObject(raw.identityGuard || raw.identity_guard);
  const firstRun = emptyObject(raw.firstRun || raw.first_run);
  const manualHandoff = emptyObject(raw.manualHandoff || raw.manual_handoff);
  const verifyCommand = emptyObject(raw.verifyCommand || raw.verify_command);
  const paths = emptyObject(raw.paths);
  const installFlow = emptyObject(install.installFlow || install.install_flow);

  return {
    id: raw.id,
    displayName: raw.displayName || raw.name || raw.id,
    required: Boolean(raw.required),
    dependsOn: emptyArray(raw.dependsOn),
    install: {
      recommended: emptyObject(install.recommended),
      fallbacks: emptyObject(install.fallbacks),
      warnings: emptyArray(install.warnings),
      flow: {
        summary: installFlow.summary || "",
        agentSteps: emptyArray(installFlow.agentSteps || installFlow.agent_steps),
        tellUser: emptyArray(installFlow.tellUser || installFlow.tell_user),
      },
    },
    networkRequirements: {
      testUrls: emptyArray(network.testUrls || network.test_urls),
      notes: emptyArray(network.notes),
      mirrors: emptyObject(network.mirrors),
    },
    identityGuard: {
      warnings: emptyArray(identity.warnings),
      description: identity.description || "",
    },
    firstRun: {
      manualSteps: emptyArray(firstRun.manualSteps || firstRun.manual_steps),
      description: firstRun.description || "",
      signals: {
        paths: emptyArray(firstRun.signals?.paths),
      },
    },
    manualHandoff: {
      required: Boolean(manualHandoff.required),
      reason: manualHandoff.reason || "",
      steps: emptyArray(manualHandoff.steps),
    },
    verifyCommand: {
      command: verifyCommand.command || "",
      successPattern: verifyCommand.successPattern || verifyCommand.success_pattern || "",
    },
    paths: {
      command: paths.command || "",
      versionArgs: emptyArray(paths.versionArgs),
      commandAliases: emptyObject(paths.commandAliases),
      candidates: emptyObject(paths.candidates),
      configDir: paths.configDir || "",
      configFile: paths.configFile || "",
    },
    source: raw.source || {
      reference: "Agent-Deck metadata",
      files: [],
    },
  };
}

export function listToolMetadata() {
  return rawTools.map(normalizeInstallMetadata);
}

export function getToolMetadata(id) {
  const tool = listToolMetadata().find((entry) => entry.id === id);
  if (!tool) {
    throw new Error(`Unknown tool metadata: ${id}`);
  }
  return tool;
}
