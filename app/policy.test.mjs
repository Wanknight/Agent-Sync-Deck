import test from "node:test";
import assert from "node:assert/strict";

import {
  projectResourceForSharing,
  scanSensitiveContent,
} from "./policy.mjs";

test("detects secrets, internal addresses, and absolute paths without echoing values", () => {
  const fakeKey = "sk-1234567890abcdefghijklmnop";
  const fakeInternalUrl = "https://gateway.internal.corp:8443/v1";
  const fakeIp = "http://192.168.10.25:3000";
  const fakePath = "C:\\Users\\Alice\\secrets\\token.txt";
  const text = [
    `OPENAI_API_KEY=${fakeKey}`,
    `endpoint: ${fakeInternalUrl}`,
    `proxy: ${fakeIp}`,
    `file: ${fakePath}`,
  ].join("\n");

  const findings = scanSensitiveContent(text, { fieldPath: "SKILL.md" });
  assert.ok(findings.length >= 4);

  const serialized = JSON.stringify(findings);
  assert.doesNotMatch(serialized, new RegExp(fakeKey));
  assert.doesNotMatch(serialized, /gateway\.internal\.corp/);
  assert.doesNotMatch(serialized, /192\.168\.10\.25/);
  assert.doesNotMatch(serialized, /Alice/);
  assert.ok(findings.some((f) => f.code === "secret-detected"));
  assert.ok(findings.some((f) => f.code === "internal-address-detected"));
  assert.ok(findings.some((f) => f.code === "absolute-path-detected"));
});

test("defaults unclassified resources to local and enforces deny-overrides-allow", () => {
  const resource = {
    resourceId: "skill-1",
    kind: "skill",
    logicalName: "demo",
    scope: "local",
    bindings: ["codex"],
    sharedDigest: "sha256:aaa",
    status: "ok",
    files: [{ relPath: "SKILL.md", canonicalText: "# Demo\nSafe text.\n", sha256: "sha256:111", size: 18, isScript: false }],
  };

  const unclassified = projectResourceForSharing(resource, []);
  assert.equal(unclassified.shareable, false);
  assert.equal(unclassified.status, "local-only");

  const conflictPolicies = [
    { resourceId: "skill-1", scope: "shared", publishAllowed: true, denyOverride: false, policyVersion: "1" },
    { resourceId: "skill-1", scope: "local", publishAllowed: false, denyOverride: true, policyVersion: "2" },
  ];
  const denied = projectResourceForSharing(resource, conflictPolicies);
  assert.equal(denied.shareable, false);
  assert.equal(denied.status, "excluded");
  assert.ok(denied.reasonCodes.includes("deny-policy"));
});

test("blocks local-drift, pending scripts, and sensitive text from sharing", () => {
  const sharedPolicy = [
    { resourceId: "r-1", scope: "shared", publishAllowed: true, denyOverride: false, policyVersion: "1" },
  ];

  const driftRes = {
    resourceId: "r-1",
    kind: "skill",
    logicalName: "drift",
    bindings: ["codex", "claude-code"],
    driftStatus: "local-drift",
    status: "ok",
    files: [{ relPath: "SKILL.md", canonicalText: "# Safe\n", sha256: "sha256:1", size: 7, isScript: false }],
  };
  const driftResult = projectResourceForSharing(driftRes, sharedPolicy);
  assert.equal(driftResult.shareable, false);
  assert.ok(driftResult.reasonCodes.includes("local-drift"));

  const scriptRes = {
    ...driftRes,
    driftStatus: null,
    status: "script-pending-approval",
    pendingScripts: ["run.sh"],
    files: [
      { relPath: "SKILL.md", canonicalText: "# Safe\n", sha256: "sha256:1", size: 7, isScript: false },
      { relPath: "run.sh", canonicalText: "echo hi\n", sha256: "sha256:2", size: 8, isScript: true },
    ],
  };
  const scriptResult = projectResourceForSharing(scriptRes, sharedPolicy);
  assert.equal(scriptResult.shareable, false);
  assert.ok(scriptResult.reasonCodes.includes("script-pending-approval"));

  const secretRes = {
    ...driftRes,
    driftStatus: null,
    status: "ok",
    files: [{ relPath: "SKILL.md", canonicalText: "token = ghp_123456789012345678901234567890123456\n", sha256: "sha256:3", size: 49, isScript: false }],
  };
  const secretResult = projectResourceForSharing(secretRes, sharedPolicy);
  assert.equal(secretResult.shareable, false);
  assert.ok(secretResult.reasonCodes.includes("sensitive-content-blocked"));
  assert.doesNotMatch(JSON.stringify(secretResult), /ghp_1234567890/);
});

test("keeps sharedDigest identical when switching device environment between company and home", () => {
  const res = {
    resourceId: "rule-1",
    kind: "rule",
    logicalName: "codex-global-rules",
    bindings: ["codex"],
    sharedDigest: "sha256:stable-digest",
    status: "ok",
    files: [{ relPath: "AGENTS.md", canonicalText: "# Global Rules\nAlways test.\n", sha256: "sha256:f1", size: 28, isScript: false }],
  };
  const policies = [
    { resourceId: "rule-1", scope: "shared", publishAllowed: true, denyOverride: false, policyVersion: "1" },
  ];

  const companyView = projectResourceForSharing(res, policies, { environment: "company" });
  const homeView = projectResourceForSharing(res, policies, { environment: "home" });

  assert.equal(companyView.shareable, true);
  assert.equal(homeView.shareable, true);
  assert.equal(companyView.projected.sharedDigest, homeView.projected.sharedDigest);
});
