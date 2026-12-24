# Agent-Deck v1 Roadmap Design

> 历史方案，已由[当前产品路线图](../../ROADMAP.md)取代。旧阶段编号、仅手动导入导出的范围和后台同步限制不再用于排期。安装授权与 MCP 生命周期仍作为设计参考。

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
- MCP capabilities used by the workbench, including agentmemory and codegraph.
- External bridge plugins used by the workbench, including kimi webbridge.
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
- Require one batch-level confirmation before running any install or restore batch.
- Require a separate confirmation for any administrator privilege, system permission, shell profile change, PATH change, or app permission prompt.
- Never hide commands, package identifiers, source URLs, or target paths from the user.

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

### P0.6: Deck Profile Export And Import

Goal: Define how source-machine assets become available to a new machine.

Scope:

- Export a Deck profile from the source machine.
- Include asset inventory, restore classifications, handoff references, and excluded categories.
- Support an explicit import path on the destination machine.
- Prefer a Git-backed profile repository for v1 because it is inspectable, diffable, and familiar to technical users.
- Allow a local profile folder or archive as a fallback when Git is unavailable.
- Validate profile schema version before planning restore.
- Show source machine, export timestamp, and profile provenance before applying any restore plan.

Acceptance criteria:

- A user can generate a Deck profile on one machine and import it on another.
- The imported profile is readable before any install or restore action runs.
- Missing or incompatible profile versions fail with actionable errors.
- Excluded sensitive categories are preserved as exclusions in the imported profile.
- The profile transfer mechanism does not require copying login state, raw sessions, tokens, caches, or opaque databases.

### P1: Cross-Platform Install Queue

Goal: Let Agent-Deck install low-risk environment components in batches on Windows and macOS.

Scope:

- Expand tool metadata for Windows and macOS.
- Include Git, Node.js, npm, Python, uv, pipx, Claude Code CLI, Codex CLI, Codex Desktop, CC-Switch, and Cockpit Tools.
- Mark every tool as installable, detect-only, manual-download, or manual-config.
- Detect package manager availability.
- Preview install commands.
- Execute auto-safe installation steps in batch.
- Verify each tool after installation.
- Capture logs.
- Support retry and fallback instructions.
- Require separate confirmation for privilege escalation, system permission prompts, PATH changes, shell profile edits, and GUI app launch steps.
- Treat Desktop application installation as a separate capability from CLI installation when package managers cannot provide a reliable silent install and verify flow.

Acceptance criteria:

- A new machine can run an environment scan.
- Agent-Deck can build an install queue from missing tools.
- Low-risk install steps can run without per-step confirmation.
- The user approves the batch before it starts and can inspect every command or source URL.
- Privileged or system-mutating steps pause for explicit confirmation.
- Failed steps do not stop unrelated steps.
- The user can see which steps succeeded, failed, or require manual action.

### P2: Resource Recovery Plan

Goal: Restore AI Agent workbench assets without migrating sensitive account state.

Scope:

- Scan and restore skills.
- Scan and restore plugins.
- Scan and restore commands, prompts, memories, and rules.
- Scan MCP server declarations.
- Include agentmemory and codegraph MCP declarations as first-class recovery targets.
- Include kimi webbridge plugin metadata as a first-class plugin recovery target.
- Identify MCP dependency and configuration requirements.
- Track MCP lifecycle state as declared, dependency-installed, configured, verified, blocked, or excluded.
- Detect conflicts against existing local resources.
- Classify every resource as auto-safe, confirm-required, manual-config, blocked, or excluded.

Acceptance criteria:

- The user can see which assets were found on the source environment.
- Low-risk assets can enter an auto-safe restore group.
- Conflicting assets require confirmation.
- MCP servers that need keys or env vars become manual-config steps.
- MCP servers expose separate declaration, dependency installation, configuration, and verification status.
- agentmemory, codegraph, and kimi webbridge appear in restore planning when present in the source profile.
- Excluded sensitive data is visible as excluded, not silently ignored.

### P3: Semi-Automated Restore Execution

Goal: Move from preview to real restore while preserving user control.

Scope:

- Add a restore executor.
- Support dry-run and apply modes.
- Copy files and create directories for auto-safe resources.
- Apply confirmed merges or replacements.
- Keep manual-config steps separate from executed steps.
- Install MCP or plugin dependencies only when they are classified as auto-safe or confirm-required and their package identity is known.
- Verify MCP servers and bridge plugins after dependency installation when a verify command or health check exists.
- Generate execution logs.
- Allow restore plans to be rerun.
- Continue after independent failures.
- Run post-restore health checks.

Acceptance criteria:

- The user can execute a restore plan.
- Restored assets land in the expected target directories.
- MCP and bridge plugin execution reports distinguish declaration restore, dependency install, configuration, and verification.
- Failed steps include actionable error details.
- The restore report records what changed, what failed, what was skipped, and what remains manual.

### P4: Continuity And Work Resumption

Goal: Help the user resume work after machine setup and resource restoration.

Scope:

- Generate continuation prompts for Claude and Codex.
- Scan project handoff files.
- Restore explicit memories and rules.
- Restore and verify agentmemory-backed memory declarations without copying private account state.
- Validate skill availability after restore.
- Check MCP configuration completion.
- Check codegraph availability for repositories that declare it.
- Check kimi webbridge availability for workflows that declare it.
- Present a workspace continuation view.
- Explain that raw sessions are not copied.

Acceptance criteria:

- The user can see which projects can be resumed.
- The user can copy or open continuation prompts.
- Restored skills and memories are visible in health checks.
- MCP servers show configured, manual-config, or blocked status.
- agentmemory, codegraph, and kimi webbridge show configured, manual-config, blocked, or verified status when present.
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
- Installation capability type: installable, detect-only, manual-download, or manual-config.
- Authorization requirements for privileged operations, shell profile changes, PATH changes, and GUI application steps.

### Resource Layer

Scans explicit AI Agent workbench assets.

Outputs:

- Deck profile.
- Asset inventory.
- Excluded sensitive categories.
- Resource-level risk classification.
- Deck profile export and import metadata.
- MCP and plugin lifecycle declarations.

### Execution Layer

Turns plans into controlled actions.

Outputs:

- Install execution logs.
- Restore execution logs.
- Retryable failures.
- Post-execution verification results.
- Batch approvals and per-step privilege confirmations.
- MCP and plugin lifecycle transitions.

### Continuity Layer

Turns restored assets and project handoffs into work-resumption context.

Outputs:

- Continuation prompts.
- Workspace handoff list.
- Memory and skill availability status.
- MCP configuration status.
- agentmemory, codegraph, and kimi webbridge availability status.

## MCP And Plugin Lifecycle

MCP servers and bridge plugins should not be treated as a single install step. Each item moves through explicit lifecycle states.

### declared

The source profile contains the MCP or plugin declaration. Agent-Deck can show its name, source, target, required runtime, and whether sensitive configuration is expected.

### dependency-installed

The required npm, uv, pipx, binary, plugin folder, or repository dependency is present. This state does not imply the MCP or plugin is configured.

### configured

Required paths, env vars, keys, local folders, or user choices are present. Secrets are never migrated automatically; if a secret is required, the item remains manual-config until the user provides it through the official tool or local configuration flow.

### verified

Agent-Deck can run a verify command, health check, or lightweight startup check and confirm that the MCP or plugin is usable.

### blocked

The MCP or plugin cannot advance because a prerequisite is missing, a dependency install failed, or a platform is unsupported.

### excluded

The item or one of its required files is intentionally not migrated because it contains login state, secrets, raw sessions, caches, opaque databases, or sensitive logs.

v1 should include first-class metadata for:

- agentmemory MCP.
- codegraph MCP.
- kimi webbridge plugin.

Each of these entries should expose declaration restore, dependency installation, configuration guidance, and verification independently.

## Profile Transfer Model

The v1 transfer model is explicit export and import.

Source machine:

- Scan workbench assets.
- Generate a Deck profile with asset inventory, restore classifications, MCP/plugin lifecycle declarations, handoff references, and exclusions.
- Store the profile in a Git-backed profile repository when available.
- Offer a local folder or archive export when Git is unavailable.

Destination machine:

- Import the Deck profile.
- Validate schema version and provenance.
- Show the profile before executing any action.
- Generate install and restore plans from the imported profile and local readiness state.

The transfer model must remain inspectable. A technical user should be able to read, diff, and review the profile before trusting it.

## Installation Authorization Model

Agent-Deck may batch low-risk installation work, but it must make authorization boundaries explicit.

- Before a batch starts, the user approves the full queue.
- Each queue item shows command, package identity, source URL or package manager identifier, target path, execution class, and verification method.
- A batch can continue after independent failures.
- Any administrator privilege, system permission prompt, shell profile edit, PATH mutation, GUI app launch, or destructive file operation requires separate confirmation.
- Desktop app installation is not assumed to be equivalent to CLI installation. If the package manager cannot provide reliable install and verify semantics, the item becomes manual-download or manual-config.
- Agent-Deck records logs for every attempted step and includes them in the install or restore report.
- Agent-Deck does not silently add secrets, copy tokens, or synthesize account login state.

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

- A technical user can complete the new-machine setup flow in 30 minutes when network access is available, package sources are reachable, the user has installation permission, and account login time is excluded.
- At least one Windows and one macOS run complete the P1 through P4 flow.
- Core tests pass before a release.
- Restore reports clearly identify all automatic, manual, blocked, failed, skipped, and excluded steps.
- No v1 workflow requires copying login state, tokens, raw sessions, caches, or opaque databases.

## Immediate Next Steps

1. Finish P0.5 stabilization and align documentation with the roadmap.
2. Add Deck profile export and import as the bridge between source and destination machines.
3. Expand tool metadata for CC-Switch, Cockpit Tools, Codex Desktop, and platform-specific install methods.
4. Add first-class metadata for agentmemory MCP, codegraph MCP, and kimi webbridge.
5. Design the install executor around execution classes and the installation authorization model.
6. Add restore executor dry-run and apply modes.
7. Add MCP/plugin lifecycle reporting, restore reports, and post-restore health checks.
