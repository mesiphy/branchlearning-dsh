(() => {
  const QTYPE_LABEL = {
    root: '根问题',
    prerequisite: '前置概念',
    clarification: '概念澄清',
    deepening: '深化理解',
    application: '实践应用',
    challenge: '质疑反驳',
  };

  const LEARN_LABEL = {
    todo: '待学习',
    exploring: '探索中',
    understood: '已理解',
    uncertain: '存疑',
  };

  const REVIEW_LABEL = {
    exploring: '探索中（未落盘）',
    draft_ready: '草稿待审校',
    confirmed: '已入库',
    outdated: '有新探索待同步',
  };

  const state = {
    surface: 'learnbranch', // 'dsh-chat' | 'learnbranch'
    lbScreen: 'detail',     // 'detail' | 'graph'
    nodeMode: 'explore',    // 'explore' | 'review'
    dshSidebarCollapsed: typeof window !== 'undefined' && window.innerWidth < 1040,
    treeListCollapsed: false,
    graphCollapsed: false,
    focusMode: false,
    largeLayoutCompact: false,
    showOutline: false,
    showFrontmatter: false,
    activeTreeId: 'tree-tokio',
    activeNodeId: 'n-steal',
    activeVaultFile: 'index.md',
    pendingImport: null,
    simulatedConflict: false,
    trees: {
      'tree-tokio': {
        id: 'tree-tokio',
        title: 'Rust 异步与 Tokio 调度',
        cwd: '~/code/async-lab',
        vaultFolderName: 'Rust-异步与Tokio调度',
        status: 'active',
        updatedAt: '2026-12-19',
        rootNodeId: 'n-root',
        summaryFile: 'summaries/summary-20261219-1400.md',
        nodes: {
          'n-root': {
            id: 'n-root',
            parentId: null,
            sessionId: 'sess-lb-101',
            shortTitle: 'Tokio 调度模型总览',
            initialPrompt: '为什么在 Tokio multi_thread 运行时内执行同步阻塞 IO 会拖垮其他异步任务？',
            questionType: 'root',
            learningStatus: 'understood',
            reviewStatus: 'confirmed',
            inheritedSummary: null,
            inheritedHistory: [],
            injectedParentNote: null,
            excerpt: null,
            turns: [
              {
                role: 'user',
                meta: 'Turn 1 · seq 1',
                text: '为什么在 Tokio multi_thread 运行时内执行同步阻塞 IO 会拖垮其他异步任务？请结合当前仓库源码分析。',
              },
              {
                role: 'assistant',
                meta: 'Turn 1 · seq 5 · deepseek-reasoner',
                tools: [
                  { name: 'read_file', arg: 'src/worker/fetcher.rs', output: 'reqwest::blocking::get(url) 直接运行在 tokio worker 线程中，阻塞了整个协作式调度循环。' },
                ],
                text: 'Tokio 多线程运行时采用 **M:N 协作式调度**：少量 OS Worker 线程通过 `.await` 让出控制权，轮流推进成千上万个 Future。同步阻塞调用会锁死整条 OS 线程，导致本地队列任务停摆，直到其他空闲 Worker 通过 Work-Stealing 窃取任务。',
              },
            ],
            draftMarkdown: '## Tokio 协作式调度核心结论\n\n- Tokio Worker 线程数默认等于 CPU 核心数，每个 Worker 维护固定大小的本地队列（Local Run Queue）。\n- 同步阻塞 IO 会独占 OS 线程，阻止 `.await` 协作切换。\n- 阻塞任务必须通过 `tokio::task::spawn_blocking` 隔离到阻塞线程池。',
            confirmedNote: {
              revision: 1,
              fileName: '01-tokio-调度模型总览.md',
              markdown: '## Tokio 协作式调度核心结论\n\n- Tokio Worker 线程数默认等于 CPU 核心数，每个 Worker 维护固定大小的本地队列（Local Run Queue）。\n- 同步阻塞 IO 会独占 OS 线程，阻止 `.await` 协作切换。\n- 阻塞任务必须通过 `tokio::task::spawn_blocking` 隔离到阻塞线程池。',
              confirmedAt: '2026-12-19 13:40',
            },
          },
          'n-steal': {
            id: 'n-steal',
            parentId: 'n-root',
            sessionId: 'sess-lb-102',
            shortTitle: 'Work-Stealing 工作窃取',
            initialPrompt: '深入拆解 Tokio Work-Stealing 的本地队列、全局注入队列与窃取策略。',
            questionType: 'deepening',
            learningStatus: 'understood',
            reviewStatus: 'confirmed',
            inheritedSummary: '已折叠继承自祖先（Tokio 调度模型总览）的 1 轮历史 · 含 1 次 read_file 工具证据 · SessionSeq 0..5',
            inheritedHistory: [
              { title: '祖先 [Tokio 调度模型总览] · 提问', text: '为什么同步阻塞 IO 会拖垮 Tokio 其他异步任务？' },
              { title: '祖先 · read_file(src/worker/fetcher.rs)', text: '发现 async handler 中直接调用 reqwest::blocking::get。' },
              { title: '祖先 · 回答摘要', text: 'M:N 协作式调度下阻塞 OS 线程会卡死本地队列，依赖 Work-Stealing 转移任务。' },
            ],
            injectedParentNote: {
              parentTitle: 'Tokio 调度模型总览',
              revision: 1,
              text: '## Tokio 协作式调度核心结论\n- Worker 线程默认等于 CPU 核数，维护本地队列。\n- 同步阻塞必须使用 spawn_blocking 隔离。',
            },
            excerpt: '本地队列里的其他 Future 只能等待 Work-Stealing（工作窃取）机制被别的空闲 Worker 偷走',
            turns: [
              {
                role: 'user',
                meta: 'Turn 2 · seq 8（本分支首问）',
                text: '请结合 Tokio 源码结构，详细拆解本地队列、LIFO Slot 和跨 Worker 窃取比例是如何设计的？',
              },
              {
                role: 'assistant',
                meta: 'Turn 2 · seq 13 · deepseek-reasoner',
                tools: [
                  { name: 'web_search', arg: 'tokio multi_thread local run queue lifo slot steal half', output: 'Tokio local queue 容量为 256，LIFO slot 提升缓存局部性，窃取者每次偷取受害者本地队列一半任务。' },
                ],
                text: '### 核心三层队列机制\n1. **LIFO Slot（单槽位）**：刚被唤醒的任务优先进入当前 Worker 的 LIFO 槽，极大提高 CPU L1/L2 缓存命中率；但连续命中超过阈值会强制让出，避免饿死队列。\n2. **Local Run Queue（容量 256 环形数组）**：无锁单生产者多消费者，溢出时把一半任务批转到全局注入队列。\n3. **Work-Stealing**：空闲 Worker 随机挑选受害者，一次性窃取其本地队列的一半任务，分摊原子操作开销。',
              },
              {
                role: 'user',
                meta: 'Turn 3 · seq 15（节点内继续追问）',
                text: '全局队列（Injection Queue）什么时候会被检查？会不会一直被本地队列饿死？',
              },
              {
                role: 'assistant',
                meta: 'Turn 3 · seq 18 · deepseek-reasoner',
                tools: [],
                text: '不会饿死。Tokio Worker 默认每调度 **61 次本地 tick**（`global_queue_interval` 默认 61，质数避免周期共振），就会强制优先检查一次全局注入队列与 IO/Timer Driver。',
              },
            ],
            draftMarkdown: '## Tokio Work-Stealing 队列结构\n\n### 1. 三层调度路径\n- **LIFO Slot**：1 槽位缓存最近唤醒任务，提升局部性。\n- **Local Run Queue**：256 容量无锁环形数组，满载时将一半任务批量溢流至全局队列。\n- **Global Injection Queue**：兜底接收外部提交与溢出任务。\n\n### 2. 防饥饿与窃取规则\n- 空闲 Worker 随机选中其他 Worker，一次窃取其本地队列 **一半** 任务。\n- 每 61 次本地 tick 强制轮询一次全局队列，防止全局任务饥饿。',
            confirmedNote: {
              revision: 1,
              fileName: '02-work-stealing-工作窃取.md',
              markdown: '## Tokio Work-Stealing 队列结构\n\n### 1. 三层调度路径\n- **LIFO Slot**：1 槽位缓存最近唤醒任务，提升局部性。\n- **Local Run Queue**：256 容量无锁环形数组，满载时将一半任务批量溢流至全局队列。\n- **Global Injection Queue**：兜底接收外部提交与溢出任务。\n\n### 2. 防饥饿与窃取规则\n- 空闲 Worker 随机选中其他 Worker，一次窃取其本地队列 **一半** 任务。\n- 每 61 次本地 tick 强制轮询一次全局队列，防止全局任务饥饿。',
              confirmedAt: '2026-12-19 13:52',
            },
          },
          'n-blocking': {
            id: 'n-blocking',
            parentId: 'n-root',
            sessionId: 'sess-lb-103',
            shortTitle: 'spawn_blocking 线程池隔离',
            initialPrompt: 'spawn_blocking 线程池上限、回收策略与 CPU 密集型任务的取舍？',
            questionType: 'application',
            learningStatus: 'exploring',
            reviewStatus: 'draft_ready',
            inheritedSummary: '已折叠继承自祖先（Tokio 调度模型总览）的 1 轮历史 · SessionSeq 0..5',
            inheritedHistory: [
              { title: '祖先 [Tokio 调度模型总览]', text: '同步阻塞 IO 需移至 spawn_blocking 隔离。' },
            ],
            injectedParentNote: {
              parentTitle: 'Tokio 调度模型总览',
              revision: 1,
              text: '同步阻塞任务必须通过 spawn_blocking 隔离到阻塞线程池。',
            },
            excerpt: null,
            turns: [
              {
                role: 'user',
                meta: 'Turn 2 · seq 8',
                text: 'spawn_blocking 默认最多开多少线程？如果做纯 CPU 密集计算，用它还是用 Rayon？',
              },
              {
                role: 'assistant',
                meta: 'Turn 2 · seq 11 · deepseek-chat',
                tools: [],
                text: '`spawn_blocking` 默认上限 **512 个线程**，空闲 10 秒自动回收，适合文件 IO / 同步数据库驱动等阻塞操作；但对纯 CPU 密集计算，线程过多会造成频繁上下文切换，建议改用固定线程数的 **Rayon** 线程池并配 `oneshot` 通道回传异步世界。',
              },
            ],
            draftMarkdown: '## spawn_blocking 与 Rayon 的选型边界\n\n- `spawn_blocking`：默认上限 512 线程，空闲 10s 回收，面向**同步阻塞 IO**。\n- **Rayon**：固定 CPU 核数线程，面向**CPU 密集型并行计算**，通过 `tokio::sync::oneshot` 桥接回 async 上下文。',
            confirmedNote: null,
          },
          'n-lifo': {
            id: 'n-lifo',
            parentId: 'n-steal',
            sessionId: 'sess-lb-104',
            shortTitle: 'LIFO Slot 饥饿与 coop 预算',
            initialPrompt: '如果两个任务互相乒乓唤醒，LIFO Slot 会导致其他任务饥饿吗？Tokio coop 预算如何介入？',
            questionType: 'challenge',
            learningStatus: 'exploring',
            reviewStatus: 'outdated',
            inheritedSummary: '已折叠继承自祖先链（2 节点）的 3 轮历史 · 含 2 次工具调用 · SessionSeq 0..18',
            inheritedHistory: [
              { title: '根 [Tokio 调度模型总览]', text: '协作式调度依赖 .await 主动让出。' },
              { title: '父 [Work-Stealing 工作窃取]', text: 'LIFO Slot 提升缓存局部性，每 61 tick 检查全局队列。' },
            ],
            injectedParentNote: {
              parentTitle: 'Work-Stealing 工作窃取',
              revision: 1,
              text: 'LIFO Slot 缓存最近唤醒任务；Local Queue 256；每 61 tick 查全局队列。',
            },
            excerpt: null,
            turns: [
              {
                role: 'user',
                meta: 'Turn 4 · seq 21',
                text: '如果两个 Channel 任务互相乒乓唤醒，LIFO Slot 会饿死本地队列里的其他任务吗？',
              },
              {
                role: 'assistant',
                meta: 'Turn 4 · seq 24 · deepseek-reasoner',
                tools: [
                  { name: 'web_search', arg: 'tokio MAX_LIFO_POLLS_PER_TICK coop budget 128', output: 'MAX_LIFO_POLLS_PER_TICK = 3；每次 poll 默认 coop 预算为 128 次资源操作。' },
                ],
                text: 'Tokio 在两层加了硬上限：单次 tick 连续走 LIFO Slot 最多 **3 次**（`MAX_LIFO_POLLS_PER_TICK = 3`）；此外每个任务单次 poll 拥有 **128 次协作预算（coop budget）**，耗尽后 `poll` 强制返回 `Poll::Pending` 交还调度权。',
              },
              {
                role: 'user',
                meta: 'Turn 5 · seq 26（入库后新追问）',
                text: '那如果我自己写了个不调用 Tokio IO 原语的紧循环，coop 预算还生效吗？',
              },
              {
                role: 'assistant',
                meta: 'Turn 5 · seq 28 · deepseek-reasoner',
                tools: [],
                text: '不生效！coop 预算只在 Tokio 感知的资源（channel/socket/timer）上扣减；纯计算循环必须显式调用 `tokio::task::consume_budget().await` 或 `yield_now().await`。',
              },
            ],
            draftMarkdown: '## LIFO Slot 防饥饿与 Coop 预算\n\n- `MAX_LIFO_POLLS_PER_TICK = 3` 防止乒乓任务霸占 LIFO 槽。\n- 默认 128 次 coop 预算强制返还控制权。\n- （注：节点内新增 Turn 5 结论尚未同步到此定稿）',
            confirmedNote: {
              revision: 1,
              fileName: '03-lifo-slot-与-coop-预算.md',
              markdown: '## LIFO Slot 防饥饿与 Coop 预算\n\n- `MAX_LIFO_POLLS_PER_TICK = 3` 防止乒乓任务霸占 LIFO 槽。\n- 默认 128 次 coop 预算强制返还控制权。',
              confirmedAt: '2026-12-19 14:01',
            },
          },
          'n-park': {
            id: 'n-park',
            parentId: 'n-steal',
            sessionId: 'sess-lb-105',
            shortTitle: 'Worker Park 与 Mio Reactor',
            initialPrompt: '所有队列都空时，Worker 线程如何挂起并由 Mio epoll/kqueue 唤醒？',
            questionType: 'clarification',
            learningStatus: 'todo',
            reviewStatus: 'exploring',
            inheritedSummary: '已折叠继承自祖先链（2 节点）的 3 轮历史 · SessionSeq 0..18',
            inheritedHistory: [
              { title: '根 [Tokio 调度模型总览]', text: 'M:N 协作式调度。' },
              { title: '父 [Work-Stealing 工作窃取]', text: '三层队列与窃取规则。' },
            ],
            injectedParentNote: {
              parentTitle: 'Work-Stealing 工作窃取',
              revision: 1,
              text: 'Local Queue 256 + Global Injection Queue + Work-Stealing。',
            },
            excerpt: null,
            turns: [
              {
                role: 'user',
                meta: 'Turn 4 · seq 21',
                text: '当所有 Worker 既没有本地任务也偷不到任务时，哪一个线程负责阻塞在 epoll/kqueue 上？',
              },
              {
                role: 'assistant',
                meta: 'Turn 4 · seq 23 · deepseek-chat',
                tools: [],
                text: 'Tokio 用一把轻量的 Driver 锁让**仅有一个空闲 Worker** 持有 IO/Timer Driver 并进入 `epoll_wait`/`kevent` 休眠，其余空闲 Worker 在条件变量上 park，避免惊群效应。',
              },
            ],
            draftMarkdown: '',
            confirmedNote: null,
          },
          'n-cancel': {
            id: 'n-cancel',
            parentId: 'n-blocking',
            sessionId: 'sess-lb-106',
            shortTitle: '阻塞任务的取消边界',
            initialPrompt: 'drop JoinHandle 后，spawn_blocking 里的 OS 线程会被立刻杀掉吗？',
            questionType: 'challenge',
            learningStatus: 'uncertain',
            reviewStatus: 'exploring',
            inheritedSummary: '已折叠继承自祖先链（2 节点）的 2 轮历史 · SessionSeq 0..11',
            inheritedHistory: [
              { title: '父 [spawn_blocking 线程池隔离]', text: '上限 512 线程，适合同步阻塞 IO。' },
            ],
            injectedParentNote: null,
            excerpt: null,
            turns: [
              {
                role: 'user',
                meta: 'Turn 3 · seq 14',
                text: '调用 `handle.abort()` 或直接 drop `JoinHandle`，已经开始执行的 `spawn_blocking` 任务会停止吗？',
              },
              {
                role: 'assistant',
                meta: 'Turn 3 · seq 16 · deepseek-chat',
                tools: [],
                text: '不会！一旦阻塞闭包已经开始在 OS 线程运行，`abort()` 无法强杀 OS 线程；必须配合 `AtomicBool` 或 `CancellationToken` 在阻塞循环内协作检查退出。',
              },
            ],
            draftMarkdown: '',
            confirmedNote: null,
          },
        },
      },
      'tree-context': {
        id: 'tree-context',
        title: 'Agent 上下文工程实践',
        cwd: '~/code/dsh-learnbranch',
        vaultFolderName: 'Agent-上下文工程实践',
        status: 'organized',
        updatedAt: '2026-12-18',
        rootNodeId: 'c-root',
        summaryFile: 'summaries/summary-20261218-2115.md',
        nodes: {
          'c-root': {
            id: 'c-root',
            parentId: null,
            sessionId: 'sess-lb-201',
            shortTitle: '长对话上下文腐化原因',
            initialPrompt: '为什么线性长对话越聊越蠢？KV Cache 与注意力稀释分别起了什么作用？',
            questionType: 'root',
            learningStatus: 'understood',
            reviewStatus: 'confirmed',
            inheritedSummary: null,
            inheritedHistory: [],
            injectedParentNote: null,
            excerpt: null,
            turns: [
              { role: 'user', meta: 'Turn 1 · seq 1', text: '为什么线性长对话越聊质量越下降？' },
              { role: 'assistant', meta: 'Turn 1 · seq 4 · deepseek-reasoner', tools: [], text: '核心来自三个叠加效应：无关岔路噪音稀释注意力、早期失败尝试产生错误先验、以及工具输出占满窗口触发有损压缩。分支隔离正是为了把探索噪音留在兄弟分支中。' },
            ],
            draftMarkdown: '## 线性长对话上下文腐化的三大根因\n- 岔路噪音稀释注意力\n- 失败试错污染先验\n- 冗余工具输出触发有损压缩',
            confirmedNote: {
              revision: 1,
              fileName: '01-长对话上下文腐化原因.md',
              markdown: '## 线性长对话上下文腐化的三大根因\n- 岔路噪音稀释注意力\n- 失败试错污染先验\n- 冗余工具输出触发有损压缩',
              confirmedAt: '2026-12-18 20:10',
            },
          },
          'c-fork': {
            id: 'c-fork',
            parentId: 'c-root',
            sessionId: 'sess-lb-202',
            shortTitle: '前缀冻结与 KV Cache 命中',
            initialPrompt: '分支 Fork 如何在隔离兄弟噪音的同时保留最大 KV Cache 命中率？',
            questionType: 'deepening',
            learningStatus: 'understood',
            reviewStatus: 'confirmed',
            inheritedSummary: '已折叠继承自祖先（长对话上下文腐化原因）的 1 轮历史 · SessionSeq 0..4',
            inheritedHistory: [{ title: '根 [长对话上下文腐化原因]', text: '岔路噪音、失败先验与有损压缩导致腐化。' }],
            injectedParentNote: { parentTitle: '长对话上下文腐化原因', revision: 1, text: '三大根因：岔路噪音、失败试错、冗余输出。' },
            excerpt: null,
            turns: [
              { role: 'user', meta: 'Turn 2 · seq 7', text: '如果我们在 Fork 时重写父历史，会不会直接破坏 KV Cache？' },
              { role: 'assistant', meta: 'Turn 2 · seq 10 · deepseek-reasoner', tools: [], text: '是的。保持父前缀字节级不可变，把审校定稿作为后缀 `recall` 注入，可以同时获得前缀缓存命中与人工纠偏效果。' },
            ],
            draftMarkdown: '## 前缀不可变 + 后缀定稿注入\n- 不改写祖先历史前缀 → 保住 KV Cache 命中。\n- 在 `session/end-seed` 之后追加人工审校定稿 → 下游以修订结论为准。',
            confirmedNote: {
              revision: 1,
              fileName: '02-前缀冻结与-kv-cache-命中.md',
              markdown: '## 前缀不可变 + 后缀定稿注入\n- 不改写祖先历史前缀 → 保住 KV Cache 命中。\n- 在 `session/end-seed` 之后追加人工审校定稿 → 下游以修订结论为准。',
              confirmedAt: '2026-12-18 20:45',
            },
          },
          'c-gate': {
            id: 'c-gate',
            parentId: 'c-root',
            sessionId: 'sess-lb-203',
            shortTitle: '人工审校门禁防知识库污染',
            initialPrompt: 'AI 生成的笔记为什么不能自动写入长期知识库？',
            questionType: 'application',
            learningStatus: 'understood',
            reviewStatus: 'confirmed',
            inheritedSummary: '已折叠继承自祖先（长对话上下文腐化原因）的 1 轮历史 · SessionSeq 0..4',
            inheritedHistory: [{ title: '根 [长对话上下文腐化原因]', text: '岔路噪音与错误先验。' }],
            injectedParentNote: { parentTitle: '长对话上下文腐化原因', revision: 1, text: '三大根因：岔路噪音、失败试错、冗余输出。' },
            excerpt: null,
            turns: [
              { role: 'user', meta: 'Turn 2 · seq 7', text: '草稿隔离门禁在工程上怎么设计最清晰？' },
              { role: 'assistant', meta: 'Turn 2 · seq 10 · deepseek-chat', tools: [], text: '探索期对话留在 DSH 会话日志，待审草稿留在 `~/.dsh/learnbranch/drafts/`，唯有显式 Confirm 后才写入外部 Vault 并记下 SHA-256。' },
            ],
            draftMarkdown: '## 双层分离的审校门禁\n- 探索层：DSH Session Log + 插件私有 drafts/\n- 沉淀层：仅人工确认后写入外部 Vault 并校验 SHA-256。',
            confirmedNote: {
              revision: 1,
              fileName: '03-人工审校门禁防知识库污染.md',
              markdown: '## 双层分离的审校门禁\n- 探索层：DSH Session Log + 插件私有 drafts/\n- 沉淀层：仅人工确认后写入外部 Vault 并校验 SHA-256。',
              confirmedAt: '2026-12-18 21:05',
            },
          },
        },
      },
    },
  };

  let toastTimer = null;
  let idSeq = 300;

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  function activeTree() {
    return state.trees[state.activeTreeId];
  }

  function activeNode() {
    const tree = activeTree();
    return tree.nodes[state.activeNodeId] || tree.nodes[tree.rootNodeId];
  }

  function getAncestors(tree, nodeId) {
    const list = [];
    let cur = tree.nodes[nodeId];
    const guard = new Set();
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      list.unshift(cur);
      cur = cur.parentId ? tree.nodes[cur.parentId] : null;
    }
    return list;
  }

  function getChildren(tree, parentId) {
    return Object.values(tree.nodes).filter((n) => n.parentId === parentId);
  }

  function showToast(msg) {
    const el = $('#toast');
    clearTimeout(toastTimer);
    el.textContent = msg;
    el.hidden = false;
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }

  function openModal(name) {
    const layer = $(`#modal-${name}`);
    if (!layer) return;
    if (name === 'create-branch') populateBranchModal();
    if (name === 'organize') renderOrganizeModal();
    if (name === 'vault') renderVaultModal();
    layer.hidden = false;
  }

  function closeModal(name) {
    const layer = $(`#modal-${name}`);
    if (layer) layer.hidden = true;
  }

  function closeAllModals() {
    $$('.modal-layer').forEach((m) => { m.hidden = true; });
  }

  function renderSimpleMarkdown(container, md, frontmatterText) {
    container.replaceChildren();
    if (frontmatterText) {
      const pre = document.createElement('pre');
      pre.textContent = frontmatterText;
      container.append(pre);
    }
    let listEl = null;
    (md || '').split(/\r?\n/).forEach((raw) => {
      const line = raw.trim();
      if (!line) { listEl = null; return; }
      if (line.startsWith('## ')) {
        listEl = null;
        const h = document.createElement('h2');
        h.textContent = line.slice(3);
        container.append(h);
        return;
      }
      if (line.startsWith('### ')) {
        listEl = null;
        const h = document.createElement('h3');
        h.textContent = line.slice(4);
        container.append(h);
        return;
      }
      if (/^(?:-|\d+\.)\s/.test(line)) {
        const ordered = /^\d+\./.test(line);
        const tag = ordered ? 'OL' : 'UL';
        if (!listEl || listEl.tagName !== tag) {
          listEl = document.createElement(tag.toLowerCase());
          container.append(listEl);
        }
        const li = document.createElement('li');
        li.textContent = line.replace(/^(?:-|\d+\.)\s*/, '').replace(/\*\*/g, '');
        listEl.append(li);
        return;
      }
      listEl = null;
      const p = document.createElement('p');
      p.textContent = line.replace(/\*\*/g, '');
      container.append(p);
    });
  }

  function computeTreeLayout(tree, width, height, padX, topY, levelGap) {
    const root = tree.nodes[tree.rootNodeId];
    const levels = [];
    const depthOf = {};
    const visit = (node, depth) => {
      depthOf[node.id] = depth;
      if (!levels[depth]) levels[depth] = [];
      levels[depth].push(node);
      getChildren(tree, node.id).forEach((child) => visit(child, depth + 1));
    };
    visit(root, 0);

    const pos = {};
    const maxDepth = Math.max(1, levels.length - 1);
    const actualGap = Math.min(levelGap, (height - topY - 48) / maxDepth);

    levels.forEach((row, depth) => {
      const usableW = width - padX * 2;
      const y = topY + depth * actualGap;
      row.forEach((node, idx) => {
        const x = row.length === 1
          ? width / 2
          : padX + (usableW * idx) / (row.length - 1);
        pos[node.id] = { x: Math.round(x), y: Math.round(y), depth };
      });
    });
    return pos;
  }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, String(v)));
    return el;
  }

  function renderSvgGraph(svg, tree, opts) {
    const { width, height, padX, topY, levelGap, radius, large } = opts;
    svg.replaceChildren();

    const defs = svgEl('defs');
    const grad = svgEl('linearGradient', { id: large ? 'half-fill-lg' : 'half-fill', x1: '0', x2: '1', y1: '0', y2: '0' });
    grad.append(
      svgEl('stop', { offset: '50%', 'stop-color': '#111111' }),
      svgEl('stop', { offset: '50%', 'stop-color': '#ffffff' }),
    );
    defs.append(grad);
    svg.append(defs);

    const pos = computeTreeLayout(tree, width, height, padX, topY, levelGap);
    const ancestorIds = new Set(getAncestors(tree, state.activeNodeId).map((n) => n.id));

    const reviewAllowed = large
      ? new Set($$('[data-review-filter]:checked').map((i) => i.value))
      : null;
    const learnAllowed = large
      ? new Set($$('[data-learn-filter]:checked').map((i) => i.value))
      : null;
    const query = large ? $('#graph-search-input').value.trim().toLowerCase() : '';

    const edgeGroup = svgEl('g');
    Object.values(tree.nodes).forEach((node) => {
      if (!node.parentId || !pos[node.parentId] || !pos[node.id]) return;
      const p1 = pos[node.parentId];
      const p2 = pos[node.id];
      const midY = Math.round((p1.y + p2.y) / 2);
      const isAnc = ancestorIds.has(node.id) && ancestorIds.has(node.parentId);
      const path = svgEl('path', {
        d: `M${p1.x} ${p1.y} C${p1.x} ${midY}, ${p2.x} ${midY}, ${p2.x} ${p2.y}`,
        class: `g-edge${isAnc ? ' is-ancestor' : ''}`,
      });
      edgeGroup.append(path);
    });
    svg.append(edgeGroup);

    const nodeGroup = svgEl('g');
    Object.values(tree.nodes).forEach((node) => {
      const p = pos[node.id];
      if (!p) return;
      const isCurrent = node.id === state.activeNodeId;
      const filtered = large && (!reviewAllowed.has(node.reviewStatus) || !learnAllowed.has(node.learningStatus));
      const matched = large && query && (node.shortTitle + node.initialPrompt + node.draftMarkdown).toLowerCase().includes(query);

      const classes = ['g-node', `is-${node.reviewStatus === 'draft_ready' ? 'draft' : node.reviewStatus}`];
      if (isCurrent) classes.push('is-current');
      if (filtered) classes.push('is-filtered');
      if (matched) classes.push('is-match');

      const g = svgEl('g', {
        class: classes.join(' '),
        transform: `translate(${p.x} ${p.y})`,
        role: 'button',
        tabindex: filtered ? '-1' : '0',
      });

      if (isCurrent) {
        g.append(svgEl('circle', { class: 'current-ring', r: radius + 4.5 }));
      }
      const dot = svgEl('circle', { class: 'node-dot', r: node.parentId === null ? radius + 1.5 : radius });
      if (node.reviewStatus === 'draft_ready') {
        dot.setAttribute('fill', `url(#${large ? 'half-fill-lg' : 'half-fill'})`);
      }
      g.append(dot);

      if (node.reviewStatus === 'outdated') {
        const star = svgEl('text', { x: -radius - 10, y: 4, 'font-size': '11' });
        star.textContent = '*';
        g.append(star);
      }

      const label = svgEl('text', {
        x: radius + 7,
        y: 4,
      });
      const maxChars = large ? 15 : 9;
      label.textContent = node.shortTitle.length > maxChars
        ? `${node.shortTitle.slice(0, maxChars)}…`
        : node.shortTitle;
      g.append(label);

      g.addEventListener('click', () => {
        if (large && state.activeNodeId === node.id) {
          state.lbScreen = 'detail';
          render();
          return;
        }
        state.activeNodeId = node.id;
        state.simulatedConflict = false;
        render();
      });
      nodeGroup.append(g);
    });
    svg.append(nodeGroup);
  }

  function renderTreeSidebar() {
    const list = $('#tree-card-list');
    const query = $('#tree-search-input').value.trim().toLowerCase();
    const trees = Object.values(state.trees);
    $('#nav-tree-count').textContent = String(trees.length);

    list.replaceChildren();
    let visible = 0;
    trees.forEach((tree) => {
      const nodes = Object.values(tree.nodes);
      const confirmed = nodes.filter((n) => n.reviewStatus === 'confirmed' || n.reviewStatus === 'outdated').length;
      if (query && !tree.title.toLowerCase().includes(query)) return;
      visible += 1;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tree-card${tree.id === state.activeTreeId ? ' is-selected' : ''}`;
      const strong = document.createElement('strong');
      strong.textContent = tree.title;
      const meta1 = document.createElement('small');
      meta1.textContent = `${nodes.length} 节点 · 已入库 ${confirmed}`;
      const meta2 = document.createElement('small');
      meta2.textContent = `${tree.status === 'organized' ? '已整理' : '探索中'} · ${tree.updatedAt}`;
      btn.append(strong, meta1, meta2);
      btn.addEventListener('click', () => {
        state.activeTreeId = tree.id;
        state.activeNodeId = tree.rootNodeId;
        state.lbScreen = 'detail';
        state.simulatedConflict = false;
        render();
      });
      list.append(btn);
    });
    $('#tree-no-results').hidden = visible > 0;
  }

  function renderNodeHeader(tree, node) {
    // 面包屑
    const bc = $('#node-breadcrumb');
    bc.replaceChildren();
    const ancestors = getAncestors(tree, node.id);
    ancestors.forEach((anc, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.textContent = '›';
        bc.append(sep);
      }
      if (idx === ancestors.length - 1) {
        const cur = document.createElement('span');
        cur.className = 'crumb-current';
        cur.textContent = anc.shortTitle;
        bc.append(cur);
      } else {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'crumb-btn';
        b.textContent = anc.shortTitle;
        b.addEventListener('click', () => {
          state.activeNodeId = anc.id;
          state.simulatedConflict = false;
          render();
        });
        bc.append(b);
      }
    });

    // 状态徽章
    const badges = $('#node-badges');
    badges.replaceChildren();
    [
      QTYPE_LABEL[node.questionType],
      node.confirmedNote ? `已入库 v${node.confirmedNote.revision}` : REVIEW_LABEL[node.reviewStatus],
      node.reviewStatus === 'outdated' ? '有新对话待同步' : null,
    ].filter(Boolean).forEach((text) => {
      const span = document.createElement('span');
      span.className = 'meta-pill';
      span.textContent = text;
      badges.append(span);
    });

    $('#node-title').textContent = node.shortTitle;
    $('#node-learning-status').value = node.learningStatus;
    $('#explore-session-tag').textContent = `${node.sessionId} · side`;
    $('#review-status-pill').textContent = REVIEW_LABEL[node.reviewStatus];

    // 双态 Tab 状态
    const isExplore = state.nodeMode === 'explore';
    $('#tab-explore').classList.toggle('is-active', isExplore);
    $('#tab-explore').setAttribute('aria-selected', String(isExplore));
    $('#tab-review').classList.toggle('is-active', !isExplore);
    $('#tab-review').setAttribute('aria-selected', String(!isExplore));
    $('#pane-explore').hidden = !isExplore;
    $('#pane-review').hidden = isExplore;
  }

  function renderExplorePane(node) {
    // 继承历史折叠条
    const foldBox = $('#inherited-fold-box');
    const foldList = $('#inherited-history-list');
    const foldTrigger = $('#inherited-fold-trigger');
    if (node.inheritedSummary && node.inheritedHistory.length > 0) {
      foldBox.hidden = false;
      $('#inherited-fold-summary').textContent = node.inheritedSummary;
      foldList.replaceChildren();
      node.inheritedHistory.forEach((item) => {
        const div = document.createElement('div');
        div.className = 'inherited-item';
        const s = document.createElement('strong');
        s.textContent = item.title;
        const p = document.createElement('span');
        p.textContent = item.text;
        div.append(s, p);
        foldList.append(div);
      });
      foldList.hidden = true;
      foldTrigger.setAttribute('aria-expanded', 'false');
      $('#fold-caret').textContent = '▸';
    } else {
      foldBox.hidden = true;
    }

    // 父节点人工审校定稿注入卡
    const injBox = $('#injected-parent-note');
    if (node.injectedParentNote) {
      injBox.hidden = false;
      injBox.open = false;
      $('#injected-parent-title').textContent = `已自动注入父节点「${node.injectedParentNote.parentTitle}」人工审校定稿（v${node.injectedParentNote.revision}）`;
      $('#injected-parent-body').textContent = node.injectedParentNote.text;
    } else {
      injBox.hidden = true;
    }

    // 划词引用
    const excBox = $('#node-excerpt-box');
    if (node.excerpt) {
      excBox.hidden = false;
      $('#node-excerpt-text').textContent = `「${node.excerpt}」`;
    } else {
      excBox.hidden = true;
    }

    // Agent 轮次流
    const list = $('#agent-turn-list');
    list.replaceChildren();
    node.turns.forEach((turn) => {
      const art = document.createElement('article');
      art.className = `chat-msg ${turn.role === 'user' ? 'is-user' : 'is-assistant'}`;

      const meta = document.createElement('div');
      meta.className = 'msg-meta';
      const who = document.createElement('strong');
      who.textContent = turn.role === 'user' ? '你' : 'DSH Agent';
      const info = document.createElement('span');
      info.textContent = turn.meta;
      meta.append(who, info);
      art.append(meta);

      if (turn.tools && turn.tools.length > 0) {
        turn.tools.forEach((tool) => {
          const det = document.createElement('details');
          det.className = 'tool-card';
          const sum = document.createElement('summary');
          const b = document.createElement('span');
          b.className = 'tool-badge';
          b.textContent = tool.name;
          const c = document.createElement('code');
          c.textContent = tool.arg;
          const em = document.createElement('em');
          em.textContent = '工具证据 · 展开';
          sum.append(b, c, em);
          const pre = document.createElement('pre');
          pre.textContent = tool.output;
          det.append(sum, pre);
          art.append(det);
        });
      }

      const body = document.createElement('div');
      renderSimpleMarkdown(body, turn.text);
      art.append(body);
      list.append(art);
    });
    list.scrollTop = list.scrollHeight;
  }

  function buildFrontmatter(tree, node) {
    const rev = node.confirmedNote ? node.confirmedNote.revision : 1;
    return [
      '---',
      'learnbranch_schema: 2',
      `tree_id: ${tree.id}`,
      `node_id: ${node.id}`,
      `parent_node_id: ${node.parentId ?? 'null'}`,
      `session_id: ${node.sessionId}`,
      `question_type: ${node.questionType}`,
      `learning_status: ${node.learningStatus}`,
      `revision: ${rev}`,
      '---',
    ].join('\n');
  }

  function renderReviewPane(tree, node) {
    const defaultName = node.confirmedNote?.fileName
      || `${node.shortTitle.replace(/[\\/:*?"<>|\s]+/g, '-')}.md`;
    $('#review-filename-input').value = defaultName;
    const text = node.draftMarkdown || node.confirmedNote?.markdown || latestAssistantText(node);
    $('#review-markdown-input').value = text;
    $('#conflict-banner').hidden = !state.simulatedConflict;
    $('#review-draft-hint').textContent = node.confirmedNote
      ? `上次入库：${node.confirmedNote.confirmedAt}（v${node.confirmedNote.revision}）`
      : '未确认前仅存于 ~/.dsh/learnbranch/drafts/';

    renderSimpleMarkdown(
      $('#review-markdown-preview'),
      text,
      state.showFrontmatter ? buildFrontmatter(tree, node) : null,
    );
  }

  function latestAssistantText(node) {
    const last = [...node.turns].reverse().find((t) => t.role === 'assistant');
    return last ? last.text : `## ${node.shortTitle}\n\n（暂无 Agent 回答）`;
  }

  function renderOutline(tree) {
    const box = $('#graph-outline-view');
    box.replaceChildren();
    const query = $('#graph-search-input').value.trim().toLowerCase();
    const visit = (node, depth) => {
      if (!query || (node.shortTitle + node.initialPrompt).toLowerCase().includes(query)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `outline-item${node.id === state.activeNodeId ? ' is-current' : ''}`;
        btn.style.paddingLeft = `${10 + depth * 20}px`;
        const left = document.createElement('span');
        left.textContent = `${depth > 0 ? '└ ' : ''}${node.shortTitle}`;
        const right = document.createElement('small');
        right.textContent = `${QTYPE_LABEL[node.questionType]} · ${REVIEW_LABEL[node.reviewStatus]}`;
        btn.append(left, right);
        btn.addEventListener('click', () => {
          state.activeNodeId = node.id;
          state.lbScreen = 'detail';
          render();
        });
        box.append(btn);
      }
      getChildren(tree, node.id).forEach((child) => visit(child, depth + 1));
    };
    visit(tree.nodes[tree.rootNodeId], 0);
  }

  function populateBranchModal() {
    const node = activeNode();
    const box = $('#branch-parent-summary');
    const noteLine = node.confirmedNote
      ? `✓ 检测到父节点已审校定稿（v${node.confirmedNote.revision}），Fork 后将自动以 form: 'recall' 注入为子分支权威结论。`
      : 'ℹ 父节点尚未审校入库，子分支将直接继承父 Session 原始探索与工具轨迹。';
    box.innerHTML = `<strong>父节点：</strong>${escapeHtml(node.shortTitle)}（<code>${node.sessionId}</code>）<br/>${noteLine}`;
    $('#branch-short-title').value = '';
    $('#branch-full-prompt').value = '';
    $('#create-branch-error').hidden = true;
  }

  function renderOrganizeModal() {
    const tree = activeTree();
    const nodes = Object.values(tree.nodes);
    const confirmed = nodes.filter((n) => n.confirmedNote);
    const box = $('#organize-content');

    const unresolved = [
      {
        title: 'Tokio multi_thread 与 current_thread 切换代价',
        reason: '已有分支聚焦多线程窃取，尚未对比单线程运行时在低核容器中的表现。',
      },
      {
        title: 'Async Mutex 跨 .await 持锁死锁模式',
        reason: '阻塞排查分支提到同步阻塞，建议单独追问 std::sync::Mutex 与 tokio::sync::Mutex 边界。',
      },
    ];

    box.innerHTML = `
      <div class="fork-context-box">
        已显式汇聚学习树「<strong>${escapeHtml(tree.title)}</strong>」中 <strong>${confirmed.length}</strong> 个已审校入库节点（跳过未经审校的原始草稿，防止幻觉污染整理报告）。
      </div>
      <section class="org-section">
        <h3>1. 推荐复习顺序（Learning Order）</h3>
        ${nodes.slice(0, 4).map((n, i) => `
          <div class="org-item">
            <div><strong>${i + 1}. ${escapeHtml(n.shortTitle)}</strong><br/><span>${escapeHtml(QTYPE_LABEL[n.questionType])} · ${escapeHtml(REVIEW_LABEL[n.reviewStatus])}</span></div>
            <button type="button" data-jump-node="${n.id}">跳转节点</button>
          </div>
        `).join('')}
      </section>
      <section class="org-section">
        <h3>2. 核心洞察（Core Insights · 带源节点引用）</h3>
        <div class="org-item">
          <div><strong>协作式调度边界与隔离策略</strong><br/><span>所有阻塞操作必须与 Worker 线程物理隔离；队列级防饥饿由 61 tick 周期与 LIFO 3 次上限双重保障。来源：<code>[[${escapeHtml(nodes[0]?.shortTitle || 'root')}]]</code></span></div>
        </div>
        <div class="org-item">
          <div><strong>人工审校定稿作为分支上下文锚点</strong><br/><span>保留祖先工具调用前缀以维持缓存命中，同时以审校定稿修正子分支先验。</span></div>
        </div>
      </section>
      <section class="org-section">
        <h3>3. 未解问题（Unresolved Questions · 可一键转为新分支）</h3>
        ${unresolved.map((u, idx) => `
          <div class="org-item">
            <div><strong>${escapeHtml(u.title)}</strong><br/><span>${escapeHtml(u.reason)}</span></div>
            <button type="button" class="is-emphasis" data-spawn-unresolved="${idx}">+ 一键转为子分支</button>
          </div>
        `).join('')}
      </section>
    `;

    box.querySelectorAll('[data-jump-node]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeNodeId = btn.dataset.jumpNode;
        state.lbScreen = 'detail';
        closeModal('organize');
        render();
      });
    });

    box.querySelectorAll('[data-spawn-unresolved]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = unresolved[Number(btn.dataset.spawnUnresolved)];
        createChildBranch(activeTree(), activeNode(), item.title, `${item.title}：${item.reason}`, 'deepening');
        closeModal('organize');
        showToast(`已从未解问题 Fork 出新分支「${item.title}」`);
      });
    });
  }

  function buildVaultVirtualFiles(tree) {
    const confirmedNodes = Object.values(tree.nodes).filter((n) => n.confirmedNote);
    const files = {};

    const indexLines = [
      '---',
      'learnbranch_schema: 2',
      `tree_id: ${tree.id}`,
      `title: "${tree.title}"`,
      `status: ${tree.status}`,
      '---',
      '',
      `# ${tree.title}`,
      '',
      '## 已审校入库节点目录',
      ...confirmedNodes.map((n) => `- [[nodes/${n.confirmedNote.fileName.replace(/\.md$/, '')}|${n.shortTitle}]] (${LEARN_LABEL[n.learningStatus]} · v${n.confirmedNote.revision})`),
      '',
      '## 图谱与整理',
      '- 关系画布：[[map.canvas]]',
      `- 最新整理：[[${tree.summaryFile}]]`,
    ];
    files['index.md'] = indexLines.join('\n');

    confirmedNodes.forEach((n) => {
      const parent = n.parentId ? tree.nodes[n.parentId] : null;
      const parentLink = parent?.confirmedNote
        ? ` · 上级节点：[[${parent.confirmedNote.fileName.replace(/\.md$/, '')}|${parent.shortTitle}]]`
        : '';
      files[`nodes/${n.confirmedNote.fileName}`] = `${buildFrontmatter(tree, n)}\n\n# ${n.shortTitle}\n\n> 所属主题：[[../index|${tree.title}]]${parentLink}\n\n${n.confirmedNote.markdown}`;
    });

    const canvasObj = {
      nodes: confirmedNodes.map((n, i) => ({
        id: n.id,
        type: 'file',
        file: `nodes/${n.confirmedNote.fileName}`,
        x: (i % 3) * 320,
        y: Math.floor(i / 3) * 200,
        width: 260,
        height: 140,
      })),
      edges: confirmedNodes
        .filter((n) => n.parentId && tree.nodes[n.parentId]?.confirmedNote)
        .map((n) => ({ id: `e-${n.parentId}-${n.id}`, fromNode: n.parentId, toNode: n.id })),
    };
    files['map.canvas'] = JSON.stringify(canvasObj, null, 2);

    files[tree.summaryFile] = `# ${tree.title} · 会话整理报告\n\n- 纳入已确认节点数：${confirmedNodes.length}\n- 生成模型：deepseek-reasoner（经由 DSH ctx.llm）\n\n## 核心洞察\n1. 关键结论均带源节点 [[WikiLink]] 溯源，无未审校草稿混入。`;

    return files;
  }

  function renderVaultModal() {
    const tree = activeTree();
    const files = buildVaultVirtualFiles(tree);
    const keys = Object.keys(files);
    if (!files[state.activeVaultFile]) state.activeVaultFile = keys[0];

    const nav = $('#vault-file-tree');
    nav.replaceChildren();
    const rootHeader = document.createElement('div');
    rootHeader.className = 'dsh-ws-name';
    rootHeader.textContent = `📁 ${tree.vaultFolderName}/`;
    nav.append(rootHeader);

    keys.forEach((filePath) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `vault-file-btn${filePath === state.activeVaultFile ? ' is-active' : ''}`;
      const span = document.createElement('span');
      span.textContent = filePath;
      btn.append(span);
      btn.addEventListener('click', () => {
        state.activeVaultFile = filePath;
        renderVaultModal();
      });
      nav.append(btn);
    });

    $('#vault-preview-path').textContent = `${tree.vaultFolderName}/${state.activeVaultFile}`;
    $('#vault-preview-code').textContent = files[state.activeVaultFile];
  }

  function createChildBranch(tree, parentNode, shortTitle, fullPrompt, questionType, excerpt = null) {
    const id = `n-dyn-${++idSeq}`;
    const sid = `sess-lb-${idSeq}`;
    const ancestors = getAncestors(tree, parentNode.id);
    tree.nodes[id] = {
      id,
      parentId: parentNode.id,
      sessionId: sid,
      shortTitle,
      initialPrompt: fullPrompt,
      questionType,
      learningStatus: 'exploring',
      reviewStatus: 'exploring',
      inheritedSummary: `已折叠继承自祖先链（${ancestors.length} 节点）的历史 · 精确 Fork · 兄弟分支已隔离`,
      inheritedHistory: ancestors.map((a) => ({
        title: `祖先 [${a.shortTitle}]`,
        text: a.confirmedNote ? '已含人工审校定稿与原始探索证据' : a.initialPrompt,
      })),
      injectedParentNote: parentNode.confirmedNote
        ? { parentTitle: parentNode.shortTitle, revision: parentNode.confirmedNote.revision, text: parentNode.confirmedNote.markdown }
        : null,
      excerpt,
      turns: [
        { role: 'user', meta: 'Turn 1 · 本分支首问', text: fullPrompt },
        {
          role: 'assistant',
          meta: 'Turn 1 · deepseek-reasoner（演示生成）',
          tools: [
            { name: 'read_file', arg: `${tree.cwd}/README.md`, output: '已沿祖先上下文与工作区环境完成只读核查。' },
          ],
          text: `### 关于「${shortTitle}」的探索初稿\n- 已继承父节点「${parentNode.shortTitle}」的上下文${parentNode.confirmedNote ? `，并以父节点人工定稿 v${parentNode.confirmedNote.revision} 为权威基准` : ''}。\n- 你可以在下方输入框继续多轮追问或要求查代码，满意后再切换到「审校入库 · Markdown」落盘。`,
        },
      ],
      draftMarkdown: '',
      confirmedNote: null,
    };
    state.activeNodeId = id;
    state.surface = 'learnbranch';
    state.lbScreen = 'detail';
    state.nodeMode = 'explore';
    render();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function render() {
    const shell = $('.dsh-shell');
    shell.classList.toggle('is-dsh-collapsed', state.dshSidebarCollapsed);

    // 顶层 surface 切换
    const isChat = state.surface === 'dsh-chat';
    $('[data-surface="dsh-chat"]').hidden = !isChat;
    $('[data-surface="learnbranch"]').hidden = isChat;

    $$('[data-dsh-panel]').forEach((btn) => {
      const target = btn.dataset.dshPanel === 'conversation' ? 'dsh-chat' : 'learnbranch';
      btn.classList.toggle('is-active', state.surface === target);
    });

    // 顶部快捷场景高亮
    $$('[data-jump-surface]').forEach((chip) => {
      const target = chip.dataset.jumpSurface;
      const active = (target === 'dsh-chat' && isChat)
        || (target === 'lb-detail' && !isChat && state.lbScreen === 'detail' && state.nodeMode === 'explore')
        || (target === 'lb-review' && !isChat && state.lbScreen === 'detail' && state.nodeMode === 'review')
        || (target === 'lb-graph' && !isChat && state.lbScreen === 'graph');
      chip.classList.toggle('is-active', active);
    });

    const tree = activeTree();
    const node = activeNode();
    const count = Object.keys(tree.nodes).length;

    $('#active-tree-title').textContent = tree.title;
    $('#active-tree-cwd').textContent = `cwd: ${tree.cwd}`;
    $('#active-vault-folder').textContent = tree.vaultFolderName;
    $$('[data-tree-node-count]').forEach((el) => { el.textContent = `${count} 节点`; });

    // 详情 vs 全屏图谱
    const showGraph = state.lbScreen === 'graph';
    $('#lb-detail-screen').hidden = showGraph;
    $('#lb-graph-screen').hidden = !showGraph;

    // 栏位折叠与聚焦模式
    const grid = $('#lb-detail-screen');
    grid.classList.toggle('is-left-collapsed', state.treeListCollapsed);
    grid.classList.toggle('is-right-collapsed', state.graphCollapsed);
    grid.classList.toggle('is-focus-mode', state.focusMode);
    $('#lb-tree-sidebar').hidden = state.treeListCollapsed;
    $('#lb-graph-sidebar').hidden = state.graphCollapsed;
    $('#lb-graph-rail').hidden = !state.graphCollapsed;
    $('#toggle-focus-mode').classList.toggle('is-emphasis', state.focusMode);

    renderTreeSidebar();
    renderNodeHeader(tree, node);
    renderExplorePane(node);
    renderReviewPane(tree, node);

    renderSvgGraph($('#mini-graph-svg'), tree, {
      width: 260, height: 420, padX: 46, topY: 36, levelGap: 105, radius: 9, large: false,
    });
    renderSvgGraph($('#large-graph-svg'), tree, {
      width: 760, height: 460, padX: 110, topY: 50, levelGap: 118, radius: 13, large: true,
    });

    $('#mini-footer-status').textContent = `${REVIEW_LABEL[node.reviewStatus]} · ${LEARN_LABEL[node.learningStatus]}`;
    $('#mini-footer-title').textContent = node.shortTitle;
    $('#delete-branch-btn').disabled = node.parentId === null;

    $('#callout-title').textContent = node.shortTitle;
    $('#callout-meta').textContent = `${QTYPE_LABEL[node.questionType]} · ${REVIEW_LABEL[node.reviewStatus]} · 再次点击进入详情`;
    $('#large-graph-svg').classList.toggle('is-compact', state.largeLayoutCompact);
    $('#graph-outline-view').hidden = !state.showOutline;
    $('#large-graph-svg').hidden = state.showOutline;
    $('#graph-callout').hidden = state.showOutline;
    $('#toggle-outline-btn').textContent = state.showOutline ? '返回图谱' : '查看纲要';
    if (state.showOutline) renderOutline(tree);
  }

  // 事件绑定
  $('#toggle-dsh-sidebar').addEventListener('click', () => {
    state.dshSidebarCollapsed = !state.dshSidebarCollapsed;
    render();
  });

  $$('[data-dsh-panel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.surface = btn.dataset.dshPanel === 'conversation' ? 'dsh-chat' : 'learnbranch';
      render();
    });
  });

  $$('[data-jump-surface]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.jumpSurface;
      if (target === 'dsh-chat') {
        state.surface = 'dsh-chat';
      } else if (target === 'lb-detail') {
        state.surface = 'learnbranch';
        state.lbScreen = 'detail';
        state.nodeMode = 'explore';
      } else if (target === 'lb-review') {
        state.surface = 'learnbranch';
        state.lbScreen = 'detail';
        state.nodeMode = 'review';
      } else if (target === 'lb-graph') {
        state.surface = 'learnbranch';
        state.lbScreen = 'graph';
      }
      render();
    });
  });

  $$('[data-stub-toast]').forEach((btn) => {
    btn.addEventListener('click', () => showToast(btn.dataset.stubToast));
  });

  $$('[data-open-modal]').forEach((btn) => {
    btn.addEventListener('click', () => openModal(btn.dataset.openModal));
  });

  $$('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  $('#toggle-tree-list').addEventListener('click', () => {
    state.focusMode = false;
    state.treeListCollapsed = !state.treeListCollapsed;
    render();
  });

  $('#collapse-graph-btn').addEventListener('click', () => {
    state.graphCollapsed = true;
    render();
  });

  $('#restore-graph-btn').addEventListener('click', () => {
    state.graphCollapsed = false;
    render();
  });

  $('#toggle-focus-mode').addEventListener('click', () => {
    state.focusMode = !state.focusMode;
    render();
  });

  $('#open-full-graph-btn').addEventListener('click', () => {
    state.lbScreen = 'graph';
    render();
  });
  $('#expand-graph-btn').addEventListener('click', () => {
    state.lbScreen = 'graph';
    render();
  });
  $('#back-to-detail-btn').addEventListener('click', () => {
    state.lbScreen = 'detail';
    render();
  });

  $$('[data-node-mode]').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.nodeMode = tab.dataset.nodeMode;
      render();
    });
  });

  $('#quick-extract-btn').addEventListener('click', () => {
    const node = activeNode();
    if (!node.draftMarkdown) {
      node.draftMarkdown = `## ${node.shortTitle}（AI 提炼草稿）\n\n${latestAssistantText(node)}`;
      if (node.reviewStatus === 'exploring') node.reviewStatus = 'draft_ready';
    }
    state.nodeMode = 'review';
    render();
    showToast('已切换到双栏审校编辑器，可修改后确认入库。');
  });

  $('#inherited-fold-trigger').addEventListener('click', () => {
    const list = $('#inherited-history-list');
    const expanded = list.hidden;
    list.hidden = !expanded;
    $('#inherited-fold-trigger').setAttribute('aria-expanded', String(expanded));
    $('#fold-caret').textContent = expanded ? '▾' : '▸';
  });

  $('#node-learning-status').addEventListener('change', (e) => {
    activeNode().learningStatus = e.target.value;
    render();
    showToast(`节点掌握度已更新为「${LEARN_LABEL[e.target.value]}」`);
  });

  // 节点内多轮追问
  $('#node-composer-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#node-composer-input');
    const text = input.value.trim();
    if (!text) return;
    const node = activeNode();
    const turnNum = Math.floor(node.turns.length / 2) + 2;
    node.turns.push({ role: 'user', meta: `Turn ${turnNum} · 节点内追问`, text });
    node.turns.push({
      role: 'assistant',
      meta: `Turn ${turnNum} · deepseek-reasoner（演示）`,
      tools: [{ name: 'web_search', arg: text.slice(0, 28), output: '演示检索：已完成对应实现细节核实。' }],
      text: `针对你的追问「${text}」：\n- 本分支 Agent 已在当前上下文与只读工具权限下完成补充分析。\n- 若希望把这段新发现同步到知识库，请点击上方「生成/更新节点笔记草稿」进入审校。`,
    });
    if (node.reviewStatus === 'confirmed') {
      node.reviewStatus = 'outdated';
    }
    input.value = '';
    render();
    showToast(node.reviewStatus === 'outdated'
      ? '本节点已有新探索内容，状态已标记为「有新探索待同步」。'
      : 'Agent 已回复本轮追问。');
  });

  // 审校编辑器交互
  $('#review-markdown-input').addEventListener('input', (e) => {
    const node = activeNode();
    node.draftMarkdown = e.target.value;
    renderSimpleMarkdown(
      $('#review-markdown-preview'),
      e.target.value,
      state.showFrontmatter ? buildFrontmatter(activeTree(), node) : null,
    );
  });

  $('#toggle-frontmatter-preview').addEventListener('change', (e) => {
    state.showFrontmatter = e.target.checked;
    renderReviewPane(activeTree(), activeNode());
  });

  $('#extract-latest-btn').addEventListener('click', () => {
    const node = activeNode();
    node.draftMarkdown = `## ${node.shortTitle}\n\n${latestAssistantText(node)}`;
    if (node.reviewStatus === 'exploring') node.reviewStatus = 'draft_ready';
    render();
    showToast('已提取最新一轮回答填充草稿（零额外 Token）。');
  });

  $('#extract-summary-btn').addEventListener('click', () => {
    const node = activeNode();
    const userTurns = node.turns.filter((t) => t.role === 'user').map((t) => `- ${t.text}`).join('\n');
    node.draftMarkdown = `## ${node.shortTitle}（综合提炼）\n\n### 探索脉络\n${userTurns}\n\n### 核心结论\n${latestAssistantText(node)}\n\n- （已由 ctx.llm 去除冗余试错过程，请人工审校后入库）`;
    if (node.reviewStatus === 'exploring') node.reviewStatus = 'draft_ready';
    render();
    showToast('已综合提炼本节点全部轮次并生成结构化草稿。');
  });

  $('#save-draft-only-btn').addEventListener('click', () => {
    const node = activeNode();
    node.draftMarkdown = $('#review-markdown-input').value;
    if (node.reviewStatus === 'exploring') node.reviewStatus = 'draft_ready';
    render();
    showToast('草稿已暂存至 ~/.dsh/learnbranch/drafts/，尚未写入外部 Vault。');
  });

  $('#sim-conflict-btn').addEventListener('click', () => {
    state.simulatedConflict = true;
    render();
    showToast('已模拟外部 Obsidian 修改该文件，请点击「确认入库」查看冲突拦截。');
  });

  function commitNodeToVault() {
    const tree = activeTree();
    const node = activeNode();
    const fileName = $('#review-filename-input').value.trim() || `${node.shortTitle}.md`;
    const md = $('#review-markdown-input').value.trim();
    if (!md) { showToast('笔记正文不能为空'); return; }
    const nextRev = (node.confirmedNote?.revision || 0) + 1;
    node.draftMarkdown = md;
    node.confirmedNote = {
      revision: nextRev,
      fileName: fileName.endsWith('.md') ? fileName : `${fileName}.md`,
      markdown: md,
      confirmedAt: '2026-12-19 14:25',
    };
    node.reviewStatus = 'confirmed';
    state.simulatedConflict = false;
    const syncCanvas = $('#review-auto-canvas').checked;
    render();
    showToast(`已写入 ${tree.vaultFolderName}/nodes/${node.confirmedNote.fileName}（v${nextRev}）${syncCanvas ? ' 并刷新 map.canvas' : ''}`);
  }

  $('#confirm-vault-btn').addEventListener('click', () => {
    if (state.simulatedConflict) {
      $('#conflict-banner').hidden = false;
      showToast('检测到外部文件改动（SHA-256 不一致），已阻止静默覆盖！');
      return;
    }
    commitNodeToVault();
  });

  $('#conflict-load-external').addEventListener('click', () => {
    const node = activeNode();
    node.draftMarkdown = `${$('#review-markdown-input').value}\n\n> [外部 Obsidian 手动补充] 生产环境压测时需配合 tokio-console 监控 busy_duration。`;
    state.simulatedConflict = false;
    render();
    showToast('已加载外部 Obsidian 版本，可合并后重新入库。');
  });
  $('#conflict-force-save').addEventListener('click', commitNodeToVault);
  $('#conflict-dismiss').addEventListener('click', () => {
    state.simulatedConflict = false;
    render();
  });

  // 弹窗表单：新建树
  $('#create-tree-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#new-tree-title').value.trim();
    const cwd = $('#new-tree-cwd').value.trim() || '~/code/async-lab';
    const question = $('#new-tree-question').value.trim();
    const err = $('#create-tree-error');
    if (!title || !question) {
      err.textContent = '请填写学习树名称与根问题。';
      err.hidden = false;
      return;
    }
    err.hidden = true;
    const treeId = `tree-${++idSeq}`;
    const rootId = `n-root-${idSeq}`;
    state.trees[treeId] = {
      id: treeId,
      title,
      cwd,
      vaultFolderName: title.replace(/[\\/:*?"<>|\s]+/g, '-'),
      status: 'active',
      updatedAt: '2026-12-19',
      rootNodeId: rootId,
      summaryFile: 'summaries/summary-20261219-new.md',
      nodes: {
        [rootId]: {
          id: rootId,
          parentId: null,
          sessionId: `sess-lb-${idSeq}`,
          shortTitle: title.slice(0, 18),
          initialPrompt: question,
          questionType: 'root',
          learningStatus: 'exploring',
          reviewStatus: 'exploring',
          inheritedSummary: null,
          inheritedHistory: [],
          injectedParentNote: null,
          excerpt: null,
          turns: [
            { role: 'user', meta: 'Turn 1 · 根问题', text: question },
            { role: 'assistant', meta: `Turn 1 · ${$('#new-tree-model').value}`, tools: [], text: `已为学习树「${title}」创建独立根 Agent Session（origin: side，cwd: ${cwd}）。\n\n接下来你可以在当前节点继续多轮探索，或从此处分叉出多个专题分支。` },
          ],
          draftMarkdown: '',
          confirmedNote: null,
        },
      },
    };
    state.activeTreeId = treeId;
    state.activeNodeId = rootId;
    state.surface = 'learnbranch';
    state.lbScreen = 'detail';
    state.nodeMode = 'explore';
    closeModal('create-tree');
    $('#create-tree-form').reset();
    render();
    showToast(`已创建学习树「${title}」（不污染左侧普通对话列表）`);
  });

  // 弹窗表单：创建子分支
  $('#create-branch-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const shortTitle = $('#branch-short-title').value.trim();
    const fullPrompt = $('#branch-full-prompt').value.trim();
    const qtype = $('#branch-qtype').value;
    const err = $('#create-branch-error');
    if (!shortTitle || !fullPrompt) {
      err.textContent = '请填写节点短标题和完整追问描述。';
      err.hidden = false;
      return;
    }
    err.hidden = true;
    createChildBranch(activeTree(), activeNode(), shortTitle, fullPrompt, qtype);
    closeModal('create-branch');
    showToast(`已 Fork 父 Session 并创建子分支「${shortTitle}」`);
  });

  // 普通对话桥接交互
  $('#sim-selection-btn').addEventListener('click', () => {
    $('#demo-selection-pill').hidden = false;
  });
  $('#close-selection-pill').addEventListener('click', () => {
    $('#demo-selection-pill').hidden = true;
  });

  function openImportDialog(opts) {
    state.pendingImport = opts;
    $('#import-chat-meta').innerHTML = `来源普通对话：<strong>Tokio 调度与死锁排查</strong> · 精确切割点：<code>${opts.msgId} / SessionSeq 0..${opts.cutSeq}</code><br/>✓ 将自动排除 Turn 2 无关对话，并清理原对话遗留的 todo / plan / goal 状态。`;
    const exc = $('#import-excerpt-preview');
    if (opts.excerpt) {
      exc.hidden = false;
      $('#import-excerpt-content').textContent = opts.excerpt;
    } else {
      exc.hidden = true;
    }
    const sel = $('#import-target-tree');
    sel.replaceChildren();
    Object.values(state.trees).forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = `追加到学习树：${t.title}`;
      sel.append(opt);
    });
    const newOpt = document.createElement('option');
    newOpt.value = '__new__';
    newOpt.textContent = '+ 作为一棵全新学习树的根节点';
    sel.append(newOpt);

    $('#import-short-title').value = opts.defaultTitle;
    $('#import-question').value = opts.defaultPrompt;
    openModal('import-chat');
  }

  $$('[data-import-from-chat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openImportDialog({
        msgId: btn.dataset.msgId,
        cutSeq: Number(btn.dataset.cutSeq),
        defaultTitle: btn.dataset.defaultTitle,
        defaultPrompt: `基于刚刚排查到的 ${btn.dataset.defaultTitle}，请进一步拆解底层实现原理与避坑清单。`,
        excerpt: null,
      });
    });
  });

  $('#selection-fork-btn').addEventListener('click', () => {
    $('#demo-selection-pill').hidden = true;
    openImportDialog({
      msgId: 'msg-101',
      cutSeq: 6,
      defaultTitle: '工作窃取如何接管阻塞队列',
      defaultPrompt: '请结合划词内容，解释空闲 Worker 具体是如何发现并窃取被阻塞 Worker 队列中的任务的？',
      excerpt: 'Work-Stealing（工作窃取）机制被别的空闲 Worker 偷走',
    });
  });

  $('#import-chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const target = $('#import-target-tree').value;
    const title = $('#import-short-title').value.trim();
    const prompt = $('#import-question').value.trim();
    if (!title || !prompt) return;

    if (target === '__new__') {
      const treeId = `tree-imp-${++idSeq}`;
      const rootId = `n-imp-${idSeq}`;
      state.trees[treeId] = {
        id: treeId,
        title,
        cwd: '~/code/async-lab',
        vaultFolderName: title.replace(/[\\/:*?"<>|\s]+/g, '-'),
        status: 'active',
        updatedAt: '2026-12-19',
        rootNodeId: rootId,
        summaryFile: 'summaries/summary-imported.md',
        nodes: {
          [rootId]: {
            id: rootId,
            parentId: null,
            sessionId: `sess-lb-${idSeq}`,
            shortTitle: title,
            initialPrompt: prompt,
            questionType: 'root',
            learningStatus: 'exploring',
            reviewStatus: 'exploring',
            inheritedSummary: `已折叠继承自普通对话（Tokio 调度与死锁排查 · seq 0..${state.pendingImport.cutSeq}）的上下文`,
            inheritedHistory: [{ title: '来源普通对话（精确截断）', text: '仅保留 Turn 1 阻塞排查与 read_file 证据，已排除 Turn 2。' }],
            injectedParentNote: null,
            excerpt: state.pendingImport.excerpt,
            turns: [
              { role: 'user', meta: 'Turn 1 · 分叉导入首问', text: prompt },
              { role: 'assistant', meta: 'Turn 1 · deepseek-reasoner', tools: [], text: `已从普通对话精确截断 Fork 至本学习树（` + `seq 0..${state.pendingImport.cutSeq}` + `）。你可以在此继续深入追问并建子分支。` },
            ],
            draftMarkdown: '',
            confirmedNote: null,
          },
        },
      };
      state.activeTreeId = treeId;
      state.activeNodeId = rootId;
      state.surface = 'learnbranch';
      state.lbScreen = 'detail';
      state.nodeMode = 'explore';
      render();
    } else {
      const tree = state.trees[target];
      state.activeTreeId = tree.id;
      createChildBranch(tree, tree.nodes[tree.rootNodeId], title, prompt, 'deepening', state.pendingImport.excerpt);
    }
    closeModal('import-chat');
    showToast(`已按 seq 0..${state.pendingImport.cutSeq} 精确 Fork 并跳转到 LearnBranch！`);
  });

  // 删除非根子树
  $('#delete-branch-btn').addEventListener('click', () => {
    const tree = activeTree();
    const node = activeNode();
    if (node.parentId === null) return;
    const toRemove = [];
    const collect = (id) => {
      toRemove.push(id);
      getChildren(tree, id).forEach((c) => collect(c.id));
    };
    collect(node.id);
    const parentId = node.parentId;
    toRemove.forEach((id) => delete tree.nodes[id]);
    state.activeNodeId = parentId;
    render();
    showToast(`已将 ${toRemove.length} 个分支节点移入 .trash/（可恢复），并归档对应 side Session。`);
  });

  // 其他辅助操作
  $('#tree-search-input').addEventListener('input', renderTreeSidebar);
  $('#graph-search-input').addEventListener('input', render);
  $$('[data-review-filter], [data-learn-filter]').forEach((i) => i.addEventListener('change', render));

  $('#toggle-large-layout').addEventListener('click', () => {
    state.showOutline = false;
    state.largeLayoutCompact = !state.largeLayoutCompact;
    render();
  });
  $('#fit-large-graph').addEventListener('click', () => {
    state.showOutline = false;
    state.largeLayoutCompact = false;
    render();
  });
  $('#toggle-outline-btn').addEventListener('click', () => {
    state.showOutline = !state.showOutline;
    render();
  });
  $('#export-canvas-btn').addEventListener('click', () => {
    state.activeVaultFile = 'map.canvas';
    openModal('vault');
    showToast('已按确定性坐标生成 JSON Canvas 1.0（map.canvas）');
  });
  $('#vault-regenerate-canvas-btn').addEventListener('click', () => {
    state.activeVaultFile = 'map.canvas';
    renderVaultModal();
    showToast('已重新生成 map.canvas');
  });
  $('#save-organize-md-btn').addEventListener('click', () => {
    activeTree().status = 'organized';
    state.activeVaultFile = activeTree().summaryFile;
    closeModal('organize');
    openModal('vault');
    showToast('会话整理报告已写入 summaries/ 目录。');
  });
  $('#export-subtree-btn').addEventListener('click', () => {
    showToast(`已导出「${activeNode().shortTitle}」整支合并笔记至 branches/ 目录（演示）。`);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllModals();
  });

  render();
})();
