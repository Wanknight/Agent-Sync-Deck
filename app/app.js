const views = {
  overview: {
    title: "全局仪表盘",
    subtitle: "从旧环境导出甲板声明，在新环境预览恢复、半自动执行并验证可继续工作。",
  },
  environment: {
    title: "环境部署",
    subtitle: "检测底座工具、账号登录信号和安装/修复队列。",
  },
  profile: {
    title: "甲板声明",
    subtitle: "查看 Git 化 profile、资源分组、风险和安全排除项。",
  },
  restore: {
    title: "恢复计划",
    subtitle: "预览 added、conflict、manual、blocked、skipped，再确认执行。",
  },
  health: {
    title: "健康与续接",
    subtitle: "验证恢复结果，并生成 Claude/Codex 的继续工作提示词。",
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
};

function statusClass(state) {
  if (["ok", "installed", "ready", "added"].includes(state)) return "ok";
  if (["warning", "unknown", "manual", "repairable", "changed", "conflict", "skipped"].includes(state)) return "warning";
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

function percent(part, total) {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

function resourceCount() {
  if (!deckProfile?.resources) return 0;
  return Object.values(deckProfile.resources).reduce((sum, entries) => sum + (entries?.length || 0), 0) + (deckProfile.handoffs?.length || 0);
}

function pendingRestoreCount() {
  const summary = restorePlan?.summary || {};
  return (summary.conflict || 0) + (summary.manual || 0) + (summary.blocked || 0);
}

function readyAccountCount() {
  return readiness?.accounts?.filter((account) => account.status === "ok").length || 0;
}

function commandChecks() {
  return readiness?.checks?.filter((check) => check.kind === "command") || [];
}

function renderStatusChip(item) {
  return `
    <div class="status-chip">
      <strong>${item.label}</strong>
      <span>${item.value}</span>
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

function renderFoundationMatrix() {
  const host = document.querySelector("#foundation-matrix");
  if (!host) return;
  const checks = readiness?.checks || [];
  host.innerHTML = checks.length
    ? checks
        .map(
          (check) => `
            <div class="foundation-cell ${statusClass(check.status)}">
              <span>${check.kind === "command" ? "工具" : check.kind === "account" ? "账号" : "路径"}</span>
              <strong>${check.label}</strong>
              <small>${statusText(check.status)}</small>
            </div>
          `,
        )
        .join("")
    : `<div class="empty-state">等待检测结果。</div>`;
}

function renderDeckLanes() {
  const host = document.querySelector("#deck-lanes");
  if (!host) return;
  const steps = restorePlan?.steps || [];
  const lanes = [
    { title: "可自动恢复", state: "ok", items: steps.filter((step) => ["added", "changed"].includes(step.status)) },
    { title: "需要确认", state: "warning", items: steps.filter((step) => ["conflict", "manual"].includes(step.status)) },
    { title: "被阻塞", state: "danger", items: steps.filter((step) => step.status === "blocked") },
    { title: "明确排除", state: "warning", items: steps.filter((step) => step.status === "skipped") },
  ];

  host.innerHTML = lanes
    .map(
      (lane) => `
        <div class="deck-lane">
          <div class="lane-title">
            <strong>${lane.title}</strong>
            <span class="status ${statusClass(lane.state)}">${lane.items.length}</span>
          </div>
          ${
            lane.items.length
              ? lane.items.slice(0, 5).map((item) => `<span class="lane-card">${item.label}: ${statusText(item.status)}</span>`).join("")
              : `<span class="lane-card muted">暂无项目</span>`
          }
        </div>
      `,
    )
    .join("");
}

function renderSafetyBoundary() {
  const host = document.querySelector("#safety-boundary-list");
  if (!host) return;
  host.innerHTML = (deckProfile?.ignored || [])
    .map((item) => `<div class="queue-item"><strong>${item.id}</strong><span>${item.reason}</span></div>`)
    .join("") || `<div class="queue-item"><strong>安全排除</strong><span>登录态、缓存、日志、数据库和原始 session 默认不迁移。</span></div>`;
}

function renderOverview() {
  const planSummary = deploymentPlan?.summary || {};
  const total = planSummary.total || readiness?.summary?.total || 0;
  const ready = planSummary.installed || readiness?.summary?.ok || 0;
  const score = percent(ready, total);
  const pending = pendingRestoreCount();
  const ignored = deckProfile?.ignored?.length || 0;

  setText("#readiness-score", `${score}%`);
  setText("#readiness-score-label", total ? `${ready}/${total} 项底座已就绪` : "等待检测");
  const progress = document.querySelector("#readiness-progress");
  if (progress) progress.style.width = `${score}%`;
  setStatus("#restore-map-status", pending ? "warning" : "ok", pending ? `${pending} 项需确认` : "闭环清晰");
  setText("#overview-deployment-line", restorePlan ? `恢复计划包含 ${restorePlan.summary.total} 项，${pending} 项需要人工确认或解除阻塞。` : "正在读取本机环境、甲板声明和恢复计划。");
  setText("#metric-installed", String(ready));
  setText("#metric-pending", String(pending));
  setText("#metric-resources", String(resourceCount()));
  setText("#metric-ignored", String(ignored));
  setText("#flow-profile", deckProfile?.profile?.name || "等待甲板声明");
  setText("#flow-detect", readiness ? `${readiness.summary.ok}/${readiness.summary.total} ready` : "等待检测");
  setText("#flow-restore", restorePlan ? `${restorePlan.summary.total} restore steps` : "等待计划");
  setText("#flow-continuity", continuity?.items?.length ? `${continuity.items.length} 个续接入口` : "等待 handoff");
  setStatus("#foundation-status", planSummary.missing || planSummary.blocked ? "warning" : "ok", total ? `${ready}/${total}` : "检测中");
  setStatus("#deck-recovery-status", pending ? "warning" : "ok", restorePlan ? `${restorePlan.summary.total} 项` : "待恢复");

  renderFoundationMatrix();
  renderDeckLanes();
  renderSafetyBoundary();
}

function renderEnvironment() {
  const host = document.querySelector("#tool-list");
  if (!host) return;
  if (!readiness) {
    host.innerHTML = `<div class="tool-card"><div><strong>正在检测</strong><span>读取本机工具链状态。</span></div><span class="status warning">loading</span></div>`;
    return;
  }
  host.innerHTML = readiness.checks
    .map(
      (check) => `
        <div class="tool-card">
          <div>
            <strong>${check.label}</strong>
            <span>${formatCheckDetail(check)}</span>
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
  document.querySelector("#environment-status-strip").innerHTML = [
    { label: "支持目标", value: readiness.platform.supportedTargets?.join(" / ") || "windows / macos" },
    { label: "账号", value: `${readyAccountCount()}/${readiness.accounts.length} 已登录` },
    { label: "检测项", value: String(readiness.summary.total || 0) },
  ]
    .map(renderStatusChip)
    .join("");
  renderInstallQueue();
}

function renderInstallQueue() {
  const queue = document.querySelector("#install-queue");
  const queueStatus = document.querySelector("#install-queue-status");
  if (!queue) return;
  const pending = (deploymentPlan?.steps || []).filter((step) => step.status !== "installed");
  if (queueStatus) {
    queueStatus.className = `status ${pending.length ? "warning" : "ok"}`;
    queueStatus.textContent = pending.length ? `${pending.length} pending` : "empty";
  }
  queue.innerHTML = pending.length
    ? pending.map((step) => `<div class="queue-item"><strong>${step.label}</strong><span>${step.detail || step.command || statusText(step.status)}</span></div>`).join("")
    : `<div class="queue-item"><strong>无阻塞项</strong><span>底座部署计划已满足。</span></div>`;
}

function renderProfile() {
  const host = document.querySelector("#deck-profile-grid");
  if (!host) return;
  const resources = deckProfile?.resources || {};
  const rows = [
    { label: "Profile", value: deckProfile?.profile?.name || "等待扫描" },
    { label: "Source machine", value: deckProfile?.profile?.source_machine || "unknown" },
    { label: "Skills", value: String(resources.skills?.length || 0) },
    { label: "Plugins", value: String(resources.plugins?.length || 0) },
    { label: "Rules", value: String(resources.rules?.length || 0) },
    { label: "MCP", value: String(resources.mcp_servers?.length || 0) },
    { label: "Handoffs", value: String(deckProfile?.handoffs?.length || 0) },
    { label: "Ignored", value: String(deckProfile?.ignored?.length || 0) },
  ];
  host.innerHTML = rows.map((row) => `<div class="status-chip"><strong>${row.label}</strong><span>${row.value}</span></div>`).join("");
  setStatus("#profile-status", deckProfile ? "ok" : "warning", deckProfile ? "声明已读取" : "等待扫描");
  document.querySelector("#profile-status-strip").innerHTML = [
    { label: "Schema", value: deckProfile?.schema_version || "unknown" },
    { label: "Git 介质", value: "agent-deck.profile.json" },
    { label: "安全边界", value: `${deckProfile?.ignored?.length || 0} 个排除项` },
  ]
    .map(renderStatusChip)
    .join("");
  renderUnifiedInventory();
}

function renderUnifiedInventory() {
  const listHost = document.querySelector("#inventory-list");
  if (!listHost) return;
  const summary = unifiedInventory?.summary;
  const resources = unifiedInventory?.resources || [];
  const envSelect = document.querySelector("#device-env-select");
  if (envSelect && unifiedInventory?.device?.environment) {
    envSelect.value = unifiedInventory.device.environment;
  }
  const metaText = unifiedInventory?.device
    ? `设备 ID: ${unifiedInventory.device.deviceId} / 标签: ${unifiedInventory.device.environment} / 扫描完整性: ${unifiedInventory.completeness || "complete"}`
    : "等待读取统一资源清单";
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
          const label = item.shareable ? "可共享" : item.projectionStatus === "local-only" ? "仅本机" : item.projectionStatus === "needs-decision" ? "需决定" : item.projectionStatus === "blocked" ? "被阻塞" : "已排除";
          const reason = (item.excludedReasons || []).join("；") || `${item.fileCount || 0} 个文件`;
          return `
            <div class="restore-row">
              <div>
                <strong>${escapeHtml(item.logicalName)}</strong>
                <span>${escapeHtml(item.kind)} / 绑定: ${escapeHtml((item.bindings || []).join(", "))}</span>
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
    compareSelect.innerHTML = `<option value="">选择已有快照比较</option>` +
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

function renderSyncCenter() {
  const metaEl = document.querySelector("#sync-status-meta");
  if (!metaEl) return;
  if (!syncStatus) {
    setText("#sync-status-meta", "尚未读取同步状态");
    return;
  }
  const binding = syncStatus.binding;
  const pauseText = syncStatus.syncPaused ? `已暂停 (${syncStatus.pauseReason || "paused"})` : "运行中";
  setText(
    "#sync-status-meta",
    binding
      ? `仓库: ${binding.destination} / 分支: ${binding.branch || "main"} / 状态: ${pauseText} / 上次检查: ${syncStatus.lastCheckedAt || "未检查"}`
      : `尚未连接同步仓库 / 状态: ${pauseText}`,
  );
  const strip = document.querySelector("#sync-status-strip");
  if (strip && latestSyncPlan?.summary) {
    const s = latestSyncPlan.summary;
    strip.innerHTML = [
      { label: "待接收", value: String(s.pendingReceive || 0) },
      { label: "待发布", value: String(s.pendingPublish || 0) },
      { label: "需决定", value: String(s.needsDecision || 0) },
      { label: "仅本机", value: String(s.localOnly || 0) },
      { label: "失败", value: String(s.failed || 0) },
    ].map(renderStatusChip).join("");
  }

  const alertsEl = document.querySelector("#sync-safety-alerts");
  if (alertsEl) {
    const alerts = [
      ...(latestSyncPlan?.anomalies?.alerts || []),
      ...(syncStatus.recoveryReport || [])
        .filter((r) => r.decision === "recovery-required")
        .map((r) => ({ code: "recovery-required", message: `操作 ${r.operationId} 中断待人工核查，已自动暂停同步` })),
    ];
    alertsEl.innerHTML = alerts
      .map((a) => `<div class="queue-item"><strong>安全防御：${escapeHtml(a.code)}</strong><span>${escapeHtml(a.message)}</span></div>`)
      .join("");
  }

  const groupsEl = document.querySelector("#sync-plan-groups");
  if (groupsEl && latestSyncPlan?.groups) {
    const sections = [
      { key: "pendingReceive", title: "待接收", selectable: true, role: "recv" },
      { key: "pendingPublish", title: "待发布", selectable: true, role: "pub" },
      { key: "needsDecision", title: "需决定（默认不勾选）", selectable: false, role: "dec" },
      { key: "failed", title: "失败与阻塞", selectable: false, role: "fail" },
    ];
    groupsEl.innerHTML = sections
      .flatMap((sec) =>
        (latestSyncPlan.groups[sec.key] || []).map((item) => `
          <div class="restore-row">
            <div>
              <strong>${sec.selectable ? `<input type="checkbox" data-sync-role="${sec.role}" value="${escapeHtml(item.resourceId)}" ${item.autoSelectable ? "checked" : ""} /> ` : ""}${escapeHtml(item.logicalName)}</strong>
              <span>${escapeHtml(sec.title)} / ${escapeHtml(item.action)}</span>
              <span class="muted">${escapeHtml(item.reason || "")}</span>
            </div>
            <span class="status ${sec.key === "failed" ? "danger" : sec.key === "needsDecision" ? "warning" : "ok"}">${escapeHtml(item.action)}</span>
          </div>
        `),
      )
      .join("") || `<div class="empty-state">当前无待同步变更。</div>`;
  }

  const rpEl = document.querySelector("#sync-restore-points");
  if (rpEl) {
    const rps = (syncStatus.restorePoints || []).filter((r) => r.status === "active");
    rpEl.innerHTML = rps
      .map((rp) => `
        <div class="queue-item">
          <strong>还原点 ${escapeHtml(rp.restorePointId)}</strong>
          <span>${rp.operationIds.length} 个操作 / ${escapeHtml(rp.createdAt)}</span>
          <button class="small-button" data-rollback-rp="${escapeHtml(rp.restorePointId)}" type="button">整批还原</button>
        </div>
      `)
      .join("");
  }
}

function renderRestorePlan() {
  const host = document.querySelector("#restore-plan-board");
  if (!host) return;
  const steps = restorePlan?.steps || [];
  host.innerHTML = steps.length
    ? steps
        .map(
          (step) => `
            <div class="restore-row">
              <div>
                <strong>${step.label}</strong>
                <span>${step.category} / ${step.target} / ${step.action}</span>
                <span class="muted">${step.detail}</span>
                ${step.destination ? `<span class="muted">目标: ${step.destination}</span>` : ""}
              </div>
              <div class="card-actions">
                <span class="status ${statusClass(step.status)}">${statusText(step.status)}</span>
                <button class="small-button ${step.requiresConfirmation ? "primary" : ""}">${step.requiresConfirmation ? "人工确认" : "预览"}</button>
              </div>
            </div>
          `,
        )
        .join("")
    : `<div class="empty-state">等待恢复计划。</div>`;
  document.querySelector("#restore-status-strip").innerHTML = restorePlan
    ? [
        { label: "Added", value: String(restorePlan.summary.added || 0) },
        { label: "Confirm", value: String((restorePlan.summary.conflict || 0) + (restorePlan.summary.manual || 0)) },
        { label: "Blocked", value: String(restorePlan.summary.blocked || 0) },
      ]
        .map(renderStatusChip)
        .join("")
    : "";
}

function renderHealth() {
  const health = [
    { title: "底座", count: deploymentPlan ? `${deploymentPlan.summary.installed}/${deploymentPlan.summary.total}` : "检测中", state: deploymentPlan?.summary.missing || deploymentPlan?.summary.blocked ? "warning" : "ok" },
    { title: "账号", count: readiness ? `${readyAccountCount()}/${readiness.accounts.length}` : "检测中", state: readiness && readyAccountCount() === readiness.accounts.length ? "ok" : "warning" },
    { title: "恢复计划", count: restorePlan ? `${restorePlan.summary.added || 0} 自动` : "检测中", state: pendingRestoreCount() ? "warning" : "ok" },
    { title: "续接", count: continuity ? String(continuity.items.length) : "0", state: continuity?.items?.length ? "ok" : "warning" },
  ];
  document.querySelector("#health-grid").innerHTML = health
    .map((item) => `<div class="health-card"><strong>${item.title}</strong><span>${item.count}</span><span class="status ${statusClass(item.state)}">${statusText(item.state)}</span></div>`)
    .join("");
  setText("#health-meta", readiness ? `最后检测 ${new Date(readiness.generatedAt).toLocaleString()}` : "等待首次检测");
  document.querySelector("#health-status-strip").innerHTML = [
    { label: "验证", value: restorePlan?.validation?.valid === false ? "存在声明错误" : "声明可解析" },
    { label: "Warnings", value: String(restorePlan?.validation?.warnings?.length || 0) },
    { label: "Continuity", value: `${continuity?.items?.length || 0} 个入口` },
  ]
    .map(renderStatusChip)
    .join("");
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
              <strong>${item.project}</strong>
              <span>${item.next_action || "查看 handoff 后继续"}</span>
              <pre class="prompt-preview">${item.prompt}</pre>
            </div>
          `,
        )
        .join("")
    : `<div class="queue-item"><strong>暂无续接材料</strong><span>P0 不复制原始 session，只恢复 handoff/checkpoint/plan。</span></div>`;
}

function renderAll() {
  renderPlatformPill();
  renderOverview();
  renderEnvironment();
  renderProfile();
  renderRestorePlan();
  renderSyncCenter();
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
    } catch {
      // Optional during unit tests without A1/A2 mocks.
    }
  } catch (error) {
    readiness = {
      generatedAt: new Date().toISOString(),
      platform: { os: "unknown", arch: "unknown", supportedTargets: ["windows", "macos"] },
      accounts: [],
      summary: { total: 1, ok: 0, missing: 0, warning: 0, manual: 0, unknown: 1, requiredMissing: 1 },
      checks: [{ id: "readiness_api", label: "Readiness API", kind: "api", required: true, status: "unknown", error: error.message, suggestion: "确认本地 Agent-Deck server 正在运行" }],
    };
    deploymentPlan = null;
    deckProfile = null;
    restorePlan = null;
    continuity = null;
  } finally {
    renderAll();
    buttons.forEach((button) => {
      button.disabled = false;
      button.textContent = button.dataset.originalText || "重新检测";
    });
  }
}

function setView(viewName) {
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

document.querySelector("[data-run-deployment]").addEventListener("click", () => {
  setView("restore");
  renderRestorePlan();
});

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

const envSelectEl = document.querySelector("#device-env-select");
if (envSelectEl && envSelectEl.addEventListener) {
  envSelectEl.addEventListener("change", async (event) => {
    try {
      await postJson("/api/device", { environment: event.target.value });
      await refreshReadiness();
    } catch (error) {
      latestSnapshotResult = `<div class="queue-item"><strong>更新环境失败</strong><span>${escapeHtml(error.message)}</span></div>`;
      renderUnifiedInventory();
    }
  });
}

const inventoryListEl = document.querySelector("#inventory-list");
if (inventoryListEl && inventoryListEl.addEventListener) {
  inventoryListEl.addEventListener("click", async (event) => {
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
}

const previewBtnEl = document.querySelector("#btn-snapshot-preview");
if (previewBtnEl && previewBtnEl.addEventListener) {
  previewBtnEl.addEventListener("click", async () => {
    try {
      latestPreview = await postJson("/api/snapshots/preview", {});
      latestSnapshotResult = `<div class="queue-item"><strong>预览就绪 (${escapeHtml(latestPreview.previewId)})</strong><span>可共享 ${latestPreview.shareable.length} 项 / 排除 ${latestPreview.excluded.length} 项 / 阻塞 ${latestPreview.blocked.length} 项 / 需决定 ${latestPreview.needsDecision.length} 项</span></div>`;
    } catch (error) {
      latestSnapshotResult = `<div class="queue-item"><strong>预览失败</strong><span>${escapeHtml(error.message)}</span></div>`;
    }
    renderUnifiedInventory();
  });
}

const exportBtnEl = document.querySelector("#btn-snapshot-export");
if (exportBtnEl && exportBtnEl.addEventListener) {
  exportBtnEl.addEventListener("click", async () => {
    try {
      if (!latestPreview?.previewId) {
        latestPreview = await postJson("/api/snapshots/preview", {});
      }
      const nameInput = document.querySelector("#snapshot-name-input");
      const snapshotName = nameInput?.value?.trim() || "snapshot-a1";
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
}

const compareBtnEl = document.querySelector("#btn-snapshot-compare");
if (compareBtnEl && compareBtnEl.addEventListener) {
  compareBtnEl.addEventListener("click", async () => {
    try {
      const selectEl = document.querySelector("#snapshot-compare-select");
      const snapshotName = selectEl?.value;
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
}

function selectedSyncIds(role) {
  return [...(document.querySelectorAll?.(`[data-sync-role="${role}"]:checked`) || [])].map((el) => el.value);
}

const syncBindBtn = document.querySelector("#btn-sync-bind");
if (syncBindBtn && syncBindBtn.addEventListener) {
  syncBindBtn.addEventListener("click", async () => {
    try {
      const remoteUrl = document.querySelector("#sync-repo-input")?.value?.trim();
      await postJson("/api/sync/bind", { remoteUrl });
      await refreshReadiness();
    } catch (error) {
      setText("#sync-status-meta", `连接失败: ${error.message}`);
    }
  });
}

const syncCheckBtn = document.querySelector("#btn-sync-check");
if (syncCheckBtn && syncCheckBtn.addEventListener) {
  syncCheckBtn.addEventListener("click", async () => {
    try {
      latestSyncPlan = await postJson("/api/sync/check", {});
      await refreshReadiness();
    } catch (error) {
      setText("#sync-status-meta", `检查失败: ${error.message}`);
    }
  });
}

const syncPubBtn = document.querySelector("#btn-sync-publish");
if (syncPubBtn && syncPubBtn.addEventListener) {
  syncPubBtn.addEventListener("click", async () => {
    if (!latestSyncPlan?.planId) return;
    try {
      await postJson("/api/sync/publish", { planId: latestSyncPlan.planId, selectedIds: selectedSyncIds("pub") });
      latestSyncPlan = await postJson("/api/sync/check", {});
      await refreshReadiness();
    } catch (error) {
      setText("#sync-status-meta", `发布失败: ${error.message}`);
    }
  });
}

const syncApplyBtn = document.querySelector("#btn-sync-apply");
if (syncApplyBtn && syncApplyBtn.addEventListener) {
  syncApplyBtn.addEventListener("click", async () => {
    if (!latestSyncPlan?.planId) return;
    try {
      await postJson("/api/sync/apply", { planId: latestSyncPlan.planId, selectedIds: selectedSyncIds("recv") });
      latestSyncPlan = await postJson("/api/sync/check", {});
      await refreshReadiness();
    } catch (error) {
      setText("#sync-status-meta", `应用失败: ${error.message}`);
    }
  });
}

const syncPauseBtn = document.querySelector("#btn-sync-pause");
if (syncPauseBtn && syncPauseBtn.addEventListener) {
  syncPauseBtn.addEventListener("click", async () => {
    try {
      await postJson(syncStatus?.syncPaused ? "/api/sync/resume" : "/api/sync/pause", {});
      await refreshReadiness();
    } catch (error) {
      setText("#sync-status-meta", `切换暂停状态失败: ${error.message}`);
    }
  });
}

const syncRpHost = document.querySelector("#sync-restore-points");
if (syncRpHost && syncRpHost.addEventListener) {
  syncRpHost.addEventListener("click", async (event) => {
    const button = event.target?.closest?.("[data-rollback-rp]");
    if (!button) return;
    try {
      await postJson("/api/sync/rollback", { restorePointId: button.dataset.rollbackRp });
      await refreshReadiness();
    } catch (error) {
      setText("#sync-status-meta", `整批还原失败: ${error.message}`);
    }
  });
}

setView("overview");
renderAll();
refreshReadiness();
window.setInterval(refreshReadiness, 10000);
