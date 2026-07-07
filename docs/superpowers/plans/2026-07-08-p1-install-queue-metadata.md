# P1 Install Queue Metadata Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert the P1 research document into executable metadata and deployment-plan output for the cross-platform install queue.

**Architecture:** Keep install knowledge in `app/tool-metadata.mjs`, deployment queue projection in `app/deployment.mjs`, and docs in `README.md`. P1 does not execute installers yet; it exposes capability type, execution class, authorization risk, verification method, and MCP/plugin lifecycle so a later executor can run safely.

**Tech Stack:** Node.js ESM, built-in `node:test`, static local API server.

---

### Task 1: Extend Tool Metadata Schema Tests

**Files:**
- Modify: `app/tool-metadata.test.mjs`
- Modify later: `app/tool-metadata.mjs`

- [x] **Step 1: Write failing tests**

Add tests asserting that normalized metadata includes:

```js
category
platforms
capabilityType
executionClass
authorization.mayNeedAdmin
authorization.mayMutatePathOrSettings
authorization.requiresIdentityOrSecret
authorization.requiresSeparateConfirmation
authorization.notes
lifecycle.declared
lifecycle.dependencyInstalled
lifecycle.configured
lifecycle.verified
lifecycle.blocked
lifecycle.excluded
```

Also assert that these P1 ids exist:

```js
codex_desktop
cc_switch
cockpit_tools
agentmemory_mcp
codegraph_mcp
kimi_webbridge_plugin
```

- [x] **Step 2: Verify RED**

Run: `node --test app/tool-metadata.test.mjs`

Expected: FAIL before schema and entries are implemented.

### Task 2: Implement P1 Metadata Schema And Entries

**Files:**
- Modify: `app/tool-metadata.mjs`
- Test: `app/tool-metadata.test.mjs`

- [x] **Step 1: Extend normalization**

Add default-safe fields:

```js
category: raw.category || "foundation"
platforms: emptyArray(raw.platforms)
capabilityType: raw.capabilityType || "installable"
executionClass: raw.executionClass || "auto-safe"
authorization: {
  mayNeedAdmin: Boolean(authorization.mayNeedAdmin),
  mayMutatePathOrSettings: Boolean(authorization.mayMutatePathOrSettings),
  requiresIdentityOrSecret: Boolean(authorization.requiresIdentityOrSecret),
  requiresSeparateConfirmation: Boolean(authorization.requiresSeparateConfirmation),
  notes: emptyArray(authorization.notes),
}
lifecycle: {
  declared: lifecycle.declared || "",
  dependencyInstalled: lifecycle.dependencyInstalled || "",
  configured: lifecycle.configured || "",
  verified: lifecycle.verified || "",
  blocked: lifecycle.blocked || "",
  excluded: lifecycle.excluded || "",
}
```

- [x] **Step 2: Add P1 metadata entries**

Add or enrich:

- `codex`
- `codex_desktop`
- `claude`
- `cc_switch`
- `cockpit_tools`
- `agentmemory_mcp`
- `codegraph_mcp`
- `kimi_webbridge_plugin`

Use the conservative classifications from `docs/P1_Tool_Metadata_Research.md`.

- [x] **Step 3: Verify GREEN**

Run: `node --test app/tool-metadata.test.mjs`

Expected: PASS.

### Task 3: Project P1 Metadata Into Deployment Plan

**Files:**
- Modify: `app/deployment.test.mjs`
- Modify later: `app/deployment.mjs`

- [x] **Step 1: Write failing deployment tests**

Add tests that assert deployment steps expose:

```js
toolCategory
capabilityType
executionClass
authorization
lifecycle
```

Also assert:

- `codex_desktop` can be projected from a path readiness check.
- `codegraph_mcp` remains `confirm-required` or `manual-config` for config mutation.
- `agentmemory_mcp` and `kimi_webbridge_plugin` are manual-config metadata, not auto-installable.

- [x] **Step 2: Verify RED**

Run: `node --test app/deployment.test.mjs`

Expected: FAIL before deployment projection is implemented.

### Task 4: Implement Deployment Projection

**Files:**
- Modify: `app/deployment.mjs`
- Test: `app/deployment.test.mjs`

- [x] **Step 1: Include path checks for metadata-backed tools**

Change deployment filtering so metadata ids with `kind: "path"` are included and only accounts are excluded.

- [x] **Step 2: Add P1 fields to tool steps**

Every tool step returns:

```js
toolCategory: tool.category
capabilityType: tool.capabilityType
executionClass: tool.executionClass
authorization: tool.authorization
lifecycle: tool.lifecycle
```

- [x] **Step 3: Respect manual capability types**

If `capabilityType` is `manual-download`, `manual-config`, or `detect-only`, do not set `command`.

- [x] **Step 4: Verify GREEN**

Run: `node --test app/deployment.test.mjs`

Expected: PASS.

### Task 5: Align Docs And Verify

**Files:**
- Modify: `README.md`
- Verify: `app/*.test.mjs`

- [x] **Step 1: Document P1 preview boundary**

Update README to state that P1 exposes install queue metadata and authorization risk but does not execute installers yet.

- [x] **Step 2: Run full verification**

Run:

```powershell
node --test app/*.test.mjs
node --check app/tool-metadata.mjs
node --check app/deployment.mjs
```

Expected: all pass.

### Task 6: Add Guarded Install Executor

**Files:**
- Create: `app/install-executor.mjs`
- Create: `app/install-executor.test.mjs`

- [x] **Step 1: Write failing executor tests**

Cover:

- No command runs without batch approval.
- Only `auto-safe` + `installable` + `missing` steps with a command execute.
- Manual-download, manual-config, confirm-required, installed, blocked, and commandless steps are skipped with reasons.
- Independent failures do not stop later steps.
- Dry-run mode plans without executing commands.
- Successful install steps run `verifyCommand.command` when present and record verification output.

- [x] **Step 2: Verify RED**

Run: `node --test app/install-executor.test.mjs`

Expected: FAIL before `app/install-executor.mjs` exists.

- [x] **Step 3: Implement guarded executor**

Implement `createInstallRun(plan, options)` with injected `runCommand`, `approved`, `execute`, and `now` options.

Installation success is not enough when a step has `verifyCommand.command`; run the verify command after install and mark the step `verify-failed` if verification fails.

- [x] **Step 4: Verify GREEN**

Run: `node --test app/install-executor.test.mjs`

Expected: PASS.

### Task 7: Add Package Manager Availability Detection

**Files:**
- Modify: `app/readiness.mjs`
- Modify: `app/readiness.test.mjs`
- Modify: `app/deployment.mjs`
- Modify: `app/deployment.test.mjs`

- [x] **Step 1: Write failing readiness tests**

Assert that Windows readiness reports `packageManager.id === "winget"` and macOS readiness reports `packageManager.id === "homebrew"`, with `ok` or `missing` status based on command detection.

- [x] **Step 2: Implement package manager probes**

Use `winget --version` on Windows and `brew --version` on macOS. Unknown platforms return a manual package manager record.

- [x] **Step 3: Project package manager status into deployment plan**

Prefer `readiness.packageManager` over the static package-manager fallback in `createDeploymentPlan()`.

- [x] **Step 4: Verify GREEN**

Run: `node --test app/readiness.test.mjs app/deployment.test.mjs`

Expected: PASS.
