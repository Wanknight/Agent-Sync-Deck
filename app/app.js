const views = {
  continuity: {
    title: "项目续接",
    subtitle: "保存当前项目的任务进度检查点与未提交工作快照，换电脑或换 Agent 后安全恢复继续干活。",
  },
  sync: {
    title: "同步中心",
    subtitle: "通过私有 Git 仓库在公司和家庭电脑之间安全同步 Skills 与全局规则。",
  },
  profile: {
    title: "资源与快照",
    subtitle: "管理本机 Skills 与全局规则的共享范围，或使用离线快照目录预览差异。",
  },
  backups: {
    title: "备份与还原",
    subtitle: "查看写入前自动保存的还原点、最近操作与单次撤销入口。",
  },
  environment: {
    title: "环境检测",
    subtitle: "只读检测底座工具、账号登录信号与安装建议。",
  },
  health: {
    title: "健康与续接",
    subtitle: "查看环境健康概览并生成继续工作提示词。",
  },
};

let readiness = null;
let deploymentPlan = null;
let deckProfile = null;
let restorePlan = null;
let continuity = null;
let unifiedInventory = null;
let latestPreview = null;
let latestSnapshotResult = null;
let syncStatus = null;
let latestSyncPlan = null;
let contProjects = [];
let contBundles = { checkpoints: [], workspaceRestorePoints: [] };
let contAutoSummary = null;
let contFeedbackText = "提示：直接选项目点「一键自动生成并保存」即可；敏感未跟踪文件会自动跳过，不会导致整包失败。";
let contFeedbackTone = "info";
let syncFeedbackText = "提示：首次使用请先连接一个空的私有测试 Git 仓库，然后在「资源与快照」里把需要同步的 Skill 或规则标记为「允许共享」。";
let syncFeedbackTone = "info";
const selectedPubIds = new Set();
const selectedRecvIds = new Set();

const stateLabels = {
  ok: "已就绪",
  installed: "已安装",
  ready: "可用",
  added: "将新增",
  changed: "将变更",
  conflict: "需合并",
  skipped: "已排除",
  manual: "需手动",
  blocked: "被阻塞",
  repairable: "可修复",
  missing: "缺失",
  failed: "失败",
  warning: "需关注",
  unknown: "未知",
  "receive-add": "远端新增",
  "receive-update": "远端更新",
  "receive-restore-missing": "本机缺失可恢复",
  "receive-delete": "远端删除候选",
  "publish-add": "本机新增待发",
  "publish-update": "本机更新待发",
  "publish-blocked": "发布被拦截",
  "conflict-modify": "双端修改冲突",
  "conflict-unpaired": "同名内容不同",
  "conflict-delete-modify": "删除与修改冲突",
  "paused-local-override": "撤销后已暂停",
  "resolve-local-drift": "双绑定内容漂移",
  "missing-candidate": "本机已消失",
  "local-only": "仅本机",
  "noop-aligned": "两端一致",
  "link-same": "内容一致可关联",
  "deleted-remembered": "已记住删除",
  completed: "已完成",
  "rolled-back": "已回滚",
  "recovery-required": "需人工核查",
  prepared: "准备中",
  "applied-local": "已写入待校验",
  "verified-local": "已校验",
  paused: "已暂停",
};

function sessionToken() {
  return document.querySelector?.('meta[name="agent-deck-token"]')?.content || "";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function statusClass(state) {
  if (["ok", "installed", "ready", "added", "completed"].includes(state)) return "ok";
  if (["warning", "unknown", "manual", "repairable", "changed", "conflict", "skipped", "rolled-back", "paused"].includes(state)) return "warning";
  return "danger";
}

function statusText(state) {
  return stateLabels[state] || state || "未知";
}

function setText(selector, value) {
  const node = document.querySelector(selector);
  if (node) node.textContent = value;
}

function setStatus(selector, state, value = statusText(state)) {
  const node = document.querySelector(selector);
  if (!node) return;
  node.className = `status ${statusClass(state)}`;
  node.textContent = value;
}

function setSyncFeedback(message, tone = "info") {
  syncFeedbackText = message;
  syncFeedbackTone = tone;
  const el = document.querySelector("#sync-feedback");
  if (!el) return;
  el.textContent = message;
  el.className = `sync-feedback ${tone}`;
}

function readyAccountCount() {
  return readiness?.accounts?.filter((account) => account.status === "ok").length || 0;
}

function pendingRestoreCount() {
  const summary = restorePlan?.summary || {};
  return (summary.conflict || 0) + (summary.manual || 0) + (summary.blocked || 0);
}

function renderStatusChip(item) {
  return `
    <div class="status-chip">
      <strong>${escapeHtml(item.label)}</strong>
      <span>${escapeHtml(item.value)}</span>
    </div>
  `;
}

function formatCheckDetail(check) {
  const versionPath = [check.version, check.path].filter(Boolean).join(" - ");
  if (check.status === "ok") return versionPath || "已检测到";
  return [check.error, check.suggestion].filter(Boolean).join(" / ") || "需要处理";
}

function actionForCheck(check) {
  if (check.status === "ok") return "已就绪";
  if (check.status === "warning") return "查看修复";
  if (check.status === "manual") return "手动处理";
  if (check.required) return "安装";
  return "可选";
}

function renderPlatformPill() {
  setText("#platform-pill", readiness?.platform ? `${readiness.platform.os} / ${readiness.platform.arch}` : "正在检测系统");
}

function localizeReason(text) {
  const s = String(text || "");
  if (s.includes("unclassified or scoped to local-only")) return "默认仅本机，点击右侧「允许共享」后才可同步";
  if (s.includes("File contains binary NUL bytes")) return `包含二进制文件被拦截：${s.split(":")[0]}`;
  if (s.includes("login state is machine-bound")) return "登录态仅限本机使用，严禁同步";
  if (s.includes("cache data is excluded")) return "缓存与本地数据库已排除";
  if (s.includes("raw session history is excluded")) return "原始会话历史已排除";
  return s;
}

function setContFeedback(message, tone = "info") {
  contFeedbackText = message;
  contFeedbackTone = tone;
  const el = document.querySelector("#cont-feedback");
  if (!el) return;
  el.textContent = message;
  el.className = `sync-feedback ${tone}`;
}

function renderContinuityWorkspace() {
  const sel = document.querySelector("#cont-project-select");
  if (sel && document.activeElement !== sel) {
    const prev = sel.value;
    sel.innerHTML = contProjects.length
      ? contProjects
          .map(
            (p) =>
              `<option value="${escapeHtml(p.localPath)}">${escapeHtml(p.projectName)}（分支: ${escapeHtml(p.branch)} · 未提交 ${p.dirtyCount} 项）</option>`,
          )
          .join("")
      : `<option value="">未在默认工作区发现 Git 项目</option>`;
    if (prev && contProjects.some((p) => p.localPath === prev)) {
      sel.value = prev;
    }
  }

  const autoCard = document.querySelector("#cont-auto-summary");
  if (autoCard && contAutoSummary) {
    const srcMap = {
      handoff: "来自项目 Handoff 文档",
      "session+git": `来自本机会话草稿（${contAutoSummary.sessionSource || "session"}）+ Git`,
      "git-only": "仅来自 Git 状态",
    };
    const srcLabel = srcMap[contAutoSummary.summarySource] || "自动总结";
    const redactNote = contAutoSummary.sessionRedactedCount > 0 ? `（已自动脱敏 ${contAutoSummary.sessionRedactedCount} 处）` : "";
    autoCard.innerHTML = `<strong>自动总结预览 · ${escapeHtml(srcLabel)}${escapeHtml(redactNote)}：</strong>${escapeHtml(contAutoSummary.title)}<br/><span class="muted">目标：${escapeHtml(contAutoSummary.goal || "-")} ｜ 进度：${escapeHtml(contAutoSummary.progress)} ｜ 下一步：${escapeHtml(contAutoSummary.nextAction)}</span>`;
  }

  const fb = document.querySelector("#cont-feedback");
  if (fb) {
    fb.textContent = contFeedbackText;
    fb.className = `sync-feedback ${contFeedbackTone}`;
  }

  const cps = contBundles?.checkpoints || [];
  setStatus("#cont-count-badge", cps.length ? "ok" : "warning", `${cps.length} 个续接包`);
  const listEl = document.querySelector("#cont-bundle-list");
  if (listEl) {
    listEl.innerHTML = cps.length
      ? cps
          .map(
            (cp) => `
              <div class="restore-row">
                <div>
                  <strong>${escapeHtml(cp.projectName)} · ${escapeHtml(cp.title)}</strong>
                  <span>分支 ${escapeHtml(cp.gitBranch || "-")} / 基准 ${escapeHtml((cp.gitHead || "").slice(0, 8))} / ${escapeHtml(cp.updatedAt ? new Date(cp.updatedAt).toLocaleString() : "")}</span>
                  <span class="muted">进度：${escapeHtml(cp.progress || "未填写")} ｜ 下一步：${escapeHtml(cp.nextAction || "未填写")}</span>
                </div>
                <div class="card-actions">
                  ${cp.hasSnapshot && cp.localPath ? `<button class="secondary-button" data-cont-restore-snap="${escapeHtml(cp.workspaceSnapshotId)}" data-cont-target="${escapeHtml(cp.localPath)}" type="button">预检并恢复快照</button>` : ""}
                  <button class="primary-button" data-cont-copy-prompt="${escapeHtml(cp.checkpointId)}" type="button">复制续接提示词</button>
                </div>
              </div>
            `,
          )
          .join("")
      : `<div class="empty-state">暂无续接包。在上方保存一个或点击「拉取远端续接包」。</div>`;
  }

  const rpEl = document.querySelector("#cont-restore-points");
  if (rpEl) {
    const rps = (contBundles?.workspaceRestorePoints || []).filter((r) => r.status === "active");
    rpEl.innerHTML = rps.length
      ? rps
          .map(
            (rp) => `
              <div class="restore-row">
                <div>
                  <strong>${escapeHtml(rp.restorePointId)}</strong>
                  <span>目录 ${escapeHtml(rp.localPath)} / 快照 ${escapeHtml(rp.snapshotId || "-")}</span>
                </div>
                <button class="secondary-button" data-cont-rollback="${escapeHtml(rp.restorePointId)}" type="button">还原工作区</button>
              </div>
            `,
          )
          .join("")
      : `<div class="empty-state">暂无工作区还原点。</div>`;
  }
}

function renderSafetyBoundary() {
  const host = document.querySelector("#safety-boundary-list");
  if (!host) return;
  const fixedRules = [
    { id: "受保护的客户端文件", reason: "auth.json、settings.json、config.toml、.claude.json、state.db、history.jsonl 始终禁止写入与同步。" },
    { id: "敏感信息自动拦截", reason: "API Key、Token、内网地址/IP、本机绝对路径在进入共享清单前自动拦截。" },
  ];
  const dynamicIgnored = (deckProfile?.ignored || []).map((item) => ({
    id: item.id,
    reason: localizeReason(item.reason),
  }));
  host.innerHTML = [...fixedRules, ...dynamicIgnored]
    .map((item) => `<div class="queue-item"><strong>${escapeHtml(item.id)}</strong><span>${escapeHtml(item.reason)}</span></div>`)
    .join("");
}

function renderSyncCenter() {
  const metaEl = document.querySelector("#sync-status-meta");
  if (!metaEl) return;

  const binding = syncStatus?.binding || null;
  const isPaused = Boolean(syncStatus?.syncPaused);
  const pauseReason = syncStatus?.pauseReason;
  const repoInput = document.querySelector("#sync-repo-input");
  if (repoInput && binding?.destination && !repoInput.value && document.activeElement !== repoInput) {
    repoInput.value = binding.destination;
  }

  if (!binding) {
    setText("#sync-status-meta", "尚未连接同步仓库。请填写私有 Git 仓库地址或本地裸仓库路径后点击「连接仓库」。");
    setStatus("#sync-connection-badge", "warning", "未连接");
  } else {
    const stateLabel = isPaused ? `已暂停 (${pauseReason || "manual"})` : "已连接 · 就绪";
    setText(
      "#sync-status-meta",
      `仓库: ${binding.destination} / 分支: ${binding.branch || "main"} / 上次检查: ${syncStatus.lastCheckedAt ? new Date(syncStatus.lastCheckedAt).toLocaleString() : "未检查"}`,
    );
    setStatus("#sync-connection-badge", isPaused ? "warning" : "ok", stateLabel);
  }

  const pauseBtn = document.querySelector("#btn-sync-pause");
  if (pauseBtn) {
    pauseBtn.textContent = isPaused ? "恢复同步" : "暂停同步";
  }

  const summary = latestSyncPlan?.summary || {};
  setText("#sync-metric-receive", String(summary.pendingReceive || 0));
  setText("#sync-metric-publish", String(summary.pendingPublish || 0));
  setText("#sync-metric-decision", String(summary.needsDecision || 0));
  setText("#sync-metric-local", String(summary.localOnly || 0));
  setText("#sync-metric-failed", String(summary.failed || 0));

  const feedbackEl = document.querySelector("#sync-feedback");
  if (feedbackEl) {
    feedbackEl.textContent = syncFeedbackText;
    feedbackEl.className = `sync-feedback ${syncFeedbackTone}`;
  }

  const alertsEl = document.querySelector("#sync-safety-alerts");
  if (alertsEl) {
    const alerts = [
      ...(latestSyncPlan?.anomalies?.alerts || []),
      ...(syncStatus?.recoveryReport || [])
        .filter((r) => r.decision === "recovery-required")
        .map((r) => ({ code: "recovery-required", message: `操作 ${r.operationId} 中断待人工核查，已自动暂停同步` })),
    ];
    alertsEl.innerHTML = alerts
      .map((a) => `<div class="queue-item danger-item"><strong>安全拦截：${escapeHtml(a.code)}</strong><span>${escapeHtml(a.message)}</span></div>`)
      .join("");
  }

  const badge = document.querySelector("#sync-plan-badge");
  if (badge) {
    if (!latestSyncPlan) {
      setStatus("#sync-plan-badge", "warning", "等待检查");
    } else if (latestSyncPlan.anomalies?.blocked) {
      setStatus("#sync-plan-badge", "failed", "触发熔断");
    } else {
      const pendingCount = (summary.pendingReceive || 0) + (summary.pendingPublish || 0) + (summary.needsDecision || 0);
      setStatus("#sync-plan-badge", pendingCount ? "warning" : "ok", pendingCount ? `${pendingCount} 项待处理` : "两端已对齐");
    }
  }

  const groupsEl = document.querySelector("#sync-plan-groups");
  if (groupsEl) {
    if (!latestSyncPlan?.groups) {
      groupsEl.innerHTML = `<div class="empty-state">尚未执行检查。连接同步仓库后点击「立即检查」即可查看两端差异。</div>`;
    } else {
      const sections = [
        { key: "pendingReceive", title: "待接收", selectable: true, role: "recv", set: selectedRecvIds },
        { key: "pendingPublish", title: "待发布", selectable: true, role: "pub", set: selectedPubIds },
        { key: "needsDecision", title: "需决定（默认不勾选）", selectable: false, role: "dec", set: null },
        { key: "failed", title: "失败与阻塞", selectable: false, role: "fail", set: null },
        { key: "localOnly", title: "仅本机 / 已一致", selectable: false, role: "local", set: null },
      ];
      const rows = sections.flatMap((sec) =>
        (latestSyncPlan.groups[sec.key] || []).map((item) => {
          const checked = sec.selectable && sec.set.has(item.resourceId);
          return `
            <div class="restore-row">
              <div>
                <strong>${sec.selectable ? `<input type="checkbox" data-sync-role="${sec.role}" value="${escapeHtml(item.resourceId)}" ${checked ? "checked" : ""} /> ` : ""}${escapeHtml(item.logicalName)}</strong>
                <span>${escapeHtml(sec.title)} / ${escapeHtml(statusText(item.action))}</span>
                <span class="muted">${escapeHtml(item.reason || "")}</span>
              </div>
              <div class="card-actions">
                <span class="status ${sec.key === "failed" ? "danger" : sec.key === "needsDecision" ? "warning" : "ok"}">${escapeHtml(statusText(item.action))}</span>
              </div>
            </div>
          `;
        }),
      );
      groupsEl.innerHTML = rows.length ? rows.join("") : `<div class="empty-state">当前无待同步变更。</div>`;
    }
  }

  renderBackupsView();
}

function renderBackupsView() {
  const rpEl = document.querySelector("#sync-restore-points");
  if (rpEl) {
    const rps = (syncStatus?.restorePoints || []).filter((r) => r.status === "active");
    rpEl.innerHTML = rps.length
      ? rps
          .map(
            (rp) => `
              <div class="restore-row">
                <div>
                  <strong>还原点 ${escapeHtml(rp.restorePointId)}</strong>
                  <span>包含 ${rp.operationIds.length} 个操作 / ${escapeHtml(new Date(rp.createdAt).toLocaleString())}</span>
                </div>
                <button class="secondary-button" data-rollback-rp="${escapeHtml(rp.restorePointId)}" type="button">整批还原</button>
              </div>
            `,
          )
          .join("")
      : `<div class="empty-state">暂无活跃还原点。完成一次接收应用后会自动生成。</div>`;
  }

  const opsEl = document.querySelector("#sync-recent-ops");
  if (opsEl) {
    const ops = syncStatus?.recentOperations || [];
    opsEl.innerHTML = ops.length
      ? ops
          .map(
            (op) => `
              <div class="restore-row">
                <div>
                  <strong>${escapeHtml(op.resourceId || op.operationId)}</strong>
                  <span>${escapeHtml(statusText(op.action))} / ${escapeHtml(new Date(op.updatedAt).toLocaleString())}</span>
                  ${op.errorMessage ? `<span class="muted">${escapeHtml(op.errorMessage)}</span>` : ""}
                </div>
                <div class="card-actions">
                  <span class="status ${statusClass(op.status)}">${escapeHtml(statusText(op.status))}</span>
                  ${op.status === "completed" && op.backupRef ? `<button class="small-button" data-undo-op="${escapeHtml(op.operationId)}" type="button">撤销</button>` : ""}
                </div>
              </div>
            `,
          )
          .join("")
      : `<div class="empty-state">暂无同步操作记录。</div>`;
  }
}

function renderUnifiedInventory() {
  const listHost = document.querySelector("#inventory-list");
  if (!listHost) return;
  const summary = unifiedInventory?.summary;
  const resources = unifiedInventory?.resources || [];
  const envSelect = document.querySelector("#device-env-select");
  if (envSelect && unifiedInventory?.device?.environment && document.activeElement !== envSelect) {
    envSelect.value = unifiedInventory.device.environment;
  }
  const metaText = unifiedInventory?.device
    ? `设备 ID: ${unifiedInventory.device.deviceId} / 标签: ${unifiedInventory.device.environment === "company" ? "公司电脑" : "家庭电脑"} / 扫描完整性: ${unifiedInventory.completeness === "complete" ? "完整" : "部分"}`
    : "等待读取本机资源清单";
  setText("#inventory-meta", metaText);

  const strip = document.querySelector("#inventory-status-strip");
  if (strip) {
    strip.innerHTML = summary
      ? [
          { label: "总计", value: String(summary.total || 0) },
          { label: "可共享", value: String(summary.shareable || 0) },
          { label: "仅本机", value: String(summary.localOnly || 0) },
          { label: "需决定", value: String(summary.needsDecision || 0) },
          { label: "被阻塞", value: String(summary.blocked || 0) },
        ]
          .map(renderStatusChip)
          .join("")
      : "";
  }

  listHost.innerHTML = resources.length
    ? resources
        .map((item) => {
          const isShared = item.scope === "shared";
          const status = item.shareable ? "ok" : item.projectionStatus === "blocked" ? "failed" : "warning";
          const label = item.shareable
            ? "可共享"
            : item.projectionStatus === "local-only"
              ? "仅本机"
              : item.projectionStatus === "needs-decision"
                ? "需决定"
                : item.projectionStatus === "blocked"
                  ? "被阻塞"
                  : "已排除";
          const reason = (item.excludedReasons || []).map(localizeReason).join("；") || `${item.fileCount || 0} 个文本文件`;
          return `
            <div class="restore-row">
              <div>
                <strong>${escapeHtml(item.logicalName)}</strong>
                <span>${item.kind === "skill" ? "Skill" : "全局规则"} / 绑定: ${escapeHtml((item.bindings || []).join(", "))}</span>
                <span class="muted">${escapeHtml(reason)}</span>
              </div>
              <div class="card-actions">
                <span class="status ${statusClass(status)}">${label}</span>
                <button class="small-button ${isShared ? "" : "primary"}" data-toggle-share="${escapeHtml(item.resourceId)}" data-next-scope="${isShared ? "local" : "shared"}" type="button">${isShared ? "转为仅本机" : "允许共享"}</button>
              </div>
            </div>
          `;
        })
        .join("")
    : `<div class="empty-state">未发现 Skills 或全局规则资源。</div>`;

  const compareSelect = document.querySelector("#snapshot-compare-select");
  if (compareSelect && Array.isArray(unifiedInventory?.snapshotsAvailable)) {
    const currentVal = compareSelect.value;
    compareSelect.innerHTML =
      `<option value="">选择已有快照比较</option>` +
      unifiedInventory.snapshotsAvailable
        .map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`)
        .join("");
    if (currentVal) compareSelect.value = currentVal;
  }

  const resultPanel = document.querySelector("#snapshot-result-panel");
  if (resultPanel && latestSnapshotResult) {
    resultPanel.innerHTML = latestSnapshotResult;
  }
}

function renderEnvironment() {
  const host = document.querySelector("#tool-list");
  if (!host) return;
  if (!readiness) {
    host.innerHTML = `<div class="tool-card"><div><strong>正在检测</strong><span>读取本机工具链状态。</span></div><span class="status warning">检测中</span></div>`;
    return;
  }
  host.innerHTML = readiness.checks
    .map(
      (check) => `
        <div class="tool-card">
          <div>
            <strong>${escapeHtml(check.label)}</strong>
            <span>${escapeHtml(formatCheckDetail(check))}</span>
          </div>
          <div class="card-actions">
            <span class="status ${statusClass(check.status)}">${statusText(check.status)}</span>
            <button class="small-button ${check.status !== "ok" ? "primary" : ""}">${actionForCheck(check)}</button>
          </div>
        </div>
      `,
    )
    .join("");
  setText("#readiness-meta", `${readiness.platform.os} / ${readiness.platform.arch} / ${new Date(readiness.generatedAt).toLocaleString()}`);
  const strip = document.querySelector("#environment-status-strip");
  if (strip) {
    strip.innerHTML = [
      { label: "支持目标", value: readiness.platform.supportedTargets?.join(" / ") || "windows / macos" },
      { label: "账号", value: `${readyAccountCount()}/${readiness.accounts.length} 已登录` },
      { label: "检测项", value: String(readiness.summary.total || 0) },
    ]
      .map(renderStatusChip)
      .join("");
  }
  renderInstallQueue();
}

function renderInstallQueue() {
  const queue = document.querySelector("#install-queue");
  const queueStatus = document.querySelector("#install-queue-status");
  if (!queue) return;
  const pending = (deploymentPlan?.steps || []).filter((step) => step.status !== "installed");
  if (queueStatus) {
    queueStatus.className = `status ${pending.length ? "warning" : "ok"}`;
    queueStatus.textContent = pending.length ? `${pending.length} 项待处理` : "已就绪";
  }
  queue.innerHTML = pending.length
    ? pending.map((step) => `<div class="queue-item"><strong>${escapeHtml(step.label)}</strong><span>${escapeHtml(step.detail || step.command || statusText(step.status))}</span></div>`).join("")
    : `<div class="queue-item"><strong>无阻塞项</strong><span>基础工具已就绪。</span></div>`;
}

function renderHealth() {
  const health = [
    { title: "基础工具", count: deploymentPlan ? `${deploymentPlan.summary.installed}/${deploymentPlan.summary.total}` : "检测中", state: deploymentPlan?.summary.missing || deploymentPlan?.summary.blocked ? "warning" : "ok" },
    { title: "账号信号", count: readiness ? `${readyAccountCount()}/${readiness.accounts.length}` : "检测中", state: readiness && readyAccountCount() === readiness.accounts.length ? "ok" : "warning" },
    { title: "待处理项", count: restorePlan ? `${pendingRestoreCount()} 项` : "检测中", state: pendingRestoreCount() ? "warning" : "ok" },
    { title: "任务续接", count: continuity ? `${continuity.items.length} 个` : "0 个", state: continuity?.items?.length ? "ok" : "warning" },
  ];
  const grid = document.querySelector("#health-grid");
  if (grid) {
    grid.innerHTML = health
      .map((item) => `<div class="health-card"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.count)}</span><span class="status ${statusClass(item.state)}">${statusText(item.state)}</span></div>`)
      .join("");
  }
  setText("#health-meta", readiness ? `最后检测 ${new Date(readiness.generatedAt).toLocaleString()}` : "等待首次检测");
  const strip = document.querySelector("#health-status-strip");
  if (strip) {
    strip.innerHTML = [
      { label: "配置状态", value: restorePlan?.validation?.valid === false ? "存在声明错误" : "正常" },
      { label: "警告", value: String(restorePlan?.validation?.warnings?.length || 0) },
      { label: "续接入口", value: `${continuity?.items?.length || 0} 个` },
    ]
      .map(renderStatusChip)
      .join("");
  }
  renderContinuity();
}

function renderContinuity() {
  const host = document.querySelector("#continuity-list");
  if (!host) return;
  host.innerHTML = continuity?.items?.length
    ? continuity.items
        .map(
          (item) => `
            <div class="queue-item">
              <strong>${escapeHtml(item.project)}</strong>
              <span>${escapeHtml(item.next_action || "查看 handoff 后继续")}</span>
              <pre class="prompt-preview">${escapeHtml(item.prompt)}</pre>
            </div>
          `,
        )
        .join("")
    : `<div class="queue-item"><strong>暂无续接材料</strong><span>不复制原始会话，仅基于项目 handoff 文件恢复工作上下文。</span></div>`;
}

function renderAll() {
  renderPlatformPill();
  renderContinuityWorkspace();
  renderSyncCenter();
  renderUnifiedInventory();
  renderSafetyBoundary();
  renderEnvironment();
  renderHealth();
}

async function refreshReadiness() {
  const buttons = document.querySelectorAll("[data-refresh-readiness]");
  buttons.forEach((button) => {
    button.disabled = true;
    button.dataset.originalText ||= button.textContent;
    button.textContent = button.classList.contains("icon-button") ? "..." : "检测中";
  });

  try {
    const [readinessResponse, deploymentResponse, profileResponse, restoreResponse, continuityResponse] = await Promise.all([
      fetch("/api/readiness", { cache: "no-store" }),
      fetch("/api/deployment-plan", { cache: "no-store" }),
      fetch("/api/deck-profile", { cache: "no-store" }),
      fetch("/api/restore-plan", { cache: "no-store" }),
      fetch("/api/continuity", { cache: "no-store" }),
    ]);
    for (const response of [readinessResponse, deploymentResponse, profileResponse, restoreResponse, continuityResponse]) {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    }
    readiness = await readinessResponse.json();
    deploymentPlan = await deploymentResponse.json();
    deckProfile = await profileResponse.json();
    restorePlan = await restoreResponse.json();
    continuity = await continuityResponse.json();
    try {
      const invRes = await fetch("/api/inventory", { cache: "no-store" });
      if (invRes && invRes.ok) {
        const invData = await invRes.json();
        if (invData && Array.isArray(invData.resources)) {
          unifiedInventory = invData;
        }
      }
      const syncRes = await fetch("/api/sync/status", { cache: "no-store" });
      if (syncRes && syncRes.ok) {
        syncStatus = await syncRes.json();
      }
      if (contProjects.length === 0) {
        const projRes = await fetch("/api/continuity/projects", { cache: "no-store" });
        if (projRes && projRes.ok) {
          const pd = await projRes.json();
          if (Array.isArray(pd?.projects)) contProjects = pd.projects;
        }
      }
      const bunRes = await fetch("/api/continuity/bundles", { cache: "no-store" });
      if (bunRes && bunRes.ok) {
        const bd = await bunRes.json();
        if (Array.isArray(bd?.checkpoints)) contBundles = bd;
      }
    } catch {
      // Optional in unit tests without live A1/A2/C1 mocks.
    }
  } catch (error) {
    readiness = {
      generatedAt: new Date().toISOString(),
      platform: { os: "unknown", arch: "unknown", supportedTargets: ["windows", "macos"] },
      accounts: [],
      summary: { total: 1, ok: 0, missing: 0, warning: 0, manual: 0, unknown: 1, requiredMissing: 1 },
      checks: [{ id: "readiness_api", label: "Readiness API", kind: "api", required: true, status: "unknown", error: error.message, suggestion: "确认本地 Agent-Deck 服务正在运行" }],
    };
  } finally {
    renderAll();
    buttons.forEach((button) => {
      button.disabled = false;
      button.textContent = button.dataset.originalText || "重新检测";
    });
  }
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agent-deck-token": sessionToken(),
    },
    body: JSON.stringify(payload || {}),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || data.error || `HTTP ${response.status}`);
  }
  return data;
}

function seedSelectionFromPlan(plan) {
  selectedPubIds.clear();
  selectedRecvIds.clear();
  for (const item of plan?.groups?.pendingPublish || []) {
    selectedPubIds.add(item.resourceId);
  }
  for (const item of plan?.groups?.pendingReceive || []) {
    if (item.autoSelectable) selectedRecvIds.add(item.resourceId);
  }
}

async function runSyncCheck() {
  if (!syncStatus?.binding) {
    setSyncFeedback("请先填写私有 Git 仓库地址或本地裸仓库路径，并点击「连接仓库」。", "warning");
    return;
  }
  try {
    setSyncFeedback("正在拉取远端清单并执行三方差异检测…", "info");
    latestSyncPlan = await postJson("/api/sync/check", {});
    seedSelectionFromPlan(latestSyncPlan);
    const s = latestSyncPlan.summary || {};
    setSyncFeedback(
      `检查完成：待接收 ${s.pendingReceive || 0} / 待发布 ${s.pendingPublish || 0} / 需决定 ${s.needsDecision || 0} / 仅本机 ${s.localOnly || 0} / 失败 ${s.failed || 0}`,
      latestSyncPlan.anomalies?.blocked ? "danger" : "ok",
    );
    await refreshReadiness();
  } catch (error) {
    setSyncFeedback(`检查失败：${error.message}`, "danger");
  }
}

function setView(viewName) {
  if (!views[viewName]) return;
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === viewName);
  });
  document.querySelectorAll(".view").forEach((view) => {
    view.classList.toggle("active", view.id === viewName);
  });
  setText("#view-title", views[viewName].title);
  setText("#view-subtitle", views[viewName].subtitle);
}

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => setView(button.dataset.view));
});

document.querySelectorAll("[data-target-view]").forEach((button) => {
  button.addEventListener("click", () => setView(button.dataset.targetView));
});

const bind = (selector, event, handler) => {
  const el = document.querySelector(selector);
  if (el && el.addEventListener) el.addEventListener(event, handler);
};

bind("#topbar-sync-check", "click", async () => {
  setView("continuity");
  await pullContinuityBundles();
});

async function loadAutoSummary(repoPath) {
  if (!repoPath) return;
  try {
    const inc = document.querySelector("#cont-include-session")?.checked ? "1" : "0";
    const res = await fetch(`/api/continuity/auto-summary?repoPath=${encodeURIComponent(repoPath)}&includeSession=${inc}`, { cache: "no-store" });
    if (res && res.ok) {
      const data = await res.json();
      if (data?.summary) {
        contAutoSummary = data.summary;
        renderContinuityWorkspace();
      }
    }
  } catch {
    // Ignore transient fetch errors.
  }
}

async function refreshContinuityProjects() {
  try {
    const res = await fetch("/api/continuity/projects", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      contProjects = data.projects || [];
      setContFeedback(`已扫描到 ${contProjects.length} 个 Git 项目。`, "ok");
      renderContinuityWorkspace();
      const firstPath = document.querySelector("#cont-project-select")?.value;
      if (firstPath) await loadAutoSummary(firstPath);
    }
  } catch (error) {
    setContFeedback(`扫描项目失败：${error.message}`, "danger");
  }
}

bind("#cont-project-select", "change", async (event) => {
  await loadAutoSummary(event.target?.value);
});

bind("#cont-include-session", "change", async () => {
  const repoPath = document.querySelector("#cont-project-select")?.value;
  if (repoPath) await loadAutoSummary(repoPath);
});

async function pullContinuityBundles() {
  try {
    setContFeedback("正在从同步仓库拉取远端续接包…", "info");
    const res = await fetch("/api/continuity/bundles?pull=1", { cache: "no-store" });
    if (res.ok) {
      contBundles = await res.json();
      if (contBundles.remoteError) {
        setContFeedback(`拉取远端时出错：${contBundles.remoteError}`, "warning");
      } else {
        setContFeedback(`已加载 ${(contBundles.checkpoints || []).length} 个续接包。`, "ok");
      }
      renderContinuityWorkspace();
    }
  } catch (error) {
    setContFeedback(`拉取失败：${error.message}`, "danger");
  }
}

bind("#btn-cont-refresh-projects", "click", refreshContinuityProjects);
bind("#btn-cont-pull", "click", pullContinuityBundles);

async function saveContinuity(includeWorkspaceSnapshot) {
  const repoPath = document.querySelector("#cont-project-select")?.value;
  if (!repoPath) {
    setContFeedback("请先选择一个 Git 项目。", "warning");
    return;
  }
  const payload = {
    repoPath,
    title: document.querySelector("#cont-title")?.value?.trim() || "",
    goal: document.querySelector("#cont-goal")?.value?.trim() || "",
    progress: document.querySelector("#cont-progress")?.value?.trim() || "",
    nextAction: document.querySelector("#cont-next")?.value?.trim() || "",
    decisions: document.querySelector("#cont-decisions")?.value || "",
    blockers: document.querySelector("#cont-blockers")?.value || "",
    includeSessionDraft: Boolean(document.querySelector("#cont-include-session")?.checked),
    includeWorkspaceSnapshot,
    publishToRemote: Boolean(document.querySelector("#cont-publish-remote")?.checked),
  };
  try {
    setContFeedback("正在自动生成总结、脱敏检测并保存续接包…", "info");
    const response = await fetch("/api/continuity/save", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-agent-deck-token": sessionToken(),
      },
      body: JSON.stringify(payload),
    });
    const res = await response.json();
    if (!response.ok) {
      const details = (res.findings || [])
        .slice(0, 5)
        .map((f) => `${f.fieldPath}:${f.line}（${f.hint}）`)
        .join("、");
      setContFeedback(
        `${res.message || res.error}${details ? ` ｜ 命中位置：${details}` : ""}。可点「仅保存任务进度（跳过快照）」先保存进度。`,
        "danger",
      );
      return;
    }
    const snapMsg = res.snapshotSummary
      ? `（快照 ${res.snapshotSummary.snapshotId}：暂存 ${res.snapshotSummary.stagedCount} / 未暂存 ${res.snapshotSummary.unstagedCount} / 新文件 ${res.snapshotSummary.untrackedCount}）`
      : "（仅保存任务进度）";
    const skippedSens = res.snapshotSummary?.skippedSensitiveFiles || [];
    const skipMsg = skippedSens.length
      ? `，已自动跳过 ${skippedSens.length} 个敏感新文件：${skippedSens.slice(0, 3).map((s) => s.relPath).join("、")}`
      : "";
    const pubMsg = res.publishResult?.ok ? "，已推送到私有同步仓库" : "";
    setContFeedback(`保存成功${snapMsg}${skipMsg}${pubMsg}。`, "ok");
    await refreshReadiness();
  } catch (error) {
    setContFeedback(`保存失败：${error.message}`, "danger");
  }
}

bind("#btn-cont-save", "click", () => saveContinuity(Boolean(document.querySelector("#cont-include-ws")?.checked)));
bind("#btn-cont-save-cp-only", "click", () => saveContinuity(false));

bind("#cont-bundle-list", "click", async (event) => {
  const copyBtn = event.target?.closest?.("[data-cont-copy-prompt]");
  if (copyBtn) {
    const cp = (contBundles.checkpoints || []).find((c) => c.checkpointId === copyBtn.dataset.contCopyPrompt);
    if (cp?.prompt) {
      try {
        await navigator.clipboard.writeText(cp.prompt);
        setContFeedback("已复制跨 Agent 续接提示词到剪贴板，直接粘贴给 Codex / Claude Code / Gemini 即可继续。", "ok");
      } catch {
        setContFeedback(`续接提示词已生成：\n${cp.prompt}`, "info");
      }
    }
    return;
  }
  const restoreBtn = event.target?.closest?.("[data-cont-restore-snap]");
  if (restoreBtn) {
    const snapshotId = restoreBtn.dataset.contRestoreSnap;
    const targetRepoPath = restoreBtn.dataset.contTarget;
    try {
      const preview = await postJson("/api/continuity/preview-restore", { snapshotId, targetRepoPath });
      if (!preview.canApply) {
        const msg = (preview.blockers || []).map((b) => b.message).join("；");
        setContFeedback(`安全预检未通过（未改动工作区）：${msg}`, "warning");
        return;
      }
      const res = await postJson("/api/continuity/restore", { snapshotId, targetRepoPath });
      setContFeedback(
        res.ok
          ? `已安全恢复工作快照到 ${res.targetPath}（还原点 ${res.restorePointId}，未产生 Git 提交）。`
          : `恢复已取消或回滚：${res.error || res.status}`,
        res.ok ? "ok" : "warning",
      );
      await refreshReadiness();
    } catch (error) {
      setContFeedback(`恢复失败：${error.message}`, "danger");
    }
  }
});

bind("#cont-restore-points", "click", async (event) => {
  const rbBtn = event.target?.closest?.("[data-cont-rollback]");
  if (!rbBtn) return;
  try {
    const res = await postJson("/api/continuity/rollback", { restorePointId: rbBtn.dataset.contRollback });
    setContFeedback(res.ok ? `已将工作区还原至 ${res.restorePointId} 之前的状态。` : `还原失败：${res.message || res.status}`, res.ok ? "ok" : "warning");
    await refreshReadiness();
  } catch (error) {
    setContFeedback(`还原失败：${error.message}`, "danger");
  }
});

bind("#btn-sync-bind", "click", async () => {
  const remoteUrl = document.querySelector("#sync-repo-input")?.value?.trim();
  if (!remoteUrl) {
    setSyncFeedback("请输入私有 Git 仓库 URL 或本地裸仓库路径。", "warning");
    return;
  }
  try {
    setSyncFeedback("正在连接并验证仓库身份…", "info");
    const res = await postJson("/api/sync/bind", { remoteUrl });
    setSyncFeedback(res.remoteEmpty ? "连接成功（空仓库，等待首次发布）。" : "连接成功，点击「立即检查」查看两端差异。", "ok");
    await refreshReadiness();
  } catch (error) {
    setSyncFeedback(`连接失败：${error.message}`, "danger");
  }
});

bind("#btn-sync-check", "click", runSyncCheck);

bind("#sync-plan-groups", "change", (event) => {
  const target = event.target;
  if (!target || target.type !== "checkbox") return;
  const role = target.dataset?.syncRole;
  const set = role === "pub" ? selectedPubIds : role === "recv" ? selectedRecvIds : null;
  if (!set) return;
  if (target.checked) set.add(target.value);
  else set.delete(target.value);
});

bind("#btn-sync-publish", "click", async () => {
  if (!latestSyncPlan?.planId) {
    setSyncFeedback("请先点击「立即检查」生成同步计划。", "warning");
    return;
  }
  const ids = [...selectedPubIds];
  if (ids.length === 0) {
    setSyncFeedback("当前没有勾选待发布项。请先在「资源与快照」允许共享资源，然后重新检查。", "warning");
    return;
  }
  try {
    setSyncFeedback(`正在脱敏校验并发布 ${ids.length} 项变更…`, "info");
    const res = await postJson("/api/sync/publish", { planId: latestSyncPlan.planId, selectedIds: ids });
    setSyncFeedback(`发布完成：已发布 ${res.publishedCount || 0} 项${res.skipped?.length ? `，跳过 ${res.skipped.length} 项` : ""}。`, "ok");
    latestSyncPlan = await postJson("/api/sync/check", {});
    seedSelectionFromPlan(latestSyncPlan);
    await refreshReadiness();
  } catch (error) {
    setSyncFeedback(`发布失败：${error.message}`, "danger");
  }
});

bind("#btn-sync-apply", "click", async () => {
  if (!latestSyncPlan?.planId) {
    setSyncFeedback("请先点击「立即检查」生成同步计划。", "warning");
    return;
  }
  const ids = [...selectedRecvIds];
  if (ids.length === 0) {
    setSyncFeedback("当前没有勾选待接收项。", "warning");
    return;
  }
  try {
    setSyncFeedback(`正在备份原始文件并安全应用 ${ids.length} 项…`, "info");
    const res = await postJson("/api/sync/apply", { planId: latestSyncPlan.planId, selectedIds: ids });
    setSyncFeedback(
      res.ok
        ? `应用成功（已生成还原点 ${res.restorePointId || "-"}，可随时整批还原）。`
        : "部分项目应用未完成或已自动回滚，请查看「备份与还原」。",
      res.ok ? "ok" : "warning",
    );
    latestSyncPlan = await postJson("/api/sync/check", {});
    seedSelectionFromPlan(latestSyncPlan);
    await refreshReadiness();
  } catch (error) {
    setSyncFeedback(`应用失败：${error.message}`, "danger");
  }
});

bind("#btn-sync-pause", "click", async () => {
  if (!syncStatus?.binding) {
    setSyncFeedback("尚未连接同步仓库，无需暂停。", "warning");
    return;
  }
  try {
    const resuming = Boolean(syncStatus?.syncPaused);
    await postJson(resuming ? "/api/sync/resume" : "/api/sync/pause", {});
    setSyncFeedback(resuming ? "已恢复同步。" : "已暂停同步。", "ok");
    await refreshReadiness();
  } catch (error) {
    setSyncFeedback(`操作失败：${error.message}`, "danger");
  }
});

bind("#sync-restore-points", "click", async (event) => {
  const button = event.target?.closest?.("[data-rollback-rp]");
  if (!button) return;
  try {
    const res = await postJson("/api/sync/rollback", { restorePointId: button.dataset.rollbackRp });
    setSyncFeedback(res.ok ? `已整批还原 ${button.dataset.rollbackRp}。` : "部分文件在同步后被手动修改，未强制覆盖。", res.ok ? "ok" : "warning");
    await refreshReadiness();
  } catch (error) {
    setSyncFeedback(`整批还原失败：${error.message}`, "danger");
  }
});

bind("#sync-recent-ops", "click", async (event) => {
  const button = event.target?.closest?.("[data-undo-op]");
  if (!button) return;
  try {
    const res = await postJson("/api/sync/undo", { operationId: button.dataset.undoOp });
    setSyncFeedback(res.ok ? "已撤销该操作并暂停该资源的双向覆盖。" : res.reason || "撤销未完成。", res.ok ? "ok" : "warning");
    await refreshReadiness();
  } catch (error) {
    setSyncFeedback(`撤销失败：${error.message}`, "danger");
  }
});

bind("#device-env-select", "change", async (event) => {
  try {
    await postJson("/api/device", { environment: event.target.value });
    await refreshReadiness();
  } catch (error) {
    latestSnapshotResult = `<div class="queue-item"><strong>更新设备标签失败</strong><span>${escapeHtml(error.message)}</span></div>`;
    renderUnifiedInventory();
  }
});

bind("#inventory-list", "click", async (event) => {
  const button = event.target?.closest?.("[data-toggle-share]");
  if (!button) return;
  try {
    const nextScope = button.dataset.nextScope;
    await postJson("/api/device", {
      action: "set-policy",
      resourceId: button.dataset.toggleShare,
      scope: nextScope,
      publishAllowed: nextScope === "shared",
    });
    latestPreview = null;
    await refreshReadiness();
  } catch (error) {
    latestSnapshotResult = `<div class="queue-item"><strong>策略更新失败</strong><span>${escapeHtml(error.message)}</span></div>`;
    renderUnifiedInventory();
  }
});

bind("#btn-snapshot-preview", "click", async () => {
  try {
    latestPreview = await postJson("/api/snapshots/preview", {});
    latestSnapshotResult = `<div class="queue-item"><strong>预览就绪 (${escapeHtml(latestPreview.previewId)})</strong><span>可共享 ${latestPreview.shareable.length} 项 / 排除 ${latestPreview.excluded.length} 项 / 阻塞 ${latestPreview.blocked.length} 项 / 需决定 ${latestPreview.needsDecision.length} 项</span></div>`;
  } catch (error) {
    latestSnapshotResult = `<div class="queue-item"><strong>预览失败</strong><span>${escapeHtml(error.message)}</span></div>`;
  }
  renderUnifiedInventory();
});

bind("#btn-snapshot-export", "click", async () => {
  try {
    if (!latestPreview?.previewId) {
      latestPreview = await postJson("/api/snapshots/preview", {});
    }
    const snapshotName = document.querySelector("#snapshot-name-input")?.value?.trim() || "snapshot-v02";
    const exported = await postJson("/api/snapshots/export", {
      previewId: latestPreview.previewId,
      snapshotName,
    });
    latestPreview = null;
    latestSnapshotResult = `<div class="queue-item"><strong>导出成功：${escapeHtml(exported.snapshotName)}</strong><span>${exported.resourceCount} 项资源，${exported.fileCount} 个对象，${exported.unchanged ? "内容未变（复用快照 ID）" : "已生成新快照"}</span></div>`;
    await refreshReadiness();
  } catch (error) {
    latestSnapshotResult = `<div class="queue-item"><strong>导出失败</strong><span>${escapeHtml(error.message)}</span></div>`;
    renderUnifiedInventory();
  }
});

bind("#btn-snapshot-compare", "click", async () => {
  try {
    const snapshotName = document.querySelector("#snapshot-compare-select")?.value;
    if (!snapshotName) throw new Error("请先选择一个快照");
    const cmp = await postJson("/api/snapshots/compare", { snapshotName });
    if (!cmp.valid) {
      latestSnapshotResult = `<div class="queue-item"><strong>快照校验失败</strong><span>${escapeHtml((cmp.errors || []).join("；"))}</span></div>`;
    } else {
      const s = cmp.summary || {};
      latestSnapshotResult = `<div class="queue-item"><strong>只读比较结果：${escapeHtml(snapshotName)}</strong><span>新增 ${s.added || 0} / 相同 ${s.same || 0} / 变更 ${s.changed || 0} / 冲突 ${s.conflict || 0} / 阻塞 ${s.blocked || 0} / 仅本机 ${s.excluded || 0}（未写入任何目标文件）</span></div>`;
    }
  } catch (error) {
    latestSnapshotResult = `<div class="queue-item"><strong>比较失败</strong><span>${escapeHtml(error.message)}</span></div>`;
  }
  renderUnifiedInventory();
});

setView("continuity");
renderAll();
refreshReadiness();
window.setInterval(refreshReadiness, 10000);
