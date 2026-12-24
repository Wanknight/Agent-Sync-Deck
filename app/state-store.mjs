import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const CURRENT_SCHEMA_VERSION = 2;

export function resolveDefaultAppDataDir(overrides = {}) {
  const os = overrides.platform || platform();
  const home = overrides.homeDir || homedir();
  const env = overrides.env || process.env;
  if (os === "win32") {
    const base = env.LOCALAPPDATA || win32.join(home, "AppData", "Local");
    return win32.join(base, "Agent-Deck");
  }
  if (os === "darwin") {
    return posix.join(home, "Library", "Application Support", "Agent-Deck");
  }
  const base = env.XDG_DATA_HOME || posix.join(home, ".local", "share");
  return posix.join(base, "agent-deck");
}

function restrictFilePermissions(filePath) {
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Windows NTFS ACLs do not map directly to POSIX mode bits.
  }
}

function readSchemaVersion(db) {
  const hasMeta = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
    .get();
  if (!hasMeta) return null;
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  if (!row) return null;
  const parsed = Number.parseInt(row.value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function applySchemaV1(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      device_id TEXT PRIMARY KEY,
      os TEXT NOT NULL,
      environment TEXT NOT NULL,
      root_mappings_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS resources (
      resource_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      logical_name TEXT NOT NULL,
      scope TEXT NOT NULL,
      bindings_json TEXT NOT NULL,
      desired_json TEXT NOT NULL,
      content_ref TEXT,
      shared_digest TEXT,
      drift_status TEXT,
      replaced_by_resource_id TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS observations (
      observation_id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      local_path TEXT NOT NULL,
      local_file_digest TEXT,
      status TEXT NOT NULL,
      verification_json TEXT NOT NULL,
      observed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS policies (
      policy_key TEXT PRIMARY KEY,
      resource_id TEXT,
      field_path TEXT,
      scope TEXT NOT NULL,
      publish_allowed INTEGER NOT NULL DEFAULT 0,
      auto_publish INTEGER NOT NULL DEFAULT 0,
      deny_override INTEGER NOT NULL DEFAULT 0,
      allowed_targets_json TEXT NOT NULL,
      policy_version TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS storage_bindings (
      binding_id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      scope_id TEXT NOT NULL,
      backend TEXT NOT NULL,
      destination TEXT NOT NULL,
      repo_identity TEXT,
      branch TEXT,
      transport_revision TEXT,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS baselines (
      device_id TEXT NOT NULL,
      binding_id TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      snapshot_id TEXT,
      base_digest TEXT,
      base_object_ref TEXT,
      local_projection_digest TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (device_id, binding_id, resource_id)
    );

    CREATE TABLE IF NOT EXISTS approvals (
      approval_id TEXT PRIMARY KEY,
      binding_id TEXT,
      action TEXT NOT NULL,
      resource_id TEXT,
      file_manifest_digest TEXT,
      content_digest TEXT,
      destination TEXT,
      policy_version TEXT,
      expires_at TEXT,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_operations (
      operation_id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      resource_id TEXT,
      binding_id TEXT,
      action TEXT NOT NULL,
      expected_version TEXT,
      input_digest TEXT,
      result_digest TEXT,
      approval_ref TEXT,
      status TEXT NOT NULL,
      backup_ref TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS operation_logs (
      log_id INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_id TEXT,
      level TEXT NOT NULL,
      code TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS directory_handles (
      handle_id TEXT PRIMARY KEY,
      purpose TEXT NOT NULL,
      root_path TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS resource_overrides (
      resource_id TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      reason TEXT,
      operation_id TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backups (
      backup_id TEXT PRIMARY KEY,
      operation_id TEXT,
      restore_point_id TEXT,
      resource_id TEXT,
      target_path TEXT NOT NULL,
      backup_dir TEXT NOT NULL,
      raw_sha256 TEXT,
      existed INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS restore_points (
      restore_point_id TEXT PRIMARY KEY,
      binding_id TEXT,
      plan_id TEXT,
      operation_ids_json TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  db.prepare(
    "INSERT INTO meta(key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run("1");
}

function applySchemaV2(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_mappings (
      project_key TEXT PRIMARY KEY,
      project_name TEXT NOT NULL,
      repo_url TEXT,
      local_path TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_checkpoints (
      checkpoint_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      project_key TEXT NOT NULL,
      project_name TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      goal TEXT,
      progress TEXT,
      decisions_json TEXT NOT NULL,
      blockers_json TEXT NOT NULL,
      next_action TEXT,
      files_touched_json TEXT NOT NULL,
      git_branch TEXT,
      git_head TEXT,
      workspace_snapshot_id TEXT,
      source_device_id TEXT,
      parent_checkpoint_id TEXT,
      content_digest TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_restore_points (
      restore_point_id TEXT PRIMARY KEY,
      project_key TEXT NOT NULL,
      local_path TEXT NOT NULL,
      backup_dir TEXT NOT NULL,
      snapshot_id TEXT,
      base_commit TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  db.prepare(
    "INSERT INTO meta(key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(String(CURRENT_SCHEMA_VERSION));
}

function ensureDevice(db, options, nowIso) {
  const existing = db.prepare("SELECT * FROM devices LIMIT 1").get();
  if (existing) return existing;
  const deviceId = options.deviceId || `dev-${randomUUID()}`;
  const os = options.platform || platform();
  const environment = options.environment || "home";
  const rootMappings = JSON.stringify(options.rootMappings || {});
  db.prepare(
    `INSERT INTO devices(device_id, os, environment, root_mappings_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(deviceId, os, environment, rootMappings, nowIso, nowIso);
  return db.prepare("SELECT * FROM devices WHERE device_id = ?").get(deviceId);
}

function mapDeviceRow(row) {
  if (!row) return null;
  return {
    deviceId: row.device_id,
    os: row.os,
    environment: row.environment,
    rootMappings: JSON.parse(row.root_mappings_json || "{}"),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapBindingRow(row) {
  if (!row) return null;
  return {
    bindingId: row.binding_id,
    deviceId: row.device_id,
    profileId: row.profile_id,
    scopeId: row.scope_id,
    backend: row.backend,
    destination: row.destination,
    repoIdentity: row.repo_identity,
    branch: row.branch,
    transportRevision: row.transport_revision,
    status: row.status,
    updatedAt: row.updated_at,
  };
}

function mapBaselineRow(row) {
  if (!row) return null;
  return {
    deviceId: row.device_id,
    bindingId: row.binding_id,
    resourceId: row.resource_id,
    snapshotId: row.snapshot_id,
    baseDigest: row.base_digest,
    baseObjectRef: row.base_object_ref,
    localProjectionDigest: row.local_projection_digest,
    updatedAt: row.updated_at,
  };
}

function mapApprovalRow(row) {
  if (!row) return null;
  return {
    approvalId: row.approval_id,
    bindingId: row.binding_id,
    action: row.action,
    resourceId: row.resource_id,
    fileManifestDigest: row.file_manifest_digest,
    contentDigest: row.content_digest,
    destination: row.destination,
    policyVersion: row.policy_version,
    expiresAt: row.expires_at,
    source: row.source,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapOperationRow(row) {
  if (!row) return null;
  return {
    operationId: row.operation_id,
    idempotencyKey: row.idempotency_key,
    resourceId: row.resource_id,
    bindingId: row.binding_id,
    action: row.action,
    expectedVersion: row.expected_version,
    inputDigest: row.input_digest,
    resultDigest: row.result_digest,
    approvalRef: row.approval_ref,
    status: row.status,
    backupRef: row.backup_ref,
    retryCount: row.retry_count,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function openStateStore(options = {}) {
  const now = options.now || (() => new Date().toISOString());
  const dbPath =
    options.dbPath || join(resolveDefaultAppDataDir(options), "state.db");
  const isMemory = dbPath === ":memory:";
  if (!isMemory) {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const existed = !isMemory && existsSync(dbPath);
  let db = new DatabaseSync(dbPath);
  if (!isMemory) restrictFilePermissions(dbPath);

  let readOnly = false;
  let syncPaused = false;
  let error = null;
  let backupPath = null;
  let schemaVersion = readSchemaVersion(db);

  if (schemaVersion !== null && schemaVersion > CURRENT_SCHEMA_VERSION) {
    readOnly = true;
    syncPaused = true;
    error = `Database uses newer schema version ${schemaVersion} (supported: ${CURRENT_SCHEMA_VERSION}). Entering read-only mode and pausing sync.`;
  } else if (schemaVersion === null || schemaVersion < CURRENT_SCHEMA_VERSION) {
    try {
      if (existed && schemaVersion !== null) {
        const stamp = now().replace(/[:.]/g, "-");
        backupPath = `${dbPath}.backup-v${schemaVersion}-${stamp}`;
        db.close();
        copyFileSync(dbPath, backupPath);
        restrictFilePermissions(backupPath);
        db = new DatabaseSync(dbPath);
      }
      db.exec("BEGIN IMMEDIATE");
      if (schemaVersion === null || schemaVersion < 1) {
        applySchemaV1(db);
      }
      if (schemaVersion === null || schemaVersion < 2) {
        applySchemaV2(db);
      }
      db.exec("COMMIT");
      schemaVersion = CURRENT_SCHEMA_VERSION;
    } catch (migrationError) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback errors if no transaction is active.
      }
      readOnly = true;
      syncPaused = true;
      error = `Schema migration failed: ${migrationError instanceof Error ? migrationError.message : String(migrationError)}`;
    }
  }

  let activeDevice = null;
  if (!readOnly) {
    activeDevice = ensureDevice(db, options, now());
  }

  function assertWritable() {
    if (readOnly) {
      throw new Error(`State store is read-only: ${error || "schema incompatible"}`);
    }
  }

  return {
    dbPath,
    get schemaVersion() {
      return schemaVersion;
    },
    get readOnly() {
      return readOnly;
    },
    get syncPaused() {
      return syncPaused;
    },
    get error() {
      return error;
    },
    get backupPath() {
      return backupPath;
    },
    close() {
      db.close();
    },
    getDevice() {
      if (readOnly) return null;
      return mapDeviceRow(db.prepare("SELECT * FROM devices LIMIT 1").get() || activeDevice);
    },
    updateDeviceEnvironment(environment) {
      assertWritable();
      if (!["company", "home", "custom"].includes(environment)) {
        throw new Error(`Unsupported environment label: ${environment}`);
      }
      const device = this.getDevice();
      const ts = now();
      db.prepare("UPDATE devices SET environment = ?, updated_at = ? WHERE device_id = ?").run(
        environment,
        ts,
        device.deviceId,
      );
      return this.getDevice();
    },
    upsertResource(resource) {
      assertWritable();
      const ts = now();
      db.prepare(
        `INSERT INTO resources(
          resource_id, kind, logical_name, scope, bindings_json, desired_json,
          content_ref, shared_digest, drift_status, replaced_by_resource_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(resource_id) DO UPDATE SET
          kind = excluded.kind,
          logical_name = excluded.logical_name,
          scope = excluded.scope,
          bindings_json = excluded.bindings_json,
          desired_json = excluded.desired_json,
          content_ref = excluded.content_ref,
          shared_digest = excluded.shared_digest,
          drift_status = excluded.drift_status,
          replaced_by_resource_id = excluded.replaced_by_resource_id,
          updated_at = excluded.updated_at`,
      ).run(
        resource.resourceId,
        resource.kind,
        resource.logicalName,
        resource.scope || "local",
        JSON.stringify(resource.bindings || []),
        JSON.stringify(resource.desired || { enabled: true }),
        resource.contentRef || null,
        resource.sharedDigest || null,
        resource.driftStatus || null,
        resource.replacedByResourceId || null,
        ts,
      );
      return this.getResource(resource.resourceId);
    },
    getResource(resourceId) {
      if (readOnly) return null;
      const row = db.prepare("SELECT * FROM resources WHERE resource_id = ?").get(resourceId);
      if (!row) return null;
      return {
        resourceId: row.resource_id,
        kind: row.kind,
        logicalName: row.logical_name,
        scope: row.scope,
        bindings: JSON.parse(row.bindings_json || "[]"),
        desired: JSON.parse(row.desired_json || "{}"),
        contentRef: row.content_ref,
        sharedDigest: row.shared_digest,
        driftStatus: row.drift_status,
        replacedByResourceId: row.replaced_by_resource_id,
        updatedAt: row.updated_at,
      };
    },
    listResources() {
      if (readOnly) return [];
      return db
        .prepare("SELECT * FROM resources ORDER BY kind, logical_name")
        .all()
        .map((row) => ({
          resourceId: row.resource_id,
          kind: row.kind,
          logicalName: row.logical_name,
          scope: row.scope,
          bindings: JSON.parse(row.bindings_json || "[]"),
          desired: JSON.parse(row.desired_json || "{}"),
          contentRef: row.content_ref,
          sharedDigest: row.shared_digest,
          driftStatus: row.drift_status,
          replacedByResourceId: row.replaced_by_resource_id,
          updatedAt: row.updated_at,
        }));
    },
    upsertPolicy(policy) {
      assertWritable();
      const ts = now();
      const policyKey = policy.policyKey || `${policy.resourceId || "*"}:${policy.fieldPath || "*"}`;
      db.prepare(
        `INSERT INTO policies(
          policy_key, resource_id, field_path, scope, publish_allowed,
          auto_publish, deny_override, allowed_targets_json, policy_version, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(policy_key) DO UPDATE SET
          scope = excluded.scope,
          publish_allowed = excluded.publish_allowed,
          auto_publish = excluded.auto_publish,
          deny_override = excluded.deny_override,
          allowed_targets_json = excluded.allowed_targets_json,
          policy_version = excluded.policy_version,
          updated_at = excluded.updated_at`,
      ).run(
        policyKey,
        policy.resourceId || null,
        policy.fieldPath || null,
        policy.scope || "local",
        policy.publishAllowed ? 1 : 0,
        policy.autoPublish ? 1 : 0,
        policy.denyOverride ? 1 : 0,
        JSON.stringify(policy.allowedTargets || []),
        String(policy.policyVersion || "1"),
        ts,
      );
      return this.listPolicies().find((item) => item.policyKey === policyKey) || null;
    },
    listPolicies() {
      if (readOnly) return [];
      return db
        .prepare("SELECT * FROM policies ORDER BY policy_key")
        .all()
        .map((row) => ({
          policyKey: row.policy_key,
          resourceId: row.resource_id,
          fieldPath: row.field_path,
          scope: row.scope,
          publishAllowed: Boolean(row.publish_allowed),
          autoPublish: Boolean(row.auto_publish),
          denyOverride: Boolean(row.deny_override),
          allowedTargets: JSON.parse(row.allowed_targets_json || "[]"),
          policyVersion: row.policy_version,
          updatedAt: row.updated_at,
        }));
    },
    upsertStorageBinding(binding) {
      assertWritable();
      const device = this.getDevice();
      const ts = now();
      db.prepare(
        `INSERT INTO storage_bindings(
          binding_id, device_id, profile_id, scope_id, backend, destination,
          repo_identity, branch, transport_revision, status, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(binding_id) DO UPDATE SET
          destination = excluded.destination,
          repo_identity = excluded.repo_identity,
          branch = excluded.branch,
          transport_revision = excluded.transport_revision,
          status = excluded.status,
          updated_at = excluded.updated_at`,
      ).run(
        binding.bindingId,
        binding.deviceId || device.deviceId,
        binding.profileId || "default",
        binding.scopeId || "global",
        binding.backend || "git",
        binding.destination,
        binding.repoIdentity || null,
        binding.branch || null,
        binding.transportRevision || null,
        binding.status || "active",
        ts,
      );
      return mapBindingRow(
        db.prepare("SELECT * FROM storage_bindings WHERE binding_id = ?").get(binding.bindingId),
      );
    },
    getStorageBinding(bindingId) {
      if (readOnly) return null;
      return mapBindingRow(
        db.prepare("SELECT * FROM storage_bindings WHERE binding_id = ?").get(bindingId),
      );
    },
    replaceStorageBindingForIdentityChange({ oldBindingId, newBinding }) {
      assertWritable();
      const ts = now();
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("UPDATE storage_bindings SET status = 'paused-identity-changed', updated_at = ? WHERE binding_id = ?").run(
          ts,
          oldBindingId,
        );
        db.prepare("UPDATE approvals SET status = 'revoked', updated_at = ? WHERE binding_id = ? AND status = 'active'").run(
          ts,
          oldBindingId,
        );
        db.prepare(
          "UPDATE sync_operations SET status = 'paused', updated_at = ? WHERE binding_id = ? AND status NOT IN ('completed', 'failed', 'rolled-back')",
        ).run(ts, oldBindingId);
        const created = this.upsertStorageBinding(newBinding);
        db.exec("COMMIT");
        return {
          oldBinding: this.getStorageBinding(oldBindingId),
          newBinding: created,
        };
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
    upsertBaseline(baseline) {
      assertWritable();
      const device = this.getDevice();
      const ts = now();
      db.prepare(
        `INSERT INTO baselines(
          device_id, binding_id, resource_id, snapshot_id, base_digest,
          base_object_ref, local_projection_digest, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id, binding_id, resource_id) DO UPDATE SET
          snapshot_id = excluded.snapshot_id,
          base_digest = excluded.base_digest,
          base_object_ref = excluded.base_object_ref,
          local_projection_digest = excluded.local_projection_digest,
          updated_at = excluded.updated_at`,
      ).run(
        baseline.deviceId || device.deviceId,
        baseline.bindingId,
        baseline.resourceId,
        baseline.snapshotId || null,
        baseline.baseDigest || null,
        baseline.baseObjectRef || null,
        baseline.localProjectionDigest || null,
        ts,
      );
      return this.getBaseline(baseline.bindingId, baseline.resourceId, baseline.deviceId || device.deviceId);
    },
    getBaseline(bindingId, resourceId, deviceId) {
      if (readOnly) return null;
      const targetDeviceId = deviceId || this.getDevice().deviceId;
      return mapBaselineRow(
        db
          .prepare("SELECT * FROM baselines WHERE device_id = ? AND binding_id = ? AND resource_id = ?")
          .get(targetDeviceId, bindingId, resourceId),
      );
    },
    listBaselines(bindingId, deviceId) {
      if (readOnly) return [];
      const targetDeviceId = deviceId || this.getDevice().deviceId;
      if (bindingId) {
        return db
          .prepare("SELECT * FROM baselines WHERE device_id = ? AND binding_id = ?")
          .all(targetDeviceId, bindingId)
          .map(mapBaselineRow);
      }
      return db
        .prepare("SELECT * FROM baselines WHERE device_id = ?")
        .all(targetDeviceId)
        .map(mapBaselineRow);
    },
    listStorageBindings() {
      if (readOnly) return [];
      return db
        .prepare("SELECT * FROM storage_bindings ORDER BY updated_at DESC")
        .all()
        .map(mapBindingRow);
    },
    setBindingStatus(bindingId, status) {
      assertWritable();
      db.prepare("UPDATE storage_bindings SET status = ?, updated_at = ? WHERE binding_id = ?").run(
        status,
        now(),
        bindingId,
      );
      return this.getStorageBinding(bindingId);
    },
    getSyncOperation(operationId) {
      if (readOnly) return null;
      return mapOperationRow(
        db.prepare("SELECT * FROM sync_operations WHERE operation_id = ?").get(operationId),
      );
    },
    listSyncOperations(bindingId = null) {
      if (readOnly) return [];
      if (bindingId) {
        return db
          .prepare("SELECT * FROM sync_operations WHERE binding_id = ? ORDER BY created_at DESC")
          .all(bindingId)
          .map(mapOperationRow);
      }
      return db
        .prepare("SELECT * FROM sync_operations ORDER BY created_at DESC")
        .all()
        .map(mapOperationRow);
    },
    listIncompleteOperations(bindingId = null) {
      if (readOnly) return [];
      const sql = bindingId
        ? "SELECT * FROM sync_operations WHERE binding_id = ? AND status NOT IN ('completed', 'failed', 'rolled-back', 'paused', 'recovery-required', 'conflicted') ORDER BY created_at ASC"
        : "SELECT * FROM sync_operations WHERE status NOT IN ('completed', 'failed', 'rolled-back', 'paused', 'recovery-required', 'conflicted') ORDER BY created_at ASC";
      const rows = bindingId ? db.prepare(sql).all(bindingId) : db.prepare(sql).all();
      return rows.map(mapOperationRow);
    },
    updateSyncOperation(operationId, patch = {}) {
      assertWritable();
      const existing = this.getSyncOperation(operationId);
      if (!existing) throw new Error(`Unknown sync operation: ${operationId}`);
      db.prepare(
        `UPDATE sync_operations SET
          status = ?, result_digest = ?, backup_ref = ?, retry_count = ?, error_message = ?, updated_at = ?
         WHERE operation_id = ?`,
      ).run(
        patch.status ?? existing.status,
        patch.resultDigest !== undefined ? patch.resultDigest : existing.resultDigest,
        patch.backupRef !== undefined ? patch.backupRef : existing.backupRef,
        patch.retryCount !== undefined ? patch.retryCount : existing.retryCount,
        patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
        now(),
        operationId,
      );
      return this.getSyncOperation(operationId);
    },
    completeOperationWithBaseline({ operationId, baseline, resultDigest, transportRevision }) {
      assertWritable();
      const ts = now();
      db.exec("BEGIN IMMEDIATE");
      try {
        if (baseline) {
          this.upsertBaseline(baseline);
        }
        if (transportRevision && baseline?.bindingId) {
          db.prepare("UPDATE storage_bindings SET transport_revision = ?, updated_at = ? WHERE binding_id = ?").run(
            transportRevision,
            ts,
            baseline.bindingId,
          );
        }
        db.prepare(
          "UPDATE sync_operations SET status = 'completed', result_digest = ?, error_message = NULL, updated_at = ? WHERE operation_id = ?",
        ).run(resultDigest ?? null, ts, operationId);
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      return this.getSyncOperation(operationId);
    },
    setResourceOverride({ resourceId, mode = "local-override", reason = "", operationId = null }) {
      assertWritable();
      db.prepare(
        `INSERT INTO resource_overrides(resource_id, mode, reason, operation_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(resource_id) DO UPDATE SET
           mode = excluded.mode, reason = excluded.reason, operation_id = excluded.operation_id, updated_at = excluded.updated_at`,
      ).run(resourceId, mode, reason, operationId, now());
    },
    clearResourceOverride(resourceId) {
      assertWritable();
      db.prepare("DELETE FROM resource_overrides WHERE resource_id = ?").run(resourceId);
    },
    listResourceOverrides() {
      if (readOnly) return [];
      return db.prepare("SELECT * FROM resource_overrides").all().map((row) => ({
        resourceId: row.resource_id,
        mode: row.mode,
        reason: row.reason,
        operationId: row.operation_id,
        updatedAt: row.updated_at,
      }));
    },
    recordBackup(backup) {
      assertWritable();
      const id = backup.backupId || `bak-${randomUUID()}`;
      db.prepare(
        `INSERT INTO backups(backup_id, operation_id, restore_point_id, resource_id, target_path, backup_dir, raw_sha256, existed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        backup.operationId || null,
        backup.restorePointId || null,
        backup.resourceId || null,
        backup.targetPath,
        backup.backupDir,
        backup.rawSha256 || null,
        backup.existed ? 1 : 0,
        now(),
      );
      return { ...backup, backupId: id };
    },
    listBackups(filter = {}) {
      if (readOnly) return [];
      const rows = db.prepare("SELECT * FROM backups ORDER BY created_at DESC").all().map((row) => ({
        backupId: row.backup_id,
        operationId: row.operation_id,
        restorePointId: row.restore_point_id,
        resourceId: row.resource_id,
        targetPath: row.target_path,
        backupDir: row.backup_dir,
        rawSha256: row.raw_sha256,
        existed: Boolean(row.existed),
        createdAt: row.created_at,
      }));
      return rows.filter((b) =>
        (!filter.operationId || b.operationId === filter.operationId) &&
        (!filter.restorePointId || b.restorePointId === filter.restorePointId) &&
        (!filter.targetPath || b.targetPath === filter.targetPath),
      );
    },
    recordRestorePoint(rp) {
      assertWritable();
      const id = rp.restorePointId || `rp-${randomUUID()}`;
      db.prepare(
        `INSERT INTO restore_points(restore_point_id, binding_id, plan_id, operation_ids_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, rp.bindingId || null, rp.planId || null, JSON.stringify(rp.operationIds || []), rp.status || "active", now());
      return this.getRestorePoint(id);
    },
    getRestorePoint(restorePointId) {
      if (readOnly) return null;
      const row = db.prepare("SELECT * FROM restore_points WHERE restore_point_id = ?").get(restorePointId);
      if (!row) return null;
      return {
        restorePointId: row.restore_point_id,
        bindingId: row.binding_id,
        planId: row.plan_id,
        operationIds: JSON.parse(row.operation_ids_json || "[]"),
        status: row.status,
        createdAt: row.created_at,
      };
    },
    updateRestorePointStatus(restorePointId, status) {
      assertWritable();
      db.prepare("UPDATE restore_points SET status = ? WHERE restore_point_id = ?").run(status, restorePointId);
      return this.getRestorePoint(restorePointId);
    },
    listRestorePoints(bindingId = null) {
      if (readOnly) return [];
      const rows = bindingId
        ? db.prepare("SELECT * FROM restore_points WHERE binding_id = ? ORDER BY created_at DESC").all(bindingId)
        : db.prepare("SELECT * FROM restore_points ORDER BY created_at DESC").all();
      return rows.map((row) => ({
        restorePointId: row.restore_point_id,
        bindingId: row.binding_id,
        planId: row.plan_id,
        operationIds: JSON.parse(row.operation_ids_json || "[]"),
        status: row.status,
        createdAt: row.created_at,
      }));
    },
    saveApproval(approval) {
      assertWritable();
      const ts = now();
      const id = approval.approvalId || `apr-${randomUUID()}`;
      db.prepare(
        `INSERT INTO approvals(
          approval_id, binding_id, action, resource_id, file_manifest_digest,
          content_digest, destination, policy_version, expires_at, source, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        approval.bindingId || null,
        approval.action,
        approval.resourceId || null,
        approval.fileManifestDigest || null,
        approval.contentDigest || null,
        approval.destination || null,
        approval.policyVersion || "1",
        approval.expiresAt || null,
        approval.source || "user",
        approval.status || "active",
        ts,
        ts,
      );
      return this.getApproval(id);
    },
    getApproval(approvalId) {
      if (readOnly) return null;
      return mapApprovalRow(db.prepare("SELECT * FROM approvals WHERE approval_id = ?").get(approvalId));
    },
    createSyncOperation(op) {
      assertWritable();
      const existing = db
        .prepare("SELECT * FROM sync_operations WHERE idempotency_key = ?")
        .get(op.idempotencyKey);
      if (existing) {
        if (
          existing.action !== op.action ||
          existing.resource_id !== (op.resourceId || null) ||
          existing.input_digest !== (op.inputDigest || null)
        ) {
          throw new Error(`Idempotency key conflict for ${op.idempotencyKey}`);
        }
        return mapOperationRow(existing);
      }
      const ts = now();
      const id = op.operationId || `op-${randomUUID()}`;
      db.prepare(
        `INSERT INTO sync_operations(
          operation_id, idempotency_key, resource_id, binding_id, action,
          expected_version, input_digest, result_digest, approval_ref, status,
          backup_ref, retry_count, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        op.idempotencyKey,
        op.resourceId || null,
        op.bindingId || null,
        op.action,
        op.expectedVersion || null,
        op.inputDigest || null,
        op.resultDigest || null,
        op.approvalRef || null,
        op.status || "planned",
        op.backupRef || null,
        op.retryCount || 0,
        op.errorMessage || null,
        ts,
        ts,
      );
      return mapOperationRow(db.prepare("SELECT * FROM sync_operations WHERE operation_id = ?").get(id));
    },
    registerDirectoryHandle({ handleId, purpose, rootPath }) {
      assertWritable();
      const id = handleId || `hdl-${randomUUID()}`;
      const ts = now();
      db.prepare(
        `INSERT INTO directory_handles(handle_id, purpose, root_path, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(handle_id) DO UPDATE SET purpose = excluded.purpose, root_path = excluded.root_path`,
      ).run(id, purpose, rootPath, ts);
      return { handleId: id, purpose, rootPath, createdAt: ts };
    },
    getDirectoryHandle(handleId) {
      if (readOnly) return null;
      const row = db.prepare("SELECT * FROM directory_handles WHERE handle_id = ?").get(handleId);
      if (!row) return null;
      return {
        handleId: row.handle_id,
        purpose: row.purpose,
        rootPath: row.root_path,
        createdAt: row.created_at,
      };
    },
    upsertProjectMapping({ projectKey, projectName, repoUrl = null, localPath }) {
      assertWritable();
      db.prepare(
        `INSERT INTO project_mappings(project_key, project_name, repo_url, local_path, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(project_key) DO UPDATE SET
           project_name = excluded.project_name,
           repo_url = excluded.repo_url,
           local_path = excluded.local_path,
           updated_at = excluded.updated_at`,
      ).run(projectKey, projectName, repoUrl, localPath, now());
      return this.getProjectMapping(projectKey);
    },
    getProjectMapping(projectKey) {
      if (readOnly) return null;
      const row = db.prepare("SELECT * FROM project_mappings WHERE project_key = ?").get(projectKey);
      if (!row) return null;
      return {
        projectKey: row.project_key,
        projectName: row.project_name,
        repoUrl: row.repo_url,
        localPath: row.local_path,
        updatedAt: row.updated_at,
      };
    },
    listProjectMappings() {
      if (readOnly) return [];
      return db.prepare("SELECT * FROM project_mappings ORDER BY project_name").all().map((row) => ({
        projectKey: row.project_key,
        projectName: row.project_name,
        repoUrl: row.repo_url,
        localPath: row.local_path,
        updatedAt: row.updated_at,
      }));
    },
    saveTaskCheckpoint(cp) {
      assertWritable();
      db.prepare(
        `INSERT INTO task_checkpoints(
          checkpoint_id, task_id, project_key, project_name, title, status,
          goal, progress, decisions_json, blockers_json, next_action,
          files_touched_json, git_branch, git_head, workspace_snapshot_id,
          source_device_id, parent_checkpoint_id, content_digest, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(checkpoint_id) DO UPDATE SET
          title = excluded.title,
          status = excluded.status,
          goal = excluded.goal,
          progress = excluded.progress,
          decisions_json = excluded.decisions_json,
          blockers_json = excluded.blockers_json,
          next_action = excluded.next_action,
          files_touched_json = excluded.files_touched_json,
          git_branch = excluded.git_branch,
          git_head = excluded.git_head,
          workspace_snapshot_id = excluded.workspace_snapshot_id,
          content_digest = excluded.content_digest,
          updated_at = excluded.updated_at`,
      ).run(
        cp.checkpointId,
        cp.taskId,
        cp.projectKey,
        cp.projectName,
        cp.title,
        cp.status || "in_progress",
        cp.goal || "",
        cp.progress || "",
        JSON.stringify(cp.decisions || []),
        JSON.stringify(cp.blockers || []),
        cp.nextAction || "",
        JSON.stringify(cp.filesTouched || []),
        cp.gitBranch || null,
        cp.gitHead || null,
        cp.workspaceSnapshotId || null,
        cp.sourceDeviceId || null,
        cp.parentCheckpointId || null,
        cp.contentDigest || null,
        cp.updatedAt || now(),
      );
      return cp;
    },
    listTaskCheckpoints(projectKey = null) {
      if (readOnly) return [];
      const rows = projectKey
        ? db.prepare("SELECT * FROM task_checkpoints WHERE project_key = ? ORDER BY updated_at DESC").all(projectKey)
        : db.prepare("SELECT * FROM task_checkpoints ORDER BY updated_at DESC").all();
      return rows.map((row) => ({
        checkpointId: row.checkpoint_id,
        taskId: row.task_id,
        projectKey: row.project_key,
        projectName: row.project_name,
        title: row.title,
        status: row.status,
        goal: row.goal,
        progress: row.progress,
        decisions: JSON.parse(row.decisions_json || "[]"),
        blockers: JSON.parse(row.blockers_json || "[]"),
        nextAction: row.next_action,
        filesTouched: JSON.parse(row.files_touched_json || "[]"),
        gitBranch: row.git_branch,
        gitHead: row.git_head,
        workspaceSnapshotId: row.workspace_snapshot_id,
        sourceDeviceId: row.source_device_id,
        parentCheckpointId: row.parent_checkpoint_id,
        contentDigest: row.content_digest,
        updatedAt: row.updated_at,
      }));
    },
    recordWorkspaceRestorePoint(rp) {
      assertWritable();
      db.prepare(
        `INSERT INTO workspace_restore_points(restore_point_id, project_key, local_path, backup_dir, snapshot_id, base_commit, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        rp.restorePointId,
        rp.projectKey,
        rp.localPath,
        rp.backupDir,
        rp.snapshotId || null,
        rp.baseCommit || null,
        rp.status || "active",
        now(),
      );
      return this.getWorkspaceRestorePoint(rp.restorePointId);
    },
    getWorkspaceRestorePoint(restorePointId) {
      if (readOnly) return null;
      const row = db.prepare("SELECT * FROM workspace_restore_points WHERE restore_point_id = ?").get(restorePointId);
      if (!row) return null;
      return {
        restorePointId: row.restore_point_id,
        projectKey: row.project_key,
        localPath: row.local_path,
        backupDir: row.backup_dir,
        snapshotId: row.snapshot_id,
        baseCommit: row.base_commit,
        status: row.status,
        createdAt: row.created_at,
      };
    },
    listWorkspaceRestorePoints(projectKey = null) {
      if (readOnly) return [];
      const rows = projectKey
        ? db.prepare("SELECT * FROM workspace_restore_points WHERE project_key = ? ORDER BY created_at DESC").all(projectKey)
        : db.prepare("SELECT * FROM workspace_restore_points ORDER BY created_at DESC").all();
      return rows.map((row) => ({
        restorePointId: row.restore_point_id,
        projectKey: row.project_key,
        localPath: row.local_path,
        backupDir: row.backup_dir,
        snapshotId: row.snapshot_id,
        baseCommit: row.base_commit,
        status: row.status,
        createdAt: row.created_at,
      }));
    },
    updateWorkspaceRestorePointStatus(restorePointId, status) {
      assertWritable();
      db.prepare("UPDATE workspace_restore_points SET status = ? WHERE restore_point_id = ?").run(status, restorePointId);
      return this.getWorkspaceRestorePoint(restorePointId);
    },
    appendLog({ operationId = null, level = "info", code, message }) {
      assertWritable();
      db.prepare(
        "INSERT INTO operation_logs(operation_id, level, code, message, created_at) VALUES (?, ?, ?, ?, ?)",
      ).run(operationId, level, code, message, now());
    },
  };
}
