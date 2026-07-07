import { getToolMetadata, listToolMetadata } from "./tool-metadata.mjs";

const packageManagers = {
  win32: {
    id: "winget",
    label: "Windows Package Manager",
    detectCommand: "winget --version",
    installHint: "Install App Installer from Microsoft Store to enable winget.",
  },
  darwin: {
    id: "homebrew",
    label: "Homebrew",
    detectCommand: "brew --version",
    installHint: "Install Homebrew from https://brew.sh before running automated installs.",
  },
};

const accountActions = {
  claude_account: {
    label: "Claude Code account",
    detail: "Open Claude Code and complete the official login flow.",
    manualSteps: ["Run claude once.", "Complete the official login flow.", "Refresh Agent-Deck readiness."],
  },
  codex_account: {
    label: "Codex account",
    detail: "Open Codex Desktop or Codex CLI and complete the official login flow.",
    manualSteps: ["Open Codex Desktop or run codex.", "Complete official login.", "Refresh Agent-Deck readiness."],
  },
};

function metadataById() {
  return new Map(listToolMetadata().map((tool) => [tool.id, tool]));
}

function statusForCheck(check, blockedBy = []) {
  if (blockedBy.length) return "blocked";
  if (check.status === "ok") return "installed";
  if (check.status === "warning") return "repairable";
  if (check.status === "manual") return "manual";
  if (check.status === "missing") return "missing";
  return "failed";
}

function commandFor(tool, os) {
  return tool.install.recommended[os] || tool.install.recommended.default || null;
}

function fallbacksFor(tool, os) {
  return tool.install.fallbacks[os] || tool.install.fallbacks.default || [];
}

function warningsFor(tool) {
  return [...tool.install.warnings, ...tool.identityGuard.warnings];
}

function blockedDependencies(tool, checkMap) {
  return tool.dependsOn.filter((dependencyId) => checkMap.get(dependencyId)?.status !== "ok");
}

function detailForStatus(status, check, tool, blockedBy) {
  if (status === "installed") return "Detected on this machine.";
  if (status === "blocked") return `Install or repair ${blockedBy.join(", ")} before installing ${tool.displayName}.`;
  if (status === "manual") return check.manualHandoff?.reason || tool.manualHandoff.reason || "Manual handoff required.";
  if (status === "repairable") return check.repairableReason || check.error || check.suggestion || "Detected but needs repair.";
  if (status === "missing") return check.suggestion || "Install this tool before continuing.";
  return check.error || "Detection failed.";
}

function createToolStep(check, os, checkMap) {
  const tool = getToolMetadata(check.id);
  const blockedBy = blockedDependencies(tool, checkMap);
  const status = statusForCheck(check, blockedBy);
  const recommendedCommand = commandFor(tool, os);
  const commandAllowed = !["blocked", "repairable", "manual"].includes(status) && ["installable"].includes(tool.capabilityType);
  const manualSteps =
    status === "manual"
      ? check.manualHandoff?.steps?.length
        ? check.manualHandoff.steps
        : tool.manualHandoff.steps
      : tool.firstRun.manualSteps;

  return {
    id: check.id,
    label: tool.displayName || check.label || check.id,
    category: "tool",
    toolCategory: tool.category,
    capabilityType: tool.capabilityType,
    executionClass: tool.executionClass,
    required: check.required ?? tool.required,
    status,
    command: commandAllowed ? recommendedCommand : null,
    recommendedCommand,
    fallbackCommands: fallbacksFor(tool, os),
    warnings: warningsFor(tool),
    blockedBy,
    networkNotes: [...tool.networkRequirements.notes, ...tool.networkRequirements.testUrls],
    networkMirrors: tool.networkRequirements.mirrors,
    manualSteps,
    manualHandoff: check.manualHandoff || tool.manualHandoff,
    authorization: tool.authorization,
    lifecycle: tool.lifecycle,
    installFlow: tool.install.flow,
    verifyCommand: check.verifyCommand || tool.verifyCommand,
    source: tool.source,
    detail: detailForStatus(status, check, tool, blockedBy),
    evidence: check.evidence || null,
    path: check.path || null,
    version: check.version || null,
    installState: check.installState || null,
    firstRunChecks: check.firstRunChecks || [],
    repair: status === "repairable" ? check.repairableReason || check.suggestion || detailForStatus(status, check, tool, blockedBy) : null,
  };
}

function createAccountStep(account) {
  const action = accountActions[account.id] || {
    label: account.label || account.id,
    detail: "Complete official login before continuing.",
    manualSteps: ["Complete official login.", "Refresh Agent-Deck readiness."],
  };
  const installed = account.status === "ok";

  return {
    id: account.id,
    label: action.label,
    category: "account",
    required: true,
    status: installed ? "installed" : "manual",
    command: null,
    recommendedCommand: null,
    fallbackCommands: [],
    warnings: [],
    blockedBy: [],
    networkNotes: [],
    manualSteps: installed ? [] : action.manualSteps,
    source: { reference: "Agent-Deck account signal", files: [] },
    detail: installed ? "Account signal detected locally." : action.detail,
    evidence: account.evidence || null,
    path: account.path || null,
    version: null,
    repair: installed ? null : action.detail,
  };
}

function summarize(steps) {
  return steps.reduce(
    (summary, step) => {
      summary.total += 1;
      summary[step.status] = (summary[step.status] || 0) + 1;
      return summary;
    },
    { total: 0, installed: 0, missing: 0, repairable: 0, manual: 0, failed: 0, blocked: 0 },
  );
}

export function createDeploymentPlan(readiness) {
  const os = readiness?.platform?.os || "unknown";
  const manager = readiness?.packageManager || packageManagers[os] || {
    id: "manual",
    label: "Manual install",
    detectCommand: null,
    installHint: "This platform is not supported by the first deployment preview.",
  };

  const toolIds = new Set(metadataById().keys());
  const checks = readiness?.checks || [];
  const commandChecks = checks.filter((check) => toolIds.has(check.id) && check.kind !== "account");
  const checkMap = new Map(commandChecks.map((check) => [check.id, check]));
  const toolSteps = commandChecks.map((check) => createToolStep(check, os, checkMap));
  const accountSteps = (readiness?.accounts || []).map(createAccountStep);
  const steps = [...toolSteps, ...accountSteps];

  return {
    generatedAt: new Date().toISOString(),
    mode: "new-machine-deploy",
    platform: {
      os,
      arch: readiness?.platform?.arch || "unknown",
      packageManager: manager,
    },
    summary: summarize(steps),
    steps,
  };
}
