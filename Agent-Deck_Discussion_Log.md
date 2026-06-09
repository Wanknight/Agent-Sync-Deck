# Agent-Deck 需求讨论全记录

> 日期：2026-06-10（第一阶段结束）
> 状态：暂停，待跨端继续 — 漏洞 1 已修复，漏洞 2 结论已定（自动提取无问题），漏洞 3-5 待逐一讨论，Q8 待决策
> 参与方：用户 & Claude Code (grill-with-docs 对抗式讨论模式)
> 
> 关联文件：
> - [原始备忘录](./AI_Development_Environment_Sync_and_Deployment_Memorandum.md) — 项目愿景与初始需求
> - [竞品调研报告](./Agent-Deck_Competitive_Research.md) — 14 款工具的深度横向对比

---

## 讨论脉络总览

```
Phase 1: 竞品调研     → 搞清楚市场上有谁、缺什么
Phase 2: 需求边界     → Agent-Deck 到底做什么、不做什么
Phase 3: 对抗式追问   → 逐个挑战假设，找出方案漏洞
Phase 4: 架构收敛     → 五个核心决策逐一拍板
Phase 5: Session 深挖 → 最复杂的一块——如何跨设备延续工作上下文
Phase 6: 待决策       → Q8 及后续
```

---

# Phase 1：竞品调研 —— 你在进入一个怎样的市场

## 1.1 调研动机

用户持有一份 [Agent-Deck 项目备忘录](./AI_Development_Environment_Sync_and_Deployment_Memorandum.md)，定义了 8 项核心需求和终极架构（复合同步架构）。在进入开发之前，需要先搞清楚：**市面上是否已经有工具满足这些需求？**

用户指定重点分析三款工具：CC-Switch、Echobird、Cokopit。

## 1.2 调研方法

并行搜索 + GitHub 仓库深度阅读 + 官方文档爬取。过程中发现 "Cokopit" 实为 **Cockpit Tools** 的误记，同时发现了第四款同名但完全不同的工具 Cockpit (alexjbarnes)，以及生态中 10+ 款相关工具。

## 1.3 核心发现：四款重点工具的能力切片

```
CC-Switch (14.5K⭐)     →  Provider 切换 + WebDAV 同步 + 可视化仪表盘
                           空白：无历史同步、无装机、无加密、无项目级技能管理

EchoBird (1.7K⭐)       →  一键安装 AI 工具链 + 本地 LLM 运行时
                           空白：完全不涉及跨设备同步

Cockpit Tools (11K⭐)   →  12平台 AI IDE 多账号管理 + 配额监控 + 多开实例
                           空白：无跨设备同步、无装机、定位完全不同

Cockpit/alexjbarnes (13⭐) → Claude Code Web UI + 浏览器远程访问
                           空白：远程访问思路而非数据同步
```

## 1.4 生态全景：10+ 款 CLI 同步工具，高度碎片化

| 工具 | 做什么 | 做什么 |
|------|--------|--------|
| aitool-sync | Gist 同步配置 | ✅ AES-256 加密 |
| claude-roam | GitHub 同步 session | ✅ age 加密 + 路径映射 |
| clisync | Gist 同步 6 工具 | ✅ 自动脱敏 API key |
| ai-coding-sync | WebDAV 同步 | ✅ 分布式锁防冲突 |
| cc-setup | Git 仓库声明式还原 | ✅ install/backup/restore/diff 全套脚本 |
| … | … | … |

**关键结论：没有任何单一工具同时覆盖「同步 + 加密 + 历史 + 装机 + GUI」五项能力。市场空白明确存在。**

## 1.5 竞品矩阵

```
          配置同步  历史同步  环境装机  加密备份  可视化GUI
CC-Switch   ✅       ❌       ❌       ⚠️       ✅
EchoBird    ❌       ❌       ✅       ❌       ✅
CockpitTools❌       ❌       ❌       ⚠️       ✅
Cockpit(web)❌      ⚠️       ❌       ❌       ⚠️
所有 CLI 工具⚠️      ⚠️       ❌       ⚠️       ❌
Agent-Deck  ✅       ✅       ✅       ✅       ✅  ← 目标
```

**结论：建议自研 Agent-Deck，差异化空间明确。** 调研报告全文见 [Agent-Deck_Competitive_Research.md](./Agent-Deck_Competitive_Research.md)。

---

# Phase 2：需求边界 —— Agent-Deck 到底做什么？

## 2.1 开局提问：核心边界

> **Q1：Agent-Deck 到底是「同步工具」还是「装机工具」？**
> 
> 候选项：A) 核心是同步 B) 核心是装机 C) 两者同等重要

### 用户的回应（这是整个讨论的转折点）

> "当前在新环境安装 Claude Code 或者 Codex 工具本身很简单。麻烦的是安装完成之后的**插件安装、Skill 安装**——我每次都需要找云端仓库地址或技能名称发给 Agent 才能安装。这种跨设备的环境配置是最麻烦的。且我在其他环境安装了新的插件或技能之后，要同步到当前环境，要再跑一次安装逻辑，有坑的话还得再趟一次坑。"

**这个回答重新定义了 Agent-Deck 的核心价值：**

> Agent-Deck 不是在「装工具」，而是在「还原状态」。
>
> 问题不在装 Claude Code（npm install -g 谁不会？）
> 问题在于：装完之后 → 我上次配了哪些插件？哪个仓库？什么版本？
>            → 我装了哪些 Skills？GitHub 地址是什么？
>            → MCP 服务器怎么配的？环境变量是什么？
>            → 上次在另一台机器上踩过的坑，还要再踩一遍？

## 2.2 竞品关系的重新定位

> **用户追问：这个工具如果不提供 Provider 配置和路由功能，仅仅作为同步工具，是否可以吸引人来使用？**

### Claude 的回应（对抗式）

"能。理由不是「同步功能本身稀缺」，而是**你描述的痛点没有人解决**。

现有工具的同步只覆盖到 `settings.json` + 配置文件。**任何人都没有做的事是：「插件清单 + Skills 清单 + 配置 + 规则 → 一键还原」。** 

你的差异化不在于'又一个同步工具'，而在于 'AI Agent 环境的声明式完整还原'——这恰恰是 Homebrew Bundle 之于 macOS 的意义。没人会说 'Homebrew Bundle 只是个安装脚本'——它解决的是可复现的环境。"

## 2.3 用户明确了两个核心场景

> **场景 1（新机还原）：** 我在常用电脑上已经有完整的环境配置了，且已经通过插件、Skill 和系统级规则将 Agent 工具调整到合适状态。当我换到一个新环境时，如何快速恢复之前的可用状态。
>
> **场景 2（多机持续同步）：** 我同时在 2 台或多台电脑上工作。在一台电脑上对插件、技能和配置做了调整，希望另一台电脑能快速同步，不用反复重复安装和配置。

## 2.4 功能边界初步确定

| 做 | 不做 | 理由 |
|:---|:---|:---|
| 插件/Skills/MCP/规则的声明式还原 | Provider 切换 | CC-Switch 已覆盖 |
| 跨设备配置持续同步 | AI 工具安装器 | EchoBird 已覆盖 |
| Session 产物 + 记忆系统 | 多账号配额管理 | Cockpit Tools 已覆盖 |

---

# Phase 3：对抗式追问 —— 方案的漏洞在哪

> 用户明确要求："你要做一个对抗性分析，我的方案是否有问题和漏洞，并想办法完善我的想法和方案。"

## 3.1 挑战：Session 策略的逻辑漏洞

> 用户最初方案：已完成 session → 总结到文件/记忆。进行到一半的 → 直接同步 session。

### Claude 的质疑

**"谁来判定「完成」vs「进行到一半」？"**

Claude Code 不知道什么是"完成"。判定只能靠人——但人会忘。今天在 A 电脑上做完了一个 feature，心想"这个完事了"。下周在 B 电脑上需要回头看某个设计决策——你当初选了方案 X 而不是 Y 的理由在那天的 session 里。但因为判定为"已完成"，没有同步，你永远丢了那段上下文。

**真正的问题不是「完成 vs 进行中」的二分，而是「这个 session 的知识是否还有未兑现的价值」。这个判定极其困难。**

### 用户的回应（修正）

> "我希望可以做到对话同步，至少对话工作可以同步。我追求的是这两个场景：1.新环境快速恢复之前的可用状态 2.多台电脑间快速同步插件、技能和配置调整。**Session 和记忆是我的交互过程的核心**——要么在使用 session 时随时将进度落实到相关记录文件里，这个文件可以同步；要么创建外部记忆工具，然后将记忆工具内的内容同步。"

用户进一步明确：

> "如果是已经完成的 session 任务，理论上已经落实到项目或最终产物里了，没有必要做跨端会话同步。但是进行到一半、未落实到具体文件和产物的，可能需要直接同步 session。未完成或未落实到具体产物的，可以直接同步和还原会话。总结可以考虑记忆系统或结构化文件。"

## 3.2 挑战：直接同步 Session 文件是脆弱的

### Claude 的质疑

通过实时调研发现了一个关键事实：

> **Anthropic 从 v2.1.9 开始主动阻止跨机器 Session 复制。** 不是当前机器创建的 session 被拒绝加载。社区所有跨机器 session 方案都是 hack——依赖相同用户名和项目路径。

"依赖未文档化的内部格式做产品，是在流沙上盖房子。"

## 3.3 挑战：产物的「消费端」没有闭环

### Claude 的质疑

"你提取了产物，同步到了 B 机器。然后呢？B 机器上新开的 Claude Code session **不会主动去读** HANDOFF.md 或 plan.md。你必须在新 session 的第一条消息里告诉它。如果每次都要手动，那 Agent-Deck 的「无缝体验」在哪？"

### 修复方案：SessionStart Hook 自动注入 + session-index.json

```
B 机器 Claude Code SessionStart:
  → Agent-Deck Hook 自动读取 session-index.json
  → 找到最新未完成 session 的摘要
  → 自动注入到新 session 开头：
    "你之前在 [A机器名] 上有一个未完成的 session，
     当前卡在 src/auth/token.ts:142，
     正在修 JWT refresh race condition，互斥锁方案已死锁。
     相关文件：handoff.md, plan.md, ADR-0005.md。
     需要我展开哪个？"
```

**关键约束：只注入最小上下文包（当前任务 + 当前文件 + 下一步行动），完整产物按需引用。** 否则会抢占上下文窗口。

## 3.4 挑战：Session 其实不随 Git 项目走

### 关键发现

通过查阅 Claude Code 官方文档确认：

```
Session 存储位置: ~/.claude/projects/<encoded-cwd>/<session-id>.jsonl
编码规则: 绝对路径的 / 替换为 -
  F:/work/my-app  →  F:-work-my-app
  /Users/knight   →  -Users-knight

--resume 行为: 默认只显示当前 pwd 对应目录的 session
Ctrl+A: 扩大到全机所有 session
```

**Session 不随 Git 项目走——它们存在全局 `~/.claude/` 下，通过绝对路径做隔离。**

### 这反而验证了用户的「产物方案」

原始 session 文件的路径绑定太深（Windows 的 `F:\work` 和 Mac 的 `/Users/knight` 编码完全不同）。用户的「提取 plan/文档/handoff → 写入项目 `.agent-deck/` → Git 同步」方案**不受绝对路径影响**——因为 `.agent-deck/` 在项目根目录下，跟着项目走。

## 3.5 五个漏洞的完整修复清单

| # | 漏洞 | 严重程度 | 修复方案 |
|---|------|:---:|------|
| 1 | B 机器新 session 不会主动消费产物 | 🔴 致命 | SessionStart Hook 自动注入 index 摘要 |
| 2 | 产物质量依赖人的纪律 | 🟡 高风险 | PreCompact Hook 强制自动 checkpoint |
| 3 | 产物没有索引，新 session 不知道读什么 | 🟡 高风险 | session-index.json 作为消费入口 |
| 4 | 项目产物和全局记忆混在一起 | 🟡 高风险 | 双层架构：Git（项目级）+ Agent-Deck（全局记忆） |
| 5 | Agent-Deck 和 Memory MCP 功能重叠 | 🟢 中等 | 集成现有 MCP，不重复造轮子 |

---

# Phase 4：架构收敛 —— 六个核心决策

## 决策历程

### Q1：产品范围

| 候选 | 定义 |
|:---:|------|
| A | 插件/Skills/MCP/配置的声明式还原 |
| B | A + Session 续接工作流 |
| C | B + 环境初始化 |

**用户选择：B。** "至少对话工作可以同步。结合 session 产出的 plan、文档等产物。"

**拍板结论：** Agent-Deck = 声明式环境还原 + Session 产物驱动的跨设备续接。不直接同步原始 session 文件。不做环境装机。

---

### Q2：声明格式

| 候选 | 定义 |
|:---:|------|
| A | 直接用 Claude Code 原生格式 |
| B | 自建统一中间格式（含 `targets` 字段控制每个资源同步到哪个工具） |
| C | 两者都支持 |

**用户选择：B。** Claude Code 用原生格式没问题，但 Codex 等其他工具需要针对性设计。

**拍板结论：** 统一中间格式，`targets` 字段控制多 Agent 工具的同步范围。

---

### Q3：同步引擎

| 候选 | 代表 |
|:---:|------|
| Git 仓库 | cc-setup 模式 |
| WebDAV | CC-Switch 模式 |
| GitHub Gist | clisync 模式 |
| 多通道 | 全都要 |

**用户选择：Git 仓库首发。** "gist 本身有文件大小限制，当前同步内容较多，文件大小可能无法支持。"

**拍板结论：** MVP 用 Git 仓库。第二期加 WebDAV/Gist。

---

### Q4：支持的工具

**用户选择：Claude Code + Codex 首发。** "前期先只考虑 Codex 和 Claude Code，我现在主要使用这两个工具。"

**拍板结论：** 第一期两个工具。数据模型预留 OpenClaw/Hermes/OpenCode 扩展点。

---

### Q5：存储层架构

| 候选 | 做法 |
|:---:|------|
| A：镜像 | Claude Code 的归 Claude Code 目录，Codex 的归 Codex 目录。原样打包。 |
| B：统一中间格式 | 抽象出 Skill/Plugin/MCP/Hook/规则 的统一模型，含 `targets` 字段 |

**用户选择：B。** 已内嵌于 Q2 决策。

**拍板结论：**

```json
// ~/.agent-deck/profiles.json
{
  "skills": [
    { "id": "grill-with-docs", "source": "github:mattpocock/skills", "targets": ["claude-code"] },
    { "id": "my-skill", "source": "github:myorg/my-skill", "targets": ["claude-code", "codex"] }
  ],
  "plugins": [...],
  "mcp_servers": [
    { "name": "context7", "command": "npx", "args": ["-y", "@upstash/context7-mcp"], "targets": ["claude-code", "codex"] }
  ],
  "rules": [
    { "path": "CLAUDE.md", "targets": ["claude-code"] },
    { "path": "AGENTS.md", "targets": ["codex"] }
  ]
}
```

---

### Q6：产品定位 → 同步中枢，而非复刻竞品

用户认同：Agent-Deck 不应该复刻 Cockpit Tools 的账号管理功能。更好的策略是**集成**——通过 Cockpit Tools 的 WebSocket API（`127.0.0.1:19528`）或读取其数据目录，将其账号配置纳入同步范围。

**拍板结论：**

```
Agent-Deck 的角色：
┌─────────────────────────────────────────────┐
│  "把所有 AI 工具的管理数据跟着你走"           │
│                                             │
│  做的是：                                    │
│  ✅ 插件/Skills/MCP/规则的声明式管理          │
│  ✅ 跨设备加密同步                            │
│  ✅ Session 产物驱动的跨设备续接              │
│  ✅ 全局记忆（集成 Memory MCP）               │
│                                             │
│  不做的是（交给专业工具）：                    │
│  ❌ Provider 切换 → CC-Switch                │
│  ❌ 多账号配额管理 → Cockpit Tools            │
│  ❌ AI 工具安装器 → EchoBird                  │
│                                             │
│  但可以：                                    │
│  🔗 同步 CC-Switch 的配置到其他设备           │
│  🔗 同步 Cockpit Tools 的账号列表             │
│  🔗 同步 Memory MCP 的记忆状态               │
└─────────────────────────────────────────────┘
```

---

# Phase 5：Session 续接 —— 最复杂的一块

## 5.1 用户的核心诉求

> "我希望的是——首先根据 session 当前的状态，至少最后有计划产出或有工作完成的相关状态，做一份提示词和相关文档的备份。我在同一环境下因为 session 上下文太长、切换到新会话来继续任务时，就是采用的这个策略。同时结合外部的记忆系统，最大程度上继承工作。"

## 5.2 与 Claude Code Session 机制的关系

通过查阅官方文档，确认了 Session 的存储与筛选机制：

- Session 存在 `~/.claude/projects/<encoded-absolute-path>/`，按绝对路径编码
- `--resume` 默认只显示当前 `pwd` 对应目录下的 session
- 不同机器的绝对路径不同 → 同一个项目的 session 目录名不同 → 无法直接跨设备复制

**这验证了用户的方案正确：** 不依赖原始 session 文件，而是提取结构化产物写入项目目录。

## 5.3 修正后的 Session 续接架构

```
┌─────────────────────────────────────────────────────────┐
│              Agent-Deck Session 续接架构                  │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  A 机器                    云端                    B 机器 │
│                                                         │
│  PreCompact Hook ─checkpoint─▶ Git (.agent-deck/) ─▶ SessionStart Hook │
│  (上下文压缩前               (项目级产物)            (自动注入摘要)    │
│   自动快照)                                              │
│                                                         │
│  SessionEnd Hook  ─handoff──▶ Git (.agent-deck/) ─▶ SessionStart Hook │
│  (正常退出时                                           │
│   合并写正式handoff)                                   │
│                                                         │
│  Memory MCP       ─向量记忆─▶ Agent-Deck 同步 ─▶ Memory MCP        │
│  (chenxiaofie等)             (全局记忆+状态)      (恢复)           │
│                                                         │
│  双层架构：                                              │
│  - 项目级产物 (.agent-deck/) → Git 跟随项目走           │
│  - 全局记忆 + Memory MCP 状态 → Agent-Deck 同步引擎     │
└─────────────────────────────────────────────────────────┘
```

## 5.4 关键设计元素

### session-index.json（产物消费入口）

```json
{
  "session_id": "abc123",
  "machine": "desktop-win",
  "date": "2026-06-10T23:15:00Z",
  "project": "agent-deck",
  "status": "in_progress",
  "outputs": [
    { "type": "handoff", "path": "handoffs/20260610-refactor-auth.md", "summary": "重构认证模块到一半，卡在 JWT 刷新逻辑" },
    { "type": "plan", "path": "plans/auth-refactor-plan.md", "summary": "认证重构的完整设计方案" },
    { "type": "adr", "path": "adr/0005-jwt-strategy.md", "summary": "决定用 access+refresh token 双 token 模式" }
  ],
  "next_action": "修复 JWT refresh token 的 race condition，文件 src/auth/token.ts:142",
  "current_file": "src/auth/token.ts",
  "current_line": 142,
  "last_error": "refreshToken() 并发调用时返回重复的 token",
  "failed_approaches": ["互斥锁方案——在 async 上下文中死锁了"]
}
```

### PreCompact 强制 checkpoint（自动化防线）

上下文压缩前自动快照——无论用户多累多急，Hook 强制触发。不依赖用户纪律。

### 最小上下文注入

SessionStart 只注入摘要（当前任务 + 当前文件 + 下一步行动）。完整产物（plan.md、ADR 等）由用户按需引用。防止抢占上下文窗口。

### 双层记忆架构

| 层级 | 存储方式 | 内容 |
|------|---------|------|
| 项目级 | `$PROJECT/.agent-deck/` → Git | handoffs, plans, ADRs, tasks, session-index |
| 全局 | `~/.agent-deck/memory/` → Agent-Deck 同步 | API contracts, gotchas, patterns, Memory MCP 状态 |

---

# Phase 6：Claude Code vs Codex 数据模型对照

| 概念 | Claude Code | Codex |
|------|:-----------:|:-----:|
| 全局设定 | `~/.claude/settings.json` (JSON) | `~/.codex/config.toml` (TOML) |
| 全局规则/记忆 | `~/.claude/CLAUDE.md` | `~/.codex/AGENTS.md` |
| Skills | `~/.claude/skills/` 或项目 `.claude/skills/` | `~/.codex/skills/` 或 `~/.agents/skills/` |
| 插件 | `~/.claude/plugins/` (`.claude-plugin/plugin.json`) | `~/plugins/` (`.codex-plugin/plugin.json`) |
| 自定义命令 | `~/.claude/commands/` | `~/.codex/prompts/` |
| MCP 服务器 | `.mcp.json` | `config.toml` 内 `[mcp_servers]` 段 |
| Hooks | `hooks/hooks.json` (25+ 事件) | ❌ 不原生支持 (用 git hooks 替代) |
| Session 存储 | `~/.claude/projects/<encoded-cwd>/` | `~/.codex/sessions/` |
| 历史记录 | `~/.claude/history.jsonl` | `~/.codex/history.jsonl` |

---

# Phase 7：五个漏洞的逐一讨论

> 用户明确要求：先讨论漏洞 1 和 2，漏洞 3-5 快速确认。

## 漏洞 1：产物的「消费端」没有闭环

### 原始问题

B 机器新 session 不会主动读取同步过来的产物文件。用户必须手动告诉 Claude：「读一下 .agent-deck/handoffs/xxx.md」。

### 用户拆解：同步阶段的两步分析

用户将问题拆解为两步——先讨论同步阶段，再讨论消费阶段。

**源电脑端的三种情况：**
1. Session 任务已完成，产物已落地，可通过 Git 同步
2. Session 有阶段性成果（计划、执行方案、部分实施结果）
3. Session 讨论到一半，还没有阶段性产出

**三种处理方式：**
1. 总结已完成 session，落实成整体记忆
2. 结合阶段性产出 + 简单提示词，在新对话内直接续上任务
3. 总结当前讨论内容，可在新环境恢复

**Session 状态多样性：**
- 已关闭、正在讨论、已有阶段性内容但未实施
- 用户主动结束 → 形成了提示词和文件
- Session 中间状态 → 完成一半任务 → 手动同步
- 是否需要定期检测 session 状态？是否需要手动同步功能？

### Claude 的质疑：三分类判定边界模糊

三种情况的判定没有人能做对：
- Claude Code 不知道什么是"完成"
- 用户会忘
- Hook 只能看到文件变更和消息数量

**举例：** 修完 bug X 后在同一个 session 开始修 bug Y——算是「已完成」（第一个 bug 完了）还是「进行中」（第二个刚开始）？

### 修正：放弃三分类

不管 session 当前是什么状态：
- **未关闭的** → 自动 checkpoint（PreCompact/Stop Hook 触发）
- **已关闭的** → 历史保存（SessionEnd Hook 合成 handoff）
- **不判定完成/进行中** → 只回答三个事实：上次做到了哪？产出了什么？下一步做什么？

### 用户的进一步质疑

> "自动 checkpoint 的触发条件太苛刻了，我实际使用中基本不会触发压缩。可能得换一种 hook 方案，比如定期同步，或变化达到什么程度同步。"

### Claude Code Hook 事件调研结果

查阅官方文档后确认：**Claude Code 没有定时器/周期性触发的事件**。所有 30+ 个 Hook 都是生命周期节点触发。

**可作为信号的事件：**

| Hook | 触发频率 | 适用性 |
|------|---------|:---:|
| `Stop` | **每轮对话结束** | ✅ 高频，需节流 |
| `UserPromptSubmit` | 每次用户发消息 | ✅ 高频，需节流 |
| `PreCompact` | 上下文压缩前 | ❌ 用户基本不触发 |
| `SessionEnd` | 会话正常退出 | ✅ 但终端 kill/断电不触发 |

### 最终方案：Hook（信号）+ Daemon（兜底）

用户认可混合方案。

**正常路径（Hook）：**
```
Stop Hook 触发 → 节流检查（距上次 > N 分钟？有新产物变更？）
  → 是 → Agent-Deck Subagent（Haiku, $0.02/次）
    → 增量读取新增 jsonl 行
    → 提取 checkpoint JSON
    → 检测到计划/ADR → 提取到对应目录
    → 更新 session-index.json
  → 否 → 跳过
```

**兜底路径（Daemon）：**
```
每 5 分钟轮询
  → 检测 ~/.claude/projects/<encoded-cwd>/ 下 jsonl mtime 变化
  → 检测 .agent-deck/ 下产物文件是否有更新
  → Session 活跃且有新内容 → 触发同步
  → Session 已不活跃（jsonl 不再增长）→ 标记为待续接
```

---

## 对漏洞 1 的阶段结论

**已修复。** 修复方案：Stop Hook 信号 + Daemon 轮询兜底 + session-index.json 消费入口。不依赖 PreCompact。不依赖用户纪律。

---

## Session 总结与产物提取的技术方案

### 用户需求

> "如何总结 session 内容，提取中间的计划和方案输出，并在 GUI 上可视化查看，明确知道版本、同步时间。"

### 社区已验证的模式

| 工具 | 提取什么 | 触发方式 |
|------|---------|---------|
| **harness-mem** | Eliminations, Decisions, Invariants, Preferences, Todos, Questions | SessionEnd Hook + Haiku 分析 |
| **dev-workflow** | /dev-plan → PRD, /dev-checkpoint → 决策+git state | 用户主动调用 |
| **session-context** | handoff.md + rolling checkpoint | PreCompact + SessionEnd + SessionStart |
| **adr-skills** | ADR（架构决策记录）| Stop Hook |

### Agent-Deck 提取管线设计

```
Stop Hook（节流 5min）
  → Haiku Subagent 分析增量 jsonl
  → 提取到 .agent-deck/：
      checkpoints/auto-YYYYMMDD-HHMM.json
      plans/         ← ExitPlanMode 事件时提取
      adr/           ← 重大决策时提取
      handoffs/      ← SessionEnd 合成
      session-index.json  ← 更新索引
  → 触发 Daemon 同步检查

SessionEnd Hook
  → 合并所有 auto-checkpoint
  → 生成最终 handoff.md
  → 标记 session 结束时间
```

### GUI 可视化设计

**Session 产物面板：**
- 按机器分组显示可续接的 session
- 每个 session 卡片：当前任务、当前文件、下一步、产物文件列表
- 「在新 Session 中续接」按钮 → 生成 inject prompt
- 「查看全部产物」→ 展开 plan/adr/handoff 列表

**版本时间轴：**
- 每个 session 按时间轴显示 checkpoint 和产物文件版本
- 每次同步记录（Git push/pull 时间）
- 支持版本对比和回滚

**设计原则：**
1. 自动提取用 Haiku（$0.02-0.03/次，月均数美元）
2. 提取结构化 JSON（GUI 消费）+ 可读 Markdown（Claude 消费）
3. 不替用户判定，只展示事实（最后活跃 + 产物列表 + 下一步）
4. 版本靠 Git commit + session-index 时间戳双重保证

---

## 对漏洞 2 的讨论结果

### 用户的回应

> "自动提取没有问题，完全可以自动提取，之后立马自动同步，本身同步是没有成本的，在另一台机器上再想办法恢复，这个又到恢复机制的讨论，这个不在现阶段讨论范围。"

### 结论

**漏洞 2 已修复。** 用户认可自动提取方案足以弥补人的纪律缺失。核心防线：

1. **Stop Hook 自动提取**：每轮对话结束后节流检查（5min），自动用 Haiku 分析增量 jsonl → 提取 checkpoint
2. **Daemon 轮询兜底**：即使 Hook 未触发（终端崩溃等），后台进程定期扫描 jsonl mtime 变化
3. **提取后立即同步**：自动提取 → 自动 Git commit + push，用户无需任何手动操作
4. **恢复机制留到后续**：同步和恢复是两个独立阶段，恢复策略（如何在 B 机器上 inject 上下文）另开讨论

---

## 漏洞 3-5：用户要求逐一讨论，尚未开始

| # | 漏洞 | 状态 |
|---|------|:---:|
| 3 | 产物没有索引 | ⏸️ 待讨论 |
| 4 | 项目产物 vs 全局记忆混淆 | ⏸️ 待讨论 |
| 5 | 与 Memory MCP 重叠 | ⏸️ 待 Q8 决策 |

---

## 漏洞讨论状态

| # | 漏洞 | 状态 |
|---|------|:---:|
| 1 | 消费端没有闭环 | ✅ 已修复（Stop Hook + Daemon + session-index） |
| 2 | 产物质量依赖纪律 | ✅ 已修复（自动提取无异议，恢复机制另议） |
| 3 | 产物没有索引 | ⏸️ 待讨论 |
| 4 | 项目产物 vs 全局记忆混淆 | ⏸️ 待讨论 |
| 5 | 与 Memory MCP 重叠 | ⏸️ 待 Q8 决策 |

---

## 今日讨论小结（2026-06-10）

### 已完成

- ✅ 竞品调研报告完成（14 款工具横向对比）
- ✅ 7 个核心决策拍板（Q1-Q7）
- ✅ 漏洞 1 详细讨论 + 修复方案确定
- ✅ 漏洞 2 讨论 + 结论确定
- ✅ Session 提取管线技术方案确定
- ✅ GUI 可视化方向确定

### 下次讨论起点

1. 漏洞 3：产物没有索引 → 讨论 session-index.json 的 schema 和消费流程
2. 漏洞 4：项目产物 vs 全局记忆混淆 → 双层架构的具体实现
3. 漏洞 5 / Q8：Memory MCP 自研 vs 集成
4. 后续：技术栈、MVP 优先级、同步协议细节、Codex 存储结构、路径映射

## 已决策

- [x] Q1: 产品范围 → B（声明式还原 + Session 续接工作流）
- [x] Q2/Q7: 执行引擎 → 统一中间格式，含 `targets` 字段
- [x] Q3: 同步引擎 → Git 仓库首发
- [x] Q4/Q6: 支持的工具 → Claude Code + Codex 首发
- [x] Q5: Session 策略 → 产物提取 + 记忆系统（不依赖原始 session 文件）
- [x] 产品定位 → 同步中枢，与竞品互补共存
- [x] Session 续接架构 → 双层（项目产物 Git + 全局记忆 Agent-Deck 同步）

## 当前待决策

- [ ] **Q8: Memory MCP — 自己写 vs 集成现有的？**
  - 调研已发现 7+ 个开源 Memory MCP（chenxiaofie/memory-mcp, RLM, CogniLayer, RecallNest 等）
  - 集成方案：Agent-Deck 预配置推荐的 MCP + 同步其状态文件
  - 自研方案：作为 Agent-Deck 内置能力，深度集成到仪表盘

## 后续待讨论

- [ ] 技术栈细节 — Tauri 2 前端框架（React vs Vue vs Svelte）、Rust 模块划分
- [ ] MVP 范围敲定 — P0/P1/P2/P3 优先级
- [ ] 首发同步协议细节 — Git 仓库的 backup/restore/diff/health 脚本设计
- [ ] 与竞品的数据互通 — CC-Switch 的 SQLite DB 读取、Cockpit Tools 的 WebSocket API
- [ ] Codex session 存储结构 — 需进一步调研确认
- [ ] 项目路径映射策略 — 跨设备绝对路径不一致的解决方案
- [ ] CLAUDE.md / AGENTS.md 的内容级合并策略

---

## 讨论中引用的关键资源

**官方文档：**
- [Claude Code Sessions](https://code.claude.com/docs/en/sessions) — Session 存储、恢复、筛选机制
- [Claude Code Hooks](https://code.claude.com/docs/en/hooks) — 25+ 生命周期事件
- [Claude Code Plugins](https://code.claude.com/docs/en/plugins) — 插件体系
- [Codex Plugins](https://developers.openai.com/codex/plugins) — Codex 插件体系
- [Codex Config](https://developers.openai.com/codex/config-basic) — config.toml 结构

**关键 Issue：**
- [Anthropic #18645](https://github.com/anthropics/claude-code/issues/18645) — Session 跨机器迁移（v2.1.9 已封堵）
- [Anthropic #14252](https://github.com/anthropics/claude-code/issues/14252) — `--resume` from any directory
- [Anthropic #11455](https://github.com/anthropics/claude-code/issues/11455) — Session Handoff/Continuity 需求

**竞品仓库：**
- [CC-Switch](https://github.com/farion1231/cc-switch) (14.5K⭐) — Provider 管理 + WebDAV 同步
- [EchoBird](https://github.com/edison7009/EchoBird) (1.7K⭐) — 一键装机
- [Cockpit Tools](https://github.com/jlcodes99/cockpit-tools) (11K⭐) — 多账号管理
- [Cockpit](https://github.com/alexjbarnes/cockpit) (13⭐) — Web UI

**参考项目：**
- [cc-setup](https://github.com/krzemienski/cc-setup) — Git 仓库声明式配置还原 + backup/restore/diff/health
- [claude-roam](https://github.com/sirajeddineaissa/claude-session-sync) — Session 加密同步 + path remapping
- [thepushkarp/handoff](https://github.com/thepushkarp/handoff) — Session handoff 自动创建/恢复
- [chenxiaofie/memory-mcp](https://github.com/chenxiaofie/memory-mcp) — 自动 session 记忆 MCP
- [mattpocock/skills](https://github.com/mattpocock/skills) — grill-with-docs / grill-me 方法论

**技术参考：**
- [Claude Agent SDK Session Storage](https://code.claude.com/docs/en/agent-sdk/session-storage) — 官方 SessionStore 接口
- [claude-repath](https://pypi.org/project/claude-repath/) — Session 路径重映射工具
