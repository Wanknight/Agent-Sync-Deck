# Agent-Deck 竞品深度调研报告

## Context

本报告基于 `AI_Development_Environment_Sync_and_Deployment_Memorandum.md` 中定义的 Agent-Deck 项目愿景，对市面上已有/相关的工具进行深度调研，重点分析四款指定工具（CC-Switch、EchoBird、Cockpit Tools、Cockpit(alexjbarnes)），以及调研过程中发现的其余 10+ 款相关工具，最终给出自研建议。

**核心评估维度（来自备忘录的 8 项需求）：**
1. 跨设备同步 AI Agent 配置（settings.json 等）
2. 全局动态历史/记忆同步（projects/、history.jsonl）
3. 一键环境初始化（Node.js、Python、Claude Code/Codex CLI 安装）
4. 云端备份与加密（WebDAV、GitHub Gist、S3 等多协议，AES-256 加密）
5. 可视化仪表盘管理全局/项目级 Skills 和 Prompts
6. 项目级技能 Git 跟随管理
7. 多端状态合并策略（冲突解决）
8. 无账号、无后端、本地优先的隐私架构

---

## 一、重点工具深度分析

### 1. CC-Switch ⭐14.5K+

| 维度 | 详情 |
|------|------|
| **仓库** | github.com/farion1231/cc-switch |
| **定位** | 跨平台桌面应用，统一管理 Claude Code/Codex/Gemini CLI/OpenCode/OpenClaw/Hermes 共 7 款工具 |
| **技术栈** | Tauri 2.8 + Rust (61.5%) + React 18 + TypeScript + Vite + TailwindCSS + SQLite |
| **许可证** | MIT 开源 |
| **官网** | cc-switch.app |

#### 功能对照表

| Agent-Deck 需求 | CC-Switch 满足度 | 说明 |
|:---|:---:|:---|
| ① 跨设备配置同步 | ✅ **满足** | 支持 WebDAV 直接同步 + 自定义配置目录指向 Dropbox/OneDrive/iCloud/NAS |
| ② 历史/记忆同步 | ❌ **不支持** | Session Manager 仅本地浏览/搜索，明确不跨设备同步 |
| ③ 一键环境初始化 | ❌ **不支持** | 仅有 `env check` / `env tools` 检查命令，不负责安装运行时或 CLI 工具 |
| ④ 云端备份与加密 | ⚠️ **部分满足** | 自动备份保留 10 个版本，支持 WebDAV/云盘同步，但**无内置加密**，依赖外部云盘加密 |
| ⑤ 可视化仪表盘 | ✅ **满足** | 完善的 GUI：Provider/MCP/Skills/Prompts 管理面板，用量/成本追踪仪表盘，系统托盘切换 |
| ⑥ 项目级技能 Git 跟随 | ❌ **不支持** | Skills 管理基于全局安装（符号链接/文件复制），不涉及项目级 `.claude/skills/` Git 管理 |
| ⑦ 多端冲突合并策略 | ❌ **不支持** | 依赖 WebDAV 底层文件覆盖，无行级时间戳合并逻辑 |
| ⑧ 无账号/本地优先 | ⚠️ **部分满足** | 本地 SQLite 优先，但同步依赖 WebDAV 服务器或第三方云盘账号 |

**综合评价：** CC-Switch 是目前生态中最成熟的 Claude Code 配置管理工具，对需求 ①⑤ 覆盖优秀。但其核心定位是「Provider 切换 + 配置统一管理」，**不涉及环境初始化、历史同步、项目级技能管理**三个 Agent-Deck 核心差异化方向。

---

### 2. EchoBird ⭐1.7K+

| 维度 | 详情 |
|------|------|
| **仓库** | github.com/edison7009/EchoBird |
| **定位** | AI Agent 一键安装 + 本地 LLM 运行 + AI 项目管理桌面平台 |
| **技术栈** | Tauri + Rust (100%) |
| **许可证** | BUSL-1.1（v5.0.0+，4年后转 GPL-2.0+），v4.x 为 AGPL-3.0+ |
| **官网** | echobird.ai |

#### 功能对照表

| Agent-Deck 需求 | EchoBird 满足度 | 说明 |
|:---|:---:|:---|
| ① 跨设备配置同步 | ❌ **不支持** | 完全不涉及跨设备同步 |
| ② 历史/记忆同步 | ❌ **不支持** | 无此功能 |
| ③ 一键环境初始化 | ✅ **核心功能** | 一键安装 Claude Code/Codex/OpenClaw/Aider/Hermes 等，内置 vLLM/SGLang/llama.cpp 运行时 |
| ④ 云端备份与加密 | ❌ **不支持** | 无云同步/备份/加密功能 |
| ⑤ 可视化仪表盘 | ✅ **满足** | 4 场景统一界面（App Manager + Model Nexus + Install & Repair + AI Projects） |
| ⑥ 项目级技能 Git 跟随 | ❌ **不支持** | "My AI Projects" 可管理自有应用但不涉及项目级技能管理 |
| ⑦ 多端冲突合并策略 | ❌ **不支持** | 无同步功能故无冲突问题 |
| ⑧ 无账号/本地优先 | ✅ **满足** | 纯本地桌面应用 |

**综合评价：** EchoBird 的强项恰恰是 CC-Switch 的弱项——**一键环境初始化**。它的 Model Nexus（配置一次，4 个场景共享）设计理念与 Agent-Deck 的「快速装机」需求高度吻合。但它完全不涉及跨设备同步，两个工具恰好互补。

---

### 3. Cockpit Tools（jlcodes99）⭐11K+

| 维度 | 详情 |
|------|------|
| **仓库** | github.com/jlcodes99/cockpit-tools |
| **定位** | 通用 AI IDE 多账号管理桌面工具——12 大平台的统一账号切换、配额监控、多开实例管理 |
| **技术栈** | Tauri + Rust (40.7%) + Go (29.1%) + TypeScript (25.1%) |
| **许可证** | CC BY-NC-SA 4.0（非商用开源，商用需联系作者授权） |
| **最新版本** | v0.21.2（2026-04-13） |

#### 支持的平台（12 个）
Antigravity IDE / Codex / GitHub Copilot / Windsurf / Kiro / Cursor / Gemini CLI / CodeBuddy / CodeBuddy CN / Qoder / Trae / Zed

#### 功能对照表

| Agent-Deck 需求 | Cockpit Tools 满足度 | 说明 |
|:---|:---:|:---|
| ① 跨设备配置同步 | ❌ **不支持** | 数据纯本地存储（`~/.antigravity_cockpit`、应用数据目录），无跨设备同步机制 |
| ② 历史/记忆同步 | ❌ **不支持** | 无对话历史管理功能 |
| ③ 一键环境初始化 | ❌ **不支持** | 管理的是已安装 IDE 的账号凭证，不负责安装运行时或 CLI 工具 |
| ④ 云端备份与加密 | ⚠️ **部分满足** | v0.21.2 新增本地备份管理器：每日自动备份，可配置保留天数，支持账号/配置分别导出导入。但**无云端存储、无加密** |
| ⑤ 可视化仪表盘 | ✅ **满足** | 12 平台统一仪表盘：实时状态、配额进度条、一键刷新/唤醒、批量管理标签筛选 |
| ⑥ 项目级技能 Git 跟随 | ❌ **不支持** | 完全不涉及项目级 AI 技能管理 |
| ⑦ 多端冲突合并策略 | ❌ **不支持** | 无同步功能故无冲突问题 |
| ⑧ 无账号/本地优先 | ✅ **满足** | 作者明确声明"不需要单独注册平台账号，也不依赖项目自建云端来存你的账号列表" |

**核心功能亮点：**
- **多账号切换**：一键切换不同平台的 AI IDE 账号，无需手动登出登入
- **多开实例并行**：同一平台支持多实例并行运行，每个实例绑定独立账号
- **配额监控**：实时查看各模型剩余配额、重置倒计时，自动识别订阅类型（Free/Pro/Business/Enterprise）
- **唤醒任务**：定时触发 AI 模型配额重置周期
- **设备指纹管理**：生成/管理/绑定设备指纹降低风控
- **WebSocket API**（`127.0.0.1:19528`）：支持插件联动
- **18 种语言**：含简体中文

**综合评价：** Cockpit Tools 的定位是**AI IDE 账号的"多开管理器"**——解决的是"如何在多个 AI 编程工具的多个账号之间无缝切换+配额监控"的问题。与 Agent-Deck 的需求交集很小：它既不涉及跨设备同步，也不涉及环境初始化或技能管理。但其**本地优先、无账号、Tauri 桌面应用**的架构理念与 Agent-Deck 完全一致，是值得参考的同类桌面应用范本。

---

### 4. Cockpit（alexjbarnes）⭐13

| 维度 | 详情 |
|------|------|
| **仓库** | github.com/alexjbarnes/cockpit |
| **定位** | Claude Code 的 Web UI——将终端 Claude Code 搬进浏览器，支持手机/平板访问 |
| **技术栈** | Next.js 16 + React 19 + TypeScript (97.9%) + TailwindCSS |
| **许可证** | Apache 2.0 |
| **安装** | `npx @alexjbarnes/cockpit` |

#### 功能对照表

| Agent-Deck 需求 | Cockpit 满足度 | 说明 |
|:---|:---:|:---|
| ① 跨设备配置同步 | ❌ **不支持** | 服务器端运行，不涉及客户端配置同步 |
| ② 历史/记忆同步 | ⚠️ **间接支持** | 会话历史在服务端持续运行（关浏览器不中断），但非同步——是"远程访问同一实例" |
| ③ 一键环境初始化 | ❌ **不支持** | 依赖已安装的 Claude Code CLI（`@anthropic-ai/claude-code`）和 Node.js >=20 |
| ④ 云端备份与加密 | ❌ **不支持** | 无内置备份/加密，配置通过 `COCKPIT_CONFIG_DIR` 环境变量指定目录 |
| ⑤ 可视化仪表盘 | ⚠️ **部分满足** | 提供多会话管理标签页、会话状态指示灯、搜索、PR 评审分屏——但不是传统仪表盘概念 |
| ⑥ 项目级技能 Git 跟随 | ❌ **不支持** | 无此功能 |
| ⑦ 多端冲突合并策略 | ❌ **不支持** | 单服务端架构，无多端写入场景 |
| ⑧ 无账号/本地优先 | ⚠️ **部分满足** | 可在本地运行，但本质是 Web 服务架构（绑定 `0.0.0.0:3001`），远程访问需 Tailscale 保护 |

**核心功能亮点：**
- **多会话并行**：同时启动多个 Claude Code 会话，服务端持续运行
- **移动端访问**：可从手机/平板的浏览器使用 Claude Code
- **定时任务**：cron 驱动的无人值守 Claude Code 运行，支持 Telegram/ntfy.sh 推送
- **PR 评审**：通过 `gh` CLI 获取 PR diff，分屏代码审查
- **Web UI 配置管理**：在浏览器中管理 agents、skills、hooks、MCP 服务器、CLAUDE.md

**综合评价：** Cockpit 解决了一个完全不同的问题——"如何从任何设备通过浏览器访问 Claude Code"。方案思路是**远程访问而非同步**。它不需要跨设备同步配置，因为 Claude Code 始终在服务端运行。对于 Agent-Deck 来说，这个方向虽然不同但值得关注：**部分用户可能更偏好远程访问而非数据同步**，两种需求可以共存。

---

## 二、生态中其他相关工具快速扫描

| 工具 | 同步方式 | 覆盖工具 | 加密 | 历史同步 | 环境安装 | 可视化 |
|------|---------|---------|:---:|:---:|:---:|:---:|
| **aitool-sync** | GitHub Gist | Claude/Hermes/OpenClaw | ✅ AES-256-GCM | ❌ | ❌ | ❌ CLI |
| **cc-config-sync** | Git 仓库 | Claude Code | ❌ | ❌ | ❌ | ❌ CLI |
| **claude-roam** | GitHub 仓库 | Claude Code | ✅ age | ✅ 会话 | ❌ | ❌ CLI |
| **clisync** | GitHub Gist | 6 工具 | ✅ AES-256-GCM | ❌ | ❌ | ❌ CLI |
| **ai-config-cli** | YAML 声明式 Git | 5 工具 | ❌ | ❌ | ❌ | ❌ CLI |
| **ai-coding-sync** | WebDAV (NAS/坚果云) | Claude/Cursor/OpenCode | ❌ | ❌ | ❌ | ❌ CLI |
| **Codes CLI** | SSH 远程 | Claude Code | ❌ | ❌ | ❌ | ✅ TUI |
| **plumb** | YAML + brew | Cursor/Claude/Gemini(MCP) | ❌ | ❌ | ❌ | ❌ CLI |
| **Agent Settings Backup** | Git 仓库 | 12+ Agent 工具 | ❌ | ❌ | ❌ | ❌ CLI |
| **Claude Profiles** | GitHub Gist | Claude Code | ❌ | ❌ | ❌ | ❌ CLI |
| **mcpocket** | GitHub repo/Gist | 7 工具(含 agents/plugins) | ❌ | ❌ | ❌ | ❌ CLI |
| **@surething/cockpit** | Web 服务(多 Agent GUI) | Claude/Codex/DeepSeek/Kimi/Ollama | ❌ | ❌ | ❌ | ✅ Web |

**关键发现：** 生态中没有任何单一工具同时满足「同步 + 加密 + 历史 + 装机 + GUI」五项能力。现有工具高度碎片化，每个只解决 1-2 个点。

---

## 三、竞品矩阵总结

```
        配置同步      历史同步      环境装机      加密备份      可视化GUI
CC-Switch  ✅          ❌          ❌          ⚠️          ✅
EchoBird   ❌          ❌          ✅          ❌          ✅
CockpitTools❌         ❌          ❌          ⚠️(本地)     ✅
Cockpit(web)❌        ⚠️(远程)     ❌          ❌          ⚠️(Web)
aitool-sync✅          ❌          ❌          ✅          ❌
claude-roam⚠️          ✅          ❌          ✅          ❌
所有其他     ⚠️          ❌          ❌          ⚠️          ❌
Agent-Deck  ✅          ✅          ✅          ✅          ✅  ← 目标
```

**空白区域（市场机会）明确存在：**
- **环境初始化** — 仅 EchoBird 覆盖，但它不做同步
- **历史/记忆同步** — 仅 claude-roam 覆盖，但是纯 CLI 且不支持合并策略
- **一站式整合** — 无人将「装机 + 同步 + 加密 + 可视化」整合到单一产品
- **项目级技能 Git 管理** — 完全空白，无任何工具涉及
- **多协议加密同步** — 仅 aitool-sync/clisync 有加密，但只支持 Gist 单一协议

---

## 四、初步建议

### 建议自研 Agent-Deck，理由如下：

1. **市场空白明确**：现有工具「各自为战」，没有一款完成 Agent-Deck 的完整愿景
2. **技术可行性高**：Tauri 2 已被 CC-Switch 和 EchoBird 双重验证为最适合此类工具的框架
3. **差异化空间大**：
   - 历史/记忆跨设备同步（独家切入点）
   - 多协议加密备份（WebDAV + Gist + S3 + 阿里云盘）
   - 项目级 Skill 的 Git 原生跟随
   - 智能冲突合并策略
4. **社区验证需求存在**：CC-Switch 14.5K+ Star 证明这个领域的开发者需求旺盛
5. **可参考/复用生态**：CC-Switch 和 EchoBird 均为开源（MIT/BUSL），可学习其架构和模式

### 建议的 MVP 优先级

| 优先级 | 功能 | 原因 |
|:---:|------|------|
| P0 | 全局静态配置同步（settings.json） | 最基础、CC-Switch 已验证需求 |
| P0 | 可视化仪表盘（Provider/配置管理） | 差异化竞争力 |
| P1 | 多协议云端加密备份（WebDAV+Gist） | 核心安全卖点 |
| P1 | 历史/记忆增量同步 + 冲突合并 | 独家能力 |
| P2 | 一键环境初始化 | EchoBird 已验证、但开发成本高 |
| P2 | 项目级 Skill Git 跟随 | 完全空白市场 |
| P3 | Skill 共享市场 | 远期愿景 |

---

## 五、需求讨论技能/插件推荐

针对进一步讨论和明确 Agent-Deck 开发方向，推荐以下工具链：

### 推荐 Skill（来自 mattpocock/skills 仓库）

| Skill | 用途 | 在 Agent-Deck 讨论中的应用 |
|-------|------|---------------------------|
| **grill-with-docs** | 基于领域模型追问计划，建立 CONTEXT.md 和 ADR | **核心推荐** — 用于追问 Agent-Deck 的架构决策，生成领域术语表 |
| **grill-me** | 非代码场景的 relentless interview | 深入追问需求边界、用户场景、优先级 |
| **to-prd** | 将对话合成为 PRD | 将讨论结果转化为正式产品需求文档 |
| **to-issues** | 将 PRD 拆分为独立可执行的 Issue | 将 Agent-Deck 需求拆分为可开发的模块 |
| **diagnose** | 纪律化调试循环 | 在 MVP 开发阶段用于问题排查 |
| **tdd** | 红-绿-重构测试驱动开发 | Tauri 后端和前端组件开发 |
| **improve-codebase-architecture** | 寻找架构深化机会 | 持续治理 Agent-Deck 代码架构 |

### 推荐插件生态

| 资源 | 用途 |
|------|------|
| [ivan-magda/claude-code-plugin-template](https://github.com/ivan-magda/claude-code-plugin-template) | Agent-Deck 自身可参考的插件市场脚手架模板 |
| [ananddtyagi/cc-marketplace](https://github.com/ananddtyagi/cc-marketplace) | 社区插件市场，含 plugin-creator skill |
| [Claude Code 官方插件文档](https://code.claude.com/docs/en/plugin-marketplaces) | 理解 Claude Code 插件体系，为 Agent-Deck 的 Skill 管理找方向 |

---

## 六、下一步讨论议题

1. **Cockpit Tools 的参考价值** — 其"12 平台统一管理 + 本地备份"模式中，哪些设计可以融入 Agent-Deck？（如配额监控面板、多开实例管理）
2. **Cockpit (alexjbarnes) 的 Web 远程访问思路** — Agent-Deck 是否需要同时支持「数据同步」和「远程访问」两种跨设备使用模式？
3. **确定技术栈细节** — Tauri 2 前端框架选择（React vs Vue vs Svelte）、Rust 后端模块划分
4. **MVP 范围敲定** — 是否同意 P0→P1→P2→P3 的优先级排序？
5. **同步协议首发支持** — WebDAV 优先还是 GitHub Gist 优先？
6. **与竞品的共生策略** — CC-Switch（配置管理）+ EchoBird（装机）+ Cockpit Tools（账号管理）各自的强势领域是否应该互补共存而非直接竞争？

---

*调研日期：2026-06-10*
*数据来源：GitHub, npm, PyPI, Google, 中文技术社区*
