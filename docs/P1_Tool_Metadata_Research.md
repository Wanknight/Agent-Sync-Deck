# P1 Tool Metadata Research

Date: 2026-07-08
Scope: metadata draft for the P1 cross-platform install queue. This document is research only and does not implement an executor.

## Model Alignment

Use the roadmap's authorization model as first-class metadata:

- `capabilityType`: `installable`, `detect-only`, `manual-download`, or `manual-config`.
- `executionClass`: `auto-safe`, `confirm-required`, `manual-config`, `blocked`, or `excluded`.
- Any administrator privilege, GUI app launch, shell profile edit, PATH mutation, system setting change, login, API key, token, or env var step must be visible and separately confirmed.
- Desktop apps should default to `manual-download` unless a package manager path gives reliable install and verify semantics.
- MCP and plugin entries must expose lifecycle independently: `declared`, `dependency-installed`, `configured`, `verified`, `blocked`, `excluded`.

## Metadata Proposals

### Codex CLI

- `id`: `codex`
- `displayName`: `Codex CLI`
- `category`: `agent-cli`
- `platforms`: `win32`, `darwin`
- `capabilityType`: `installable`
- `recommendedInstall`:
  - `win32`: `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"`
  - `darwin`: `curl -fsSL https://chatgpt.com/codex/install.sh | sh`
- `fallbackInstall`:
  - `win32`: `npm install -g @openai/codex`, or download the Windows release artifact when official release metadata exposes one.
  - `darwin`: `npm install -g @openai/codex`, `brew install --cask codex`, or download the macOS GitHub release tarball.
- `verify`: `codex --version`; optional first-run check is presence of `~/.codex/config.toml` or `~/.codex/auth.json`.
- `dependencies`: none for standalone installer; `node` + `npm` for npm fallback; Homebrew for cask fallback.
- `expectedConfigPaths`: `~/.codex/config.toml`, `~/.codex/auth.json`, `~/.codex/skills`, `~/.codex/plugins`, `~/.codex/logs` if present.
- `mayNeedAdmin`: `false` for user-level standalone/npm installs; `true/confirm` if installer or package manager targets protected directories.
- `mayMutatePathOrSettings`: `true`; installer/package managers can place shims on PATH.
- `requiresIdentityOrSecret`: ChatGPT login or API key required on first run; never migrate `auth.json`.
- `executionClass`: `auto-safe` for standalone installer or npm install after batch approval; `manual-config` for first-run auth.
- `notes`: Official docs now prefer standalone installers and mention unattended macOS/Linux via `CODEX_NON_INTERACTIVE=1`. Current `app/tool-metadata.mjs` still recommends npm first; P1 should consider switching recommended install to the official standalone path.

Sources: OpenAI Codex CLI docs list standalone Windows/macOS commands, npm and Homebrew options, and first-run sign-in guidance. The GitHub README also lists installers and release archive fallbacks.

### Codex Desktop

- `id`: `codex_desktop`
- `displayName`: `Codex Desktop`
- `category`: `desktop-app`
- `platforms`: `win32`, `darwin`
- `capabilityType`: `manual-download`
- `recommendedInstall`:
  - `win32`: download/install from the Microsoft Store link exposed by the official Codex app page.
  - `darwin`: download official Apple Silicon or Intel build from the Codex app page.
- `fallbackInstall`: use `codex app` from Codex CLI if the CLI exposes/keeps that launcher path; otherwise manual download only.
- `verify`: detect app/data paths; there may be no stable CLI verify command for Desktop itself.
- `dependencies`: none for app install; Git is recommended for worktree/Git functionality.
- `expectedConfigPaths`: `~/.codex/config.toml`, `~/.codex/auth.json`, Windows `%LOCALAPPDATA%/OpenAI/Codex`, macOS `~/Library/Application Support/OpenAI/Codex`, macOS `/Applications/Codex.app`.
- `mayNeedAdmin`: `false` for per-user Store/app install in common cases; `true/confirm` if OS installer requires elevation.
- `mayMutatePathOrSettings`: `true`; may register app handlers, local runtime paths, permissions, notifications, or shell integrations.
- `requiresIdentityOrSecret`: ChatGPT login or API key on first launch; never migrate login state.
- `executionClass`: `manual-download` plus `manual-config` for login.
- `notes`: Keep separate from Codex CLI even if they share `~/.codex`. App install and GUI permission prompts are not a low-risk CLI install step.

Sources: OpenAI Codex app docs state that the app is available on macOS and Windows, links macOS/Windows downloads, and requires sign-in after installation.

### Claude Code CLI

- `id`: `claude`
- `displayName`: `Claude Code CLI`
- `category`: `agent-cli`
- `platforms`: `win32`, `darwin`
- `capabilityType`: `installable`
- `recommendedInstall`:
  - `win32`: `irm https://claude.ai/install.ps1 | iex`
  - `darwin`: `curl -fsSL https://claude.ai/install.sh | bash`
- `fallbackInstall`:
  - `win32`: `winget install Anthropic.ClaudeCode`
  - `darwin`: `brew install --cask claude-code`
- `verify`: `claude --version`; deeper check `claude doctor`.
- `dependencies`: Git for Windows is recommended on native Windows for Bash tool support; Homebrew or WinGet for fallback paths.
- `expectedConfigPaths`: `~/.claude/settings.json`, `~/.claude.json`, `~/.claude/plugins`, `~/.claude/commands`, `~/.claude/projects`.
- `mayNeedAdmin`: native installer says Windows native install does not need Administrator; WinGet/Homebrew may require package-manager permissions.
- `mayMutatePathOrSettings`: `true`; native/package-manager installs can create shims and auto-update state. Settings may include shell choice, Git Bash path, and updater env vars.
- `requiresIdentityOrSecret`: Claude Code account or supported API/provider setup required after install.
- `executionClass`: `auto-safe` for official native/package-manager install after batch approval; `manual-config` for login/provider configuration.
- `notes`: Current metadata already warns not to use deprecated npm global install. Keep that warning.

Sources: Anthropic docs list native installer, Homebrew, WinGet, supported platforms, Windows setup details, `claude --version`, `claude doctor`, and authentication requirements.

### CC-Switch

- `id`: `cc_switch`
- `displayName`: `CC-Switch`
- `category`: `desktop-app`
- `platforms`: `win32`, `darwin`
- `capabilityType`: `manual-download` on Windows, `installable` or `manual-download` on macOS.
- `recommendedInstall`:
  - `win32`: download latest `CC-Switch-v{version}-Windows.msi` or portable zip from GitHub Releases.
  - `darwin`: `brew install --cask cc-switch`.
- `fallbackInstall`:
  - `win32`: portable zip from GitHub Releases.
  - `darwin`: download `.dmg` from GitHub Releases.
- `verify`: detect app install and data directory; macOS can also check `/Applications/CC Switch.app` if cask install is used.
- `dependencies`: none for release build; Homebrew for macOS cask.
- `expectedConfigPaths`: `~/.cc-switch/cc-switch.db`, `~/.cc-switch/settings.json`, `~/.cc-switch/backups/`, `~/.cc-switch/skills/`, `~/.cc-switch/skill-backups/`.
- `mayNeedAdmin`: `true/confirm` for MSI or `/Applications` install depending OS policy.
- `mayMutatePathOrSettings`: `true`; provider switching writes live config files for supported tools and may affect MCP/prompts/skills.
- `requiresIdentityOrSecret`: no CC-Switch account required, but managed providers may contain API keys/endpoints/account choices.
- `executionClass`: `manual-download` for Windows; `confirm-required` for macOS cask install; `manual-config` for importing/switching providers.
- `notes`: Not an Agent-Deck runtime dependency. Treat as detectable/interoperable tool. Never auto-run provider switching from Agent-Deck.

Sources: CC-Switch README describes supported tools, Releases/MSI/portable zip, macOS Homebrew and dmg install paths, data storage, and config switching behavior.

### Cockpit Tools

- `id`: `cockpit_tools`
- `displayName`: `Cockpit Tools`
- `category`: `desktop-app`
- `platforms`: `win32`, `darwin`
- `capabilityType`: `manual-download` on Windows, `manual-download` or `installable` on macOS.
- `recommendedInstall`:
  - `win32`: download `.msi` or `.exe` from GitHub Releases.
  - `darwin`: manual `.dmg` from GitHub Releases.
- `fallbackInstall`:
  - `darwin`: `brew tap jlcodes99/cockpit-tools https://github.com/jlcodes99/cockpit-tools && brew install --cask cockpit-tools`.
  - `darwin`: `brew install --cask --no-quarantine cockpit-tools` only as a manual troubleshooting option.
- `verify`: detect app/data directory and optional local WebSocket health on `127.0.0.1:19528` if enabled.
- `dependencies`: none for release build; Homebrew for cask fallback.
- `expectedConfigPaths`: `~/.antigravity_cockpit`, `~/.codex/auth.json` as a source it reads/syncs, system app data directory `com.antigravity.cockpit-tools`, configurable WebSocket port default `19528`.
- `mayNeedAdmin`: `true/confirm` for installer or macOS quarantine/permission remediation.
- `mayMutatePathOrSettings`: `true`; can write account projections, launch apps, start local WebSocket, and manage multiple client instances.
- `requiresIdentityOrSecret`: yes for imported OAuth/token/account material managed by Cockpit Tools; Agent-Deck must not migrate or synthesize these.
- `executionClass`: `manual-download`; `manual-config` for account import, WebSocket enablement, and app launch paths.
- `notes`: Strong privacy boundary: Cockpit Tools is an account manager. Agent-Deck should detect and document presence, not automate account migration.

Sources: Cockpit Tools README lists supported platforms, manual Releases installation, macOS Homebrew commands, default local WebSocket port, data locations, privacy notes, and token/account cautions.

### agentmemory MCP

- `id`: `agentmemory_mcp`
- `displayName`: `agentmemory MCP`
- `category`: `mcp`
- `platforms`: `win32`, `darwin`
- `capabilityType`: `manual-config`
- `recommendedInstall`: unknown; no official package/source was found in the repo or public search during this pass.
- `fallbackInstall`: restore only declaration metadata from Deck profile and ask user to provide official command/package source.
- `verify`: unknown; proposed v1 generic checks are MCP declaration present plus a lightweight MCP startup probe once command/args are known.
- `dependencies`: unknown; likely Node/Python/uv/pipx or local binary depending implementation.
- `expectedConfigPaths`: Codex `~/.codex/config.toml` under `[mcp_servers.*]`; Claude `~/.claude/settings.json` MCP sections; any declared memory DB/vector store path must be treated as state and reviewed separately.
- `mayNeedAdmin`: unknown, default `false` unless dependency installer says otherwise.
- `mayMutatePathOrSettings`: `true`; configuring MCP mutates agent config. Memory data may create local DB/index files.
- `requiresIdentityOrSecret`: unknown; if API key, token, env var, or remote DB credential is required, classify that substep as `manual-config`.
- `executionClass`: `manual-config`
- `risks`: Name is ambiguous. Do not auto-install a package by approximate npm/PyPI name.
- `lifecycle`:
  - `declared`: source profile contains server name, command, args, env key names, target agents.
  - `dependency-installed`: only when exact package/binary identity is known and present.
  - `configured`: command/args paths exist and required non-secret settings are present; secrets remain user-provided.
  - `verified`: MCP startup/handshake succeeds.
  - `blocked`: missing official source, runtime, command, env, or memory store.
  - `excluded`: raw memory DB, caches, secrets, logs, or opaque state unless explicitly declared safe.

### codegraph MCP

- `id`: `codegraph_mcp`
- `displayName`: `CodeGraph MCP`
- `category`: `mcp`
- `platforms`: `win32`, `darwin`
- `capabilityType`: `installable`
- `recommendedInstall`:
  - `win32`: `irm https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.ps1 | iex`
  - `darwin`: `curl -fsSL https://raw.githubusercontent.com/colbymchenry/codegraph/main/install.sh | sh`
- `fallbackInstall`: `npm i -g @colbymchenry/codegraph` on either platform when Node/npm exists; `npx @colbymchenry/codegraph` for one-off install/configure flow.
- `verify`: `codegraph --version`; `codegraph status` inside a repo; `codegraph serve --mcp` as startup check; project readiness requires `.codegraph/`.
- `dependencies`: none for standalone installer; Node/npm for npm fallback.
- `expectedConfigPaths`: Codex `~/.codex/config.toml` with `[mcp_servers.codegraph] command = "codegraph" args = ["serve", "--mcp"]`; Claude `~/.claude/settings.json` MCP config/permissions; per-project `.codegraph/`.
- `mayNeedAdmin`: usually `false` for user-level installer/npm; confirm if global npm prefix is protected.
- `mayMutatePathOrSettings`: `true`; installer puts `codegraph` on PATH, `codegraph install` mutates agent MCP config, `codegraph init` creates `.codegraph/`.
- `requiresIdentityOrSecret`: no account/API key required for local index.
- `executionClass`: `auto-safe` for CLI install; `confirm-required` for agent config mutation via `codegraph install`; `confirm-required` for per-repo `.codegraph/` creation.
- `risks`: On Windows PowerShell, npm `.ps1` shim can be blocked by execution policy; verify via `cmd /c codegraph --version` or direct `.cmd` when needed. `.codegraph/` is generated state and should not be blindly restored.
- `lifecycle`:
  - `declared`: target agent config references `codegraph serve --mcp`.
  - `dependency-installed`: `codegraph --version` works.
  - `configured`: target agent MCP config present.
  - `verified`: MCP startup succeeds and `codegraph status` works for initialized repos.
  - `blocked`: missing CLI, missing config, unsupported repo, stale lock, or no `.codegraph/`.
  - `excluded`: generated `.codegraph/` indexes by default unless profile explicitly marks them safe to regenerate instead of restore.

Sources: CodeGraph README documents standalone installers, npm fallback, `codegraph install`, `codegraph init`, PATH note, uninstall behavior, and supported agents.

### kimi webbridge plugin

- `id`: `kimi_webbridge_plugin`
- `displayName`: `kimi webbridge plugin`
- `category`: `bridge`
- `platforms`: `win32`, `darwin`
- `capabilityType`: `manual-config`
- `recommendedInstall`: unknown; no official package/source was found in the repo or public search during this pass.
- `fallbackInstall`: restore only plugin declaration metadata and require user-provided official install source or existing Deck profile source URL.
- `verify`: unknown; proposed v1 generic method is declaration present plus bridge health check URL/command if the plugin declares one.
- `dependencies`: likely browser extension/plugin runtime or local bridge service, but exact runtime is unknown.
- `expectedConfigPaths`: Codex `~/.codex/plugins` if implemented as Codex plugin; Claude `~/.claude/plugins` if implemented as Claude plugin; possible browser extension/app config paths must remain manual until known.
- `mayNeedAdmin`: unknown; default `false` unless browser/OS install requires elevated permission.
- `mayMutatePathOrSettings`: `true`; bridge plugins may mutate agent plugin config, browser permissions, local ports, or host app settings.
- `requiresIdentityOrSecret`: likely Kimi account/session/API key or browser login; classify as `manual-config` and never migrate cookies/tokens.
- `executionClass`: `manual-config`
- `risks`: High ambiguity and likely identity/browser-session boundary. Do not auto-install or launch.
- `lifecycle`:
  - `declared`: source profile contains plugin id, source URL, target agent, bridge command/URL/manifest.
  - `dependency-installed`: plugin folder/extension/bridge binary exists.
  - `configured`: target agent knows plugin and required local port/path/account mode is selected.
  - `verified`: bridge health check or agent plugin discovery succeeds.
  - `blocked`: missing source, browser extension, bridge service, or login.
  - `excluded`: cookies, browser profile state, OAuth/session tokens, local caches, sensitive logs.

## Open Questions

1. `agentmemory MCP`: What is the canonical official repo/package, install command, config schema, and verify command?
2. `kimi webbridge plugin`: What is the canonical official repo/package, host agent, runtime type, install command, and health check?
3. `Codex Desktop`: Is there a stable Windows silent install/detect path beyond Microsoft Store, and is `codex app` intended as a supported install/launch fallback?
4. `CC-Switch`: Should Agent-Deck treat macOS `brew install --cask cc-switch` as `confirm-required` installable, or keep all third-party desktop apps as `manual-download` in v1?
5. `Cockpit Tools`: Is Homebrew cask trusted enough for v1, given the README says manual download is recommended and mentions Gatekeeper/quarantine remediation?

## v1 Execution Recommendations

`auto-safe` candidates after batch approval:

- Codex CLI standalone installer or npm fallback when package identity is exact.
- Claude Code native installer, WinGet, or Homebrew cask.
- CodeGraph CLI install only; do not include `codegraph install` or `codegraph init` in the same auto-safe bucket.

`confirm-required` candidates:

- `codegraph install` because it mutates Codex/Claude MCP config.
- `codegraph init` because it creates per-repo `.codegraph/`.
- macOS Homebrew cask install for CC-Switch if the product decides package-manager desktop installs are acceptable.

`manual-download` / `manual-config` in v1:

- Codex Desktop: manual-download plus manual login.
- CC-Switch Windows and provider import/switching.
- Cockpit Tools all platforms, especially account import, WebSocket enablement, and launch-path configuration.
- agentmemory MCP until canonical source is confirmed.
- kimi webbridge plugin until canonical source and identity/session boundary are confirmed.

## Source Notes

- OpenAI Codex CLI docs: https://developers.openai.com/codex/cli
- OpenAI Codex app docs: https://developers.openai.com/codex/app
- OpenAI Codex GitHub README: https://github.com/openai/codex
- Anthropic Claude Code setup docs: https://code.claude.com/docs/en/setup
- CC-Switch GitHub README: https://github.com/farion1231/cc-switch
- Cockpit Tools GitHub README: https://github.com/jlcodes99/cockpit-tools
- CodeGraph GitHub README: https://github.com/colbymchenry/codegraph
