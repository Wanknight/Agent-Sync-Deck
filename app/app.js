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

setView("overview");
renderAll();
refreshReadiness();
window.setInterval(refreshReadiness, 10000);
