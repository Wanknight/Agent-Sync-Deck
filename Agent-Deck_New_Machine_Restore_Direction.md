# Agent-Deck 新机还原主方向

> 状态：P0 产品方向收敛中
> 核心目标：先解决“换到一台新电脑后，如何快速恢复可用的 AI Agent 工作环境”

---

## 一、方向定义

Agent-Deck 的第一阶段不做“大而全的跨端同步”，而是先完成一个更清晰、更刚需、更容易闭环的场景：

> 用户在旧电脑上已经形成了一套可用的 Claude Code / Codex 工作环境。  
> 当用户换到新电脑时，只要安装 Agent-Deck，连接自己的同步仓库，就能一键恢复插件、Skills、MCP、规则、配置和项目级工作约定，让新电脑快速进入“可继续工作”的状态。

这个方向的关键词不是单纯“装机”，而是：

**声明式状态还原。**

但“新机还原”不能只理解为配置文件恢复。它实际包含三条连续链路：

1. **基础环境搭建**：新电脑上是否已经具备 Claude Code、Codex、Node.js、Python、Git、包管理器等基础运行条件。
2. **账号、技能、插件、会话恢复**：用户如何登录对应账号；如何恢复 Skills、插件、规则；如何处理按账号和工作文件夹划分的历史会话，尤其是未完成 session 或需要继承上下文继续工作的 session。
3. **记忆与 MCP 恢复**：既要恢复 Agent 自己的记忆和规则，也要恢复外挂 MCP 记忆/工具能力，例如 agent memory、codegraph、kimi webbridge 等。

Claude Code、Codex 本体的安装可能不是唯一难点，但它是新机还原链路的第一环。真正麻烦的是安装之后的环境状态：

- 我装过哪些 Skills？
- 哪些来自 GitHub，哪些是本地自定义？
- 哪些只给 Claude 用，哪些 Codex 也要用？
- MCP server 的 command、args、env 怎么配？
- 全局规则 CLAUDE.md / AGENTS.md 写了什么？
- 插件来自哪个仓库，版本是多少？
- 上次某台机器上踩过的配置坑，怎么避免新机再踩一次？

Agent-Deck P0 要解决的是“从一台空白或半空白的新电脑，恢复到可继续工作的 AI Agent 工作台”。其中工具安装、账号登录、技能插件、会话续接、记忆和 MCP 都要进入产品蓝图，但自动化深度可以分阶段推进。

---

## 二、新机还原的三大问题

### 问题 1：基础 Agent 工具如何安装

新电脑上的第一步是让基础工具可运行：

- Claude Code
- Codex Desktop / Codex CLI
- Git
- Node.js / npm / pnpm / bun
- Python / uv / pipx
- 常见 MCP 运行依赖
- 平台相关运行时或底层工具

这里有两种产品路线：

1. **Agent-Deck 自带轻量安装器**
   - 优点：新机还原闭环完整。
   - 缺点：需要维护跨平台安装逻辑，容易变成 EchoBird 类产品。

2. **Agent-Deck 参考开源实现后自研轻量能力**
   - 例如研究 EchoBird 的一键安装和修复实现。
   - Agent-Deck 自己实现必要的检测、安装计划、修复流程。
   - 不把 EchoBird 作为运行时依赖，也不要求用户额外安装 EchoBird。

当前判断：

- **EchoBird 已经具备完整的一键安装与修复能力**，包括 AI Agent 工具链安装、运行时检测、修复入口等。
- Agent-Deck 不应该盲目从零摸索安装/修复链路。
- Agent-Deck 应该阅读和参考 EchoBird 的开源实现，抽取适合新机还原的轻量安装/修复能力。

P0 建议：

- 不把 Agent-Deck 做成完整装机平台。
- 但必须做 **environment readiness**：
  - 检测 Claude Code / Codex 是否存在。
  - 检测 Git、Node、Python 等依赖是否存在。
  - 在桌面 GUI 中提供一键安装/修复动作。
  - 底层命令可以展开查看，但不是主要交互方式。
  - 把“基础工具未就绪”作为恢复计划的前置阻塞项。

换句话说，Agent-Deck P0 不一定做成完整 EchoBird，但必须知道新机缺什么，并具备最小可用的安装/修复编排能力。

### 问题 2：账号、技能、插件和会话如何恢复

账号、技能、插件、会话是第二层。

#### 账号登录

Codex 和 Claude 都涉及账号、组织、订阅、工作区或 provider 配置。登录态往往包含 token、cookie、设备绑定或 OAuth 状态。

Agent-Deck 不应直接跨设备复制登录态：

- 不复制 auth token。
- 不复制 cookie。
- 不复制设备指纹。
- 不绕过官方登录流程。

但 Agent-Deck 应该做 **登录编排**：

- 识别需要登录的工具。
- 告诉用户当前登录状态。
- 引导用户打开官方登录流程。
- 登录完成后重新检测。
- 将账号相关的“非敏感配置”纳入恢复，例如默认模型、组织偏好、provider endpoint、工作区选择提示。

#### 技能和插件

Skills、插件、命令、prompts、规则是新机还原的核心可自动化部分：

- 可以通过 Git source 恢复。
- 可以通过本地同步仓库复制。
- 可以通过声明文件指定目标工具。
- 可以做版本锁定、健康检查和差异预览。

当前判断：

- **CC-Switch 已经具备比较完整的技能管理和会话备份能力**，可以作为技能/会话备份的重点参考对象。
- Agent-Deck 不应该直接复刻 CC-Switch 的 Provider 管理和配置切换。
- Agent-Deck 应该阅读和参考 CC-Switch 的开源实现，学习其技能管理、配置组织、会话备份实现。
- Agent-Deck 要做的是把技能、插件、会话产物纳入统一声明和跨工具恢复流程，而不是把 CC-Switch 当成外部依赖。

#### 会话与工作文件夹

Codex 和 Claude 的会话都不是单纯全局历史。它们通常受到以下因素影响：

- 当前账号
- 当前工作文件夹
- 项目绝对路径
- 工具自己的 session 存储结构
- 本机状态或版本

因此新机还原不能把“原始 session 文件复制过去”当成主方案。

更稳的方案是：

- **已完成 session**：不还原原始会话，只依赖已落地的代码、文档、PRD、ADR、commit。
- **未完成 session**：提取 handoff / checkpoint / plan，作为新 session 的续接材料。
- **需要继承上下文继续其他工作的 session**：建立 session-index，按项目、账号、机器、工作文件夹、任务状态索引。
- **恢复时**：在新电脑对应项目中生成“继续工作提示词”，必要时自动注入或一键复制到新 session。

所以 P0 至少要承认并建模会话问题；真正的自动提取和自动注入可以作为 P1/P2。

### 问题 3：记忆和 MCP 如何恢复

记忆分两类。

#### Agent 自己的记忆

包括：

- Claude Code / Codex 的全局规则和偏好
- 用户长期偏好
- 项目约定
- 历史踩坑
- 常用工作流
- AGENTS.md / CLAUDE.md / 全局 memory 文件

这一类适合由 Agent-Deck 直接声明、版本化和恢复。

#### 外挂 MCP 记忆与工具状态

包括：

- agent memory 类 MCP
- codegraph
- kimi webbridge
- 浏览器桥接类插件
- 知识库、向量库、代码图谱、索引缓存
- 其他需要本地状态或外部服务授权的 MCP

这些不能简单归为“配置文件”。每个 MCP 至少有四层：

1. MCP server 声明：command、args、env、targets。
2. MCP 运行依赖：npx 包、Python 包、二进制、浏览器扩展等。
3. MCP 本地状态：数据库、索引、缓存、向量库、代码图谱。
4. MCP 外部授权：API key、OAuth、cookie、浏览器登录态。

Agent-Deck 对 MCP 的恢复策略应该分级：

- 配置可自动恢复。
- 依赖可检测和安装。
- 本地状态按 MCP 类型决定是否同步。
- 外部授权只做引导，不偷渡登录态。

当前判断：

- EchoBird 和 CC-Switch 的开源代码可以提供一部分实现参考，但**记忆与复杂 MCP 状态恢复基本需要 Agent-Deck 自行设计**。
- Agent-Deck 的自研重点应放在：统一声明格式、跨工具资源映射、记忆分层、MCP 状态策略、恢复计划、差异预览和健康检查。

---

## 三、开源实现参考边界

新机还原不应该从零摸索生态里已经验证过的实现。EchoBird 和 CC-Switch 都是开源项目，Agent-Deck 可以直接研究它们的代码、架构和功能拆法。

这里的“参考”不是运行时集成：

- 不要求用户安装 EchoBird。
- 不要求用户安装 CC-Switch。
- 不把 Agent-Deck 做成这两个工具的前端壳。
- 不依赖它们的本地数据格式作为 Agent-Deck 的核心格式。
- 不把命令行作为主要用户入口。

Agent-Deck 应该吸收其实现经验，然后围绕自己的统一声明和恢复流程自研。

| 能力 | 开源参考项目 | Agent-Deck 的处理方式 |
|:---|:---|:---|
| AI Agent 工具安装与修复 | EchoBird | 研究其安装检测、修复流程、运行时管理；Agent-Deck 自研最小安装/修复能力 |
| 技能管理 | CC-Switch | 研究其技能发现、安装、展示和备份模型；Agent-Deck 自研统一声明和跨工具 targets |
| 会话备份 | CC-Switch | 研究其会话备份实现；Agent-Deck 不硬拷原始 session，而是恢复 handoff/checkpoint/plan |
| Provider 配置和切换 | CC-Switch | 研究其配置组织方式；不把 Provider 切换作为核心功能 |
| 多账号配额管理 | Cockpit Tools | 可研究其本地优先桌面架构；不作为 P0 核心功能 |
| 记忆与复杂 MCP 状态 | 暂无完整覆盖 | Agent-Deck 自研，重点做分层恢复和授权引导 |

因此，Agent-Deck P0 的策略是：

1. **参考 EchoBird 代码实现，补齐基础安装/修复能力。**
2. **参考 CC-Switch 代码实现，补齐技能管理和会话备份能力。**
3. **自行开发统一声明、恢复编排、记忆/MCP 分层、跨工具映射。**

### 下一步需要阅读的开源实现

为了把参考落到工程层面，下一步应该针对两个仓库做源码级拆解，而不是只看功能说明。

#### EchoBird 重点阅读

- 工具链检测逻辑：如何判断 Claude Code / Codex / Node / Python 等是否已安装。
- 一键安装流程：底层安装动作如何组织，如何处理 Windows / macOS / Linux 差异。
- 修复逻辑：失败后如何重试、清理、重新安装。
- UI 状态模型：安装中、已安装、失败、需修复等状态如何表达。
- 权限处理：哪些操作需要管理员权限，如何提示用户。

Agent-Deck 要吸收的是：

- readiness check
- install plan
- repair plan
- health check
- 跨平台底层动作组织方式

#### CC-Switch 重点阅读

- Skills 管理：如何发现、安装、启用、展示技能。
- 会话备份：备份对象是什么，如何打包，如何恢复。
- 配置目录抽象：如何兼容多个 AI Agent 工具。
- 数据模型：工具、配置、技能、会话在内部如何建模。
- GUI 交互：如何让复杂配置在桌面端变得可操作。

Agent-Deck 要吸收的是：

- skill inventory
- session backup inventory
- multi-tool resource model
- backup/restore UX
- 本地优先桌面应用结构

---

## 四、产品形态：桌面 GUI 优先

Agent-Deck 的主要产品形态必须是桌面端 GUI，而不是命令行工具。

原因：

- 新机还原涉及安装、登录、配置合并、MCP 授权、记忆恢复、会话续接等多个风险不同的动作，命令行很难给用户足够清晰的预览和确认。
- 用户需要知道“将发生什么”“哪些会覆盖”“哪些需要登录”“哪些失败了”，这天然适合桌面端的恢复计划和健康检查界面。
- Skills、插件、MCP、记忆和 handoff 都需要可视化浏览、筛选、展开详情。
- Agent-Deck 的价值不是让用户记住更多命令，而是让新机恢复变成一个可理解、可确认、可回滚的流程。

### GUI 原则

1. **GUI 是主入口**
   - 用户从桌面应用完成扫描、连接仓库、登录引导、恢复、健康检查。
   - 底层命令只作为“查看详情”或“复制手动执行”的辅助信息。

2. **恢复前必须可预览**
   - 所有写入、覆盖、跳过、失败、待授权操作都必须在执行前展示。
   - 不做黑盒式“一键全改”。

3. **风险项分级**
   - 安全项：可自动恢复。
   - 注意项：可恢复，但需要用户确认。
   - 阻塞项：必须先登录、授权或安装依赖。
   - 排除项：明确解释为什么不迁移。

4. **以资源为中心，而不是以文件为中心**
   - 用户看到的是 Skill、Plugin、MCP、Rule、Memory、Handoff。
   - 文件路径、命令、配置片段只在详情里出现。

5. **桌面端要能独立完成 P0**
   - 不要求用户打开终端跑 Agent-Deck 命令。
   - 不要求用户手动编辑 JSON 才能恢复。
   - 不要求用户知道 Claude/Codex 的内部目录结构。

### 推荐桌面信息架构

P0 GUI 可以采用 7 个主视图：

1. **Welcome / Connect**
   - 连接 Agent-Deck Git 仓库。
   - 选择新机恢复或旧机导出。

2. **Environment**
   - 显示 Claude Code、Codex、Git、Node、Python、包管理器状态。
   - 提供安装/修复按钮。
   - 展开后可查看底层动作。

3. **Accounts**
   - 显示 Claude Code / Codex 登录状态。
   - 提供官方登录引导。
   - 登录后重新检测。

4. **Deck**
   - 展示同步仓库中的 Skills、Plugins、MCP、Rules、Prompts、Memories。
   - 支持按 target、来源、状态筛选。

5. **Restore Plan**
   - 展示 added / changed / conflict / skipped / requires login / requires authorization。
   - 用户在这里确认真正执行哪些动作。

6. **Continuity**
   - 展示 handoff、checkpoint、plan。
   - 生成“继续工作”提示词。
   - 后续可升级为自动注入。

7. **Health**
   - 恢复后的结果页。
   - 显示成功、警告、失败、待人工。
   - 支持重新检测。

### CLI 的位置

Agent-Deck 可以有内部命令或调试命令，但不作为 P0 用户路径。

允许存在：

- GUI 调用的底层执行器。
- 开发调试用 CLI。
- 恢复计划中的“复制命令”。
- 日志和诊断输出。

不应该存在：

- 用户必须通过 CLI 才能完成新机还原。
- 文档主流程依赖 `agent-deck restore` 这类命令。
- 需要用户手写配置文件才能恢复。

---

## 五、P0 分期

为了避免 P0 失控，新机还原可以拆成四个子阶段。

### P0A：基础环境就绪

目标：

- 新电脑知道自己缺哪些基础工具。
- 用户能按恢复计划补齐 Claude Code、Codex、Git、Node、Python 等依赖。

交付：

- 环境检测
- 安装建议
- 参考 EchoBird 后自研的最小安装/修复动作
- GUI 一键安装/修复
- 底层动作展开查看
- 阻塞项提示

### P0B：声明式配置、技能、插件恢复

目标：

- 恢复 Agent-Deck 最确定、最可自动化的主体价值。

交付：

- skills
- plugins
- MCP server 声明
- rules
- prompts / commands
- 非敏感 settings
- CC-Switch 技能/会话备份能力参考
- restore plan / diff / health check

### P0C：账号登录编排与会话续接入口

目标：

- 不复制登录态，但让用户知道需要登录什么。
- 不硬同步 session，但为未完成工作提供可恢复入口。

交付：

- 登录状态检测
- 官方登录流程入口
- 项目/账号/工作文件夹维度的 session 索引占位
- handoff / checkpoint 文件规范
- “继续工作”提示词生成

### P0D：记忆与 MCP 恢复

目标：

- 恢复 Agent 自身记忆。
- 对外挂 MCP 做配置恢复、依赖检测、状态策略区分。

交付：

- 全局记忆文件恢复
- 项目记忆恢复
- MCP 配置恢复
- MCP 依赖健康检查
- MCP 状态同步策略标记

---

## 六、P0 用户故事

### 用户故事 1：第一次在新电脑恢复

作为一个同时使用 Claude Code 和 Codex 的开发者，我希望在新电脑上打开 Agent-Deck 后，先知道基础工具和依赖是否齐全；缺什么就按计划补齐；然后连接我的 Git 同步仓库，一键恢复已有配置，这样我不用重新回忆、查找、安装和配置所有插件、Skills、MCP 与规则。

验收标准：

- Agent-Deck 能从同步仓库读取环境声明文件。
- Agent-Deck 能检测 Claude Code、Codex、Git、Node、Python 等基础依赖是否就绪。
- Agent-Deck 能识别当前电脑缺少哪些资源。
- Agent-Deck 能展示将要恢复的内容和影响范围。
- 用户确认后，Agent-Deck 将资源安装/写入到 Claude Code 和 Codex 对应位置。
- 恢复完成后给出健康检查结果。

### 用户故事 2：完成账号登录编排

作为新电脑上的用户，我希望 Agent-Deck 告诉我哪些 Agent 工具还没登录，并引导我完成官方登录流程；登录完成后自动重新检测，这样我不用猜到底是配置没恢复，还是账号没登录。

验收标准：

- 不复制旧电脑 auth token。
- 展示 Claude Code / Codex 登录状态。
- 提供桌面端官方登录入口或引导。
- 提供桌面端登录引导。
- 登录后重新检测配置、账号、项目可用性。

### 用户故事 3：从旧电脑导出当前状态

作为旧电脑上的用户，我希望 Agent-Deck 能扫描当前 Claude Code / Codex 环境，生成一份可版本化的声明文件，这样这台电脑上的工作状态可以成为未来新机恢复的来源。

验收标准：

- 扫描全局 Skills、插件、MCP、规则、配置。
- 扫描 Agent 自身记忆和可声明的 MCP 配置。
- 区分可自动还原、需手动处理、应排除的内容。
- 生成统一中间格式，而不是简单复制原始目录。
- 写入 Agent-Deck 同步仓库。

### 用户故事 4：恢复前可预览差异

作为谨慎的用户，我希望在恢复前看到“当前新机状态”和“同步仓库声明状态”的差异，这样我知道哪些内容会被新增、覆盖、跳过或需要手动确认。

验收标准：

- 显示 added / changed / missing / conflict / skipped。
- 对敏感配置和本机路径给出风险提示。
- 不默认覆盖已有用户内容。
- 支持用户逐项勾选恢复。

### 用户故事 5：未完成工作可续接

作为在旧电脑上做到一半的用户，我希望新电脑恢复项目后，能看到有哪些未完成工作、上次做到哪、下一步是什么，并能生成一段给 Claude/Codex 的续接提示词。

验收标准：

- 按项目显示 handoff / checkpoint / plan。
- 标记来源机器、最后更新时间、关联工作文件夹。
- 不依赖原始 session 文件。
- 能生成“继续工作”提示词。

---

## 七、P0 范围

### P0 必做

1. **统一声明文件**
   - 定义 Agent-Deck 自己的中间格式。
   - 每个资源带 `targets` 字段，控制安装到 Claude Code、Codex 或二者。
   - 每个资源带来源、版本、安装路径、状态和校验信息。

2. **当前环境扫描**
   - 扫描 Claude Code 全局配置、Skills、插件、MCP、规则。
   - 扫描 Codex 全局配置、Skills、插件、MCP、规则。
   - 扫描基础依赖和登录状态。
   - 扫描 Agent 自身记忆和 MCP 配置。
   - 只读取需要还原的“管理数据”，不把缓存、日志、数据库、原始会话历史当成 P0 同步对象。

3. **导出到 Git 仓库**
   - MVP 首发 Git 仓库。
   - 生成可提交、可 diff、可回滚的声明文件。
   - 不依赖 Gist 文件大小限制，也不依赖网盘直接同步隐藏目录。

4. **新机恢复**
   - 从 Git 仓库拉取声明。
   - 展示恢复计划。
   - 对基础工具缺失给出安装/修复动作。
   - 安装/复制/链接 Skills 和插件。
   - 写入 MCP 配置和规则文件。
   - 对本机特有路径做映射或提示。

5. **健康检查**
   - 检查 Claude Code / Codex 是否存在。
   - 检查 Claude Code / Codex 是否已登录。
   - 检查声明中的资源是否已安装。
   - 检查 MCP command 是否可执行。
   - 检查规则文件是否落到正确位置。
   - 输出成功、警告、失败三类结果。

6. **会话续接入口**
   - 不恢复原始 session 文件。
   - 恢复 handoff / checkpoint / plan 等项目产物。
   - 在项目维度展示可续接工作。
   - 生成给 Claude/Codex 的续接提示词。

7. **MCP 恢复策略标记**
   - MCP 配置可自动恢复。
   - MCP 依赖可检测。
   - MCP 本地状态需按类型标记。
   - MCP 外部授权只做引导。

### P0 不做

1. **不把 AI 工具本体安装器作为核心产品**
   - P0 必须检测 Claude Code / Codex 是否存在。
   - P0 可以通过 GUI 执行轻量安装/修复能力。
   - P0 不维护一个完整 EchoBird 式装机平台。

2. **不做 Provider 路由和切换**
   - 不复刻 CC-Switch。
   - 可以同步或读取其配置，但不把 Provider 管理作为核心功能。

3. **不做多账号配额管理**
   - 不复刻 Cockpit Tools。
   - 后续可以集成其数据。

4. **不迁移原始登录态**
   - 不跨设备复制 OAuth token、auth.json、cookie、设备绑定凭证。
   - 新机登录由用户在官方工具内完成。
   - Agent-Deck 只恢复配置和工作环境，不绕过认证。

5. **不直接同步原始 session 文件**
   - P0 可以恢复 handoff / checkpoint / plan。
   - P0 不复制 Claude / Codex 内部 session 数据库或 jsonl 作为主要恢复方式。
   - 可以参考 CC-Switch 的会话备份能力，但最终恢复入口应是结构化产物和续接提示。
   - 原始 session 解析和自动提取可放到后续阶段增强。

---

## 八、核心对象分层

新机还原时，所有内容分为三层。

### 1. 可自动还原

这些是 P0 的主体：

- Skills
- 插件
- MCP server 声明
- 全局规则：`CLAUDE.md`、`AGENTS.md`
- 自定义命令 / prompts
- 非敏感偏好配置
- 项目级 `.agent-deck/` 模板和规则
- Agent 自身记忆文件
- handoff / checkpoint / plan 等 session 产物

特点：

- 可声明。
- 可版本化。
- 可 diff。
- 可在新机重建。

### 2. 需手动确认

这些不能盲目覆盖：

- 包含 env 的 MCP 配置
- MCP 本地状态、索引、向量库、代码图谱
- 可能包含 API key 的 settings/config
- 绝对路径
- 本机 runtime 路径
- 已存在但内容不同的规则文件
- 用户本地改过的插件或 Skill

处理方式：

- 默认进入 diff 视图。
- 标记风险原因。
- 需要用户逐项确认。

### 3. 明确排除

这些 P0 不同步：

- 登录态和 auth token
- SQLite 数据库
- 缓存目录
- 日志
- 原始 session 历史
- OAuth cookie
- 浏览器登录态
- 临时文件
- 机器指纹或设备绑定文件

处理方式：

- 扫描时识别，但默认列入 ignored。
- UI 中解释为什么不还原。

---

## 九、声明文件草案

建议 P0 使用一个主文件：

```json
{
  "schema_version": "0.1",
  "profile": {
    "id": "default",
    "name": "My Agent Deck",
    "created_at": "2026-06-26T00:00:00Z",
    "updated_at": "2026-06-26T00:00:00Z"
  },
  "targets": {
    "claude-code": {
      "enabled": true,
      "min_version": null
    },
    "codex": {
      "enabled": true,
      "min_version": null
    }
  },
  "environment": {
    "tools": [
      { "id": "git", "required": true },
      { "id": "node", "required": true },
      { "id": "python", "required": false },
      { "id": "claude-code", "required": true, "installer": "external-or-command" },
      { "id": "codex", "required": true, "installer": "external-or-command" }
    ]
  },
  "accounts": [
    {
      "target": "claude-code",
      "restore": "manual-login",
      "status_check": "detect-only"
    },
    {
      "target": "codex",
      "restore": "manual-login",
      "status_check": "detect-only"
    }
  ],
  "skills": [
    {
      "id": "storage-analyzer",
      "name": "storage-analyzer",
      "source": {
        "type": "local",
        "path": "skills/storage-analyzer"
      },
      "targets": ["codex"],
      "install": {
        "mode": "copy",
        "destination": "~/.codex/skills/storage-analyzer"
      }
    }
  ],
  "plugins": [
    {
      "id": "my-plugin",
      "source": {
        "type": "git",
        "url": "https://github.com/example/my-plugin",
        "rev": "main"
      },
      "targets": ["claude-code", "codex"]
    }
  ],
  "mcp_servers": [
    {
      "name": "context7",
      "command": "npx",
      "args": ["-y", "@upstash/context7-mcp"],
      "env": {},
      "targets": ["claude-code", "codex"],
      "state": {
        "restore": "none",
        "reason": "stateless MCP"
      }
    }
  ],
  "memories": [
    {
      "id": "global-agent-memory",
      "type": "agent-native",
      "source": "memory/global.md",
      "targets": ["claude-code", "codex"]
    },
    {
      "id": "agentmemory-mcp",
      "type": "mcp-state",
      "mcp_server": "agentmemory",
      "restore": "manual-or-provider-specific"
    }
  ],
  "handoffs": [
    {
      "id": "agent-deck-new-machine-restore",
      "project": "Agent-Deck",
      "source_machine": "desktop-win",
      "source_workspace": "F:/work/AI/workspace/Agent-Deck",
      "path": "handoffs/agent-deck-new-machine-restore.md",
      "status": "in_progress",
      "next_action": "continue product discussion for new-machine restore"
    }
  ],
  "rules": [
    {
      "id": "global-claude-rules",
      "source": "rules/CLAUDE.md",
      "destination": "~/.claude/CLAUDE.md",
      "targets": ["claude-code"],
      "merge": "manual"
    },
    {
      "id": "global-codex-rules",
      "source": "rules/AGENTS.md",
      "destination": "~/.codex/AGENTS.md",
      "targets": ["codex"],
      "merge": "manual"
    }
  ],
  "ignored": [
    {
      "path": "~/.codex/auth.json",
      "reason": "login state is machine-bound and must be recreated on the new device"
    }
  ]
}
```

这个格式的核心不是一次性设计完美，而是先满足四件事：

- 能描述资源是什么。
- 能描述资源来自哪里。
- 能描述资源要安装到哪个工具。
- 能让恢复过程可预览、可确认、可回滚。

---

## 十、新机还原流程

### Step 1：旧电脑导出

用户在旧电脑运行：

```text
Agent-Deck → Scan Environment → Scan Agent State → Review → Export → Commit/Push
```

系统行为：

1. 扫描基础工具和依赖。
2. 扫描本机 Claude Code / Codex。
3. 扫描 Skills、plugins、MCP、rules、prompts、记忆文件。
4. 识别会话续接产物，而不是直接打包原始 session。
5. 识别可还原资源、需手动确认资源、明确排除资源。
6. 生成恢复声明。
7. 将本地自定义 Skills / rules / prompts / memory / handoffs 复制到 Agent-Deck repo。
8. 用户确认后 commit + push。

### Step 2：新电脑连接

用户在新电脑运行：

```text
Agent-Deck → Connect Git Repo → Pull Profile
```

系统行为：

1. 拉取同步仓库。
2. 读取 profile。
3. 检测本机 Claude Code / Codex 安装状态。
4. 检测 Git、Node、Python、包管理器等基础依赖。
5. 检测 Claude Code / Codex 登录状态。
6. 检测目标目录权限。
7. 生成 restore plan。

### Step 3：恢复前预览

UI 展示：

- 将检查或修复的基础工具
- 将新增的 Skills
- 将新增的插件
- 将写入的 MCP server
- 将检查或安装的 MCP 依赖
- 将写入/合并的规则文件
- 将恢复的 Agent 记忆
- 将恢复的 handoff / checkpoint / plan
- 需要用户手动填写的 env
- 无法自动恢复的登录态
- 需要用户重新授权的 MCP
- 本机缺失的依赖 command

用户可以：

- 全部恢复
- 分组恢复
- 单项跳过
- 只预览底层动作，不自动执行

### Step 4：执行恢复

系统行为：

1. 创建备份。
2. 写入目标文件。
3. 安装或复制资源。
4. 更新 Claude/Codex 配置。
5. 恢复记忆文件和 handoff 产物。
6. 引导用户完成登录和 MCP 授权。
7. 记录 restore log。

### Step 5：健康检查

输出三类状态：

- 成功：资源已就位。
- 警告：资源已写入，但 command/env/版本可能有问题。
- 失败：资源未恢复，需要用户处理。
- 待人工：登录、授权、密钥、外部服务状态需要用户完成。

---

## 十一、MVP UI 页面

P0 只需要四个核心页面。

### 1. 当前电脑

显示本机检测结果：

- Claude Code：已安装 / 未检测到
- Codex：已安装 / 未检测到
- Claude Code：已登录 / 未登录 / 未知
- Codex：已登录 / 未登录 / 未知
- Git / Node / Python：已就绪 / 缺失
- 已发现 Skills 数量
- 已发现插件数量
- 已发现 MCP server 数量
- 已发现 Agent 记忆数量
- 已发现会话续接产物数量
- 已发现规则文件
- 有风险项数量

### 2. 甲板声明

显示同步仓库中的 profile：

- 当前 profile 名称
- 最近更新时间
- 最近提交
- 包含哪些目标工具
- 包含哪些资源分组

### 3. 恢复计划

核心页面：

- Added
- Changed
- Missing
- Conflicts
- Skipped
- Requires manual input
- Requires login
- Requires MCP authorization

每项资源都能展开查看来源、目标、操作、风险。

### 4. 健康检查

恢复后展示：

- 安装成功项
- 配置成功项
- MCP command 检测结果
- MCP 状态/授权检测结果
- 记忆恢复结果
- handoff / checkpoint 恢复结果
- 需要重新登录的工具
- 需要重启 Claude/Codex 的提示

---

## 十二、P0 成功标准

新机还原方向是否成立，取决于一个非常具体的体验：

> 用户拿到一台新电脑，打开 Agent-Deck，先补齐基础工具，再完成官方登录，然后连接自己的 Git 仓库，预览并执行恢复。十分钟内，新电脑具备旧电脑 80% 以上的 AI Agent 工作能力。

这个 80% 包括：

- 常用 Skills 已恢复。
- 常用插件已恢复。
- MCP 配置已恢复或清楚提示需要补 env。
- CLAUDE.md / AGENTS.md 已恢复或进入人工合并。
- 自定义 prompts / commands 已恢复。
- Agent 自身记忆已恢复。
- MCP 记忆/工具的配置已恢复，并明确哪些状态需要重新授权或重建。
- 未完成工作的 handoff / checkpoint / plan 可以被看到，并能生成续接提示词。
- 项目级规则可以随 Git 项目一起恢复。
- 用户知道哪些内容不能自动迁移，以及为什么。

---

## 十三、后续阶段

新机还原完成后，再进入两个后续方向：

### Phase 2：多机持续同步

解决：

- A 机器新增 Skill，B 机器如何快速感知并应用。
- 多端都改了规则文件如何合并。
- Git repo 的 pull/rebase/conflict 如何在 GUI 中处理。

### Phase 3：Session 续接与记忆

解决：

- Stop Hook + Daemon 自动提取 checkpoint。
- `.agent-deck/session-index.json` 作为消费入口。
- handoff / plan / ADR 的跨设备恢复。
- Memory MCP 是集成还是自研。
- MCP 本地状态和外部授权的恢复策略。

---

## 十四、当前结论

Agent-Deck 的 P0 应该明确聚焦新机还原的三层链路：

1. **基础工具就绪**：参考 EchoBird 的开源实现，自研最小可用的 Claude Code、Codex、Git、Node、Python 检测与安装/修复能力。
2. **账号、技能、插件、会话入口恢复**：不复制登录态，但引导登录；参考 CC-Switch 的开源实现，自研技能管理、会话备份参考能力；用 handoff/checkpoint 而不是原始 session 支撑续接。
3. **记忆与 MCP 恢复**：恢复 Agent 自身记忆；对外挂 MCP 进行配置恢复、依赖检查、状态/授权分级处理。

简化表达：

**新机还原 = 从旧电脑提取 AI Agent 工作环境声明，在新电脑安全、可预览、可回滚地重建基础工具、账号入口、技能插件、会话续接材料、记忆和 MCP 能力。**

这条路径最适合作为 MVP，因为它：

- 痛点明确。
- 边界更清晰：参考开源实现，但核心恢复模型由 Agent-Deck 自研。
- 不依赖脆弱的原始 session 复制。
- 不需要立刻解决多端冲突。
- 能自然扩展到持续同步和 session 续接。
