const views = {
  overview: {
    title: "鏂版満杩樺師鎬昏",
    subtitle: "浠庣┖鐧界數鑴戞仮澶嶅埌鍙户缁伐浣滅殑 AI Agent 宸ヤ綔鍙般€?,
  },
  environment: {
    title: "鐜灏辩华",
    subtitle: "妫€娴嬪苟淇 Claude Code銆丆odex銆丟it銆丯ode銆丳ython 绛夊熀纭€渚濊禆銆?,
  },
  accounts: {
    title: "璐﹀彿鐧诲綍",
    subtitle: "涓嶈縼绉?token锛屽彧寮曞瀹樻柟鐧诲綍骞堕噸鏂版娴嬨€?,
  },
  deck: {
    title: "鐢叉澘璧勬簮",
    subtitle: "鏌ョ湅鍚屾浠撳簱閲岀殑鎶€鑳姐€佹彃浠躲€丮CP銆佽鍒欍€佽蹇嗗拰缁帴鏉愭枡銆?,
  },
  restore: {
    title: "鎭㈠璁″垝",
    subtitle: "鎵ц鍓嶇‘璁ゆ墍鏈夊啓鍏ャ€佽鐩栥€佽烦杩囧拰寰呮巿鏉冨姩浣溿€?,
  },
  continuity: {
    title: "宸ヤ綔缁帴",
    subtitle: "浣跨敤 handoff銆乧heckpoint 鍜?plan 寤剁画鏈畬鎴愬伐浣溿€?,
  },
  health: {
    title: "鍋ュ悍妫€鏌?,
    subtitle: "纭鎭㈠鍚庣殑鎴愬姛銆佽鍛娿€佸け璐ュ拰寰呬汉宸ヤ簨椤广€?,
  },
};

let readiness = null;
let refreshTimer = null;

const accounts = [
  { name: "Claude Code", detail: "闇€瑕佸畼鏂圭櫥褰曞悗缁х画鎭㈠ hooks 涓庨」鐩細璇?, state: "warning", action: "鎵撳紑鐧诲綍" },
  { name: "Codex Desktop", detail: "宸茬櫥褰曪紝workspace 宸叉巿鏉?, state: "ok", action: "閲嶆柊妫€娴? },
  { name: "Codex CLI", detail: "绛夊緟鍩虹宸ュ叿瀹夎瀹屾垚", state: "missing", action: "绋嶅悗澶勭悊" },
];

const resources = [
  { name: "storage-analyzer", type: "Skill", target: "Codex", state: "added" },
  { name: "khazix-writer", type: "Skill", target: "Codex", state: "added" },
  { name: "agent-memory", type: "MCP", target: "Claude + Codex", state: "manual env" },
  { name: "codegraph", type: "MCP", target: "Claude", state: "needs index" },
  { name: "AGENTS.md", type: "Rule", target: "Codex", state: "changed" },
  { name: "CLAUDE.md", type: "Rule", target: "Claude", state: "conflict" },
  { name: "new-machine-restore", type: "Handoff", target: "Project", state: "ready" },
];

const restoreItems = [
  { title: "澶嶅埗 5 涓?Codex Skills", detail: "鍐欏叆 ~/.codex/skills锛屾墽琛屽墠鍒涘缓澶囦唤", state: "added" },
  { title: "瀹夎 2 涓?Claude 鎻掍欢", detail: "浠庣敳鏉夸粨搴撳鍒讹紝淇濈暀鐗堟湰淇℃伅", state: "added" },
  { title: "鍚堝苟 AGENTS.md", detail: "鐩爣鏂囦欢宸叉湁鍐呭锛岄渶瑕佷汉宸ョ‘璁?, state: "conflict" },
  { title: "鎭㈠ agent-memory MCP", detail: "閰嶇疆鍙仮澶嶏紝env 鍜屾湰鍦扮姸鎬侀渶鐢ㄦ埛纭", state: "manual" },
  { title: "鎭㈠ handoff 浜х墿", detail: "鍐欏叆椤圭洰 .agent-deck/handoffs", state: "ready" },
];

const handoffs = [
  {
    title: "Agent-Deck 鏂版満杩樺師 GUI",
    detail: "鏉ユ簮 desktop-win锛屾渶鍚庢洿鏂?2026-06-26 01:58",
    next: "缁х画缁嗗寲 Restore Plan 涓?Health 椤甸潰",
  },
  {
    title: "Memory MCP 杈圭晫璁ㄨ",
    detail: "鏉ユ簮 laptop锛屾渶鍚庢洿鏂?2026-06-25 23:40",
    next: "鍐冲畾 agent native memory 涓?MCP memory 鐨勫悓姝ヨ竟鐣?,
  },
];

let health = [
  { title: "鐜", count: "3/5", state: "warning" },
  { title: "璐﹀彿", count: "1/3", state: "warning" },
  { title: "璧勬簮", count: "0/12", state: "missing" },
  { title: "璁板繂", count: "0/3", state: "missing" },
];

function statusClass(state) {
  if (["ok", "ready", "added"].includes(state)) return "ok";
  if (["warning", "unknown", "manual", "manual env", "changed", "needs index"].includes(state)) return "warning";
  return "danger";
}

function dotClass(status) {
  if (status === "ok") return "ok";
  if (status === "missing") return "missing";
  return "warning";
}

function formatCheckDetail(check) {
  if (check.status === "ok") {
    return [check.version, check.path].filter(Boolean).join(" 鈥?") || "detected";
  }
  return [check.error, check.suggestion].filter(Boolean).join(" / ");
}

function actionForCheck(check) {
  if (check.status === "ok") return "宸插氨缁?;
  if (check.kind === "path") return "鏌ョ湅寤鸿";
  if (check.required) return "淇";
  return "鍙€?;
}

function renderTools() {
  const host = document.querySelector("#tool-list");
  if (!readiness) {
    host.innerHTML = `
      <div class="tool-card">
        <div>
          <strong>姝ｅ湪妫€娴?/strong>
          <span>璇诲彇鏈満宸ュ叿閾剧姸鎬?/span>
        </div>
        <span class="status warning">loading</span>
      </div>
    `;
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
            <span class="status ${statusClass(check.status)}">${check.status}</span>
            <button class="small-button ${check.status !== "ok" ? "primary" : ""}">${actionForCheck(check)}</button>
          </div>
        </div>
      `,
    )
    .join("");

  renderEnvironmentSummary();
  renderInstallQueue();
}

function renderPlatformPill() {
  const pill = document.querySelector("#platform-pill");
  if (!readiness) {
    pill.textContent = "Detecting current system";
    return;
  }
  pill.textContent = `${readiness.platform.os} / ${readiness.platform.arch}`;
}

function formatAccountSummary() {
  if (!readiness?.accounts?.length) return "绛夊緟妫€娴嬬粨鏋?;
  return readiness.accounts
    .map((account) => `${account.label}: ${account.status}`)
    .join(" / ");
}

function renderAccounts() {
  const host = document.querySelector("#account-list");
  const strip = document.querySelector("#accounts-status-strip");
  const overviewStatus = document.querySelector("#overview-accounts-status");
  const overviewLine = document.querySelector("#overview-accounts-line");
  if (!readiness) {
    strip.innerHTML = "";
    overviewStatus.className = "status warning";
    overviewStatus.textContent = "寰呯櫥褰?;
    overviewLine.textContent = "绛夊緟妫€娴嬬粨鏋?;
  } else {
    const accountSummary = readiness.accounts.reduce(
      (acc, account) => {
        acc.total += 1;
        acc[account.status] = (acc[account.status] || 0) + 1;
        return acc;
      },
      { total: 0, ok: 0, missing: 0, warning: 0, unknown: 0 },
    );
    const accountState = accountSummary.missing > 0 ? "warning" : "ok";
    overviewStatus.className = `status ${accountState}`;
    overviewStatus.textContent = accountSummary.missing > 0 ? `${accountSummary.missing} 寰呯櫥褰昤 : "宸插氨缁?;
    overviewLine.textContent = formatAccountSummary();
    strip.innerHTML = readiness.accounts
      .map(
        (account) => `
          <div class="status-chip">
            <strong>${account.label}</strong>
            <span>${account.status}${account.path ? ` 鈥?${account.path}` : ""}</span>
          </div>
        `,
      )
      .join("");
  }
  host.innerHTML = accounts
    .map(
      (account) => `
        <div class="account-card">
          <div>
            <strong>${account.name}</strong>
            <span>${account.detail}</span>
          </div>
          <div class="card-actions">
            <span class="status ${statusClass(account.state)}">${account.state}</span>
            <button class="small-button">${account.action}</button>
          </div>
        </div>
      `,
    )
    .join("");
}

function renderResources() {
  const host = document.querySelector("#resource-table");
  host.innerHTML = resources
    .map(
      (item) => `
        <div class="resource-row">
          <strong>${item.name}</strong>
          <span>${item.type}</span>
          <span>${item.target}</span>
          <span class="status ${statusClass(item.state)}">${item.state}</span>
        </div>
      `,
    )
    .join("");
}

function renderRestorePlan() {
  const host = document.querySelector("#restore-list");
  host.innerHTML = restoreItems
    .map(
      (item) => `
        <div class="restore-row">
          <div>
            <strong>${item.title}</strong>
            <span>${item.detail}</span>
          </div>
          <div class="card-actions">
            <span class="status ${statusClass(item.state)}">${item.state}</span>
            <button class="small-button">璇︽儏</button>
          </div>
        </div>
      `,
    )
    .join("");
}

function renderHandoffs() {
  const host = document.querySelector("#handoff-list");
  host.innerHTML = handoffs
    .map(
      (item) => `
        <div class="handoff-card">
          <strong>${item.title}</strong>
          <span>${item.detail}</span>
          <span class="muted">涓嬩竴姝ワ細${item.next}</span>
        </div>
      `,
    )
    .join("");
}

function renderHealth() {
  const host = document.querySelector("#health-grid");
  const strip = document.querySelector("#health-status-strip");
  host.innerHTML = health
    .map(
      (item) => `
        <div class="health-card">
          <strong>${item.title}</strong>
          <span>${item.count}</span>
          <span class="status ${statusClass(item.state)}">${item.state}</span>
        </div>
      `,
    )
    .join("");

  if (readiness) {
    strip.innerHTML = [
      {
        label: "绯荤粺",
        value: `${readiness.platform.os} / ${readiness.platform.arch}`,
      },
      {
        label: "蹇呴渶椤圭己澶?,
        value: String(readiness.summary.requiredMissing),
      },
      {
        label: "妫€娴嬫椂闂?,
        value: new Date(readiness.generatedAt).toLocaleString(),
      },
    ]
      .map(
        (item) => `
          <div class="status-chip">
            <strong>${item.label}</strong>
            <span>${item.value}</span>
          </div>
        `,
      )
      .join("");
  } else {
    strip.innerHTML = "";
  }
}

function renderEnvironmentSummary() {
  if (!readiness) return;
  const status = document.querySelector("#overview-environment-status");
  const line = document.querySelector("#overview-environment-line");
  const readinessMeta = document.querySelector("#readiness-meta");
  const accountsMeta = document.querySelector("#accounts-meta");
  const healthMeta = document.querySelector("#health-meta");
  const envStrip = document.querySelector("#environment-status-strip");
  const requiredMissing = readiness.summary.requiredMissing;
  const missing = readiness.summary.missing;
  const warning = readiness.summary.warning + readiness.summary.unknown;
  const state = requiredMissing > 0 ? "danger" : warning > 0 || missing > 0 ? "warning" : "ok";
  status.className = `status ${state}`;
  status.textContent = requiredMissing > 0 ? `${requiredMissing} 闃诲` : warning > 0 || missing > 0 ? `${warning + missing} 闇€澶勭悊` : "宸插氨缁?;
  line.innerHTML = `${readiness.summary.ok}/${readiness.summary.total} 宸插氨缁紝${requiredMissing} 涓繀闇€椤圭己澶盽;
  readinessMeta.textContent = `${readiness.platform.os} / ${readiness.platform.arch} / ${readiness.generatedAt}`;
  accountsMeta.textContent = `鐧诲綍鐘舵€佸熀浜庢湰鍦板彧璇绘娴嬶紝褰撳墠 ${readyAccountCount()}/3 鍙敤`;
  healthMeta.textContent = `鐜妫€娴嬬粨鏋滃凡鏇存柊锛屽繀闇€缂哄け ${requiredMissing} 椤筦;
  envStrip.innerHTML = [
    {
      label: "Supported targets",
      value: readiness.platform.supportedTargets.join(" / "),
    },
    {
      label: "Current machine",
      value: `${readiness.platform.os} / ${readiness.platform.arch}`,
    },
    {
      label: "Checks run",
      value: String(readiness.summary.total || 0),
    },
  ]
    .map(
      (item) => `
        <div class="status-chip">
          <strong>${item.label}</strong>
          <span>${item.value}</span>
        </div>
      `,
    )
    .join("");

  health = [
    {
      title: "鐜",
      count: `${readiness.summary.ok}/${readiness.summary.total}`,
      state,
    },
    { title: "璐﹀彿", count: "寰呮帴鍏?, state: "warning" },
    { title: "璧勬簮", count: "0/12", state: "missing" },
    { title: "璁板繂", count: "0/3", state: "missing" },
  ];
  renderHealth();
  renderPlatformPill();
  document.querySelector("#overview-environment-line").textContent = readiness.checks
    .filter((check) => check.kind === "command" || check.kind === "path")
    .slice(0, 4)
    .map((check) => `${check.label}: ${check.status}`)
    .join(" / ");
}

function readyAccountCount() {
  return accounts.filter((account) => account.state === "ok").length;
}

function renderInstallQueue() {
  const queue = document.querySelector("#install-queue");
  const status = document.querySelector("#install-queue-status");
  const pending = readiness.checks.filter((check) => check.status !== "ok");
  status.className = `status ${pending.length ? "warning" : "ok"}`;
  status.textContent = pending.length ? `${pending.length} pending` : "empty";

  queue.innerHTML = pending.length
    ? pending
        .map(
          (check) => `
            <div class="queue-item">
              <strong>${check.label}</strong>
              <span>${check.suggestion || check.error || "闇€瑕佷汉宸ュ鐞?}</span>
            </div>
          `,
        )
        .join("")
    : `
      <div class="queue-item">
        <strong>鏃犻樆濉為」</strong>
        <span>鍩虹鐜宸叉弧瓒?P0 readiness 瑕佹眰</span>
      </div>
    `;
}

async function refreshReadiness() {
  const buttons = document.querySelectorAll("[data-refresh-readiness]");
  buttons.forEach((button) => {
    button.disabled = true;
    button.dataset.originalText ||= button.textContent;
    button.textContent = button.classList.contains("icon-button") ? "鈥? : "妫€娴嬩腑";
  });

  try {
    const response = await fetch("/api/readiness", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    readiness = await response.json();
  } catch (error) {
    readiness = {
      summary: { total: 1, ok: 0, missing: 0, warning: 0, unknown: 1, requiredMissing: 1 },
      checks: [
        {
          id: "readiness_api",
          label: "Readiness API",
          kind: "api",
          required: true,
          status: "unknown",
          version: null,
          path: null,
          evidence: "/api/readiness",
          error: error.message,
          suggestion: "纭鏈湴 Agent-Deck server 姝ｅ湪杩愯",
        },
      ],
    };
  } finally {
    renderTools();
    renderAccounts();
    renderResources();
    renderRestorePlan();
    renderHandoffs();
    renderPlatformPill();
    buttons.forEach((button) => {
      button.disabled = false;
      button.textContent = button.dataset.originalText || "閲嶆柊妫€娴?;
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
  document.querySelector("#view-title").textContent = views[viewName].title;
  document.querySelector("#view-subtitle").textContent = views[viewName].subtitle;
}

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => setView(button.dataset.view));
});

document.querySelectorAll("[data-target-view]").forEach((button) => {
  button.addEventListener("click", () => setView(button.dataset.targetView));
});

renderTools();
renderAccounts();
renderResources();
renderRestorePlan();
renderHandoffs();
renderHealth();
refreshReadiness();
refreshTimer = window.setInterval(refreshReadiness, 10000);
