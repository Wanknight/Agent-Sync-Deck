# Agent-Deck v1 Roadmap Design

Date: 2026-07-08
Status: Approved roadmap baseline
Target audience: Small group of technical users

## Product Definition

Agent-Deck v1 is a cross-platform AI Agent workbench assembly and recovery tool for Windows and macOS.

It helps a technical user prepare a new machine, install low-risk AI Agent tools in batches, restore explicit workbench assets, and generate continuation handoffs so work can resume without copying sensitive account state or raw session data.

The first formal release is not a public consumer-grade product. It is a trustworthy technical preview that a small group of technical users can run, understand, debug, and report on.

## North Star

A technical user can use Agent-Deck on a new Windows or macOS machine to complete AI Agent workbench setup, asset recovery, and continuation handoff generation within 30 minutes.

## Product Boundary

Agent-Deck should automate environment setup and low-risk resource recovery. It should not take ownership of account identity.

Agent-Deck may install or restore:

- Git, Node.js, npm, Python, uv, pipx, and related foundation tools.
- Codex CLI and Codex Desktop installation readiness.
- Claude Code CLI installation readiness.
- CC-Switch and Cockpit Tools installation readiness.
- Skills, plugins, commands, prompts, rules, memories, and MCP server declarations.
- Project handoff files and continuation prompts.

Agent-Deck must not automatically migrate:

- Account login state.
- OAuth tokens, API keys, private credentials, or session cookies.
- Raw chat sessions.
- Runtime caches, local databases, and opaque application state.
- Sensitive logs that could contain private context.

Account login remains a user-owned step. Agent-Deck may detect whether login signals exist and may provide official login instructions, but it must not copy or synthesize login state.

## Execution Classes

Every install or restore step must be assigned one execution class.

### auto-safe

Low-risk steps that Agent-Deck can execute in batch.

Examples:

- Installing foundation tools through known package managers.
- Installing non-sensitive CLI tooling with verified package identity.
- Copying ordinary skills or plugins into a new target directory.
- Creating missing non-sensitive directories.

Requirements:

- Show the command or file operation before execution.
- Record logs and exit status.
- Verify after execution when a verify command exists.
- Continue the batch when an independent step fails.

### confirm-required

Steps that can be automated only after explicit user confirmation.

Examples:

- Overwriting or merging an existing skill, rule, prompt, command, or plugin.
- Modifying global agent instructions.
- Applying a restore operation that changes an existing file.

Requirements:

- Show the target path and reason for the change.
- Provide skip, replace, and merge choices when applicable.
- Preserve enough evidence for the restore report.

### manual-config

Steps Agent-Deck can guide but should not complete automatically.

Examples:

- Claude or Codex account login.
- MCP server API keys or environment variables.
- OAuth setup.
- Private repository access.
- Tool-specific first-run flows.

Requirements:

- Provide concise steps.
- Link the step to the blocked capability.
- Re-check readiness after the user completes the step.

### blocked

Steps that cannot proceed because prerequisites are missing.

Examples:

- npm package installation when Node.js or npm is unavailable.
- macOS-only install on Windows.
- Network unavailable for a package source.
- Permission denied.

Requirements:

- Name the blocking prerequisite.
- Provide a fallback path.
- Allow retry after the prerequisite changes.

### excluded

Content that Agent-Deck intentionally refuses to migrate.

Examples:

- Login state.
- Tokens and secrets.
- Raw session stores.
- Caches and local databases.
- Sensitive logs.

Requirements:

- Show excluded categories in the safety boundary.
- Explain why they are excluded.
- Do not provide an override in v1.

## Roadmap

### P0.5: Stabilize The Current Prototype

Goal: Turn the existing read-only prototype into a reliable baseline.

Scope:

- Stabilize readiness API.
- Stabilize deployment plan API.
- Stabilize deck profile scanning.
- Stabilize restore plan preview.
- Stabilize continuity prompt and handoff generation.
- Align UI text, README, and product boundaries.
- Keep the existing automated tests passing.

Acceptance criteria:

- A technical user can start the local UI.
- The UI shows current machine readiness.
- The UI shows recoverable resources.
- The restore preview clearly separates safe, manual, blocked, and excluded items.
- Tests pass for the core API and UI rendering paths.

### P1: Cross-Platform Install Queue

Goal: Let Agent-Deck install low-risk environment components in batches on Windows and macOS.

Scope:

- Expand tool metadata for Windows and macOS.
- Include Git, Node.js, npm, Python, uv, pipx, Claude Code CLI, Codex CLI, Codex Desktop, CC-Switch, and Cockpit Tools.
- Detect package manager availability.
- Preview install commands.
- Execute auto-safe installation steps in batch.
- Verify each tool after installation.
- Capture logs.
- Support retry and fallback instructions.

Acceptance criteria:

- A new machine can run an environment scan.
- Agent-Deck can build an install queue from missing tools.
- Low-risk install steps can run without per-step confirmation.
- Failed steps do not stop unrelated steps.
- The user can see which steps succeeded, failed, or require manual action.

### P2: Resource Recovery Plan

Goal: Restore AI Agent workbench assets without migrating sensitive account state.

Scope:

- Scan and restore skills.
- Scan and restore plugins.
- Scan and restore commands, prompts, memories, and rules.
- Scan MCP server declarations.
- Identify MCP dependency and configuration requirements.
- Detect conflicts against existing local resources.
- Classify every resource as auto-safe, confirm-required, manual-config, blocked, or excluded.

Acceptance criteria:

- The user can see which assets were found on the source environment.
- Low-risk assets can enter an auto-safe restore group.
- Conflicting assets require confirmation.
- MCP servers that need keys or env vars become manual-config steps.
- Excluded sensitive data is visible as excluded, not silently ignored.

### P3: Semi-Automated Restore Execution

Goal: Move from preview to real restore while preserving user control.

Scope:

- Add a restore executor.
- Support dry-run and apply modes.
- Copy files and create directories for auto-safe resources.
- Apply confirmed merges or replacements.
- Keep manual-config steps separate from executed steps.
- Generate execution logs.
- Allow restore plans to be rerun.
- Continue after independent failures.
- Run post-restore health checks.

Acceptance criteria:

- The user can execute a restore plan.
- Restored assets land in the expected target directories.
- Failed steps include actionable error details.
- The restore report records what changed, what failed, what was skipped, and what remains manual.

### P4: Continuity And Work Resumption

Goal: Help the user resume work after machine setup and resource restoration.

Scope:

- Generate continuation prompts for Claude and Codex.
- Scan project handoff files.
- Restore explicit memories and rules.
- Validate skill availability after restore.
- Check MCP configuration completion.
- Present a workspace continuation view.
- Explain that raw sessions are not copied.

Acceptance criteria:

- The user can see which projects can be resumed.
- The user can copy or open continuation prompts.
- Restored skills and memories are visible in health checks.
- MCP servers show configured, manual-config, or blocked status.
- The user can continue work without relying on raw session migration.

### P5: v1.0 Technical User Release

Goal: Package the roadmap into a stable first formal release for technical users.

Scope:

- Provide a stable startup path for Windows and macOS.
- Add first-run onboarding.
- Add a privacy and safety boundary view.
- Add restore preflight confirmation.
- Add restore completion report.
- Write user documentation.
- Write troubleshooting documentation.
- Maintain automated tests for core detection, planning, execution, and reporting behavior.

Acceptance criteria:

- A technical user can complete setup and recovery by following the documentation.
- The product does not require the author to explain every button.
- Logs and reports are sufficient for debugging.
- Account login, tokens, raw sessions, caches, and opaque databases are not migrated.
- Windows and macOS are both verified before calling the release v1.0.

## Architecture Direction

The product should keep four clear layers.

### Environment Layer

Detects tools, package managers, account signals, operating system details, and install prerequisites.

Outputs:

- Readiness checks.
- Install candidates.
- Verification commands.
- Manual login requirements.

### Resource Layer

Scans explicit AI Agent workbench assets.

Outputs:

- Deck profile.
- Asset inventory.
- Excluded sensitive categories.
- Resource-level risk classification.

### Execution Layer

Turns plans into controlled actions.

Outputs:

- Install execution logs.
- Restore execution logs.
- Retryable failures.
- Post-execution verification results.

### Continuity Layer

Turns restored assets and project handoffs into work-resumption context.

Outputs:

- Continuation prompts.
- Workspace handoff list.
- Memory and skill availability status.
- MCP configuration status.

## User Experience Principles

- Show the plan before acting.
- Batch low-risk work.
- Stop for identity, secrets, and destructive changes.
- Make every failure explainable.
- Prefer official installation paths.
- Preserve user control when modifying existing files.
- Treat Windows and macOS as first-class platforms.
- Keep privacy boundaries visible, not hidden in documentation.

## Non-Goals For v1

- Public marketplace distribution.
- Full cloud sync.
- Background daemon sync.
- Automatic account migration.
- Automatic secret migration.
- Raw chat history migration.
- Full consumer-grade installer polish.
- Multi-user enterprise policy management.

## Success Metrics

- A technical user can complete the new-machine setup flow in 30 minutes.
- At least one Windows and one macOS run complete the P1 through P4 flow.
- Core tests pass before a release.
- Restore reports clearly identify all automatic, manual, blocked, failed, skipped, and excluded steps.
- No v1 workflow requires copying login state, tokens, raw sessions, caches, or opaque databases.

## Immediate Next Steps

1. Finish P0.5 stabilization and align documentation with the roadmap.
2. Expand tool metadata for CC-Switch, Cockpit Tools, Codex Desktop, and platform-specific install methods.
3. Design the install executor around execution classes.
4. Add restore executor dry-run and apply modes.
5. Add restore reports and post-restore health checks.
