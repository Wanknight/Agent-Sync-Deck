import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

import { runGit } from "./git-adapter.mjs";
import { loadProjectHandoff } from "./handoff-parser.mjs";
import { canonicalizeJson, normalizeTextToLf, sha256Hex, sha256Ref } from "./inventory.mjs";
import { scanSensitiveContent } from "./policy.mjs";
import { extractLatestSessionDraft } from "./session-digest.mjs";

const EXCLUDED_UNTRACKED_SEGMENTS = new Set([
  "node_modules",
  "dist",
  "build",
  ".git",
  ".codegraph",
  ".gradle",
  ".gradle_user",
  "__pycache__",
  ".venv",
  "venv",
  "site-packages",
  ".next",
  "coverage",
  ".pytest_cache",
  ".mypy_cache",
]);

const EXCLUDED_VENV_SEGMENT_REGEX = /(?:^|[_-])(?:venv|virtualenv)$/i;
const EXCLUDED_FILE_REGEX = /(?:^|\/)(?:\.env(?:\..*)?|.*\.(?:pem|key|p12|pfx|keystore|jks|db|sqlite|sqlite3|log|zip|tar|gz|png|jpg|jpeg|webp|gif|exe|dll|so|dylib|bin|pyc|pyo|pyd))$/i;
const MAX_UNTRACKED_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_SNAPSHOT_BYTES = 10 * 1024 * 1024;

export function normalizeRepoUrl(rawUrl) {
  const text = String(rawUrl || "").trim();
  if (!text) return "";
  return text
    .replace(/\.git$/i, "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .replace(/^git@([^:]+):/i, "https://$1/")
    .toLowerCase();
}

export function deriveProjectKey({ repoUrl = "", projectName = "" }) {
  const norm = normalizeRepoUrl(repoUrl);
  if (norm) {
    return `proj-${sha256Hex(norm).slice(0, 12)}`;
  }
  const safeName = String(projectName || "project").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return `proj-${safeName || "unnamed"}-${sha256Hex(safeName || "unnamed").slice(0, 6)}`;
}

export function isExcludedWorkspacePath(relPath) {
  const normalized = String(relPath || "").replace(/\\/g, "/");
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) return true;
  const segments = normalized.split("/");
  if (
    segments.some(
      (s) => !s || s === "." || s === ".." || EXCLUDED_UNTRACKED_SEGMENTS.has(s) || EXCLUDED_VENV_SEGMENT_REGEX.test(s),
    )
  ) {
    return true;
  }
  if (EXCLUDED_FILE_REGEX.test(normalized)) return true;
  return false;
}

function runProjectGit(gitRunner, args, opts = {}) {
  return gitRunner(args, { ...opts, raw: true, keepAutocrlf: true });
}

export async function inspectGitProject(repoPath, { gitRunner = runGit } = {}) {
  const resolved = resolve(repoPath);
  if (!existsSync(join(resolved, ".git"))) {
    return null;
  }
  const [urlRes, branchRes, headRes, statusRes] = await Promise.all([
    gitRunner(["config", "--get", "remote.origin.url"], { cwd: resolved, keepAutocrlf: true }),
    gitRunner(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: resolved, keepAutocrlf: true }),
    gitRunner(["rev-parse", "HEAD"], { cwd: resolved, keepAutocrlf: true }),
    runProjectGit(gitRunner, ["status", "--porcelain=v1", "-uall"], { cwd: resolved }),
  ]);

  const repoUrl = urlRes.ok ? urlRes.stdout.trim() : "";
  const projectName = basename(resolved);
  const projectKey = deriveProjectKey({ repoUrl, projectName });
  const lines = statusRes.ok && statusRes.stdout ? statusRes.stdout.split(/\r?\n/).filter(Boolean) : [];
  let stagedCount = 0;
  let unstagedCount = 0;
  let untrackedCount = 0;
  let excludedUntrackedCount = 0;
  const untrackedFiles = [];
  const modifiedFiles = [];

  for (const line of lines) {
    const x = line[0];
    const y = line[1];
    const rawFile = line.slice(3).trim().replace(/^"(.*)"$/, "$1").replace(/\\/g, "/");
    if (x === "?" && y === "?") {
      if (isExcludedWorkspacePath(rawFile)) {
        excludedUntrackedCount += 1;
        continue;
      }
      untrackedCount += 1;
      untrackedFiles.push(rawFile);
    } else {
      if (x !== " " && x !== "?") stagedCount += 1;
      if (y !== " " && y !== "?") unstagedCount += 1;
      modifiedFiles.push(rawFile);
    }
  }

  return {
    projectKey,
    projectName,
    localPath: resolved,
    repoUrl: repoUrl || null,
    branch: branchRes.ok ? branchRes.stdout.trim() : "unknown",
    headSha: headRes.ok ? headRes.stdout.trim() : null,
    dirtyCount: stagedCount + unstagedCount + untrackedCount,
    stagedCount,
    unstagedCount,
    untrackedCount,
    excludedUntrackedCount,
    untrackedFiles: untrackedFiles.sort(),
    modifiedFiles: [...new Set(modifiedFiles)].sort(),
  };
}

export async function discoverWorkspaceProjects(roots = [], { gitRunner = runGit } = {}) {
  const seen = new Set();
  const projects = [];
  for (const root of roots) {
    if (!root || !existsSync(root)) continue;
    let entries = [];
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const candidate = resolve(root, entry.name);
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      const info = await inspectGitProject(candidate, { gitRunner });
      if (info) projects.push(info);
    }
  }
  return projects.sort((a, b) => b.dirtyCount - a.dirtyCount || a.projectName.localeCompare(b.projectName));
}

export async function captureWorkspaceSnapshot({
  repoPath,
  includeUntracked = true,
  allowedUntracked = null,
  gitRunner = runGit,
  maxUntrackedBytes = MAX_UNTRACKED_FILE_BYTES,
  maxTotalBytes = MAX_TOTAL_SNAPSHOT_BYTES,
}) {
  const info = await inspectGitProject(repoPath, { gitRunner });
  if (!info) {
    return { ok: false, error: "not_git_repo", message: `Not a Git repository: ${repoPath}` };
  }

  const [stagedRes, unstagedRes] = await Promise.all([
    runProjectGit(gitRunner, ["diff", "--cached", "--no-color"], { cwd: info.localPath }),
    runProjectGit(gitRunner, ["diff", "--no-color"], { cwd: info.localPath }),
  ]);

  const stagedPatch = stagedRes.ok ? stagedRes.stdout : "";
  const unstagedPatch = unstagedRes.ok ? unstagedRes.stdout : "";

  const findings = [];
  if (stagedPatch) findings.push(...scanSensitiveContent(stagedPatch, { fieldPath: "staged.patch" }));
  if (unstagedPatch) findings.push(...scanSensitiveContent(unstagedPatch, { fieldPath: "unstaged.patch" }));

  const untrackedIncluded = [];
  const untrackedSkipped = [];
  let totalBytes = Buffer.byteLength(stagedPatch, "utf8") + Buffer.byteLength(unstagedPatch, "utf8");

  if (includeUntracked) {
    const allowSet = allowedUntracked ? new Set(allowedUntracked.map((p) => p.replace(/\\/g, "/"))) : null;
    for (const relPath of info.untrackedFiles) {
      if (allowSet && !allowSet.has(relPath)) {
        untrackedSkipped.push({ relPath, reason: "not-selected" });
        continue;
      }
      if (isExcludedWorkspacePath(relPath)) {
        untrackedSkipped.push({ relPath, reason: "excluded-pattern" });
        continue;
      }
      const fullPath = resolve(info.localPath, relPath);
      const relCheck = relative(info.localPath, fullPath);
      if (!relCheck || relCheck.startsWith("..") || isAbsolute(relCheck)) {
        untrackedSkipped.push({ relPath, reason: "unsafe-path" });
        continue;
      }
      if (!existsSync(fullPath)) continue;
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        untrackedSkipped.push({ relPath, reason: "symlink-or-nonfile" });
        continue;
      }
      if (stat.size > maxUntrackedBytes) {
        untrackedSkipped.push({ relPath, reason: "file-too-large" });
        continue;
      }
      if (totalBytes + stat.size > maxTotalBytes) {
        untrackedSkipped.push({ relPath, reason: "snapshot-size-cap" });
        continue;
      }
      const raw = readFileSync(fullPath);
      const norm = normalizeTextToLf(raw);
      if (!norm.ok) {
        untrackedSkipped.push({ relPath, reason: "binary-or-invalid-utf8" });
        continue;
      }
      const fileFindings = scanSensitiveContent(norm.canonicalText, { fieldPath: relPath });
      if (fileFindings.some((f) => f.severity === "block")) {
        // Safely skip sensitive untracked files instead of failing the entire workspace snapshot!
        untrackedSkipped.push({
          relPath,
          reason: "sensitive-content-skipped",
          findings: fileFindings.filter((f) => f.severity === "block"),
        });
        continue;
      }
      totalBytes += norm.size;
      untrackedIncluded.push({
        relPath,
        content: norm.canonicalText,
        sha256: norm.sha256,
        size: norm.size,
      });
    }
  }

  const blockingFindings = findings.filter((f) => f.severity === "block");
  if (blockingFindings.length > 0) {
    return {
      ok: false,
      error: "sensitive_content_blocked",
      message: "已跟踪的改动（diff）中检测到疑似密钥或内网地址，已阻止上传。",
      findings: blockingFindings,
      project: info,
      untrackedSkipped,
    };
  }

  const snapshotPayload = {
    projectKey: info.projectKey,
    branch: info.branch,
    baseCommit: info.headSha,
    stagedPatch,
    unstagedPatch,
    untrackedFiles: untrackedIncluded.map((f) => ({ relPath: f.relPath, sha256: f.sha256, size: f.size })),
  };
  const contentDigest = sha256Ref(canonicalizeJson(snapshotPayload));
  const snapshotId = `ws-${sha256Hex(contentDigest).slice(0, 12)}`;

  return {
    ok: true,
    snapshot: {
      snapshotId,
      projectKey: info.projectKey,
      projectName: info.projectName,
      repoUrl: info.repoUrl,
      branch: info.branch,
      baseCommit: info.headSha,
      contentDigest,
      createdAt: new Date().toISOString(),
      stagedCount: info.stagedCount,
      unstagedCount: info.unstagedCount,
      untrackedCount: untrackedIncluded.length,
      untrackedSkipped,
      modifiedFiles: info.modifiedFiles,
      totalBytes,
      stagedPatch,
      unstagedPatch,
      untrackedFiles: untrackedIncluded,
    },
    warnings: findings.filter((f) => f.severity !== "block"),
  };
}

export async function autoSummarizeProject(repoPath, { gitRunner = runGit, includeSessionDraft = false, homeDir = undefined } = {}) {
  const info = await inspectGitProject(repoPath, { gitRunner });
  if (!info) return null;

  const [logRes, statRes] = await Promise.all([
    gitRunner(["log", "-n", "3", "--pretty=format:%h %s"], { cwd: info.localPath, keepAutocrlf: true }),
    gitRunner(["diff", "--shortstat"], { cwd: info.localPath, keepAutocrlf: true }),
  ]);
  const recentCommits = logRes.ok && logRes.stdout ? logRes.stdout.split(/\r?\n/).filter(Boolean) : [];
  const diffStat = statRes.ok ? statRes.stdout.trim() : "";

  const latestSubject = recentCommits[0]?.replace(/^[a-f0-9]+\s+/, "") || "";
  const allTouched = [...info.modifiedFiles, ...info.untrackedFiles.slice(0, 30)];
  const topDirs = [...new Set(allTouched.map((p) => (p.includes("/") ? p.split("/")[0] : p)))].slice(0, 4);

  const handoff = loadProjectHandoff(info.localPath);
  const sessionDraft = includeSessionDraft ? extractLatestSessionDraft(info.localPath, { homeDir }) : null;

  let summarySource = "git-only";
  if (handoff) summarySource = "handoff";
  else if (sessionDraft) summarySource = "session+git";

  const title = handoff?.title
    || (info.dirtyCount > 0
      ? `${info.projectName} · ${info.branch}（${info.dirtyCount} 项未提交改动）`
      : latestSubject
        ? `${info.projectName} · ${latestSubject}`
        : `${info.projectName} · ${info.branch} 检查点`);

  const goal = handoff?.goal
    || sessionDraft?.goalDraft
    || (latestSubject
      ? `基于最近提交「${latestSubject}」继续推进 ${info.branch} 分支。`
      : `保存 ${info.projectName}（${info.branch}）当前工作进度。`);

  const progressParts = [];
  if (handoff?.progress) {
    progressParts.push(handoff.progress);
  } else if (sessionDraft?.progressDraft) {
    progressParts.push(`会话结论（${sessionDraft.source}）：${sessionDraft.progressDraft}`);
  }
  if (info.stagedCount || info.unstagedCount || info.untrackedCount) {
    progressParts.push(`工作区：暂存 ${info.stagedCount} / 未暂存 ${info.unstagedCount} / 新增文本 ${info.untrackedCount}`);
  } else {
    progressParts.push("工作区干净，与 HEAD 一致");
  }
  if (diffStat) progressParts.push(diffStat);
  if (topDirs.length) progressParts.push(`涉及目录/文件：${topDirs.join("、")}`);
  if (!handoff && !sessionDraft && recentCommits.length) {
    progressParts.push(`最近提交：${recentCommits.join("；")}`);
  }

  const decisions = handoff?.decisions?.length
    ? handoff.decisions
    : recentCommits.length
      ? [`当前基于分支 ${info.branch}（${(info.headSha || "").slice(0, 8)}）`]
      : [];

  const blockers = handoff?.blockers?.length ? handoff.blockers : [];

  const nextAction = handoff?.nextAction
    || (allTouched.length
      ? `核对并继续处理 ${allTouched.slice(0, 5).join("、")}${allTouched.length > 5 ? ` 等 ${allTouched.length} 个文件` : ""}，完成后运行测试。`
      : "从当前 HEAD 继续下一项任务。");

  return {
    project: info,
    summarySource,
    handoffSource: handoff?.source || null,
    sessionSource: sessionDraft?.source || null,
    sessionRedactedCount: sessionDraft?.redactedCount || 0,
    title,
    goal,
    progress: progressParts.join("；"),
    decisions,
    blockers,
    nextAction,
    filesTouched: allTouched.slice(0, 50),
    recentCommits,
  };
}

export function createCheckpointPayload({
  project,
  taskId = null,
  title = "",
  status = "in_progress",
  goal = "",
  progress = "",
  decisions = [],
  blockers = [],
  nextAction = "",
  filesTouched = [],
  workspaceSnapshotId = null,
  sourceDeviceId = null,
  parentCheckpointId = null,
}) {
  const cleanTitle = String(title || `${project.projectName} 当前任务`).trim();
  const normDecisions = Array.isArray(decisions)
    ? decisions.map((d) => String(d).trim()).filter(Boolean)
    : String(decisions || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const normBlockers = Array.isArray(blockers)
    ? blockers.map((b) => String(b).trim()).filter(Boolean)
    : String(blockers || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const normFiles = Array.isArray(filesTouched)
    ? filesTouched
    : (project.modifiedFiles || []).slice(0, 50);

  const combinedText = [cleanTitle, goal, progress, ...normDecisions, ...normBlockers, nextAction].join("\n");
  const findings = scanSensitiveContent(combinedText, { fieldPath: "checkpoint" });
  const blocking = findings.filter((f) => f.severity === "block");
  if (blocking.length > 0) {
    return {
      ok: false,
      error: "sensitive_content_blocked",
      message: "Potential secret or internal address detected in task checkpoint text.",
      findings: blocking,
    };
  }

  const resolvedTaskId = taskId || `task-${sha256Hex(`${project.projectKey}:${cleanTitle}`).slice(0, 10)}`;
  const body = {
    schemaVersion: "1.0",
    taskId: resolvedTaskId,
    projectKey: project.projectKey,
    projectName: project.projectName,
    repoUrl: project.repoUrl || null,
    title: cleanTitle,
    status,
    goal: String(goal || "").trim(),
    progress: String(progress || "").trim(),
    decisions: normDecisions,
    blockers: normBlockers,
    nextAction: String(nextAction || "").trim(),
    filesTouched: normFiles,
    gitBranch: project.branch || null,
    gitHead: project.headSha || null,
    workspaceSnapshotId: workspaceSnapshotId || null,
    sourceDeviceId: sourceDeviceId || null,
    parentCheckpointId: parentCheckpointId || null,
  };
  const contentDigest = sha256Ref(canonicalizeJson(body));
  const checkpoint = {
    ...body,
    checkpointId: `cp-${randomUUID().slice(0, 12)}`,
    contentDigest,
    updatedAt: new Date().toISOString(),
  };

  return { ok: true, checkpoint, warnings: findings.filter((f) => f.severity !== "block") };
}

export function generateContinuationPrompt(checkpoint, { localPath = null, targetAgent = "Codex / Claude Code" } = {}) {
  const lines = [
    `请继续推进项目「${checkpoint.projectName}」的任务：${checkpoint.title}`,
    `- 目标 Agent：${targetAgent}`,
    `- 代码基准：分支 \`${checkpoint.gitBranch || "unknown"}\` / 提交 \`${checkpoint.gitHead || "unknown"}\``,
    localPath ? `- 本机路径：\`${localPath}\`` : null,
    checkpoint.goal ? `- 任务目标：${checkpoint.goal}` : null,
    checkpoint.progress ? `- 当前进度：${checkpoint.progress}` : null,
    checkpoint.decisions?.length ? `- 关键决策：\n${checkpoint.decisions.map((d) => `  - ${d}`).join("\n")}` : null,
    checkpoint.blockers?.length ? `- 阻塞项：\n${checkpoint.blockers.map((b) => `  - ${b}`).join("\n")}` : null,
    checkpoint.nextAction ? `- 下一步：${checkpoint.nextAction}` : null,
    checkpoint.filesTouched?.length
      ? `- 涉及文件：${checkpoint.filesTouched.slice(0, 15).map((f) => `\`${f}\``).join("、")}`
      : null,
    checkpoint.workspaceSnapshotId
      ? `- 工作空间临时快照：\`${checkpoint.workspaceSnapshotId}\`（已恢复到工作区时请先 \`git status\` / \`git diff\` 核对）`
      : null,
    "",
    "请先核对当前分支、HEAD 与未提交改动，再从「下一步」继续。",
  ].filter((l) => l !== null);
  return lines.join("\n");
}

function writePatchFile(dir, name, content) {
  if (!content) return null;
  const filePath = join(dir, name);
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  writeFileSync(filePath, normalized, "utf8");
  return filePath;
}

export async function previewWorkspaceRestore({ repoPath, snapshot, gitRunner = runGit }) {
  const target = await inspectGitProject(repoPath, { gitRunner });
  if (!target) {
    return { ok: false, error: "not_git_repo", message: `Target is not a Git repository: ${repoPath}` };
  }
  const warnings = [];
  const blockers = [];

  if (snapshot.baseCommit && target.headSha && snapshot.baseCommit !== target.headSha) {
    blockers.push({
      code: "base-commit-mismatch",
      message: `Target HEAD (${target.headSha.slice(0, 8)}) differs from snapshot base (${snapshot.baseCommit.slice(0, 8)}).`,
    });
  }
  if (snapshot.branch && target.branch && snapshot.branch !== target.branch) {
    warnings.push({
      code: "branch-mismatch",
      message: `Target branch (${target.branch}) differs from snapshot branch (${snapshot.branch}).`,
    });
  }
  if (target.dirtyCount > 0) {
    warnings.push({
      code: "target-dirty",
      message: `Target repo has ${target.dirtyCount} uncommitted change(s); a pre-restore backup will be created before applying.`,
    });
  }

  const tempCheckDir = join(target.localPath, ".git", `agent-deck-check-${randomUUID().slice(0, 8)}`);
  mkdirSync(tempCheckDir, { recursive: true });
  try {
    if (snapshot.stagedPatch) {
      const p = writePatchFile(tempCheckDir, "staged.patch", snapshot.stagedPatch);
      const chk = await runProjectGit(gitRunner, ["apply", "--check", "--index", p], { cwd: target.localPath });
      if (!chk.ok) {
        blockers.push({ code: "staged-patch-conflict", message: chk.stderr || "Staged patch failed --check." });
      }
    }
    if (snapshot.unstagedPatch) {
      const p = writePatchFile(tempCheckDir, "unstaged.patch", snapshot.unstagedPatch);
      const chk = await runProjectGit(gitRunner, ["apply", "--check", p], { cwd: target.localPath });
      if (!chk.ok) {
        blockers.push({ code: "unstaged-patch-conflict", message: chk.stderr || "Unstaged patch failed --check." });
      }
    }
  } finally {
    rmSync(tempCheckDir, { recursive: true, force: true });
  }

  return {
    ok: blockers.length === 0,
    canApply: blockers.length === 0,
    target,
    blockers,
    warnings,
    willApply: {
      stagedPatch: Boolean(snapshot.stagedPatch),
      unstagedPatch: Boolean(snapshot.unstagedPatch),
      untrackedCount: (snapshot.untrackedFiles || []).length,
    },
  };
}

export async function applyWorkspaceRestore({
  stateStore,
  backupRoot,
  repoPath,
  snapshot,
  allowBaseMismatch = false,
  gitRunner = runGit,
}) {
  const preview = await previewWorkspaceRestore({ repoPath, snapshot, gitRunner });
  if (!preview.target) return preview;

  const nonMismatchBlockers = preview.blockers.filter((b) => b.code !== "base-commit-mismatch");
  const hasMismatch = preview.blockers.some((b) => b.code === "base-commit-mismatch");
  if (nonMismatchBlockers.length > 0 || (hasMismatch && !allowBaseMismatch)) {
    return {
      ok: false,
      status: hasMismatch ? "base-commit-mismatch" : "restore-blocked",
      blockers: preview.blockers,
      warnings: preview.warnings,
    };
  }

  const targetDir = preview.target.localPath;
  const restorePointId = `wrp-${randomUUID().slice(0, 12)}`;
  const backupDir = join(backupRoot, "workspace-restore", restorePointId);
  mkdirSync(join(backupDir, "untracked"), { recursive: true });

  // 1. Pre-restore backup of target working tree (never creates a project commit!)
  const [curStaged, curUnstaged] = await Promise.all([
    runProjectGit(gitRunner, ["diff", "--cached", "--no-color"], { cwd: targetDir }),
    runProjectGit(gitRunner, ["diff", "--no-color"], { cwd: targetDir }),
  ]);
  writeFileSync(join(backupDir, "staged.patch"), curStaged.ok ? curStaged.stdout : "", "utf8");
  writeFileSync(join(backupDir, "unstaged.patch"), curUnstaged.ok ? curUnstaged.stdout : "", "utf8");

  const backedUpUntracked = [];
  for (const uf of snapshot.untrackedFiles || []) {
    if (isExcludedWorkspacePath(uf.relPath)) {
      return { ok: false, status: "unsafe-file-blocked", message: `Refusing to restore excluded path: ${uf.relPath}` };
    }
    const dest = resolve(targetDir, uf.relPath);
    const rel = relative(targetDir, dest);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
      return { ok: false, status: "unsafe-path-blocked", message: `Path escapes repository: ${uf.relPath}` };
    }
    const existed = existsSync(dest);
    if (existed) {
      const bkpDest = join(backupDir, "untracked", uf.relPath);
      mkdirSync(dirname(bkpDest), { recursive: true });
      cpSync(dest, bkpDest, { preserveTimestamps: true });
    }
    backedUpUntracked.push({ relPath: uf.relPath, existed });
  }
  writeFileSync(
    join(backupDir, "meta.json"),
    JSON.stringify({
      restorePointId,
      projectKey: preview.target.projectKey,
      localPath: targetDir,
      snapshotId: snapshot.snapshotId,
      baseCommit: preview.target.headSha,
      backedUpUntracked,
      createdAt: new Date().toISOString(),
    }, null, 2),
    "utf8",
  );
  stateStore.recordWorkspaceRestorePoint({
    restorePointId,
    projectKey: preview.target.projectKey,
    localPath: targetDir,
    backupDir,
    snapshotId: snapshot.snapshotId,
    baseCommit: preview.target.headSha,
    status: "active",
  });

  // 2. Apply patches & untracked files (NO git commit!)
  const patchStage = join(targetDir, ".git", `agent-deck-apply-${randomUUID().slice(0, 8)}`);
  mkdirSync(patchStage, { recursive: true });
  try {
    if (snapshot.stagedPatch) {
      const p = writePatchFile(patchStage, "staged.patch", snapshot.stagedPatch);
      const res = await runProjectGit(gitRunner, ["apply", "--index", p], { cwd: targetDir });
      if (!res.ok) throw new Error(`Failed applying staged patch: ${res.stderr}`);
    }
    if (snapshot.unstagedPatch) {
      const p = writePatchFile(patchStage, "unstaged.patch", snapshot.unstagedPatch);
      const res = await runProjectGit(gitRunner, ["apply", p], { cwd: targetDir });
      if (!res.ok) throw new Error(`Failed applying unstaged patch: ${res.stderr}`);
    }
    for (const uf of snapshot.untrackedFiles || []) {
      const dest = resolve(targetDir, uf.relPath);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, uf.content, "utf8");
    }
    return {
      ok: true,
      status: "restored",
      restorePointId,
      targetPath: targetDir,
      appliedUntracked: (snapshot.untrackedFiles || []).length,
    };
  } catch (error) {
    await rollbackWorkspaceRestore({ stateStore, restorePointId, gitRunner });
    return {
      ok: false,
      status: "rolled-back",
      restorePointId,
      error: error.message,
    };
  } finally {
    rmSync(patchStage, { recursive: true, force: true });
  }
}

export async function rollbackWorkspaceRestore({ stateStore, restorePointId, gitRunner = runGit }) {
  const rp = stateStore.getWorkspaceRestorePoint(restorePointId);
  if (!rp || !existsSync(join(rp.backupDir, "meta.json"))) {
    return { ok: false, status: "not-found", message: "Workspace restore point not found." };
  }
  const meta = JSON.parse(readFileSync(join(rp.backupDir, "meta.json"), "utf8"));
  const targetDir = meta.localPath;

  // Reset tracked files back to HEAD (never moves HEAD or creates commits!)
  await runProjectGit(gitRunner, ["reset", "--hard", "HEAD"], { cwd: targetDir });

  const oldStaged = readFileSync(join(rp.backupDir, "staged.patch"), "utf8");
  const oldUnstaged = readFileSync(join(rp.backupDir, "unstaged.patch"), "utf8");
  const stageDir = join(targetDir, ".git", `agent-deck-rb-${randomUUID().slice(0, 8)}`);
  mkdirSync(stageDir, { recursive: true });
  try {
    if (oldStaged.trim()) {
      const p = writePatchFile(stageDir, "staged.patch", oldStaged);
      await runProjectGit(gitRunner, ["apply", "--index", p], { cwd: targetDir });
    }
    if (oldUnstaged.trim()) {
      const p = writePatchFile(stageDir, "unstaged.patch", oldUnstaged);
      await runProjectGit(gitRunner, ["apply", p], { cwd: targetDir });
    }
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }

  for (const uf of meta.backedUpUntracked || []) {
    const dest = resolve(targetDir, uf.relPath);
    if (uf.existed) {
      const src = join(rp.backupDir, "untracked", uf.relPath);
      if (existsSync(src)) {
        mkdirSync(dirname(dest), { recursive: true });
        cpSync(src, dest, { preserveTimestamps: true });
      }
    } else if (existsSync(dest)) {
      rmSync(dest, { force: true });
    }
  }

  stateStore.updateWorkspaceRestorePointStatus(restorePointId, "rolled-back");
  return { ok: true, status: "rolled-back", restorePointId, targetPath: targetDir };
}

// --- Git-backed continuity domain inside existing sync clone (separate from manifest.json!) ---
export async function publishContinuityBundle({
  syncWorkDir,
  remoteUrl,
  branch = "main",
  checkpoint,
  snapshot = null,
  gitRunner = runGit,
  maxRetries = 3,
}) {
  // Ensure working tree exists & is synced with remote without touching environment manifest.json!
  if (!existsSync(join(syncWorkDir, ".git"))) {
    mkdirSync(dirname(syncWorkDir), { recursive: true });
    const cloneRes = await gitRunner(["clone", "--branch", branch, "--single-branch", remoteUrl, syncWorkDir]);
    if (!cloneRes.ok) {
      mkdirSync(syncWorkDir, { recursive: true });
      await gitRunner(["init", "-b", branch], { cwd: syncWorkDir });
      await gitRunner(["remote", "add", "origin", remoteUrl], { cwd: syncWorkDir });
    }
  }
  await gitRunner(["config", "user.name", "Agent-Deck"], { cwd: syncWorkDir });
  await gitRunner(["config", "user.email", "agent-deck@local"], { cwd: syncWorkDir });

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const fetchRes = await gitRunner(["fetch", "origin", branch], { cwd: syncWorkDir });
    if (fetchRes.ok) {
      const remoteHead = await gitRunner(["rev-parse", `origin/${branch}`], { cwd: syncWorkDir });
      if (remoteHead.ok) {
        await gitRunner(["reset", "--hard", `origin/${branch}`], { cwd: syncWorkDir });
      }
    }

    const cpDir = join(syncWorkDir, "continuity", checkpoint.projectKey);
    mkdirSync(cpDir, { recursive: true });
    writeFileSync(join(cpDir, `${checkpoint.taskId}.json`), JSON.stringify(checkpoint, null, 2), "utf8");

    if (snapshot) {
      const wsDir = join(syncWorkDir, "workspaces", checkpoint.projectKey, snapshot.snapshotId);
      mkdirSync(wsDir, { recursive: true });
      const { stagedPatch, unstagedPatch, untrackedFiles, ...meta } = snapshot;
      writeFileSync(join(wsDir, "meta.json"), JSON.stringify(meta, null, 2), "utf8");
      if (stagedPatch) writeFileSync(join(wsDir, "staged.patch"), stagedPatch, "utf8");
      if (unstagedPatch) writeFileSync(join(wsDir, "unstaged.patch"), unstagedPatch, "utf8");
      if (untrackedFiles?.length) {
        for (const uf of untrackedFiles) {
          const dest = resolve(wsDir, "untracked", uf.relPath);
          mkdirSync(dirname(dest), { recursive: true });
          writeFileSync(dest, uf.content, "utf8");
        }
      }
      if (!existsSync(join(syncWorkDir, ".gitattributes"))) {
        writeFileSync(join(syncWorkDir, ".gitattributes"), "objects/** -text\nworkspaces/**/*.patch -text\nworkspaces/**/untracked/** -text\n", "utf8");
      }
    }

    const addArgs = ["add", "continuity"];
    if (snapshot) addArgs.push("workspaces", ".gitattributes");
    await gitRunner(addArgs, { cwd: syncWorkDir });
    const status = await gitRunner(["status", "--porcelain"], { cwd: syncWorkDir });
    if (!status.stdout.trim()) {
      return { ok: true, status: "noop" };
    }
    const commitRes = await gitRunner(["commit", "-m", `chore(continuity): save ${checkpoint.projectName} ${checkpoint.taskId}`], { cwd: syncWorkDir });
    if (!commitRes.ok) throw new Error(`Continuity commit failed: ${commitRes.stderr}`);

    const pushRes = await gitRunner(["push", "origin", `HEAD:${branch}`], { cwd: syncWorkDir });
    if (pushRes.ok) {
      const sha = (await gitRunner(["rev-parse", "HEAD"], { cwd: syncWorkDir })).stdout;
      return { ok: true, status: "published", transportRevision: sha };
    }
    if (attempt === maxRetries) {
      return { ok: false, status: "push-failed", error: pushRes.stderr };
    }
  }
  return { ok: false, status: "push-failed" };
}

export async function listRemoteContinuityBundles({ syncWorkDir, remoteUrl, branch = "main", gitRunner = runGit }) {
  if (!existsSync(join(syncWorkDir, ".git"))) {
    mkdirSync(dirname(syncWorkDir), { recursive: true });
    const cloneRes = await gitRunner(["clone", "--branch", branch, "--single-branch", remoteUrl, syncWorkDir]);
    if (!cloneRes.ok) return { ok: true, checkpoints: [], workspaces: {} };
  } else {
    const fetchRes = await gitRunner(["fetch", "origin", branch], { cwd: syncWorkDir });
    if (fetchRes.ok) {
      const remoteHead = await gitRunner(["rev-parse", `origin/${branch}`], { cwd: syncWorkDir });
      if (remoteHead.ok) await gitRunner(["reset", "--hard", `origin/${branch}`], { cwd: syncWorkDir });
    }
  }

  const checkpoints = [];
  const workspaces = {};
  const cpRoot = join(syncWorkDir, "continuity");
  if (existsSync(cpRoot)) {
    for (const projDir of readdirSync(cpRoot)) {
      const fullProj = join(cpRoot, projDir);
      if (!lstatSync(fullProj).isDirectory()) continue;
      for (const file of readdirSync(fullProj).filter((f) => f.endsWith(".json"))) {
        try {
          checkpoints.push(JSON.parse(readFileSync(join(fullProj, file), "utf8")));
        } catch {
          // Skip malformed checkpoint JSON.
        }
      }
    }
  }

  const wsRoot = join(syncWorkDir, "workspaces");
  if (existsSync(wsRoot)) {
    for (const projDir of readdirSync(wsRoot)) {
      const fullProj = join(wsRoot, projDir);
      if (!lstatSync(fullProj).isDirectory()) continue;
      for (const snapDir of readdirSync(fullProj)) {
        const fullSnap = join(fullProj, snapDir);
        const metaPath = join(fullSnap, "meta.json");
        if (!existsSync(metaPath)) continue;
        try {
          const meta = JSON.parse(readFileSync(metaPath, "utf8"));
          const stagedPatch = existsSync(join(fullSnap, "staged.patch")) ? readFileSync(join(fullSnap, "staged.patch"), "utf8") : "";
          const unstagedPatch = existsSync(join(fullSnap, "unstaged.patch")) ? readFileSync(join(fullSnap, "unstaged.patch"), "utf8") : "";
          const untrackedFiles = [];
          const utRoot = join(fullSnap, "untracked");
          function walkUt(dir, prefix) {
            if (!existsSync(dir)) return;
            for (const name of readdirSync(dir)) {
              const p = join(dir, name);
              const rel = prefix ? `${prefix}/${name}` : name;
              if (lstatSync(p).isDirectory()) walkUt(p, rel);
              else untrackedFiles.push({ relPath: rel, content: readFileSync(p, "utf8") });
            }
          }
          walkUt(utRoot, "");
          workspaces[meta.snapshotId] = { ...meta, stagedPatch, unstagedPatch, untrackedFiles };
        } catch {
          // Skip malformed workspace snapshot.
        }
      }
    }
  }

  checkpoints.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  return { ok: true, checkpoints, workspaces };
}
