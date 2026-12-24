const SECRET_PATTERNS = [
  { code: "secret-detected", label: "OpenAI-style API key", regex: /\bsk-[A-Za-z0-9_-]{16,}\b/g },
  { code: "secret-detected", label: "GitHub token", regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { code: "secret-detected", label: "AWS access key", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { code: "secret-detected", label: "Google API key", regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
  { code: "secret-detected", label: "Slack token", regex: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g },
  { code: "secret-detected", label: "Private key block", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { code: "secret-detected", label: "Bearer token", regex: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/gi },
  {
    code: "secret-detected",
    label: "Assigned credential value",
    regex: /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd|client[_-]?secret)\s*[:=]\s*["']?[^\s"'`]{8,}/gi,
  },
];

const INTERNAL_ADDRESS_PATTERNS = [
  {
    code: "internal-address-detected",
    label: "Private IPv4 address",
    severity: "block",
    regex: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g,
  },
  {
    code: "loopback-address-warning",
    label: "Loopback address",
    severity: "warning",
    regex: /\b127\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g,
  },
  {
    code: "internal-address-detected",
    label: "Internal hostname",
    severity: "block",
    regex: /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|corp|lan|local)\b/gi,
  },
];

const ABSOLUTE_PATH_PATTERNS = [
  {
    code: "absolute-path-detected",
    label: "Windows absolute path",
    regex: /\b[A-Za-z]:\\(?:[^\\\s"'`]+\\)*[^\\\s"'`]*/g,
  },
  {
    code: "absolute-path-detected",
    label: "Unix home absolute path",
    regex: /(?:^|[\s"'`=])(\/(?:Users|home)\/[^\s"'`]+)/g,
  },
];

function collectMatches(text, patterns, fieldPath) {
  const findings = [];
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const pattern of patterns) {
      pattern.regex.lastIndex = 0;
      if (pattern.regex.test(line)) {
        findings.push({
          code: pattern.code,
          severity: pattern.severity || (pattern.code === "absolute-path-detected" ? "warning" : "block"),
          fieldPath,
          line: i + 1,
          hint: pattern.label,
        });
      }
    }
  }
  return findings;
}

export function scanSensitiveContent(text, options = {}) {
  const fieldPath = options.fieldPath || "content";
  return [
    ...collectMatches(text, SECRET_PATTERNS, fieldPath),
    ...collectMatches(text, INTERNAL_ADDRESS_PATTERNS, fieldPath),
    ...collectMatches(text, ABSOLUTE_PATH_PATTERNS, fieldPath),
  ];
}

function resolveResourcePolicy(resource, policies = []) {
  const matching = policies.filter(
    (policy) => policy.resourceId === resource.resourceId || policy.resourceId === "*",
  );
  if (matching.length === 0) {
    return {
      scope: "local",
      publishAllowed: false,
      autoPublish: false,
      denyOverride: false,
      policyVersion: "0",
      explicit: false,
    };
  }

  // Deny rules always win over allow rules.
  const denied = matching.find((policy) => policy.denyOverride);
  if (denied) {
    return {
      scope: "local",
      publishAllowed: false,
      autoPublish: false,
      denyOverride: true,
      policyVersion: String(denied.policyVersion || "1"),
      explicit: true,
    };
  }

  const exact = matching.find((policy) => policy.resourceId === resource.resourceId) || matching[0];
  return {
    scope: exact.scope || "local",
    publishAllowed: Boolean(exact.publishAllowed),
    autoPublish: Boolean(exact.autoPublish),
    denyOverride: false,
    policyVersion: String(exact.policyVersion || "1"),
    explicit: true,
  };
}

export function projectResourceForSharing(resource, policies = [], options = {}) {
  // Environment label (company/home) tags the device only and never changes shared projection/digest.
  void options.environment;

  const effectivePolicy = resolveResourcePolicy(resource, policies);
  const reasonCodes = [];
  const excludedReasons = [];
  const findings = [];

  if (effectivePolicy.denyOverride) {
    reasonCodes.push("deny-policy");
    excludedReasons.push("Explicit deny policy prevents sharing this resource.");
    return {
      resourceId: resource.resourceId,
      shareable: false,
      status: "excluded",
      policy: effectivePolicy,
      reasonCodes,
      excludedReasons,
      findings,
      projected: null,
    };
  }

  if (effectivePolicy.scope !== "shared" || !effectivePolicy.publishAllowed) {
    reasonCodes.push("local-only-default");
    excludedReasons.push("Resource is unclassified or scoped to local-only; explicit approval required.");
    return {
      resourceId: resource.resourceId,
      shareable: false,
      status: "local-only",
      policy: effectivePolicy,
      reasonCodes,
      excludedReasons,
      findings,
      projected: null,
    };
  }

  if (resource.status === "blocked") {
    reasonCodes.push(resource.blockCode || "resource-blocked");
    excludedReasons.push(resource.blockReason || "Resource is blocked from sharing.");
  }

  if (resource.status === "missing") {
    reasonCodes.push("target-missing");
    excludedReasons.push("Target file or directory is missing; missing never triggers publish or delete.");
  }

  if (resource.driftStatus === "local-drift" || resource.status === "local-drift") {
    reasonCodes.push("local-drift");
    excludedReasons.push("Multiple local bindings diverge; choose a canonical side before publishing.");
  }

  if (resource.status === "script-pending-approval" || (resource.pendingScripts || []).length > 0) {
    reasonCodes.push("script-pending-approval");
    excludedReasons.push("Skill contains script files that require explicit per-file approval.");
  }

  for (const file of resource.files || []) {
    findings.push(...scanSensitiveContent(file.canonicalText || "", { fieldPath: file.relPath }));
  }

  const blockingFindings = findings.filter((f) => f.severity === "block");
  if (blockingFindings.length > 0) {
    reasonCodes.push("sensitive-content-blocked");
    excludedReasons.push("Potential secret or internal address detected; review locally before sharing.");
  }

  if (reasonCodes.length > 0) {
    return {
      resourceId: resource.resourceId,
      shareable: false,
      status: reasonCodes.includes("sensitive-content-blocked") || reasonCodes.includes("resource-blocked") ? "blocked" : "needs-decision",
      policy: effectivePolicy,
      reasonCodes,
      excludedReasons,
      findings,
      projected: null,
    };
  }

  return {
    resourceId: resource.resourceId,
    shareable: true,
    status: "shareable",
    policy: effectivePolicy,
    reasonCodes: [],
    excludedReasons: [],
    findings,
    projected: {
      resourceId: resource.resourceId,
      kind: resource.kind,
      logicalName: resource.logicalName,
      scope: "shared",
      bindings: [...(resource.bindings || [])].sort(),
      desired: resource.desired || { enabled: true },
      contentRef: resource.contentRef || null,
      sharedDigest: resource.sharedDigest || null,
    },
  };
}
