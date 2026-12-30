# dsh-learnbranch 技术设计方案

> 版本：v0.1（设计评审稿）
> 目标宿主：DeepSeek Harness（`dsh` Web & Electron Desktop）
> 本文记录早期架构设计，当前功能、运行环境及数据流以 [README](../README.md) 为准。

---

## 1. 产品定位与核心工作流

`dsh-learnbranch` 将 LearnBranch 的核心认知工作流——**「树状分支探索 → 祖先链上下文隔离 → 人工审校再入库 → 会话级整理与图谱交付」**——以原生双面插件（Node Host + Web Client）的形态融入 DeepSeek Harness（`dsh`）。

相比早期独立 Tauri 桌面版，本版本从零重构，重点带来三项能力跃迁：
1. **从纯单轮问答升级为完整 Agent 探索**：每个学习节点背后都是一个一等 DSH Agent Session，具备联网搜索、读取本地文件/代码库、思考过程折叠、工具调用审批与流式输出能力，且自动复用用户在 DSH 中已配置的全部模型与凭据。
2. **从“仅独立软件”升级为混合形态**：既提供完整的三栏「阅读优先」独立全局工作区，又能在 DSH 普通对话中针对任意 AI 回答或划词选区一键分叉导入学习树。
3. **从“旧版平铺格式”升级为清晰的双层分离架构**：探索态（原始 Agent 轨迹、树拓扑、待审校草稿）与沉淀态（用户知识库 / Obsidian Vault）彻底解耦，只有人工确认的知识才进入个人知识库。

### 1.1 端到端认知工作流

```mermaid
flowchart LR
  A["普通 DSH 对话\n回答操作 / 划词选区"] -->|"一键分叉导入\n按精确 SessionSeq 截断"| C
  B["LearnBranch 全局面板\n新建学习主题"] -->|"创建根 Agent Session\norigin='side'"| C
  C["分支节点探索态\n嵌入式 DSH Agent 对话\n多轮追问 + 工具调用"] -->|"随时点击\n生成/审校节点笔记"| D["AI 提炼草稿\n双栏 Markdown 审核编辑"]
  D -->|"确认入库"| E["外部知识库 Vault\n按树分目录 Markdown\n+ JSON Canvas 1.0"]
  C -->|"从当前节点开子分支"| F["原生 Fork 父 Session\n继承工具证据链\n+ 注入父节点人工定稿"]
  F --> C
  E -->|"跨分支显式汇聚"| G["AI 会话整理\n学习顺序 / 核心洞察 / 未解问题"]
  G --> E
```

---

## 2. 总体系统架构

插件作为一个标准的 DSH Bundle（`dsh-learnbranch`）分发，通过 `package.json` 的 `dsh.bundle` 与 `dsh.client` 同时注册 Host 侧（Node.js / Cordis）与 Client 侧（浏览器 React / Cordis）两个半区。

```mermaid
flowchart TD
  subgraph Client["浏览器 / Desktop WebView (Client Half)"]
    UI_NAV["左侧导航入口\nsidebar.panellist"]
    UI_MAIN["LearnBranch 全局工作区\nmain[key='learnbranch']"]
    UI_CHAT_HOOK["普通对话桥接\nassistant-actions & selection-actions"]
    UI_EMBED["嵌入式节点对话\nSessionProvider + conversation.content"]
    UI_REVIEW["Markdown 审校编辑器\n草稿对比 / 预览 / 文件名"]
    UI_GRAPH["右侧紧凑图谱\nCytoscape.js"]
    CLI_STORE["客户端状态层\nTreeStore + RPC Client + SSE"]

    UI_NAV --> UI_MAIN
    UI_MAIN --> UI_EMBED
    UI_MAIN --> UI_REVIEW
    UI_MAIN --> UI_GRAPH
    UI_MAIN --> CLI_STORE
    UI_CHAT_HOOK --> CLI_STORE
  end

  subgraph Transport["DSH 认证传输层"]
    RPC["ctx.connection.rpc\nchannel: '/learnbranch'"]
    SSE["ctx.connection.fetch\nGET /api/learnbranch/events"]
    DSH_SESS_WIRE["DSH 原生 Session 流\nctx.sessions.retain()"]
  end

  subgraph Host["Node.js Host (Host Half)"]
    H_CTRL["LearnBranchService\n核心编排 / 会话锁 / 事务"]
    H_FORK["BranchSessionAdapter\n根创建 / 精准 Fork / 定稿注入"]
    H_NOTE["NoteExtractor & Organizer\n基于 ctx.llm 提炼草稿与整览"]
    H_STATE["StateStore\n~/.dsh/learnbranch/ 树索引与草稿"]
    H_VAULT["VaultExporter\nMarkdown / Canvas / 整支导出 / 回收站"]
    H_PROMPT["PromptPolicy\nLearnBranch 节点专属引导段"]

    H_CTRL --> H_FORK
    H_CTRL --> H_NOTE
    H_CTRL --> H_STATE
    H_CTRL --> H_VAULT
  end

  subgraph DSH_Core["DSH 宿主原生服务"]
    S_SC["ctx.sessionController & ctx.agents"]
    S_SD["ctx.sessionData & ctx.sessionQuery"]
    S_LLM["ctx.llm & ctx.agentDefaultModel"]
    S_SP["ctx.systemPrompt"]
    S_WS["ctx.workspaceRegistry"]
  end

  CLI_STORE <--> RPC
  SSE --> CLI_STORE
  UI_EMBED <--> DSH_SESS_WIRE

  RPC <--> H_CTRL
  H_CTRL --> SSE
  H_FORK --> S_SC
  H_FORK --> S_SD
  H_FORK --> S_WS
  H_NOTE --> S_LLM
  H_PROMPT --> S_SP
```

### 2.1 包清单与挂载结构

```text
dsh-learnbranch/
├─ package.json                  # 声明 dsh.bundle + dsh.client + engines.dsh
├─ cordis.patch.yml              # 挂载 Host 插件行（client 由 client-modules 自动发现）
├─ tsconfig.json                 # Host / Client / Shared 类型检查配置
├─ scripts/
│  └─ build-client.mjs           # 产出符合 window.__ModuleLoader__.load 协议的 client bundle
├─ docs/
│  └─ design.md                  # 本设计文档
├─ src/
│  ├─ shared/                    # 前后端共享的纯 TypeScript 领域类型、Zod Schema 与 RPC 契约
│  │  ├─ types.ts
│  │  ├─ rpc-contract.ts
│  │  └─ tree-utils.ts
│  ├─ host/                      # Node Host 插件半区
│  │  ├─ index.ts                # Cordis 插件入口（Config schema + apply / Service）
│  │  ├─ service.ts              # LearnBranchService 核心编排与操作串行锁
│  │  ├─ rpc-server.ts           # ctx.connection.rpc.handle('/learnbranch') & SSE
│  │  ├─ branch-session.ts       # DSH Agent Session 根创建、精准 Fork、定稿注入
│  │  ├─ prompt-policy.ts        # ctx.systemPrompt 专属段落与审校定稿上下文格式化
│  │  ├─ state-store.ts          # 插件运行态存储（树拓扑、节点映射、待审草稿）
│  │  ├─ note-extractor.ts       # 从节点 Agent 轨迹提炼结构化 Markdown 笔记草稿
│  │  ├─ organizer.ts            # 会话级 Learning Map 整理与校验
│  │  ├─ vault-exporter.ts       # 外部知识库写入、目录管理、版本冲突校验、回收站
│  │  ├─ canvas-builder.ts       # JSON Canvas 1.0 确定性布局生成器
│  │  └─ directory-browser.ts    # 供 Web 端选择外部 Vault 目录的安全浏览接口
│  └─ client/                    # Web Client 插件半区
│     ├─ index.ts                # 注册 Slots、Locale、Store、RPC 客户端
│     ├─ rpc-client.ts           # 基于 ctx.connection.rpc.call + SSE 的类型安全客户端
│     ├─ store.ts                # Zustand / SnapshotStore 视图与树状态管理
│     ├─ components/
│     │  ├─ LearnBranchPanel.tsx # 三栏全局主面板
│     │  ├─ TreeListSidebar.tsx  # 左栏：学习树列表、搜索、筛选、新建树
│     │  ├─ NodeWorkspace.tsx    # 中栏：面包屑、探索态/审校态切换、元数据栏
│     │  ├─ EmbeddedNodeChat.tsx # 中栏探索态：SessionProvider + conversation.content
│     │  ├─ NoteReviewEditor.tsx # 中栏审校态：双栏 Markdown 编审、预览、确认入库
│     │  ├─ GraphNavigator.tsx   # 右栏：Cytoscape 分支图谱、图例、缩放、折叠
│     │  ├─ CreateBranchModal.tsx# 创建子分支弹窗（短标题 + 完整问题 + 节点类型）
│     │  ├─ OrganizeModal.tsx    # 会话整理与 Canvas 导出弹窗
│     │  ├─ ChatBridgeActions.tsx# 普通对话中的回答操作与划词操作按钮
│     │  └─ VaultSetupDialog.tsx # 首次配置 Vault 路径与目录浏览弹窗
│     └─ styles/
│        └─ learnbranch.css      # 限定在 [data-learnbranch-root] 作用域的样式与水彩/暗色变量
└─ tests/
   ├─ host/                      # Vitest 单元测试（树拓扑、Fork 切割、Canvas、Vault 冲突）
   └─ client/                    # Vitest 组件与图谱布局测试
```

### 2.2 关键打包与模块边界约定

1. **`package.json` 清单约定**：
   - 声明 `"dsh": { "manifestVersion": 1, "bundle": { "patch": "./cordis.patch.yml" }, "client": { "platform": "web", "inject": [...] } }`。
   - 声明 `"exports": { ".": "./lib/index.js", "./client": "./lib/client.js" }`。
   - 宿主共享的 `@deepseek-ai/*` 服务包置于 `peerDependencies` 与 `devDependencies`（保证运行时命中 DSH 宿主同一实例），独立无状态第三方依赖（如 `cytoscape`、`react-markdown`、`yaml`）置于 `dependencies` 并打入对应 bundle。
2. **Client Bundle 构建规范**：
   - 输出格式必须包装为 `window.__ModuleLoader__.load({ id: 'dsh-learnbranch', factory(require) { ... }, meta() { ... } })`。
   - **严格 external 平台共享模块**（`PLATFORM_MODULES`：`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@deepseek-ai/cordis`、`zod`、`@deepseek-ai/dsh-client-store`、`@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-ui-primitives`），避免出现双 React 实例导致 hooks 异常。
   - 客户端插件通过 Cordis `inject`（`slots`、`layout`、`sessions`、`uiConversation`、`connection`、`locale`、`uiWorkspace`、`theme`）消费宿主服务，不直接运行时 import 宿主内部功能包实现。

---

## 3. DSH Agent 会话生命周期与分支隔离设计

这是本插件最核心的技术设计。所有机制均基于已验证的 DSH 源码接口实现。

### 3.1 避免污染原左侧会话列表：`origin: 'side'`

DSH 源码中，`ApiSessionList`（`packages/api/session-controller/src/list.ts`）与 `ui-workspace`（`packages/client/ui-workspace/src/client/tree.ts`）原生过滤掉了 `origin === 'side'` 与 `origin === 'subagent'` 的会话。

因此，LearnBranch 创建的**每一个节点 Session（包括根节点和所有子分支节点）**均在 `SessionHeaderMeta` 中显式标记：
- `origin: 'side'`
- `parentSession: <父节点或来源普通对话的 SessionId>`（根节点从零新建时可省略）
- `cwd: <学习树绑定的工作目录，默认取当前 Workspace 目录或插件配置目录>`
- `agentPreset: <继承自来源会话或当前默认 Agent Preset>`

收益：
- 无论一棵学习树生长出 5 个还是 50 个分支，DSH 左侧原本的普通对话列表保持 100% 干净。
- 所有节点依然是完整的一等 DSH Agent Session，重启 DSH 后可通过 `ctx.sessionController.resolveAgent(sessionId)` 随时按需冷恢复。

### 3.2 三种节点创建路径

#### 路径 A：从零新建学习树（创建根节点）
- 校验标题、根问题、绑定工作目录（`cwd`）及模型/Preset。
- 通过 `ctx.sessionData.create(sessionId, { cwd, origin: 'side', agentPreset })` 创建持久化 Session 数据，再调用 `ctx.agents.createFromData(data, { mode: 'create', agentOptions, setup })` 挂载 `installModelSelection(agentCtx)` 与 `ctx.get('agentPresets')?.mount(agentCtx, resolvedPresetId)`。
- 写入树元数据与根节点记录后，通过 `agent.followup(createUserMessage({ content: [{ type: 'text', text: fullQuestion }], source: { kind: 'user' } }))` 启动根探索轮次。

#### 路径 B：从普通 DSH 对话一键分叉导入（混合入口）
用户在普通对话中触发以下两个入口之一：
- **回答下方操作按钮**（`conversation.chat.assistant-actions`）：直接获得 `{ sessionId, messageId }`。
- **划词浮条按钮**（`conversation.chat.selection-actions`）：获得 `{ sessionId, readText() }`，同时由客户端读取当前会话最新已定稿消息或选中区所属消息。

Host 侧执行精确 Fork：
1. 调用 `ctx.sessionController.forkSession(sourceSessionId, plan)`。
2. 在 `plan(source)` 中读取 `source.data.readEvents(...)`：
   - 若指定了 `messageId`，定位该 `assistant/message` 所在轮次的 `turn/end`（若尚未结束则取该消息自身 `seq`），以 `{ kind: 'exact', seq }` 作为切割边界。这样即使原对话后续又聊了很多无关话题，导入的分支上下文依然精确停在那一轮。
   - 若未指定 `messageId`，取 `{ kind: 'latest-completed-turn' }`（回退 `{ kind: 'latest-started' }`）。
3. `meta: { origin: 'side', parentSession: sourceSessionId }`。
4. `beforePresetMount` 清空父会话排队输入（`agent.inbox.clear()`），设置节点标题。
5. `afterPresetMount` 清理继承的未完成 `todo/write`、`plan/mode`、`goal/change`（避免主对话的任务/计划模式泄露到学习分支）。
6. 自动新建一棵学习树（或追加到用户选定的现有学习树），若带有划词文本，自动将其作为引用片段带入新节点的追问或输入框，并通知前端切换至 `ctx.layout.selectPanel('learnbranch')` 聚焦该节点。

#### 路径 C：在 LearnBranch 内从父节点创建子分支（嵌套 Fork）
与 `sidechat` 插件不同，LearnBranch 直接调用底层 `ctx.sessionController.forkSession(parentNode.sessionId, plan)`，天然支持**任意深度的树状嵌套 Fork**（Root → L1 → L2 → L3...）：

```mermaid
sequenceDiagram
  participant U as 用户(Client)
  participant H as LearnBranchService(Host)
  participant SC as ctx.sessionController
  participant A as 子节点 Agent

  U->>H: branch.create(parentNodeId, shortTitle, fullQuestion, questionType)
  H->>H: 获取树级操作锁 & 校验节点上限(默认50)
  H->>SC: forkSession(parentSessionId, plan)
  Note over SC: 复制父前缀至 latest-completed-turn<br/>追加 session/end-seed 与 fork closers<br/>meta: { origin: 'side', parentSession }
  SC->>A: beforePresetMount: 清空继承 inbox & 设标题
  SC->>A: afterPresetMount: 清理继承 todo/plan/goal
  SC-->>H: 返回 childSessionId
  alt 父节点已有人工审校确认后的定稿笔记
    H->>A: agent.inject(父节点人工审校定稿, form: 'recall')
  end
  H->>H: 持久化新节点到 StateStore & 广播 SSE
  H->>A: agent.followup(fullQuestion)
  H-->>U: 返回新节点(含 childSessionId)
  U->>U: 选中新节点 & setInheritedHistoryFolded(true)
```

### 3.3 父节点人工审校定稿的注入策略（关键设计）

分支继承父会话日志，并注入已确认的父笔记。若外部文件被改动，使用上次确认的缓存。无法取得定稿时先请用户核对，避免把外部编辑当作定稿。
1. **保持 KV Cache 前缀命中**：绝不篡改父 Session 已继承的历史事件前缀，而是在 `session/end-seed` 之后追加注入。
2. **遵循 DSH“模型可见即已记录”原则**：通过 `agent.inject(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'learnbranch-review', form: 'recall' } }))` 落入子会话事件日志，确保重启恢复后模型仍能稳定看到该结论。
3. **语义明确、不干扰阅读**：
   - 使用 DSH 标准 `ContextForm: 'recall'`，并声明自定义 `MessageSourceMap['learnbranch-review']`。
   - 注入正文采用清晰 XML 结构：
     ```markdown
     <learnbranch_verified_parent_note node_id="..." title="...">
     以下是用户对父节点探索结果进行人工审校与修订后的权威定稿笔记。
     如果本定稿与上方原始探索过程存在细微出入，请以本定稿结论为准，同时可参考上方原始工具调用证据继续深入当前分支问题。

     {confirmedNoteMarkdown}
     </learnbranch_verified_parent_note>
     ```
   - 若父节点尚未审校入库（仍处于探索态），则不注入该块，直接以父原始轨迹继续。

### 3.4 LearnBranch 专属系统提示词与默认安全策略

通过 `ctx.systemPrompt.section({ name: 'learnbranch:policy', ... })` 仅对 **属于 `LearnBranchStore` 的节点 Session** 注入轻量引导段：
- 说明当前处于分支式深度学习树中，回答应逻辑清晰、结构化、便于后续提炼为知识笔记。
- 默认采用**只读探索原则**：优先通过读文件、搜索、只读命令核实事实；除非用户在当前节点明确要求修改代码或创建文件，否则不要主动改动工作区文件。
- 注意与 `sidechat:policy` 兼容：若宿主同时加载了实验性 `sidechat` 插件，通过 `system-prompt/assemble` 避免对 LearnBranch 节点重复叠加冗余的 sidechat 提示段。

---

## 4. 全新双层数据模型与磁盘布局

摆脱旧版 Tauri 兼容性包袱后，数据架构分为职责完全清晰的两层：

### 4.1 第一层：插件私有运行态层（探索态与索引真源）

默认位于 `$DSH_HOME/learnbranch/`（可通过插件 `Config.dataDir` 覆盖）：

```text
~/.dsh/learnbranch/
├─ index.json                       # 所有学习树的轻量目录索引（加速左侧树列表加载）
└─ trees/
   └─ <treeId>/
      ├─ tree.json                  # 整棵树的拓扑结构、节点元数据、与 DSH SessionId 的映射
      ├─ drafts/
      │  └─ <nodeId>.md             # 待人工审校的 Markdown 笔记草稿（未入库前仅存于此）
      └─ organizer/
         ├─ latest-map.json         # 最新 AI 整理出的结构化 LearningMapDraft
         └─ _failed/                # 整理失败时仅记录时间、树 ID 和失败原因
```

> **为什么选每个树一份 `tree.json` + 独立草稿文件？**
> - 单棵学习树通常在 1～50 个节点规模，一份 `tree.json` 读写原子性极易保证（写临时文件 + `fs.rename` 原子替换），无原生 SQLite C++ ABI 跨平台编译负担（对 `dsh plugin add` 第三方纯 JS/TS 插件至关重要）。
> - 所有 Agent 原始聊天记录、思维链、工具调用结果均由 DSH 自身的 `SessionPersistence` 负责持久化，插件**绝不重复拷贝聊天日志**，只存 `sessionId` 引用。

#### 核心 TypeScript 数据结构（`src/shared/types.ts`）

```ts
export type TreeStatus = 'active' | 'organized' | 'archived'

export type QuestionType =
  | 'root'
  | 'prerequisite'   // 前置概念
  | 'clarification'  // 概念澄清
  | 'deepening'      // 深入追问
  | 'application'    // 实践应用
  | 'challenge'      // 质疑反驳

export type LearningStatus = 'todo' | 'exploring' | 'understood' | 'uncertain'

export type ReviewStatus =
  | 'exploring'      // 探索中（尚未生成笔记草稿）
  | 'draft_ready'    // 已有待审校草稿（未入库或有未提交改动）
  | 'confirmed'      // 已人工确认并同步至外部知识库
  | 'outdated'       // 入库后节点又进行了新对话，提醒用户可重新提炼更新

export interface LearningTree {
  readonly schemaVersion: 2
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly rootNodeId: string
  readonly cwd: string                      // 绑定的工作目录（供 Agent 工具执行）
  readonly vaultFolderName: string          // 外部知识库下的子目录名（安全清洗后）
  readonly originSource?: {                 // 若从普通 DSH 对话导入，记录源头
    readonly sessionId: string
    readonly messageId?: string
    readonly cutSeq: number
    readonly excerpt?: string
  }
  readonly status: TreeStatus
  readonly createdAt: string
  readonly updatedAt: string
  readonly latestSummaryFile?: string       // 相对树知识库目录的路径
  readonly latestCanvasFile?: string        // 如 map.canvas
  readonly nodes: Record<string, LearningNode>
}

export interface LearningNode {
  readonly id: string
  readonly treeId: string
  readonly parentId: string | null
  readonly sessionId: string                // 关联的 DSH Agent SessionId
  readonly forkCutSeq?: number              // 从父 Session 切割时的 seq
  readonly shortTitle: string               // 图谱展示短标题（<= 60 字符）
  readonly initialPrompt: string            // 开分支时的完整问题描述
  readonly questionType: QuestionType
  readonly learningStatus: LearningStatus
  readonly reviewStatus: ReviewStatus
  readonly excerpt?: string                 // 划词导入时的原文引用
  readonly injectedParentNoteRev?: number   // 创建时注入的父节点定稿版本号
  readonly confirmedNote?: {                // 已审校入库快照信息
    readonly revision: number
    readonly fileName: string               // nodes/ 下的可读文件名，如 02-ownership.md
    readonly confirmedAt: string
    readonly contentSha256: string          // 用于检测外部 Obsidian 编辑器修改冲突
    readonly lastSyncedTurn: number         // 审校时对应的 Session 轮次号
  }
  readonly createdAt: string
  readonly updatedAt: string
}
```

### 4.2 第二层：外部知识沉淀层（Markdown / Obsidian Vault）

用户配置一个本地知识库根目录（`vaultPath`，可直接指向 Obsidian Vault 或其子目录）。**只有经过人工审核确认的操作**才会向此目录写入，按学习树分文件夹组织：

```text
<vaultPath>/
└─ <treeFolderName>/                      # 如 "Rust 内存安全与所有权"
   ├─ index.md                            # 学习树总览入口（自动维护结构树 WikiLink、摘要与状态）
   ├─ map.canvas                          # 标准 JSON Canvas 1.0（Obsidian 可直接打开关系图）
   ├─ nodes/
   │  ├─ 01-什么是所有权模型.md            # 仅包含已人工审校确认的节点笔记
   │  ├─ 02-借用检查器如何工作.md
   │  └─ 03-生命周期省略规则.md
   ├─ summaries/
   │  └─ summary-20261219-1430.md         # 会话级 AI 整理报告（带 [[WikiLink]] 溯源）
   ├─ branches/
   │  └─ 借用检查器-整支合集.md            # 某节点及其全部后代的派生合并笔记
   └─ .trash/
      └─ 20261219T143500Z-<nodeId>/       # 删除已入库节点时的可恢复暂存目录
```

#### 节点 Markdown 文件规范（`nodes/<fileName>.md`）
```markdown
---
learnbranch_schema: 2
tree_id: tree-xxx
node_id: node-xxx
parent_node_id: node-root
session_id: session-xxx
question_type: deepening
learning_status: understood
revision: 2
confirmed_at: 2026-12-19T14:30:00Z
---

# 借用检查器如何工作

> 所属主题：[[../index|Rust 内存安全与所有权]] · 上级节点：[[01-什么是所有权模型]]

（此处为用户经人工审校、删改确认后的 Markdown 正文）
```

特点：
- **Obsidian 零配置原生友好**：相对路径 WikiLink、干净的 YAML Frontmatter、确定性层次坐标的 `map.canvas`（指向实际 `nodes/*.md` 与 `summaries/*.md` 文件节点）。
- **外部编辑冲突保护**：再次更新已入库文件前，校验磁盘文件的 SHA-256 与 `confirmedNote.contentSha256`；若用户在 Obsidian 中手动修改过该文件，拒绝静默覆盖，弹出三向对比/冲突解决选项（加载外部版本 / 覆盖写入 / 另存）。

---

## 5. 笔记草稿提炼、人工审校与会话整理

### 5.1 节点笔记草稿生成（适配“节点内多轮 + 工具调用”）

因为每个节点允许进行多轮追问和工具调用，用户点「生成/审校节点笔记」时，提供两种模式：
1. **一键取最新回答（零额外 Token）**：直接提取本节点最后一个已完成轮次的 Assistant 文本作为草稿初版，立即进入双栏 Markdown 编辑器。
2. **AI 综合提炼本节点** 通过 `ctx.llm.stream()` 发送本节点的用户提问与可见回答，排除工具原始结果、推理内容和继承历史。用户采纳建议后才更新私有草稿。

### 5.2 人工审校与入库闭环
- 编辑器支持宽屏双栏（左侧 Markdown 编辑 / 右侧实时预览）、窄屏上下分栏。
- 支持自定义可读文件名（自动过滤 Windows/macOS/Linux 非法路径字符并避免重名）、设置学习掌握度（`todo` / `exploring` / `understood` / `uncertain`）。
- 用户点击「确认入库」后：
  1. 校验目标文件版本冲突；
  2. 原子写入 `<vaultPath>/<treeFolderName>/nodes/<fileName>.md`；
  3. 自动刷新 `index.md` 目录树；
  4. 可选自动更新 `map.canvas`；
  5. 更新 `node.reviewStatus = 'confirmed'` 与 `confirmedNote` 快照，并清理已提交草稿。
- 若节点入库后用户在探索态继续发起了新的对话轮次，系统通过监听 `turn/end` 自动将状态标为 `outdated`，提示用户有新探索内容待同步到笔记。

### 5.3 会话级整理（Organizer）与 JSON Canvas 导出
- **整理整览（Organize Tree）**：仅汇聚树中**已审校确认的节点**（可选包含探索中节点并显式标注），通过 `ctx.llm.stream()` 生成严格 Zod 校验的结构化 JSON：
  - `learningOrder`：推荐复习顺序与理由
  - `coreInsights`：3~7 条核心洞察（强制引用真实存在的 `sourceNodeIds`，防幻觉）
  - `unresolvedQuestions`：尚未解决或值得继续分叉的开放问题（可在 UI 中一键点击转化为新子分支！）
- 校验失败时绝不写入正式知识库，仅在 `organizer/_failed/` 记录时间、树 ID 和失败原因；校验通过则渲染为带 `[[WikiLink]]` 的版本化 Markdown 写入 `summaries/`。
- **JSON Canvas 1.0 导出**：按前序遍历 + 层级深度生成稳定无重叠坐标，把已确认节点（file node）、可选最新整理报告节点及父子有向边写入 `map.canvas`。
- **整支导出（Export Subtree）**：将选中节点及其全部已确认后代按标题层级合并输出到 `branches/`。

---

## 6. 前后端通信契约（树外插件方案）

为确保在 **DSH Web 与 Electron Desktop 两种载体下均无需修改 DSH 核心代码即可安全通信**，采用 `ctx.connection` 原生通道：

### 6.1 Host 注册的 RPC 通道：`ctx.connection.rpc.handle('/learnbranch', handler)`

所有请求均用 Zod 校验入参，统一返回 `ConnectionRpcResult<T>`：

| 端点 | 用途 |
| --- | --- |
| `config/get` / `config/update` | 读取/更新插件运行时配置（Vault 路径、默认导出行为、主题偏好等） |
| `fs/browseDirs` | 安全的本地目录浏览（用于 Web 端可视化选择外部 Vault 目录与工作目录） |
| `tree/list` / `tree/get` | 获取所有学习树摘要 / 单棵学习树完整拓扑与节点状态 |
| `tree/create` | 新建学习树并创建根 Agent Session（可选立即发送首问） |
| `tree/update` / `tree/archive` / `tree/delete` | 重命名、归档或删除学习树（带回收站保护） |
| `branch/create` | 从指定父节点 Fork 创建子分支节点（含父定稿注入与首问发送） |
| `branch/importFromChat` | 从普通 DSH 对话的指定 `messageId` 或划词文本精确 Fork 并建树/挂接节点 |
| `branch/updateMeta` | 更新节点短标题、问题类型（`questionType`）、掌握度（`learningStatus`） |
| `branch/deleteSubtree` | 删除非根分支及其全部后代（已入库文件移入 `.trash/`，对应 Session 归档） |
| `note/getDraft` / `note/saveDraft` | 读取/暂存节点审校草稿 |
| `note/extractDraft` | 从节点 Agent 轨迹提炼草稿（`mode: 'latest' | 'summarize'`） |
| `note/confirm` | 审核确认并写入外部 Vault（含冲突检测、安全重命名与 `index.md` 更新） |
| `note/resolveConflict` | 冲突处理（采用外部文件 / 强制覆盖 / 另存） |
| `export/organize` | 触发会话级 Learning Map 整理并落盘 |
| `export/canvas` | 重新生成并写入 `map.canvas` |
| `export/subtree` | 整支合并导出到 `branches/` |

### 6.2 实时推送通道：`ctx.connection.fetch.register({ path: '/api/learnbranch/events', ... })`

提供受 DSH 鉴权保护的 SSE 流，主动推送：
- `tree/updated`（新建树、分叉、节点状态变更、普通对话桥接导入完成）
- `node/outdated`（某已确认节点发生了新对话轮次）
- `task/progress`（笔记 AI 提炼、会话整理等长耗时任务的进度与结果）

---

## 7. 前端 UI 布局与 DSH Slot 集成

### 7.1 DSH Slot 挂载清单

| 集成目标 | 使用的 DSH Slot / API | 说明 |
| --- | --- | --- |
| 左侧全局导航入口 | `sidebar.panellist` (`id: 'learnbranch'`) | 渲染树状分支图标与「LearnBranch」标签，支持折叠态与更多菜单自定义 |
| 独立全局主工作区 | `main` (`key: 'learnbranch'`) | 点击导航后占据主内容区，声明子 Slot `learnbranch.conversation`（`scope: 'session'`） |
| 嵌入式节点对话 | `SessionProvider` + `renderFactorySlot('conversation.content', { variant: 'embedded', ... })` | 绑定当前选中节点的 `SessionReference`，零成本复用工具调用、审批卡片、思考块与输入框 |
| 祖先历史默认折叠 | `ctx.uiConversation.binding(ref.binding).setInheritedHistoryFolded(true)` | 在节点视图中默认将 Fork 继承的祖先历史折叠在分割线上方，聚焦当前节点 |
| 普通对话回答一键分叉 | `conversation.chat.assistant-actions` (`id: 'learnbranch-fork'`) | 任意已定稿 AI 回答下方显示「分叉到学习树」按钮，按精确 `messageId` 切割 |
| 普通对话划词一键发散 | `conversation.chat.selection-actions` (`id: 'learnbranch-selection'`) | 选中任意文字后在悬浮条出现「分叉追问」，携带划词引用直接建分支 |
| 全局弹窗层 | `shell.overlay` (`id: 'learnbranch-modals'`) | 承载创建分支弹窗、Vault 选择器与提示 Toast，避免被父容器 overflow 裁剪 |

### 7.2 三栏「阅读优先」工作区布局

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ 顶栏：主题标题 · 外部 Vault 路径状态 · 视图切换[探索对话 | 审校笔记] · 整理/导出 │
├──────────────┬───────────────────────────────────────┬─────────────────────┤
│ 学习树列表    │ 节点主工作区（自适应最大宽度）          │ 紧凑图谱导航         │
│ 220–260 px   │                                       │ 280–340 px (可折叠)  │
│ (可折叠)     │ ┌─ 祖先面包屑：Root > 节点A > 当前节点 ─┐ │                     │
│              │ │  [+ 从此节点开分支] [生成/审校笔记]  │ │  Cytoscape 分支树    │
│ • 搜索/筛选   │ ├───────────────────────────────────┤ │  • 状态着色与图例    │
│ • [+ 新主题] │ │ 探索态：嵌入式 DSH Agent 对话区      │ │  • 祖先链路径高亮    │
│ • 树卡片列表  │ │   (继承历史默认折叠，完整工具/审批)  │ │  • 缩放/自适应/重排  │
│              │ │ 或                                │ │  • 点击节点即切换    │
│              │ │ 审校态：双栏 Markdown 编审 + 预览    │ │  • 状态筛选          │
│              │ │   (文件名 / 掌握度 / 确认入库)      │ │                     │
│              │ └───────────────────────────────────┘ │                     │
└──────────────┴───────────────────────────────────────┴─────────────────────┘
```

### 7.3 主题与视觉融合策略
- 默认遵循 DSH 宿主主题（通过 `useTheme` 响应亮/暗切换，使用 `--dsw-alias-*` 语义变量），保证与 DSH 主界面浑然一体。
- 提供可选的 **「水彩纸阅读风格」** 开关（仅作用于 `[data-learnbranch-root][data-lb-theme="watercolor"]` 容器内部），保留原版 LearnBranch 的沉浸阅读美学且不污染 DSH 外部样式。
- 窄屏响应式策略：保留左右辅助栏折叠按钮（右栏折叠为 48px 竖条），聚焦模式下隐藏左右两栏专注阅读与审校。

---

## 8. 并发、安全与可靠性设计

1. **树级串行操作锁**：同一棵学习树的建分支、删除子树、确认入库、会话整理按 `treeId` 串行化，不同学习树可并行；防止并发写入破坏 `tree.json` 或产生孤儿节点。
2. **原子文件写入**：`tree.json`、`index.md`、节点笔记及 `map.canvas` 均采用「同目录临时文件 → `fs.rename`」原子替换，避免进程意外中断导致文件损坏。
3. **路径遍历防护**：所有用户输入的 `vaultFolderName`、`noteFileName` 经严格白名单清洗与 `path.resolve` 边界校验，确保绝不逃逸出配置的 `vaultPath`。
4. **节点上限与恢复式删除**：单棵树默认软上限 50 节点（可在插件 Config 调整）；根节点禁止从分支菜单删除；删除非根子树时已入库的 Markdown 文件移至 `.trash/` 而非硬删除。
5. **插件配置与凭据安全**：插件本身不存储任何 API Key（完全交由 DSH 凭据与模型适配器管理）；配置通过 Schemastery `Config` 定义，支持在 DSH 插件详情页可视化调整。

---

## 9. 分阶段实施路线图

| 里程碑 | 目标范围 | 验收标准 |
| --- | --- | --- |
| **M0：工程脚手架与 DSH 最小闭环** | 初始化 `package.json`、`cordis.patch.yml`、Host 入口与 Client Loader 打包脚本；挂载 `sidebar.panellist` + `main[key='learnbranch']` + `/learnbranch` RPC 通道 | 在真实 DSH Web 环境中通过 `--patch` 或 `dsh plugin add` 成功加载，左侧栏出现入口，点击打开面板并跑通前后端 RPC 往返 |
| **M1：核心树管理 + DSH Agent 根创建与精准 Fork** | 实现 `StateStore`、`BranchSessionAdapter`（`origin: 'side'` 根创建与嵌套 Fork）、嵌入式 `conversation.content` 渲染（继承历史默认折叠）、右侧 Cytoscape 图谱导航 | 能新建学习树、在节点内多轮追问并调用 DSH 工具、从任意节点开多级子分支且上下文隔离、左侧原会话列表保持干净 |
| **M2：笔记草稿提炼、人工审校与外部 Vault 落盘** | 实现 `NoteExtractor`（取最新回答 / AI 提炼）、双栏 Markdown 审校编辑器、按树分目录的 Vault 写入（`index.md` + `nodes/*.md`）、SHA-256 外部冲突保护、父节点审校定稿自动注入子分支 | 完成「多轮探索 → 提炼草稿 → 人工修改确认入库 → 开子分支自动注入父定稿 → 外部修改触发冲突提示」全链路验收 |
| **M3：普通对话一键桥接 + 会话整理与 Canvas 交付** | 注册 `conversation.chat.assistant-actions` 与 `selection-actions`；实现 `Organizer`（Learning Map 结构化整理与未解问题一键转分支）、JSON Canvas 1.0 导出、整支导出与 `.trash/` 恢复式删除 | 从普通 DSH 对话任意回答/划词一键分叉建树；导出的 `map.canvas` 与 `nodes/*.md` 在 Obsidian 中无报错正常打开 |
| **M4：打磨、测试与打包分发** | 完善水彩/暗色主题适配、响应式折叠、边界与并发单测、补齐 `prepare` 构建脚本与开源许可证、文档与安装指南 | 所有 Vitest 单测与类型检查通过，可通过 `pnpm pack` tarball 或 GitHub 地址直接用 `dsh plugin add` 安装 |

---

## 10. 本地联调

参见 [环境与安装](../README.md#环境与安装) 和 [开发与验证](../README.md#开发与验证)。请使用隔离的测试目录和虚拟学习资料进行联调。
