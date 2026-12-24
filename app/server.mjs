import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createDeploymentPlan } from "./deployment.mjs";
import {
  createContinuityPrompt,
  createDeckProfileExport,
  createRestorePlan,
  importDeckProfile,
  scanDeckProfile,
} from "./deck-profile.mjs";
import { compareSnapshotWithLocal } from "./diff.mjs";
import { scanUnifiedInventory } from "./inventory.mjs";
import { projectResourceForSharing } from "./policy.mjs";
import { getReadiness } from "./readiness.mjs";
import { exportSnapshot, importSnapshot, previewSnapshot } from "./snapshot.mjs";
import { openStateStore, resolveDefaultAppDataDir } from "./state-store.mjs";
import { createSyncService } from "./sync-service.mjs";
import {
  applyWorkspaceRestore,
  autoSummarizeProject,
  captureWorkspaceSnapshot,
  createCheckpointPayload,
  discoverWorkspaceProjects,
  generateContinuationPrompt,
  inspectGitProject,
  listRemoteContinuityBundles,
  previewWorkspaceRestore,
  publishContinuityBundle,
  rollbackWorkspaceRestore,
} from "./continuity.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);
const MAX_JSON_BODY_BYTES = 1024 * 1024;

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function resolveStaticPath(url) {
  const parsed = new URL(url, `http://127.0.0.1:${port}`);
  const requested = decodeURIComponent(parsed.pathname === "/" ? "/index.html" : parsed.pathname);
  const normalized = normalize(requested).replace(/^(\.\.[/\\])+/, "");
  const full = resolve(root, normalized.replace(/^[/\\]+/, ""));
  const rel = relative(root, full);
  if (rel.startsWith("..") || isAbsolute(rel)) return null;
  return full;
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(payload, null, 2));
}

function parseJsonFileContent(content) {
  return JSON.parse(String(content).replace(/^\uFEFF/, ""));
}

function apiError(statusCode, error, message, { resourceId = null, nextStep = "Review the request and try again." } = {}) {
  return {
    statusCode,
    body: { error, message, resourceId, nextStep },
  };
}

function isPathInsideRoot(candidatePath, allowedRoot) {
  const resolvedCandidate = resolve(candidatePath);
  const resolvedRoot = resolve(allowedRoot);
  const rel = relative(resolvedRoot, resolvedCandidate);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function resolveAllowedFilePath(requestedPath, allowedRoots = []) {
  if (!requestedPath || typeof requestedPath !== "string") {
    return { ok: false, reason: "Missing import file path." };
  }
  const resolvedPath = resolve(requestedPath);
  if (!allowedRoots.length) {
    return { ok: false, reason: "No allowed import directories are configured." };
  }
  const matchedRoot = allowedRoots.find((allowedRoot) => isPathInsideRoot(resolvedPath, allowedRoot));
  if (!matchedRoot) {
    return { ok: false, reason: "Import path is outside allowed directories." };
  }
  if (!existsSync(resolvedPath)) {
    return { ok: false, reason: "Import file does not exist." };
  }
  const stat = lstatSync(resolvedPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return { ok: false, reason: "Import target must be a regular file (symlinks are forbidden)." };
  }
  const realFile = realpathSync(resolvedPath);
  const realRoot = realpathSync(matchedRoot);
  if (!isPathInsideRoot(realFile, realRoot)) {
    return { ok: false, reason: "Resolved import path escapes the allowed directory." };
  }
  return { ok: true, filePath: realFile };
}

function sanitizeSafeSegment(name) {
  const text = String(name || "").trim();
  if (!text || text.length > 80) return null;
  if (!/^[A-Za-z0-9._-]+$/.test(text) || text === "." || text === ".." || text.includes("..")) return null;
  return text;
}

function isLoopbackOrigin(origin) {
  if (!origin) return true; // Direct same-origin/CLI requests without Origin header still require session token.
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

function tokensMatch(expected, actual) {
  if (!expected || !actual || typeof expected !== "string" || typeof actual !== "string") return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function sanitizeInventoryResource(resource, projection) {
  return {
    resourceId: resource.resourceId,
    kind: resource.kind,
    logicalName: resource.logicalName,
    scope: projection.policy.scope,
    bindings: resource.bindings,
    desired: resource.desired,
    sharedDigest: resource.sharedDigest,
    contentRef: resource.contentRef,
    driftStatus: resource.driftStatus,
    status: resource.status,
    shareable: projection.shareable,
    projectionStatus: projection.status,
    reasonCodes: projection.reasonCodes,
    excludedReasons: projection.excludedReasons,
    pendingScripts: resource.pendingScripts || [],
    blockCode: resource.blockCode || null,
    blockReason: resource.blockReason || null,
    fileCount: (resource.files || []).length,
    findings: projection.findings,
    observations: (resource.observations || []).map((obs) => ({
      clientId: obs.clientId,
      localFileDigest: obs.localFileDigest,
      status: obs.status,
      missing: obs.missing,
      observedAt: obs.observedAt,
    })),
  };
}

function readRequestJson(request) {
  return new Promise((resolvePromise, rejectPromise) => {
    let total = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_JSON_BODY_BYTES) {
        rejectPromise(Object.assign(new Error("Request body too large."), { statusCode: 413, code: "payload_too_large" }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (chunks.length === 0) {
        resolvePromise({});
        return;
      }
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        rejectPromise(Object.assign(new Error("Invalid JSON request body."), { statusCode: 400, code: "invalid_json" }));
      }
    });
    request.on("error", rejectPromise);
  });
}

function createRuntimeContext(options = {}) {
  const appDataDir = options.appDataDir || resolveDefaultAppDataDir(options);
  const snapshotsRoot = options.snapshotsRoot || join(appDataDir, "snapshots");
  const stateStore = options.stateStore || openStateStore({ dbPath: join(appDataDir, "state.db"), ...options });
  const allowedImportRoots = options.allowedImportRoots || [snapshotsRoot];
  const sessionToken = options.sessionToken || randomBytes(24).toString("hex");
  const syncService = options.syncService || createSyncService({
    stateStore,
    appDataDir,
    homeDir: options.homeDir,
    platform: options.platform,
    gitRunner: options.gitRunner,
  });
  const defaultWorkspaceRoots = options.workspaceRoots || (existsSync("F:\\work\\AI\\workspace") ? ["F:\\work\\AI\\workspace"] : []);
  const previews = new Map();
  let lastManifest = null;
  let cachedRemoteWorkspaces = {};
  let cachedRemoteCheckpoints = [];
  return {
    appDataDir,
    snapshotsRoot,
    stateStore,
    syncService,
    allowedImportRoots,
    sessionToken,
    defaultWorkspaceRoots,
    previews,
    get cachedRemoteWorkspaces() {
      return cachedRemoteWorkspaces;
    },
    set cachedRemoteWorkspaces(value) {
      cachedRemoteWorkspaces = value;
    },
    get cachedRemoteCheckpoints() {
      return cachedRemoteCheckpoints;
    },
    set cachedRemoteCheckpoints(value) {
      cachedRemoteCheckpoints = value;
    },
    get lastManifest() {
      return lastManifest;
    },
    set lastManifest(value) {
      lastManifest = value;
    },
  };
}

export async function handleApi(route, services = {}) {
  const parsedRoute =
    route instanceof URL
      ? route
      : new URL(String(route || "/"), `http://127.0.0.1:${port}`);
  const pathname = parsedRoute.pathname;
  const method = String(services.method || "GET").toUpperCase();
  const body = services.body || {};
  const headers = services.headers || {};

  const readReadiness = services.getReadiness || getReadiness;
  const readDeckProfile = services.scanDeckProfile || scanDeckProfile;
  const readImportedDeckProfileFile = services.readImportedDeckProfileFile || ((path) => readFileSync(path, "utf8"));
  const readUnifiedInventory =
    services.scanUnifiedInventory ||
    ((overrides) => scanUnifiedInventory(overrides));
  const context = services.context || null;
  const allowedImportRoots = services.allowedImportRoots ?? context?.allowedImportRoots ?? [];

  // Enforce loopback origin + session token on all mutating API routes when a sessionToken is active.
  const isWriteRoute = method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
  if (isWriteRoute && context?.sessionToken) {
    const origin = headers.origin || headers.Origin || "";
    if (!isLoopbackOrigin(origin)) {
      return apiError(403, "invalid_origin", "Cross-origin write request rejected.", {
        nextStep: "Send requests from the local Agent-Deck UI on 127.0.0.1.",
      });
    }
    const providedToken = headers["x-agent-deck-token"] || headers["X-Agent-Deck-Token"] || "";
    if (!tokensMatch(context.sessionToken, String(providedToken))) {
      return apiError(403, "invalid_session_token", "Missing or invalid session token.", {
        nextStep: "Reload the local Agent-Deck page to obtain a fresh session token.",
      });
    }
  }

  // --- Existing P0 read-only routes (kept intact for regression compatibility) ---
  if (pathname === "/api/readiness") {
    return { statusCode: 200, body: await readReadiness() };
  }

  if (pathname === "/api/deployment-plan") {
    const readiness = await readReadiness();
    return { statusCode: 200, body: createDeploymentPlan(readiness) };
  }

  if (pathname === "/api/deck-profile") {
    return { statusCode: 200, body: readDeckProfile() };
  }

  if (pathname === "/api/deck-profile-export") {
    return { statusCode: 200, body: createDeckProfileExport(readDeckProfile(), { transport: "local-folder" }) };
  }

  if (pathname === "/api/deck-profile-import") {
    let importedPayload;
    if (services.readImportedDeckProfile) {
      importedPayload = services.readImportedDeckProfile();
    } else {
      const importPath = parsedRoute.searchParams.get("path");
      if (importPath) {
        const checked = resolveAllowedFilePath(importPath, allowedImportRoots);
        if (!checked.ok) {
          return apiError(403, "import_path_forbidden", checked.reason, {
            nextStep: "Choose a profile JSON file inside an allowed Agent-Deck import directory.",
          });
        }
        importedPayload = parseJsonFileContent(readImportedDeckProfileFile(checked.filePath));
      } else {
        importedPayload = createDeckProfileExport(readDeckProfile());
      }
    }
    return {
      statusCode: 200,
      body: importDeckProfile(importedPayload, {
        importedAt: services.importNow?.(),
        destinationMachine: services.destinationMachine?.(),
      }),
    };
  }

  if (pathname === "/api/restore-plan") {
    const readiness = await readReadiness();
    const profile = readDeckProfile();
    return { statusCode: 200, body: createRestorePlan(profile, readiness) };
  }

  if (pathname === "/api/continuity") {
    const profile = readDeckProfile();
    return {
      statusCode: 200,
      body: {
        generatedAt: new Date().toISOString(),
        items: (profile.handoffs || []).map((handoff) => ({
          ...handoff,
          prompt: createContinuityPrompt(handoff),
        })),
      },
    };
  }

  // --- A1 unified inventory & snapshot routes ---
  if (pathname === "/api/inventory" && method === "GET") {
    if (!context) {
      return apiError(503, "state_store_unavailable", "Local state store is not initialized.");
    }
    const device = context.stateStore.getDevice();
    const knownResources = context.stateStore.listResources();
    const policies = context.stateStore.listPolicies();
    const scanned = readUnifiedInventory({
      knownResources,
      ...(services.inventoryOptions || {}),
    });

    const clientFilter = parsedRoute.searchParams.get("client");
    const kindFilter = parsedRoute.searchParams.get("kind");
    const scopeFilter = parsedRoute.searchParams.get("scope");

    const items = scanned.resources
      .map((resource) => {
        const projection = projectResourceForSharing(resource, policies, {
          environment: device?.environment || "home",
        });
        return sanitizeInventoryResource(resource, projection);
      })
      .filter((item) => (!clientFilter ? true : item.bindings.includes(clientFilter)))
      .filter((item) => (!kindFilter ? true : item.kind === kindFilter))
      .filter((item) => (!scopeFilter ? true : item.scope === scopeFilter));

    return {
      statusCode: 200,
      body: {
        scannedAt: scanned.scannedAt,
        device,
        storeReadOnly: context.stateStore.readOnly,
        syncPaused: context.stateStore.syncPaused,
        completeness: scanned.completeness,
        supportedKinds: scanned.supportedKinds,
        diagnostics: scanned.diagnostics,
        snapshotsAvailable: existsSync(context.snapshotsRoot)
          ? readdirSync(context.snapshotsRoot, { withFileTypes: true })
              .filter((entry) => entry.isDirectory())
              .map((entry) => entry.name)
              .sort()
          : [],
        summary: {
          total: items.length,
          shareable: items.filter((i) => i.shareable).length,
          localOnly: items.filter((i) => i.projectionStatus === "local-only").length,
          blocked: items.filter((i) => i.projectionStatus === "blocked").length,
          needsDecision: items.filter((i) => i.projectionStatus === "needs-decision").length,
          excluded: items.filter((i) => i.projectionStatus === "excluded").length,
        },
        resources: items,
      },
    };
  }

  if (pathname === "/api/device" && method === "POST") {
    if (!context) {
      return apiError(503, "state_store_unavailable", "Local state store is not initialized.");
    }
    if (context.stateStore.readOnly) {
      return apiError(423, "state_store_read_only", context.stateStore.error || "State store is read-only.", {
        nextStep: "Restore database backup or upgrade Agent-Deck before making changes.",
      });
    }
    if (body.action === "set-policy") {
      if (!body.resourceId || typeof body.resourceId !== "string") {
        return apiError(400, "invalid_resource_id", "resourceId is required.", {
          nextStep: "Select a valid resource from the inventory list.",
        });
      }
      const nextScope = body.scope === "shared" ? "shared" : "local";
      const policy = context.stateStore.upsertPolicy({
        resourceId: body.resourceId,
        fieldPath: "*",
        scope: nextScope,
        publishAllowed: Boolean(body.publishAllowed && nextScope === "shared" && !body.denyOverride),
        autoPublish: false, // A1 never enables auto-publish.
        denyOverride: Boolean(body.denyOverride),
        policyVersion: String(Date.now()),
      });
      return { statusCode: 200, body: { ok: true, policy } };
    }

    if (body.environment) {
      if (!["company", "home", "custom"].includes(body.environment)) {
        return apiError(400, "invalid_environment", "environment must be company, home, or custom.", {
          nextStep: "Choose company or home for this device label.",
        });
      }
      const device = context.stateStore.updateDeviceEnvironment(body.environment);
      return { statusCode: 200, body: { ok: true, device } };
    }

    return apiError(400, "invalid_request", "Provide environment or action=set-policy.");
  }

  if (pathname === "/api/snapshots/preview" && method === "POST") {
    if (!context) {
      return apiError(503, "state_store_unavailable", "Local state store is not initialized.");
    }
    const device = context.stateStore.getDevice();
    const knownResources = context.stateStore.listResources();
    const policies = context.stateStore.listPolicies();
    const scanned = readUnifiedInventory({
      knownResources,
      ...(services.inventoryOptions || {}),
    });
    const preview = previewSnapshot({
      resources: scanned.resources,
      policies,
      device: device || {},
    });
    const previewId = `prv-${randomUUID().slice(0, 12)}`;
    context.previews.set(previewId, {
      inputDigest: preview.inputDigest,
      createdAt: preview.generatedAt,
    });
    return {
      statusCode: 200,
      body: {
        previewId,
        ...preview,
      },
    };
  }

  if (pathname === "/api/snapshots/export" && method === "POST") {
    if (!context) {
      return apiError(503, "state_store_unavailable", "Local state store is not initialized.");
    }
    const previewEntry = context.previews.get(body.previewId);
    if (!previewEntry) {
      return apiError(404, "preview_not_found", "Snapshot previewId was not found or expired.", {
        nextStep: "Run a new snapshot preview before exporting.",
      });
    }
    const safeName = sanitizeSafeSegment(body.snapshotName);
    if (!safeName) {
      return apiError(400, "invalid_snapshot_name", "snapshotName must be a simple folder name without path separators.", {
        nextStep: "Use letters, digits, hyphens, underscores, or dots (e.g. snapshot-2026-12-25).",
      });
    }
    const targetRoot = body.handleId
      ? context.stateStore.getDirectoryHandle(body.handleId)?.rootPath
      : context.snapshotsRoot;
    if (!targetRoot) {
      return apiError(403, "invalid_handle", "Export directory handle is not registered.", {
        nextStep: "Register a target directory handle or omit handleId to use the default snapshot directory.",
      });
    }

    const device = context.stateStore.getDevice();
    const knownResources = context.stateStore.listResources();
    const policies = context.stateStore.listPolicies();
    const scanned = readUnifiedInventory({
      knownResources,
      ...(services.inventoryOptions || {}),
    });
    const currentPreview = previewSnapshot({
      resources: scanned.resources,
      policies,
      device: device || {},
    });
    if (currentPreview.inputDigest !== previewEntry.inputDigest) {
      context.previews.delete(body.previewId);
      return apiError(409, "preview_stale", "Local resources or policies changed after preview.", {
        nextStep: "Re-run snapshot preview to review updated items before exporting.",
      });
    }

    const targetDir = join(targetRoot, safeName);
    if (existsSync(targetDir) && readdirSync(targetDir).length > 0) {
      return apiError(409, "export_target_exists", "Target snapshot folder already exists; overwriting old archives is forbidden.", {
        nextStep: "Choose a new snapshot name.",
      });
    }

    const exported = exportSnapshot({
      resources: scanned.resources,
      policies,
      targetDir,
      profileId: "default",
      scopeId: "global",
      previousManifest: context.lastManifest,
      device: device || {},
    });
    context.lastManifest = exported.manifest;
    context.previews.delete(body.previewId);
    return {
      statusCode: 200,
      body: {
        ok: true,
        snapshotName: safeName,
        snapshotId: exported.manifest.snapshotId,
        contentDigest: exported.manifest.contentDigest,
        unchanged: exported.unchanged,
        fileCount: exported.fileCount,
        totalBytes: exported.totalBytes,
        resourceCount: exported.manifest.resources.length,
      },
    };
  }

  if (pathname === "/api/snapshots/compare" && method === "POST") {
    if (!context) {
      return apiError(503, "state_store_unavailable", "Local state store is not initialized.");
    }
    const safeName = sanitizeSafeSegment(body.snapshotName);
    if (!safeName) {
      return apiError(400, "invalid_snapshot_name", "snapshotName must be a simple folder name without path separators.", {
        nextStep: "Select a snapshot inside the allowed snapshot directory.",
      });
    }
    const baseRoot = body.handleId
      ? context.stateStore.getDirectoryHandle(body.handleId)?.rootPath
      : context.snapshotsRoot;
    if (!baseRoot) {
      return apiError(403, "invalid_handle", "Import directory handle is not registered.", {
        nextStep: "Choose a snapshot inside an allowed directory.",
      });
    }
    const snapshotDir = join(baseRoot, safeName);
    if (!isPathInsideRoot(snapshotDir, baseRoot)) {
      return apiError(403, "import_path_forbidden", "Snapshot path escapes the allowed directory.");
    }

    const imported = importSnapshot(snapshotDir);
    const knownResources = context.stateStore.listResources();
    const scanned = readUnifiedInventory({
      knownResources,
      ...(services.inventoryOptions || {}),
    });
    const comparison = compareSnapshotWithLocal({
      snapshot: imported,
      localResources: scanned.resources,
      baselines: [],
    });

    return {
      statusCode: 200,
      body: {
        snapshotName: safeName,
        valid: imported.valid,
        legacyPreviewOnly: imported.legacyPreviewOnly,
        errors: imported.errors,
        ...comparison,
      },
    };
  }

  // --- C1: Project Continuity (0.5 Workspace Snapshot + 0.8 Task Checkpoint) ---
  if (pathname.startsWith("/api/continuity/")) {
    if (!context) {
      return apiError(503, "state_store_unavailable", "Local state store is not initialized.");
    }
    const backupRoot = join(context.appDataDir, "backups");
    const getBinding = () => context.stateStore.listStorageBindings().find((b) => b.status === "active") || context.stateStore.listStorageBindings()[0] || null;
    const syncWorkDirFor = (binding) => join(context.appDataDir, "sync-repos", binding.bindingId);

    if (pathname === "/api/continuity/projects" && method === "GET") {
      const rootParam = parsedRoute.searchParams.get("root");
      const roots = rootParam ? [rootParam] : context.defaultWorkspaceRoots;
      const projects = await discoverWorkspaceProjects(roots);
      for (const proj of projects) {
        context.stateStore.upsertProjectMapping({
          projectKey: proj.projectKey,
          projectName: proj.projectName,
          repoUrl: proj.repoUrl,
          localPath: proj.localPath,
        });
      }
      return { statusCode: 200, body: { roots, projects } };
    }

    if (pathname === "/api/continuity/bundles" && method === "GET") {
      const binding = getBinding();
      const shouldPull = parsedRoute.searchParams.get("pull") === "1";
      let remoteError = null;
      if (binding && shouldPull) {
        try {
          const pulled = await listRemoteContinuityBundles({
            syncWorkDir: syncWorkDirFor(binding),
            remoteUrl: binding.destination,
            branch: binding.branch || "main",
          });
          context.cachedRemoteCheckpoints = pulled.checkpoints || [];
          context.cachedRemoteWorkspaces = pulled.workspaces || {};
        } catch (err) {
          remoteError = err.message;
        }
      }
      const localCheckpoints = context.stateStore.listTaskCheckpoints();
      const byId = new Map();
      for (const cp of [...localCheckpoints, ...(context.cachedRemoteCheckpoints || [])]) {
        if (!byId.has(cp.checkpointId)) byId.set(cp.checkpointId, cp);
      }
      const merged = [...byId.values()].sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      const mappings = context.stateStore.listProjectMappings();
      const mappingByKey = Object.fromEntries(mappings.map((m) => [m.projectKey, m.localPath]));
      return {
        statusCode: 200,
        body: {
          hasRemoteBinding: Boolean(binding),
          remoteError,
          checkpoints: merged.map((cp) => ({
            ...cp,
            localPath: mappingByKey[cp.projectKey] || null,
            hasSnapshot: Boolean(cp.workspaceSnapshotId && context.cachedRemoteWorkspaces[cp.workspaceSnapshotId]),
            prompt: generateContinuationPrompt(cp, { localPath: mappingByKey[cp.projectKey] || null }),
          })),
          workspaceRestorePoints: context.stateStore.listWorkspaceRestorePoints(),
          projectMappings: mappings,
        },
      };
    }

    if (pathname === "/api/continuity/auto-summary" && method === "GET") {
      const repoPath = String(parsedRoute.searchParams.get("repoPath") || "").trim();
      const includeSessionDraft = parsedRoute.searchParams.get("includeSession") === "1";
      if (!repoPath) return apiError(400, "missing_repo_path", "请选择一个项目仓库。");
      const summary = await autoSummarizeProject(repoPath, { includeSessionDraft });
      if (!summary) return apiError(400, "not_git_repo", "所选目录不是 Git 仓库。");
      return { statusCode: 200, body: { ok: true, summary } };
    }

    if (pathname === "/api/continuity/save" && method === "POST") {
      const repoPath = String(body.repoPath || "").trim();
      if (!repoPath) return apiError(400, "missing_repo_path", "请选择一个项目仓库。");
      const autoSummary = await autoSummarizeProject(repoPath, {
        includeSessionDraft: Boolean(body.includeSessionDraft),
      });
      if (!autoSummary) return apiError(400, "not_git_repo", "所选目录不是 Git 仓库。");
      const project = autoSummary.project;

      let snapshot = null;
      if (body.includeWorkspaceSnapshot !== false) {
        const snapRes = await captureWorkspaceSnapshot({
          repoPath: project.localPath,
          includeUntracked: body.includeUntracked !== false,
        });
        if (!snapRes.ok) {
          return { statusCode: 409, body: snapRes };
        }
        snapshot = snapRes.snapshot;
      }

      const device = context.stateStore.getDevice();
      const manualDecisions = String(body.decisions || "").trim();
      const manualBlockers = String(body.blockers || "").trim();
      const cpRes = createCheckpointPayload({
        project,
        taskId: body.taskId || null,
        title: String(body.title || "").trim() || autoSummary.title,
        status: body.status || "in_progress",
        goal: String(body.goal || "").trim() || autoSummary.goal,
        progress: String(body.progress || "").trim() || autoSummary.progress,
        decisions: manualDecisions ? manualDecisions : autoSummary.decisions,
        blockers: manualBlockers ? manualBlockers : autoSummary.blockers,
        nextAction: String(body.nextAction || "").trim() || autoSummary.nextAction,
        filesTouched: autoSummary.filesTouched,
        workspaceSnapshotId: snapshot?.snapshotId || null,
        sourceDeviceId: device?.deviceId || null,
      });
      if (!cpRes.ok) return { statusCode: 409, body: cpRes };

      context.stateStore.upsertProjectMapping({
        projectKey: project.projectKey,
        projectName: project.projectName,
        repoUrl: project.repoUrl,
        localPath: project.localPath,
      });
      context.stateStore.saveTaskCheckpoint(cpRes.checkpoint);
      if (snapshot) {
        context.cachedRemoteWorkspaces[snapshot.snapshotId] = snapshot;
      }

      let publishResult = null;
      if (body.publishToRemote) {
        const binding = getBinding();
        if (!binding) {
          return { statusCode: 400, body: { ok: false, error: "no_binding", message: "请先在「同步中心」连接私有 Git 同步仓库。" } };
        }
        publishResult = await publishContinuityBundle({
          syncWorkDir: syncWorkDirFor(binding),
          remoteUrl: binding.destination,
          branch: binding.branch || "main",
          checkpoint: cpRes.checkpoint,
          snapshot,
        });
        if (!publishResult.ok) {
          return { statusCode: 409, body: { ok: false, error: "publish_failed", message: publishResult.error || "推送失败", publishResult } };
        }
      }

      const skippedSensitiveFiles = snapshot
        ? snapshot.untrackedSkipped.filter((s) => s.reason === "sensitive-content-skipped")
        : [];

      return {
        statusCode: 200,
        body: {
          ok: true,
          checkpoint: cpRes.checkpoint,
          snapshotSummary: snapshot
            ? {
                snapshotId: snapshot.snapshotId,
                stagedCount: snapshot.stagedCount,
                unstagedCount: snapshot.unstagedCount,
                untrackedCount: snapshot.untrackedCount,
                skippedCount: snapshot.untrackedSkipped.length,
                skippedSensitiveFiles,
                totalBytes: snapshot.totalBytes,
              }
            : null,
          publishResult,
          prompt: generateContinuationPrompt(cpRes.checkpoint, { localPath: project.localPath }),
        },
      };
    }

    if (pathname === "/api/continuity/preview-restore" && method === "POST") {
      const snapshot = context.cachedRemoteWorkspaces[body.snapshotId];
      if (!snapshot) return apiError(404, "snapshot_not_found", "未找到对应工作空间快照，请先点击「拉取远端续接包」。");
      const preview = await previewWorkspaceRestore({ repoPath: body.targetRepoPath, snapshot });
      return { statusCode: 200, body: preview };
    }

    if (pathname === "/api/continuity/restore" && method === "POST") {
      const snapshot = context.cachedRemoteWorkspaces[body.snapshotId];
      if (!snapshot) return apiError(404, "snapshot_not_found", "未找到对应工作空间快照，请先点击「拉取远端续接包」。");
      const res = await applyWorkspaceRestore({
        stateStore: context.stateStore,
        backupRoot,
        repoPath: body.targetRepoPath,
        snapshot,
        allowBaseMismatch: Boolean(body.allowBaseMismatch),
      });
      return { statusCode: res.ok ? 200 : 409, body: res };
    }

    if (pathname === "/api/continuity/rollback" && method === "POST") {
      const res = await rollbackWorkspaceRestore({
        stateStore: context.stateStore,
        restorePointId: body.restorePointId,
      });
      return { statusCode: res.ok ? 200 : 409, body: res };
    }
  }

  // --- A2 Sync Center routes ---
  if (pathname.startsWith("/api/sync/")) {
    if (!context?.syncService) {
      return apiError(503, "sync_service_unavailable", "Sync service is not initialized.");
    }
    const sync = context.syncService;

    if (pathname === "/api/sync/status" && method === "GET") {
      return { statusCode: 200, body: sync.getStatus() };
    }
    if (pathname === "/api/sync/bind" && method === "POST") {
      const res = await sync.bindRepository(body);
      return { statusCode: res.ok ? 200 : res.statusCode || 400, body: res };
    }
    if (pathname === "/api/sync/check" && method === "POST") {
      const res = await sync.check();
      return { statusCode: res.ok ? 200 : res.statusCode || 400, body: res };
    }
    if (pathname === "/api/sync/publish" && method === "POST") {
      const res = await sync.publish(body);
      return { statusCode: res.ok ? 200 : res.statusCode || 409, body: res };
    }
    if (pathname === "/api/sync/apply" && method === "POST") {
      const res = sync.apply(body);
      return { statusCode: res.ok ? 200 : res.statusCode || 409, body: res };
    }
    if (pathname === "/api/sync/undo" && method === "POST") {
      const res = sync.undo(body);
      return { statusCode: res.ok ? 200 : 409, body: res };
    }
    if (pathname === "/api/sync/rollback" && method === "POST") {
      const res = sync.rollback(body);
      return { statusCode: res.ok ? 200 : 409, body: res };
    }
    if (pathname === "/api/sync/pause" && method === "POST") {
      const res = sync.pause(body);
      return { statusCode: res.ok ? 200 : 400, body: res };
    }
    if (pathname === "/api/sync/resume" && method === "POST") {
      const res = sync.resume(body);
      return { statusCode: res.ok ? 200 : 400, body: res };
    }
    if (pathname === "/api/sync/policy" && method === "POST") {
      const res = sync.setAutoPublish(body);
      return { statusCode: 200, body: res };
    }
  }

  return null;
}

export function createAgentDeckServer(options = {}) {
  const context = options.context || createRuntimeContext(options);
  mkdirSync(context.snapshotsRoot, { recursive: true });

  const server = createServer(async (request, response) => {
    const parsed = new URL(request.url || "/", `http://127.0.0.1:${port}`);
    if (parsed.pathname.startsWith("/api/")) {
      try {
        const method = String(request.method || "GET").toUpperCase();
        const body = method === "POST" || method === "PUT" || method === "PATCH"
          ? await readRequestJson(request)
          : {};
        const apiResponse = await handleApi(parsed, {
          ...options.services,
          context,
          method,
          body,
          headers: request.headers,
        });
        if (!apiResponse) {
          sendJson(response, 404, {
            error: "api_not_found",
            message: `${parsed.pathname} is not a supported API route.`,
          });
          return;
        }
        sendJson(response, apiResponse.statusCode, apiResponse.body);
      } catch (error) {
        const statusCode = error?.statusCode || 500;
        sendJson(response, statusCode, {
          error: error?.code || "api_request_failed",
          message: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }

    const filePath = resolveStaticPath(request.url || "/");
    if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }

    if (extname(filePath) === ".html") {
      const html = readFileSync(filePath, "utf8").replace(
        "</head>",
        `  <meta name="agent-deck-token" content="${context.sessionToken}" />\n  </head>`,
      );
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      response.end(html);
      return;
    }

    response.writeHead(200, {
      "content-type": types[extname(filePath)] || "application/octet-stream",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    createReadStream(filePath).pipe(response);
  });

  server.context = context;
  return server;
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  const server = createAgentDeckServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`Agent-Deck UI running at http://127.0.0.1:${port}`);
  });
}
