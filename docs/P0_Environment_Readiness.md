# P0: Environment Readiness Check

> 目标：让 Agent-Deck 桌面 GUI 能真实检测当前电脑是否具备恢复 AI Agent 工作台的基础条件。

> 目标平台：Windows + macOS

---

## 1. 背景

新机还原的第一步不是复制配置，而是确认这台机器能否承载恢复动作。P0 必须同时覆盖 Windows 和 macOS：

- Git 是否可用，用于拉取 Agent-Deck 同步仓库。
- Node.js / npm 是否可用，用于运行大量 MCP server、安装 Claude/Codex 生态工具。
- Python / pip / uv / pipx 是否可用，用于 Python MCP 和辅助脚本。
- Claude Code / Claude CLI 是否可用。
- Codex Desktop / Codex CLI 是否可用。
- 用户目录和关键配置目录是否可读。

这一步必须是只读检测，不能修改系统。它是后续账号登录、技能恢复、MCP 恢复、会话续接的前置条件。

---

## 2. 开源参考

### EchoBird

EchoBird 的价值在于“一键安装与修复 AI Agent 工具链”。Agent-Deck 不把 EchoBird 作为运行时依赖，但参考它的实现方向：

- 工具是否安装的检测。
- 安装/修复动作的状态表达。
- 跨平台运行时检查。
- 安装失败后的可恢复路径。

Agent-Deck P0 先做只读检测，后续再扩展安装/修复按钮。

### CC-Switch

CC-Switch 的价值在于“桌面端统一管理 Claude Code / Codex / Gemini CLI / OpenCode 等工具”，并包含 MCP、Skills、Sessions、Prompts 等管理模块。

Agent-Deck P0 参考其桌面端信息组织方式：

- 把工具能力分成可检测资源。
- 在 GUI 中展示状态，而不是要求用户读终端输出。
- 后续把 Skills、Sessions、MCP 纳入统一恢复计划。

---

## 3. P0 范围

### 必做

- 提供本地只读 API：`GET /api/readiness`
- GUI 点击“重新检测”时调用 API。
- Environment 页用真实检测结果替换 mock 数据。
- Health 页同步展示环境检测摘要。
- 返回结构化 JSON，包含 status、version、path、evidence、error、suggestion。

### 不做

- 不自动安装任何工具。
- 不写入配置文件。
- 不读取 auth token 内容。
- 不判断账号权限。
- 不扫描完整 session 内容。

---

## 4. 检测项

### 命令检测

| ID | 命令候选 | 说明 |
|:---|:---|:---|
| `git` | `git --version` | Git 仓库同步前置条件 |
| `node` | `node --version` | MCP 和工具链运行时 |
| `npm` | `npm --version` | Node 包安装能力 |
| `python` | `python --version`, `py --version`, `python3 --version` | Python 运行时 |
| `uv` | `uv --version` | Python 工具链，可选 |
| `pipx` | `pipx --version` | Python CLI 工具安装，可选 |
| `claude` | `claude --version` | Claude Code / Claude CLI |
| `codex` | `codex --version` | Codex CLI |

### 路径检测

| ID | 路径 | 说明 |
|:---|:---|:---|
| `codex_home` | Windows: `%USERPROFILE%\.codex` / macOS: `~/.codex` | Codex 本地状态目录 |
| `claude_home` | Windows: `%USERPROFILE%\.claude` / macOS: `~/.claude` | Claude 本地状态目录 |
| `codex_desktop` | Windows: `%LOCALAPPDATA%\OpenAI\Codex` / macOS: `~/Library/Application Support/OpenAI/Codex` | Codex Desktop 常见安装/数据目录 |

---

## 5. 状态模型

每个检测项返回：

```json
{
  "id": "git",
  "label": "Git",
  "kind": "command",
  "required": true,
  "status": "ok",
  "version": "git version 2.45.1.windows.1",
  "path": "C:\\Program Files\\Git\\cmd\\git.exe",
  "evidence": "git --version",
  "error": null,
  "suggestion": null
}
```

状态枚举：

- `ok`：已就绪。
- `missing`：未检测到。
- `warning`：检测到但存在问题。
- `unknown`：检测失败，原因不明确。

汇总字段：

```json
{
  "summary": {
    "total": 12,
    "ok": 8,
    "missing": 3,
    "warning": 1,
    "requiredMissing": 1
  }
}
```

---

## 6. API 设计

`GET /api/readiness`

响应：

```json
{
  "generatedAt": "2026-06-26T02:30:00.000Z",
  "platform": {
    "os": "win32",
    "arch": "x64",
    "homeDir": "C:\\Users\\name"
  },
  "summary": {
    "total": 12,
    "ok": 8,
    "missing": 3,
    "warning": 1,
    "requiredMissing": 1
  },
  "checks": []
}
```

---

## 7. GUI 设计

Environment 页：

- 顶部显示“重新检测”按钮。
- 左侧主列表展示每个检测项。
- 每项显示状态、版本、路径、建议。
- 缺失项显示“查看建议”，不是立即安装。

Health 页：

- 环境卡片显示 `ok / total`。
- 若 requiredMissing > 0，状态为 warning 或 danger。

Overview 页：

- 环境摘要不再使用 mock 数据。
- 根据 API 结果显示缺失数量。

---

## 8. 任务拆分

### Task 1：本地检测核心

- 实现命令执行封装。
- 实现 Windows 下 `where` 路径查找。
- 实现命令候选 fallback。
- 实现路径存在性检测。

### Task 2：API

- 在 Node 静态 server 中新增 `/api/readiness`。
- 返回 JSON。
- 保持只读。

### Task 3：GUI 接入

- `app.js` 启动时调用 readiness API。
- “重新检测”按钮再次调用。
- Environment 页渲染真实结果。
- Health 页渲染真实摘要。
- API 失败时展示 unknown 状态。

### Task 4：验证

- 运行 `node --check app/server.mjs`。
- 运行 `node --check app/app.js`。
- 启动本地服务。
- 请求 `/api/readiness`。
- 在当前机器验证 Codex / Claude / Node / Git 等检测结果。

---

## 9. 后续扩展

- 检测 Claude / Codex 登录状态。
- 检测 MCP server command 是否可执行。
- 生成安装/修复动作。
- 将 readiness 结果纳入 restore plan 阻塞项。
