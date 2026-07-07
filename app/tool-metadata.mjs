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
    category: "agent-cli",
    platforms: ["win32", "darwin"],
    capabilityType: "installable",
    executionClass: "auto-safe",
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
    authorization: {
      mayMutatePathOrSettings: true,
      requiresIdentityOrSecret: true,
      requiresSeparateConfirmation: true,
      notes: ["First-run authentication stays manual."],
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
    category: "agent-cli",
    platforms: ["win32", "darwin"],
    capabilityType: "installable",
    executionClass: "auto-safe",
    required: false,
    install: {
      recommended: {
        win32: "powershell -ExecutionPolicy ByPass -c \"irm https://chatgpt.com/codex/install.ps1 | iex\"",
        darwin: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
      },
      fallbacks: {
        win32: ["npm install -g @openai/codex@latest", "npm install -g @openai/codex@latest --registry=https://registry.npmmirror.com"],
        darwin: ["npm install -g @openai/codex@latest", "brew install --cask codex", "bun add -g @openai/codex"],
      },
      warnings: [
        "The npm package name is exactly @openai/codex. Do NOT install 'codex' alone.",
        "Prefer the official standalone Codex installer; npm is a fallback only.",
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
    authorization: {
      mayMutatePathOrSettings: true,
      requiresIdentityOrSecret: true,
      requiresSeparateConfirmation: true,
      notes: ["First-run ChatGPT login or API key setup stays manual."],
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
    category: "desktop-app",
    platforms: ["win32", "darwin"],
    capabilityType: "manual-download",
    executionClass: "manual-config",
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
    authorization: {
      mayNeedAdmin: true,
      mayMutatePathOrSettings: true,
      requiresIdentityOrSecret: true,
      requiresSeparateConfirmation: true,
      notes: ["Desktop app installation and OS permission prompts stay outside auto-safe execution."],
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
  {
    id: "cc_switch",
    displayName: "CC-Switch",
    category: "desktop-app",
    platforms: ["win32", "darwin"],
    capabilityType: "manual-download",
    executionClass: "manual-config",
    required: false,
    install: {
      recommended: {
        win32: "Download CC-Switch Windows MSI or portable zip from GitHub Releases.",
        darwin: "brew install --cask cc-switch",
      },
      fallbacks: {
        win32: ["Use the portable zip from GitHub Releases."],
        darwin: ["Download the CC-Switch dmg from GitHub Releases."],
      },
      warnings: [
        "CC-Switch can modify provider, MCP, prompt, and skill configuration for supported tools.",
        "Do not auto-run provider switching from Agent-Deck.",
      ],
    },
    verifyCommand: {
      command: "",
    },
    firstRun: {
      manualSteps: ["Install or open CC-Switch.", "Review provider configuration manually.", "Refresh Agent-Deck readiness."],
    },
    manualHandoff: {
      required: true,
      reason: "CC-Switch provider switching can mutate live agent configuration and must remain user-controlled.",
      steps: ["Install CC-Switch.", "Review providers.", "Do not import or switch providers from Agent-Deck automatically."],
    },
    authorization: {
      mayNeedAdmin: true,
      mayMutatePathOrSettings: true,
      requiresIdentityOrSecret: true,
      requiresSeparateConfirmation: true,
      notes: ["Provider import/switching may touch API endpoints, keys, and agent config."],
    },
    paths: {
      command: "",
      configDir: "~/.cc-switch",
      configFile: "~/.cc-switch/settings.json",
      candidates: {
        win32: ["%USERPROFILE%/.cc-switch/cc-switch.db", "%LOCALAPPDATA%/Programs/CC-Switch"],
        darwin: ["~/.cc-switch/cc-switch.db", "/Applications/CC Switch.app"],
      },
    },
    source: {
      reference: "P1 tool metadata research",
      files: ["docs/P1_Tool_Metadata_Research.md"],
    },
  },
  {
    id: "cockpit_tools",
    displayName: "Cockpit Tools",
    category: "desktop-app",
    platforms: ["win32", "darwin"],
    capabilityType: "manual-download",
    executionClass: "manual-config",
    required: false,
    install: {
      recommended: {
        win32: "Download Cockpit Tools installer from GitHub Releases.",
        darwin: "Download Cockpit Tools dmg from GitHub Releases.",
      },
      fallbacks: {
        darwin: ["brew tap jlcodes99/cockpit-tools https://github.com/jlcodes99/cockpit-tools && brew install --cask cockpit-tools"],
      },
      warnings: [
        "Cockpit Tools manages account material and local app bridges; Agent-Deck must not migrate or synthesize those accounts.",
      ],
    },
    firstRun: {
      manualSteps: ["Install Cockpit Tools.", "Configure account import and local bridge settings manually.", "Refresh Agent-Deck readiness."],
    },
    manualHandoff: {
      required: true,
      reason: "Cockpit Tools manages account and token-adjacent flows that remain outside Agent-Deck automation.",
      steps: ["Install Cockpit Tools.", "Complete its account setup manually.", "Refresh Agent-Deck readiness."],
    },
    authorization: {
      mayNeedAdmin: true,
      mayMutatePathOrSettings: true,
      requiresIdentityOrSecret: true,
      requiresSeparateConfirmation: true,
      notes: ["Account import, WebSocket enablement, and app launch paths are manual-config steps."],
    },
    paths: {
      command: "",
      configDir: "~/.antigravity_cockpit",
      candidates: {
        win32: ["%USERPROFILE%/.antigravity_cockpit", "%LOCALAPPDATA%/com.antigravity.cockpit-tools"],
        darwin: ["~/.antigravity_cockpit", "~/Library/Application Support/com.antigravity.cockpit-tools", "/Applications/Cockpit Tools.app"],
      },
    },
    source: {
      reference: "P1 tool metadata research",
      files: ["docs/P1_Tool_Metadata_Research.md"],
    },
  },
  {
    id: "agentmemory_mcp",
    displayName: "agentmemory MCP",
    category: "mcp",
    platforms: ["win32", "darwin"],
    capabilityType: "manual-config",
    executionClass: "manual-config",
    required: false,
    install: {
      recommended: {
        default: "Restore declaration only; provide the canonical agentmemory MCP package or command manually.",
      },
      warnings: ["agentmemory MCP source is ambiguous; do not auto-install by approximate package name."],
    },
    manualHandoff: {
      required: true,
      reason: "agentmemory MCP requires user-provided canonical source and any memory store or credential configuration.",
      steps: ["Restore the MCP declaration.", "Confirm command, args, and env names.", "Provide secrets through the target agent's official config flow.", "Verify MCP startup manually."],
    },
    authorization: {
      mayMutatePathOrSettings: true,
      requiresIdentityOrSecret: true,
      requiresSeparateConfirmation: true,
      notes: ["Memory databases, raw memory stores, secrets, and logs are excluded unless explicitly declared safe."],
    },
    lifecycle: {
      declared: "Source profile contains server name, command, args, env key names, and target agents.",
      dependencyInstalled: "Only when exact package or binary identity is known and present.",
      configured: "Command and paths exist; secrets are supplied manually by the user.",
      verified: "MCP startup or handshake succeeds.",
      blocked: "Missing official source, runtime, command, env, or memory store.",
      excluded: "Secrets, raw memory databases, caches, logs, and opaque state are excluded by default.",
    },
    paths: {
      command: "",
      candidates: {},
    },
    source: {
      reference: "P1 tool metadata research",
      files: ["docs/P1_Tool_Metadata_Research.md"],
    },
  },
  {
    id: "codegraph_mcp",
    displayName: "CodeGraph MCP",
    category: "mcp",
    platforms: ["win32", "darwin"],
    capabilityType: "installable",
    executionClass: "confirm-required",
    required: false,
    install: {
      recommended: {
        win32: "irm https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.ps1 | iex",
        darwin: "curl -fsSL https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.sh | sh",
      },
      fallbacks: {
        win32: ["npm i -g @colbymchenry/codegraph", "npx @colbymchenry/codegraph"],
        darwin: ["npm i -g @colbymchenry/codegraph", "npx @colbymchenry/codegraph"],
      },
      warnings: ["codegraph install mutates agent MCP configuration; codegraph init creates per-repository generated state."],
    },
    verifyCommand: {
      command: "codegraph --version",
    },
    authorization: {
      mayMutatePathOrSettings: true,
      requiresSeparateConfirmation: true,
      notes: ["CLI install can be planned, but agent config mutation and per-repo init require separate confirmation."],
    },
    lifecycle: {
      declared: "Target agent config references codegraph serve --mcp.",
      dependencyInstalled: "codegraph --version works.",
      configured: "Target agent MCP config is present.",
      verified: "codegraph status works for initialized repositories and MCP startup succeeds.",
      blocked: "Missing CLI, missing config, unsupported repo, stale lock, or no .codegraph directory.",
      excluded: "Generated .codegraph indexes are excluded by default and should be regenerated.",
    },
    paths: {
      command: "codegraph",
      versionArgs: ["--version"],
      commandAliases: {
        win32: ["codegraph.cmd", "codegraph"],
      },
      candidates: {
        win32: ["%APPDATA%/npm/codegraph.cmd", "%USERPROFILE%/.local/bin/codegraph.exe"],
        darwin: ["/opt/homebrew/bin/codegraph", "/usr/local/bin/codegraph", "~/.local/bin/codegraph"],
      },
    },
    source: {
      reference: "P1 tool metadata research",
      files: ["docs/P1_Tool_Metadata_Research.md"],
    },
  },
  {
    id: "kimi_webbridge_plugin",
    displayName: "kimi webbridge plugin",
    category: "bridge",
    platforms: ["win32", "darwin"],
    capabilityType: "manual-config",
    executionClass: "manual-config",
    required: false,
    install: {
      recommended: {
        default: "Restore declaration only; provide the canonical kimi webbridge plugin source manually.",
      },
      warnings: ["kimi webbridge source is ambiguous and may cross browser/session identity boundaries."],
    },
    manualHandoff: {
      required: true,
      reason: "kimi webbridge requires user-confirmed plugin source, host agent, browser/session boundary, and health check.",
      steps: ["Restore the plugin declaration.", "Confirm official source and target agent.", "Configure account or browser login manually.", "Run the plugin health check if declared."],
    },
    authorization: {
      mayMutatePathOrSettings: true,
      requiresIdentityOrSecret: true,
      requiresSeparateConfirmation: true,
      notes: ["Cookies, browser profiles, OAuth tokens, API keys, and bridge caches are excluded."],
    },
    lifecycle: {
      declared: "Source profile contains plugin id, source URL, target agent, bridge command, URL, or manifest.",
      dependencyInstalled: "Plugin folder, browser extension, or bridge binary exists.",
      configured: "Target agent knows the plugin and required local port, path, or account mode is selected.",
      verified: "Bridge health check or agent plugin discovery succeeds.",
      blocked: "Blocked by missing source, browser extension, bridge service, or login.",
      excluded: "Cookies, browser profile state, OAuth tokens, session tokens, caches, and sensitive logs are excluded.",
    },
    paths: {
      command: "",
      candidates: {},
    },
    source: {
      reference: "P1 tool metadata research",
      files: ["docs/P1_Tool_Metadata_Research.md"],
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
  const authorization = emptyObject(raw.authorization);
  const lifecycle = emptyObject(raw.lifecycle);
  const installFlow = emptyObject(install.installFlow || install.install_flow);

  return {
    id: raw.id,
    displayName: raw.displayName || raw.name || raw.id,
    category: raw.category || "foundation",
    platforms: emptyArray(raw.platforms),
    capabilityType: raw.capabilityType || "installable",
    executionClass: raw.executionClass || "auto-safe",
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
    authorization: {
      mayNeedAdmin: Boolean(authorization.mayNeedAdmin),
      mayMutatePathOrSettings: Boolean(authorization.mayMutatePathOrSettings),
      requiresIdentityOrSecret: Boolean(authorization.requiresIdentityOrSecret),
      requiresSeparateConfirmation: Boolean(authorization.requiresSeparateConfirmation),
      notes: emptyArray(authorization.notes),
    },
    lifecycle: {
      declared: lifecycle.declared || "",
      dependencyInstalled: lifecycle.dependencyInstalled || lifecycle.dependency_installed || "",
      configured: lifecycle.configured || "",
      verified: lifecycle.verified || "",
      blocked: lifecycle.blocked || "",
      excluded: lifecycle.excluded || "",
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
