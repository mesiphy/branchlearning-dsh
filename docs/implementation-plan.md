# dsh-learnbranch 分阶段实施计划（M0 – M4）

> 配套架构设计：[docs/design.md](./design.md)
> 交互原型参考：[prototype/index.html](../prototype/index.html)
> 目标 DSH 版本基线：`@deepseek-ai/dsh@0.3.0-rc.4`（所有 `@deepseek-ai/dsh-*` 子包显式对齐 `0.3.0-rc.4`；`@deepseek-ai/cordis` `~4.2.1`；`@deepseek-ai/schemastery` `~3.20.1`）

---

## 0. 实施与验收

本文记录早期里程碑，当前功能和使用方式见 [README](../README.md)。每一阶段都应核对设计目标、改动范围和测试结果。

- 各阶段的基本要求
  - 运行类型检查、测试和构建校验。
  - 严禁将 `PLATFORM_MODULES`（`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@deepseek-ai/cordis`、`zod`、`@deepseek-ai/dsh-client-store`、`@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-client-ui-dockkit`）打入 `./client` bundle，避免双 React 实例崩溃；
  - 严禁硬编码可调参数（Vault 路径、数据目录、单树节点上限等必须通过 Schemastery `Config` 暴露）；
  - 外部 Vault 目录仅允许人工审校确认或显式导出操作写入，探索态与草稿严格隔离在插件私有数据目录。

---

## 1. 里程碑总览

| 阶段 | 主题 | 核心交付物 | 门禁验收标准 |
| --- | --- | --- | --- |
| **M0** | 工程脚手架、DSH 双面构建与最小闭环 | `package.json`、`cordis.patch.yml`、Host/Client 入口、Client Loader 打包器、`/learnbranch` RPC 骨架、最小全局面板 | `typecheck` + `build` + `test` 全绿；`lib/client.js` 严格符合 `window.__ModuleLoader__.load` 格式且无重复打包 React；Vitest 跑通 Host RPC 往返与 Client Slot 注册 |
| **M1** | 核心树存储 + DSH Agent 根创建/嵌套 Fork + 嵌入式对话与图谱 | `StateStore`、`BranchSessionAdapter`（`origin:'side'` 根创建与嵌套 Fork）、`PromptPolicy`、SSE 推送、三栏 UI + `<SessionProvider>` 嵌入式 `conversation.content` + Cytoscape 紧凑图谱 | 单元测试覆盖树拓扑、串行锁、原子写盘、Fork 清理继承状态（inbox/todo/plan/goal）与多级嵌套；Client 测通节点切换、继承历史默认折叠、动态长出子分支 |
| **M2** | 笔记提炼、双栏 Markdown 审校入库、按树分目录 Vault 与父定稿反哺 | `NoteExtractor`（`latest` / `summarize` 走 `ctx.llm.stream`）、`VaultExporter`（`<vault>/<树名>/index.md` + `nodes/*.md` + SHA-256 冲突检测）、父节点定稿 `form:'recall'` 注入、双栏审校编辑器 | 单测与集成测覆盖草稿隔离、原子写入、路径遍历拦截、SHA-256 外部修改冲突拒写与恢复策略、父节点审校后开子分支自动注入 `recall` 上下文、`turn/end` 自动标 `outdated` |
| **M3** | 普通对话精准桥接 + AI 会话整理 + JSON Canvas 1.0 + 整支导出与回收站 | `assistant-actions` / `selection-actions` 桥接（按 `messageId` 定位 `SessionSeq` 切割）、`Organizer`（Zod 严格校验 + `_failed/` 兜底 + 未解问题一键转分支）、`CanvasBuilder`（JSON Canvas 1.0）、整支导出与 `.trash/` 恢复式删除、全景大图谱与筛选 | 单测覆盖精确 `SessionSeq` 切割排除后续无关轮次、Organizer 非法 JSON 与幻觉 ID 拦截、JSON Canvas 1.0 坐标与边合法性、删子树回滚保护 |
| **M4** | 视觉打磨（宿主主题 + 可选水彩模式）、全量验证与分发打包 | 亮/暗宿主主题适配 + 可选水彩纸局部主题、响应式折叠、目录浏览弹窗、完整 Vitest 门禁、`prepare` 自包含构建、MIT 许可证与安装文档、DSH 实机加载验证 | 全套 `lint` / `typecheck` / `test` / `build` / `npm pack` 产物校验通过，DSH Web 启动加载零报错 |

---

## 2. 分阶段详细实施规范

### M0：工程脚手架、DSH 双面构建与最小闭环

**目标**：建立稳固、可复现的 TypeScript + Vitest + 双面打包工程底座，验证 DSH `0.3.0-rc.4` 的 Host/Client 契约与最小闭环。

**必须创建与配置的文件**：
1. `package.json`：
   - `"name": "dsh-learnbranch"`, `"version": "0.1.0"`, `"type": "module"`
   - `"main": "./lib/index.js"`
   - `"exports"`:
     - `"."`: `{ "types": "./lib/types/host/index.d.ts", "default": "./lib/index.js" }`
     - `"./client"`: `{ "types": "./lib/types/client/index.d.ts", "default": "./lib/client.js" }`
   - `"dsh"`:
     - `manifestVersion: 1`
     - `bundle: { patch: "./cordis.patch.yml", listedByDefault: true }`
     - `client: { platform: "web", inject: ["@deepseek-ai/dsh-api-session-controller", "@deepseek-ai/dsh-client-connection", "@deepseek-ai/dsh-client-locale", "@deepseek-ai/dsh-client-ui-conversation", "@deepseek-ai/dsh-client-ui-layout", "@deepseek-ai/dsh-client-ui-sidebar", "@deepseek-ai/dsh-client-ui-slots", "@deepseek-ai/dsh-client-ui-theme", "@deepseek-ai/dsh-client-ui-workspace"] }`
   - `"engines"`: `{ "dsh": ">=0.3.0-rc.1 <0.4.0" }`
   - 依赖分工：
     - `peerDependencies`（共享宿主实例，同时在 `devDependencies` 中精确锁定 `0.3.0-rc.4` / `~4.2.1` / `~3.20.1` 供本地类型检查与单测）：`@deepseek-ai/cordis`、`@deepseek-ai/schemastery`、`@deepseek-ai/dsh-session`、`@deepseek-ai/dsh-session-data`、`@deepseek-ai/dsh-session-query`、`@deepseek-ai/dsh-session-projection`、`@deepseek-ai/dsh-llm`、`@deepseek-ai/dsh-agent`、`@deepseek-ai/dsh-agent-default-model`、`@deepseek-ai/dsh-agent-preset-registry`、`@deepseek-ai/dsh-system-prompt`、`@deepseek-ai/dsh-api-session-controller`、`@deepseek-ai/dsh-client-connection`、`@deepseek-ai/dsh-client-store`、`@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-ui-layout`、`@deepseek-ai/dsh-client-ui-conversation`、`@deepseek-ai/dsh-client-ui-sidebar`、`@deepseek-ai/dsh-client-ui-theme`、`@deepseek-ai/dsh-client-ui-workspace`、`@deepseek-ai/dsh-typert-protocol`、`@deepseek-ai/dsh-workspace`、`@deepseek-ai/dsh-brand`、`react`、`react-dom`、`zod`。
     - `dependencies`（无状态/独立第三方库）：`cytoscape`、`react-markdown`、`yaml`。
     - 注意：如果某几个 `@deepseek-ai/dsh-*` 子包在 npm 上不存在或 peer 冲突，务必记录实际解析结果，优先保持 `npm install` 干净无阻断，并用精确的局部类型声明补充缺失的非公开子包类型。
   - `scripts`：`build:host`、`build:client`、`build`、`typecheck`、`test`、`verify:bundle`、`prepare`、`check`。
2. `cordis.patch.yml`：将 `dsh-learnbranch` 插入 Host 插件树（使用包名 `dsh-learnbranch`）。
3. `tsconfig.json`、`tsconfig.host.json`、`tsconfig.client.json`、`vitest.config.ts`。
4. `scripts/build-client.mjs` & `scripts/verify-bundle.mjs`：
   - 使用 `esbuild`（或 `tsdown`）将 `src/client/index.ts` 编译为 CJS 内容并包装为 DSH 客户端模块协议：
     ```js
     window.__ModuleLoader__.load({
       id: 'dsh-learnbranch',
       factory(require) {
         const module = { exports: {} };
         const exports = module.exports;
         /* bundled cjs body */
         return module.exports;
       },
       meta() {
         return { styles: [...] }; // 或内联注入带 [data-learnbranch-root] 作用域的样式表
       },
     });
     ```
   - `verify-bundle.mjs` 自动校验：
     1. `lib/index.js` 和 `lib/client.js` 均存在且语法合法；
     2. `lib/client.js` 以 `window.__ModuleLoader__.load(` 包装并声明正确 `id: 'dsh-learnbranch'`；
     3. `lib/client.js` 绝对没有把 `react` / `react-dom` / `@deepseek-ai/cordis` / `zod` 的源码内联进去（必须走 `require("react")` 等 external）。
5. `src/shared/types.ts`、`src/shared/rpc-contract.ts`：定义完整 v2 Schema 与 Zod 校验器（`LearningTreeSchema`、`LearningNodeSchema`、全部 RPC 请求/响应 Schema）。
6. `src/host/index.ts` & `src/host/rpc-server.ts`：
   - 导出插件 `name = 'learnbranch'`、Schemastery `Config`（含 `vaultPath`、`dataDir`、`maxNodesPerTree`、`defaultAutoCanvas`、`themeMode` 等，合适字段标 `.volatile()` 同步给前端）、`inject` 与 `apply(ctx, config)`。
   - 注册 `ctx.connection.rpc.handle('/learnbranch', ...)`，实现 `health/ping` 与 `config/get` / `config/update` 端点。
7. `src/client/index.ts` & `src/client/rpc-client.ts`：
   - 注册中英双语 locale（`ctx.locale.register`）；
   - 通过 `ctx.slots.inject('sidebar.panellist', ...)` 注册左侧导航图标与标题；
   - 通过 `ctx.slots.inject('main', ...)` 注册 `key: 'learnbranch'` 最小全局面板占位页（可点击按钮测试调用 `/learnbranch` 的 `health/ping` 并显示配置状态）。
8. `tests/m0-scaffold.spec.ts`：
   - 验证 Schemastery `Config` 默认值与校验；
   - 验证 `/learnbranch` RPC 路由分发、Zod 参数校验与错误码规范；
   - 验证 Client 插件注册 `sidebar.panellist` 和 `main[key='learnbranch']` 以及卸载时的 effect 清理。

**M0 审查交付要求**：
- `npm run check`（含 `typecheck`、`test`、`build`、`verify:bundle`）全部退出码为 0。

---

### M1：核心树存储 + DSH Agent 根创建/嵌套 Fork + 嵌入式对话与图谱

**目标**：跑通「新建学习树 → 节点内多轮 Agent 对话/调工具 → 从任意节点嵌套 Fork 子分支 → 嵌入式 `conversation.content`（祖先历史默认折叠）+ 右侧 Cytoscape 紧凑图谱切换」。

**核心模块**：
1. `src/host/state-store.ts`：
   - 原子读写 `$dataDir/index.json` 与 `$dataDir/trees/<treeId>/tree.json`（临时文件 + `fs.rename`）；
   - 按 `treeId` 维护异步串行操作锁（`TreeMutex`），单树上限校验（默认 50 节点）；
   - 维护 `sessionId -> { treeId, nodeId }` 反向索引，支持 O(1) 判断某 Session 是否属于 LearnBranch。
2. `src/host/branch-session.ts`：
   - `createRootSession(cwd, title, initialPrompt, modelSelection?, agentPreset?)`：调用 `ctx.sessionData.create(sessionId, { cwd, origin: 'side', agentPreset })` + `ctx.agents.createFromData(...)` 挂载 `installModelSelection` 与 preset，并发送首问 `agent.followup(...)`；
   - `forkChildSession(parentSessionId, opts)`：调用 `ctx.sessionController.forkSession(parentSessionId, plan)`：
     - `cut` 支持 `exact` / `latest-completed-turn` / `latest-started`；
     - `meta: { origin: 'side', parentSession: parentSessionId }`；
     - `beforePresetMount`：`agent.inbox.clear()` + 设置节点标题；
     - `afterPresetMount`：清理继承的未完成 `todo/write`、`plan/mode`、`goal/change`；
     - 完成后发送子分支首问 `agent.followup(...)`。
3. `src/host/prompt-policy.ts`：
   - 注册 `ctx.systemPrompt.section({ name: 'learnbranch:policy', ... })`，仅对属于 `StateStore` 的 LearnBranch 节点生效（结构化讲解 + 默认只读探索原则）；
   - 兼容处理：若宿主加载了 `sidechat:policy`，在 `system-prompt/assemble` 中避免对 LearnBranch 节点重复注入。
4. `src/host/rpc-server.ts` 扩展：
   - 接入 `tree/list`、`tree/get`、`tree/create`、`tree/update`、`tree/archive`、`branch/create`、`branch/updateMeta`；
   - 注册 `ctx.connection.fetch.register({ path: '/api/learnbranch/events', methods: ['GET'], requestBody: 'buffered', ... })` 提供 SSE 实时推送（心跳 + `tree/updated` + 断开清理）。
5. Client 三栏工作区实现：
   - `src/client/store.ts`：树列表、选中树/节点、双态（`explore` / `review`）、栏位折叠、SSE 自动同步与重连拉取；
   - `src/client/components/LearnBranchPanel.tsx`：三栏布局 + 顶栏 + 左右折叠与聚焦模式；
   - `src/client/components/TreeListSidebar.tsx`：搜索、新建树弹窗触发、树卡片列表；
   - `src/client/components/EmbeddedNodeChat.tsx`：
     - 通过 `ctx.sessions.retain(node.sessionId, { source: 'learnbranch', facets: { conversation: true }, signal })` 持有会话；
     - 对非根节点调用 `ctx.uiConversation.binding(ref.binding).setInheritedHistoryFolded(true)`，卸载/切换时正确释放引用与还原折叠状态；
     - 通过声明的 `learnbranch.conversation`（`scope: 'session'`）子 Slot + `<SessionProvider session={ref}>` + `renderFactorySlot('conversation.content', { variant: 'embedded', ... })` 渲染原生 DSH Agent 对话流；
   - `src/client/components/GraphNavigator.tsx`：基于 `cytoscape` 的紧凑分支树（确定性层次布局、状态着色/符号、祖先链高亮、点击切换节点、新建后实时更新）；
   - `src/client/components/CreateTreeModal.tsx` & `CreateBranchModal.tsx`（经 `shell.overlay` 挂载避免裁切）。
6. 完整 Vitest 测试：覆盖 `StateStore` 并发锁/原子写盘/损坏恢复、`BranchSessionAdapter`（使用 mock `sessionController`/`sessionData`/`agents` 验证 `origin:'side'`、多级嵌套 fork、继承 todo/plan/goal/inbox 清理）、`PromptPolicy` 作用域隔离、`GraphNavigator` 布局与点击逻辑。

---

### M2：笔记草稿提炼、双栏 Markdown 审校、外部 Vault 落盘与父定稿反哺

**目标**：打通 LearnBranch 最核心的「AI 草稿 → 人工审校 → 安全入库外部 Vault → 下游分支自动注入父节点人工定稿」知识闭环。

**核心模块**：
1. `src/host/note-extractor.ts`：
   - `mode: 'latest'`：读取节点 Session 事件日志（仅限 `session/end-seed` 之后本节点新增轮次），提取最后一条已定稿 `assistant/message` 文本，零额外 Token；
   - `mode: 'summarize'`：读取本节点 `session/end-seed` 之后用户追问与可见 AI 回复，排除工具原始输出、继承记录和推理内容，通过 `ctx.llm.stream()`（默认复用节点当前或 DSH 默认模型）综合提炼结构化 Markdown 笔记草稿；
   - 采纳后才保存到 `$dataDir/trees/<treeId>/drafts/<nodeId>.md`，更新 `reviewStatus = 'draft_ready'`。
2. `src/host/vault-exporter.ts` & `src/host/directory-browser.ts`：
   - 严格路径清洗（`sanitizeSegment`）与边界检查（`assertInsideRoot`），防御路径遍历；
   - 按学习树分目录落盘：`<vaultPath>/<vaultFolderName>/index.md` 与 `nodes/<fileName>.md`（含标准 YAML Frontmatter + Obsidian 相对 WikiLink）；
   - SHA-256 外部编辑冲突保护：写入前校验磁盘现有文件哈希，不一致时返回结构化 `learnbranch/vault-conflict`（附磁盘外部内容），支持 `conflictResolution: 'overwrite' | 'save-as'` 或前端加载外部版本合并；
   - 节点文件重命名原子处理（安全清理旧文件）；
   - 监听 `session/event` 中的 `turn/end`：当 `reviewStatus === 'confirmed'` 的节点在入库后又完成了新对话轮次，自动将 `reviewStatus` 标为 `'outdated'` 并推送 SSE `node/outdated`；
   - 实现 `fs/browseDirs` 供 Web 端安全浏览选择本地目录（Vault 路径与 `cwd`）。
3. **父节点人工审校定稿反哺下游分支**（完善 `src/host/branch-session.ts`）：
   - 当 `forkChildSession` 检测到父节点存在 `confirmedNote` 时，在 `afterPresetMount` 后、发送子分支首问前，向子 Agent 调用：
     ```ts
     agent.inject(createUserMessage({
       content: [{ type: 'text', text: formatVerifiedParentNote(parentNode, confirmedMarkdown) }],
       source: { kind: 'learnbranch-review', form: 'recall' },
     }))
     ```
   - 在节点元数据中记录 `injectedParentNoteRev: parentNode.confirmedNote.revision`，前端探索态顶部渲染可折叠的「已注入父节点人工审校定稿（vN）」提示卡。
4. Client 审校 UI：
   - `src/client/components/NoteReviewEditor.tsx`：双栏 Markdown 源码编辑 + `react-markdown` 实时预览（支持切换显示 Frontmatter）、一键「取最新回答 / AI 综合提炼」、自定义文件名、掌握度更新、外部冲突解决条、确认入库按钮；
   - `src/client/components/VaultSetupDialog.tsx`：首次配置 Vault 目录与目录浏览弹窗。
5. 完整测试：草稿隔离、路径安全、SHA-256 冲突拦截与三分支解决、父定稿注入与 `outdated` 自动流转。

---

### M3：普通对话一键桥接 + AI 会话整理 + JSON Canvas 1.0 + 整支导出与回收站

**目标**：补齐「混合入口」与「跨分支交付」全链路，完整交付所有产品功能。

**核心模块**：
1. 普通对话桥接（Host + Client）：
   - Client 注册 `conversation.chat.assistant-actions`（`id: 'learnbranch-fork'`，读取 `sessionId` + `messageId`）与 `conversation.chat.selection-actions`（`id: 'learnbranch-selection'`，读取 `sessionId` + `readText()`）；
   - Host `branch/importFromChat`：在 `forkSession` 的 `plan(source)` 中，根据 `messageId` 精确查找该条 `assistant/message` 所在轮次的 `turn/end`（或该消息自身 `seq`）作为 `cut: { kind: 'exact', seq }`，自动排除后续无关轮次，支持「新建学习树」或「挂接到已有学习树」，成功后通知前端 `ctx.layout.selectPanel('learnbranch')` 并聚焦新节点。
2. `src/host/organizer.ts`：
   - 默认汇聚树中全部已审校确认节点（可选纳入探索中节点并显式标注），通过 `ctx.llm.stream()` 生成严格匹配 `LearningMapDraftSchema` 的 JSON；
   - 强校验所有 `nodeId` / `sourceNodeIds` / `relatedNodeIds` 必须真实存在于当前树中；校验失败时绝不写入外部 Vault，仅在 `$dataDir/trees/<treeId>/organizer/_failed/` 记录时间、树 ID 和失败原因；
   - 校验通过后渲染版本化 Markdown 报告写入 `<vaultPath>/<treeFolder>/summaries/summary-<timestamp>.md`（带 `[[WikiLink]]`），更新 `index.md`。
3. `src/host/canvas-builder.ts`：
   - 基于前序遍历与层级深度计算无重叠确定性坐标，输出合法 **JSON Canvas 1.0**（`<vaultPath>/<treeFolder>/map.canvas`），包含已入库节点 `file` 节点、可选最新整理报告节点及父子有向边。
4. 整支导出与可恢复删除：
   - `export/subtree`：将选中节点及所有已确认后代按标题层级合并输出到 `branches/<fileName>.md`；
   - `branch/deleteSubtree`：禁止删除根节点；删除非根子树时，将已入库文件原子移入 `<vaultPath>/<treeFolder>/.trash/<timestamp>-<nodeId>/`（发生中途失败自动回滚已移动文件），更新 `index.md`、`map.canvas` 与 `tree.json`，并归档对应 DSH `side` Session。
5. Client 全景图谱与整理弹窗：
   - 全屏大图谱视图（搜索高亮、入库状态 & 掌握度双维筛选、图谱/纲要切换、布局切换、Canvas 导出）；
   - `OrganizeModal.tsx`（展示复习顺序、带可跳转来源的核心洞察、支持**未解问题一键转为新子分支**）。

---

### M4：主题打磨、全量验证与分发打包

**目标**：达到可稳定安装、可长期维护与展示的发布级质量。

**核心任务**：
1. 样式与主题适配：
   - 默认深度融合 DSH 亮/暗主题变量（`--dsw-alias-*` + `useTheme`）；
   - 提供可选「水彩纸阅读风格」局部开关（严格限定在 `[data-learnbranch-root][data-lb-theme="watercolor"]` 内，绝不污染 DSH 宿主 UI）；
   - 完善窄屏折叠与键盘无障碍操作（Escape 关弹窗、焦点恢复）。
2. 全量质量门禁：
   - ESLint + TypeScript strict `tsc --noEmit` + Vitest 全量单测（Host + Client + 集成契约）+ `verify:bundle`；
   - 补充 `LICENSE`（MIT，如需调整可与用户确认）与完整 `README.md`（含 `dsh plugin add` 安装说明与开发调试步骤）；
   - 验证 `npm pack` 生成的 tarball 内容完整（含 `lib/index.js`、`lib/client.js`、`cordis.patch.yml`、`package.json`）且 `prepare` 脚本可自包含构建。
3. DSH 真机加载验收（视本机环境或用户指定环境完成最终端到端冒烟验证）。
