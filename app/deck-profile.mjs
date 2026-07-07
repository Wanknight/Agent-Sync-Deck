import { arch, hostname, homedir, platform } from "node:os";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, posix, win32 } from "node:path";

const resourceKinds = ["skills", "plugins", "commands", "prompts", "rules", "memories", "mcp_servers"];
const supportedExportSchemaVersion = "0.1";

const defaultEnvironmentTools = [
  { id: "git", required: true },
  { id: "node", required: true },
  { id: "npm", required: true },
  { id: "python", required: false },
  { id: "uv", required: false },
  { id: "pipx", required: false },
  { id: "claude", required: true },
  { id: "codex", required: false },
];

const ignoredCandidates = [
  {
    id: "codex_auth",
    relativePath: [".codex", "auth.json"],
    reason: "login state is machine-bound and must be recreated on the new device",
  },
  {
    id: "codex_cache",
    relativePath: [".codex", "cache", "state.db"],
    reason: "cache data is excluded from the P0 restore package",
  },
  {
    id: "claude_history",
    relativePath: [".claude", "history.jsonl"],
    reason: "raw session history is excluded from the P0 restore package",
  },
];

function listFilesRecursive(root) {
  if (!existsSync(root)) return [];
  const files = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const child = join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesRecursive(child));
    } else if (entry.isFile()) {
      files.push(child);
    }
  }
  return files;
}

function createNodeRuntime(overrides = {}) {
  const os = overrides.platform || platform();
  return {
    platform: os,
    arch: overrides.arch || arch(),
    homeDir: overrides.homeDir || homedir(),
    machineName: overrides.machineName || hostname(),
    now: overrides.now || (() => new Date().toISOString()),
    exists: overrides.exists || existsSync,
    readFile: overrides.readFile || ((path) => readFileSync(path, "utf8")),
    listFiles: overrides.listFiles || listFilesRecursive,
    workspaces: overrides.workspaces || [],
  };
}

function pathJoin(runtime, ...segments) {
  return runtime.platform === "win32" ? win32.join(...segments) : posix.join(...segments);
}

function toPortablePath(path) {
  return String(path).replace(/\\/g, "/");
}

function createEmptyResources() {
  return Object.fromEntries(resourceKinds.map((kind) => [kind, []]));
}

function firstExisting(runtime, candidates) {
  return candidates.map((path) => pathJoin(runtime, ...path)).find((path) => runtime.exists(path)) || null;
}

function scanSkills(runtime, resources) {
  const codexSkills = pathJoin(runtime, runtime.homeDir, ".codex", "skills");
  const claudeSkills = pathJoin(runtime, runtime.homeDir, ".claude", "skills");
  for (const [target, root] of [
    ["codex", codexSkills],
    ["claude-code", claudeSkills],
  ]) {
    const files = runtime.listFiles(root).filter((path) => basename(path).toLowerCase() === "skill.md");
    for (const file of files) {
      const id = basename(win32.dirname(file)) || basename(posix.dirname(file));
      resources.skills.push({
        id,
        name: id,
        source: { type: "local", path: toPortablePath(file) },
        targets: [target],
        install: { mode: "copy", destination: `~/.${target === "codex" ? "codex" : "claude"}/skills/${id}` },
      });
    }
  }
}

function scanRules(runtime, resources) {
  const claudeRule = firstExisting(runtime, [[runtime.homeDir, ".claude", "rules", "CLAUDE.md"], [runtime.homeDir, ".claude", "CLAUDE.md"]]);
  const codexRule = firstExisting(runtime, [[runtime.homeDir, ".codex", "AGENTS.md"]]);
  if (claudeRule) {
    resources.rules.push({
      id: "global-claude-rules",
      name: "Claude global rules",
      source: { type: "local", path: toPortablePath(claudeRule) },
      targets: ["claude-code"],
      install: { mode: "merge", destination: "~/.claude/CLAUDE.md" },
    });
  }
  if (codexRule) {
    resources.rules.push({
      id: "global-codex-rules",
      name: "Codex global rules",
      source: { type: "local", path: toPortablePath(codexRule) },
      targets: ["codex"],
      install: { mode: "merge", destination: "~/.codex/AGENTS.md" },
    });
  }
}

function scanHandoffs(runtime) {
  const handoffs = [];
  for (const workspace of runtime.workspaces) {
    const root = pathJoin(runtime, workspace.path, ".agent-deck", "handoffs");
    for (const file of runtime.listFiles(root).filter((path) => path.toLowerCase().endsWith(".md"))) {
      const content = runtime.readFile(file);
      const nextLine = content
        .split(/\r?\n/)
        .find((line) => /^next\s*:/i.test(line))
        ?.replace(/^next\s*:\s*/i, "")
        .trim();
      handoffs.push({
        id: basename(file, ".md"),
        project: workspace.name,
        source_machine: runtime.machineName,
        source_workspace: toPortablePath(workspace.path),
        path: toPortablePath(file),
        status: "in_progress",
        updated_at: runtime.now(),
        next_action: nextLine || "Review the handoff and continue the project.",
      });
    }
  }
  return handoffs;
}

function scanIgnored(runtime) {
  return ignoredCandidates
    .map((item) => ({
      id: item.id,
      path: pathJoin(runtime, runtime.homeDir, ...item.relativePath),
      reason: item.reason,
    }))
    .filter((item) => runtime.exists(item.path))
    .map((item) => ({
      id: item.id,
      path_hint: item.id.includes("auth") ? "login-state-file" : item.id.includes("cache") ? "cache-or-database-file" : "stateful-runtime-file",
      reason: item.reason,
    }));
}

export function scanDeckProfile(overrides = {}) {
  const runtime = createNodeRuntime(overrides);
  const resources = createEmptyResources();
  scanSkills(runtime, resources);
  scanRules(runtime, resources);

  return {
    schema_version: "0.1",
    profile: {
      id: "default",
      name: "Agent-Deck default",
      source_machine: runtime.machineName,
      created_at: runtime.now(),
      updated_at: runtime.now(),
    },
    targets: {
      "claude-code": { enabled: true, min_version: null },
      codex: { enabled: true, min_version: null },
    },
    environment: {
      platform: { os: runtime.platform, arch: runtime.arch },
      tools: defaultEnvironmentTools,
    },
    accounts: [
      { target: "claude-code", restore: "manual-login", status_check: "detect-only" },
      { target: "codex", restore: "manual-login", status_check: "detect-only" },
    ],
    resources,
    handoffs: scanHandoffs(runtime),
    ignored: scanIgnored(runtime),
  };
}

export function createDeckProfileExport(profile, options = {}) {
  return {
    schema_version: supportedExportSchemaVersion,
    kind: "agent-deck-profile-export",
    export: {
      exported_at: options.exportedAt || new Date().toISOString(),
      transport: options.transport || "local-folder",
      profile_location: options.profileLocation || null,
      source_machine: profile?.profile?.source_machine || null,
      profile_id: profile?.profile?.id || null,
      profile_name: profile?.profile?.name || null,
    },
    profile,
  };
}

export function importDeckProfile(payload, options = {}) {
  const errors = [];
  if (payload?.kind !== "agent-deck-profile-export") {
    errors.push("Deck profile export kind is required");
  }
  if (payload?.schema_version !== supportedExportSchemaVersion) {
    errors.push(`Unsupported Deck profile export schema: ${payload?.schema_version || "missing"}`);
  }

  const validation = validateDeckProfile(payload?.profile);
  errors.push(...validation.errors);

  return {
    valid: errors.length === 0,
    errors,
    warnings: validation.warnings,
    profile: payload?.profile || null,
    import: {
      imported_at: options.importedAt || new Date().toISOString(),
      destination_machine: options.destinationMachine || hostname(),
      provenance: payload?.export || null,
    },
  };
}

function hasAbsolutePath(value) {
  return typeof value === "string" && (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith("/Users/") || value.startsWith("/home/"));
}

export function validateDeckProfile(profile) {
  const errors = [];
  const warnings = [];
  if (!profile?.profile?.name) errors.push("profile.name is required");
  if (!profile?.schema_version) errors.push("schema_version is required");
  if (!profile?.resources) errors.push("resources is required");

  for (const kind of resourceKinds) {
    const entries = profile?.resources?.[kind] || [];
    for (const entry of entries) {
      if (!entry.id) errors.push(`${kind} entry is missing id`);
      if (entry.env && Object.keys(entry.env).length > 0) warnings.push(`${entry.id} has MCP env that requires manual confirmation`);
      const path = entry.source?.path || entry.install?.destination || "";
      if (hasAbsolutePath(path)) warnings.push(`${entry.id} contains an absolute path that may need mapping`);
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

function destinationFor(resource, target) {
  const raw = resource.install?.destination || "";
  if (raw.startsWith("~/")) return raw;
  if (resource.source?.path) return resource.source.path;
  return `~/.agent-deck/${target}/${resource.id}`;
}

function safeReadFile(runtime, path) {
  if (!path || !runtime.exists?.(path) || !runtime.readFile) return "";
  try {
    return runtime.readFile(path);
  } catch (error) {
    if (["EISDIR", "ENOENT", "EACCES", "EPERM"].includes(error?.code)) return "";
    throw error;
  }
}

function createResourceStep(kind, resource, target, runtime) {
  const destination = destinationFor(resource, target);
  const targetPath = destination.replace(/^~\//, `${runtime.homeDir || "~"}/`);
  const exists = runtime.exists?.(targetPath) || false;
  const localContent = safeReadFile(runtime, targetPath);
  const sourceContent = safeReadFile(runtime, resource.source?.path);
  const sensitiveEnv = resource.env && Object.keys(resource.env).length > 0;
  const requiresGit = resource.source?.type === "git";
  const missingGit = requiresGit && runtime.readiness?.checks?.find((check) => check.id === "git")?.status !== "ok";
  const singularKind = kind === "mcp_servers" ? "mcp" : kind.replace(/s$/, "");
  const id = ["plugins", "mcp_servers"].includes(kind)
    ? `${singularKind}:${resource.id}`
    : `${singularKind}:${target}:${resource.id}`;
  let status = "added";
  let action = resource.install?.mode || "copy";
  let risk = "safe";
  let requiresConfirmation = false;

  if (kind === "mcp_servers" || sensitiveEnv) {
    status = "manual";
    action = "manual-config";
    risk = "external-auth";
    requiresConfirmation = true;
  } else if (requiresGit && kind === "plugins") {
    status = "blocked";
    action = "review-external-source";
    risk = missingGit ? "missing-git" : "external-git-plugin-source";
    requiresConfirmation = true;
  } else if (missingGit) {
    status = "blocked";
    action = "install-dependency-first";
    risk = "missing-git";
  } else if (exists && (resource.install?.mode === "merge" || !sourceContent || localContent !== sourceContent)) {
    status = "conflict";
    action = "manual-merge";
    risk = "would-overwrite-existing-content";
    requiresConfirmation = true;
  }

  return {
    id,
    label: resource.name || resource.id,
    category: kind,
    target,
    status,
    action,
    risk,
    requiresConfirmation,
    source: resource.source || null,
    destination,
    detail: status === "conflict" ? "Target exists and differs; manual merge is required." : "Restore declared resource.",
  };
}

function summarizeSteps(steps) {
  return steps.reduce(
    (summary, step) => {
      summary.total += 1;
      summary[step.status] = (summary[step.status] || 0) + 1;
      return summary;
    },
    { total: 0, added: 0, changed: 0, conflict: 0, skipped: 0, manual: 0, blocked: 0 },
  );
}

export function createRestorePlan(profile, readiness = {}, runtimeOverrides = {}) {
  const runtime = { ...createNodeRuntime(runtimeOverrides), readiness };
  const steps = [];
  for (const kind of resourceKinds) {
    for (const resource of profile?.resources?.[kind] || []) {
      const targets = resource.targets?.length ? resource.targets : ["codex"];
      for (const target of targets) {
        steps.push(createResourceStep(kind, resource, target, runtime));
      }
    }
  }
  for (const handoff of profile?.handoffs || []) {
    steps.push({
      id: `handoff:${handoff.id}`,
      label: `${handoff.project} handoff`,
      category: "handoffs",
      target: "continuity",
      status: "added",
      action: "copy",
      risk: "safe",
      requiresConfirmation: false,
      source: { type: "local", path: handoff.path },
      destination: `.agent-deck/handoffs/${basename(handoff.path)}`,
      detail: handoff.next_action,
    });
  }
  for (const ignored of profile?.ignored || []) {
    steps.push({
      id: `ignored:${ignored.id}`,
      label: ignored.id,
      category: "ignored",
      target: "safety",
      status: "skipped",
      action: "exclude",
      risk: "excluded-sensitive-or-stateful-data",
      requiresConfirmation: false,
      source: null,
      destination: null,
      detail: ignored.reason,
    });
  }
  return {
    generatedAt: new Date().toISOString(),
    mode: "declarative-restore",
    profile: profile.profile,
    platform: readiness.platform || profile.environment?.platform || { os: "unknown", arch: "unknown" },
    summary: summarizeSteps(steps),
    steps,
    validation: validateDeckProfile(profile),
  };
}

export function createContinuityPrompt(handoff, options = {}) {
  const mapped = options.currentWorkspace || handoff.source_workspace;
  return [
    `Continue ${handoff.project}.`,
    `Source machine: ${handoff.source_machine}.`,
    `Source workspace: ${handoff.source_workspace}.`,
    `Mapped workspace: ${mapped}.`,
    `Last known status: ${handoff.status}.`,
    `Next action: ${handoff.next_action}.`,
    "Read the restored handoff/checkpoint/plan artifacts first, then continue from the next action.",
  ].join("\n");
}
