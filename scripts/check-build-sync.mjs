#!/usr/bin/env node
/**
 * `check:build` —— **`lib/` 是否跟得上 `src/` + 骨架件**（⚠ ⚠ **只报不拦**）。
 *
 * ── 为什么需要（⚠ 缺口有实测出处）──────────────────────────────────────
 *   ⚠ 第 286 轮分发面审查（`archive/2026-10-17-prompt-audit/REPORT-R224.md` §3.5 ③）实测：
 *     `lib/BUILD-STAMP` 停在 `26302ff`（= **第 272 轮**），⚠ ⚠ **而 `R219` / `R220` / `R221` / `R223`
 *     四份报告里都写了"`build` 已跑"** ⇒ ⚠ **"跑了 `build`"与"产物真的跟上了"是两件事**，
 *     ⚠ 且 `lib/` 被 `.gitignore` 忽略 ⇒ **这种漂移在 `git status` 里完全看不见**（`E-24` / `E-25`）。
 *   ⚠ 第 288 轮的判据面审计（`REPORT-R225.md` §3.4-b 首批 `#11`）把它列为首批建议，
 *     原话：⚠ **"`src/**` 变了而 `lib/` 未变 ⇒ 报警"**，⚠ 并明写难点 ——
 *     ⚠ ⚠ **"`lib/` 落后"也可能是未提交态** ⇒ ⚠ **判据须只报不拦（否则恒红）**。
 *
 * ── ⚠ ⚠ 本判据的口径（**只报不拦**，⚠ 这是它唯一正确的形态）────────────────
 *   ⚠ ⚠ **它永远 `exit 0`**（除"基准缺失"那一档，见下）。**任何"落后"都只打印，不 FAIL。**
 *   ⚠ **为什么不能拦**（三条，都是实测/推得出的）：
 *     ① ⚠ **改完 `src/**` 到跑 `build` 之间**，落后是**必然**的正常中间态 ⇒ 拦了**恒红**；
 *     ② ⚠ **未提交态**（改了 `src/` 还没提交）也会落后 ⇒ 同上；
 *     ③ ⚠ ⚠ **"恒红的判据等于没有判据"**（⚠ `check-repo-rules.mjs` 断言 A 的注释里点过这个坑）
 *        ⇒ ⚠ **它会立刻被无视，比没有更糟**。
 *   ⚠ ⚠ **面 ①② 判的是"产物 vs 源"的**内容**，⛔ 不是"实例是否已加载"** ——
 *     后者是**面 ③**（2026-10-19 本批新增，见下）；⚠ 更深一层"实例是否在**服务**里用上它"
 *     仍是另一回事（`EXPERIENCE.md` `E-168` 的〔实例层〕分档）。
 *
 * ── 面 ③（2026-10-19 新增 · `TASK-C`）：**运行实例落后于产物** ────────────────
 *   ⚠ ⚠ **它守的是哪条缺口**（本机实测，⛔ 不是假设）：
 *     宿主规则明写 `changed modules keep running their previous code until a restart`
 *     （`dsh-hmr/lib/index.js:867`；⚠ 且实测：插件 reload 之后**模型收到的档位口径仍是旧版**
 *     —— ⇒ **reload ≠ 换代码，只有整台宿主重启才算**）。
 *     ⇒ 于是"盘上是新版、跑着的是旧版"会**完全静默**：实测形态 = 某会话工具面
 *       从 25 塌到 12、`hob_*` 全没、而**没有任何一条判据报红**。
 *     ⚠ 面 ①② 对此**结构性无感**：它们拿 `BUILD-STAMP` 与 `git HEAD` / 源件 mtime 比，
 *       全都在**盘上** ⇒ 盘上自洽就全绿，⚠ **跑着的那份代码根本不在它们的视野里**。
 *
 *   **两侧读数怎么取**（⚠ 取不到必须是"判不出"，⛔ 不许落成"同步"）：
 *     · **产物侧** = `lib/BUILD-STAMP` 的 `built_at`（⚠ 权威：build 写盘那一刻）；
 *     · **实例侧** = **本仓最早启动的那个 `dsh web` 宿主进程的启动时刻**，取
 *       `/proc/<pid>/stat` 的 `starttime`（第 22 字段）+ `/proc/stat` 的 `btime`，
 *       按 `CLK_TCK` 换算成 epoch —— ⚠ **不解析 `ps` 的本地化输出、也不碰时区**
 *       （`ps -o lstart=` 带本地时区，跨机 / 跨 locale 会漂）。
 *     · **哪些进程算"跑着本仓的实例"**：⚠ **不许按插件名猜**（那是可能已过期的假设）。
 *       判据 = **该 profile 的 `dsh.profile.bundles` 里有 `dsh-hob`，且该 profile 解析到的
 *       `dsh-hob` 包路径（`createRequire().resolve` + `realpath`）就在本 checkout 里**。
 *       ⚠ 进程的 profile 从 `/proc/<pid>/cmdline` 的 `--profile <name>` 取（缺省 = `web`，
 *       与 `dsh web` 同义）。
 *     · **落后** = 宿主启动时刻 **早于** `built_at` ⇒ ⚠ 它启动时那份 `lib/` **不是**现在盘上这份
 *       ⇒ 那句 `previous code until a restart` 就落在它身上。
 *
 *   ⚠ ⚠ **三档，⛔ 一行都不许省**：
 *     · **不同步** ⇒ **报警**，且**指名落后在哪**（pid · 启动时刻 · 落后多久 · 路径）；
 *     · **取不到**（戳无 `built_at` / 没有本仓宿主进程 / `/proc` 读不到）⇒ **判不出**，
 *       ⛔ **绝不**落成"同步"；⚠ 且分档说清**缺的是哪一侧**（`E-168` 的分档纪律）；
 *     · **同步** ⇒ **一句就够**（⛔ 不刷屏，也不列 pid 清单）。
 *
 *   ⚠ **为什么接在这一族而不是 `hob_orch_status` / `check:host`**：
 *     ① `hob_orch_status` 只在实例**活着且被叫得动**时才出数 —— 而本缺口的表现恰恰是
 *        **插件被 HMR 挂着旧代码 / 工具面已经塌了**，那一刻可能**根本叫不出这个工具**；
 *        ⇒ 把体检放在"健康时才可用"的面上，等于**用病人的手给自己把脉**。
 *     ② `check:host` 是"用真产物 mount 一遍"的**探针**（跑在**本进程内**），它
 *        **看不见别处的宿主进程** —— 而那正是本缺口发生的地方。
 *     ③ `check:build` 本来就只回答"盘上这份产物是哪一版"，`built_at` 已经在它手里 ——
 *        ⚠ 面 ③ 只是把同一个戳拿去看"**外面那个跑着的进程**赶不赶得上它"，
 *        与面 ①② 共用**同一个权威读数**，⛔ 不另立第二条口径（`E-160` 同族）。
 *
 *   ⚠ **跑法分两档（⚠ 这不是"放宽"，是为了让"报警"真的看得见）**：
 *     作业书要的是**报警**而不是"让 `npm run check` 恒红"。⚠ 而实测现场就是**落后**态
 *     ⇒ 若面 ③ 的落后也计入退出码，`check` 会**在正常开发中间态恒红**（那正是本文件
 *     面 ①② 立下的「恒红判据等于没有判据」）。⇒ 分两档：
 *       · **缺省（`npm run check:build`）= 报警模**：**不同步 / 判不出 都打印到位**，
 *         但**只报不拦**（退出码与面 ①② 同口径：0 已执行 · 2 基准缺失）；
 *       · **`--strict-instance`（被 `check:all` 传下去）= 判据模**：**不同步 ⇒ exit 1**、
 *         **判不出 ⇒ exit 2**（⚠ 不算通过）—— 这是**真长牙**的那一侧。
 *     ⚠ ⚠ 为什么判据模挂在聚合入口：`npm run check` 才是"一条命令跑完全部判据"的那个面，
 *       ⚠ 而它**已经**有"某族 exit=1 ⇒ 整体 1 · exit=2 ⇒ 整体 2"的口径
 *       （`check-all.mjs` 的 `verdict()`），⇒ ⚠ **⛔ 不动那一行的字节**就能让本面长牙。 *
 * ── 判据（⚠ 报什么 · 两条面）──────────────────────────────────────────
 *   **面 ①：提交面**（⚠ 权威来源 = `lib/BUILD-STAMP` 的 `commit=` 行）
 *     · 戳里的 `commit` 已**不是** `HEAD` ⇒ ⚠ **产物落后于当前提交** ⇒ 报；
 *     · 戳里 `dirty=true` ⇒ ⚠ **编译时工作树是脏的**（⚠ 与 `git status` 的"现在脏不脏"是两件事）⇒ 报。
 *   **面 ②：内容面**（⚠ ⚠ **面 ① 说"同步"时也不能省** —— 这正是那四份报告"说跑了却停在 R272"的形态）
 *     · 凡 `lib/` 里**有对应产物**的源件（`src/` 下的全部 `.ts` / `.tsx`），
 *       ⚠ **源件的 mtime 晚于产物** ⇒ 报"这个产物的来源比它新"；
 *     · ⚠ **骨架件**（`templates/` 等，⚠ 被 `gen:skeleton` 派生成 `src/server/skeleton-manifest.ts`）
 *       **不单列** —— ⚠ 它们经派生件**已落在面 ② 的覆盖面里**（⚠ 这样不会造出第二条并行口径）。
 *   **面 ④：产物可加载 / 包装面**（2026-10-24 · B 席新增，⚠ 补的是"产物在、但没人验它能加载"）
 *     · `lib/client.js` **真加载一遍**（vm + `window.__ModuleLoader__.load` 外壳），
 *       断言模块 id、`apply` / `inject` 两个关键导出在位，且 `apply` 在**假 ctx** 上真跑通、
 *       注册出 `conversation.hero.options`（= `installHobUnselectedGate` 那条**真被装配进来**）；
 *       ⚠ 改前 `lib/client.js` **从未被任何判据加载过** ⇒ client 装配是**零运行时判据**。
 *     · `package.json` 的 `exports` 里**每一条 `types` / `default` 指向的文件必须真实存在**
 *       （⚠ 改前 `./client` 的 `types` 指向 `lib/types/client/index.d.ts`，而
 *        `tsconfig.json` exclude `src/client` + `tsconfig.client.json` noEmit + tsdown
 *        `dts:false` ⇒ 该文件**永不生成**，声明面是**空头支票**）。
 *   ⚠ **四条面都报**、各自给**逐条行**（⛔ 不合并成一句"落后了"）。
 *
 * ── 退出码（三档，与 `check:host` 同族；⚠ 面 ③ / 面 ④ 见下）──────────────
 *   0 = **已执行**（⚠ ⚠ **面 ①②④ 不论有没有落后读数** —— "只报不拦"就落在这里；
 *        ⚠ `--strict-instance` 下还要求：面 ③ **不是**"不同步"）；
 *   1 = **FAIL**（⚠ `--strict-instance` 下面 ③ 判"不同步"、或 `--strict-source` 下面 ①②④
 *        判"落后 / 装不起来" 时用它）；
 *   2 = **未执行 / 基准缺失**（⚠ `lib/BUILD-STAMP` 读不到 / `lib/` 不在 ⇒ **不代表通过**；
 *        ⚠ **面 ② 的比较对为 0** 也走这一档（改前漏了这一档：删光 `lib/*.js` 仍 exit 0）；
 *        ⚠ `--strict-instance` 下面 ③ 判"**判不出**"也走这一档 —— ⛔ 判不出不是通过）。
 *
 * ── ⚠ ⛔ 不许"扫 0 份报 ✓"（`E-126` 口径）──────────────────────────────
 *   面 ① 要有 `BUILD-STAMP` 可读；面 ② 的**比较对数必须 > 0**（⚠ 否则退 2 并说明）
 *   —— ⚠ 两条都在"覆盖面读数"里报出来，防"覆盖面静默缩水而判据照旧绿"（`E-160` 同族）。
 *   ⚠ **实现落点**见下面 `compared === 0` 那一支（2026-10-24 · B 席补：文件头写了要求、
 *     实现里此前**没有**，实测"删光 `lib/*.js` 仍 EXIT=0 并印已执行"）。
 *
 * 用法：
 *   node scripts/check-build-sync.mjs                     # 报警模（面 ③ 只报不拦）
 *   node scripts/check-build-sync.mjs --strict-instance   # 判据模（不同步 ⇒ 1 · 判不出 ⇒ 2）
 *   node scripts/check-build-sync.mjs --probe <json>      # ⚠ 内部：机检用假读数喂进来（见 `--probe`）
 *   node scripts/check-build-sync.mjs --self-check        # ⚠ 内部：面 ③ 的三档 + 负向对拍
 * ⚠ 零第三方依赖（本仓纪律）。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
/**
 * ⚠ **指向本仓的 CJS `require`**（2026-11-02 P50/M7）。
 *   本文件是 ESM ⇒ 模块作用域没有 `require`；而面 ④ 的桩要**按宿主的方式取真包**
 *   ⇒ 用 `createRequire(指向本仓 package.json)`，解析基准 = 本仓（与产物在宿主里一致）。
 */
const REPO_REQUIRE = createRequire(join(here, '..', 'package.json'))
const root = join(here, '..')

/** 编译产物面：`src/<x>.ts` ⇒ `lib/<x>.js`（⚠ 与 `tsconfig.json` 的 `rootDir: src` / `outDir: lib` 同口径）。 */
const SRC_DIR = join(root, 'src')
const LIB_DIR = join(root, 'lib')
const STAMP = join(LIB_DIR, 'BUILD-STAMP')

/** 递归收 `.ts` / `.tsx`（⚠ 骨架清单派生件 `src/server/skeleton-manifest.ts` 也在其中）。 */
function walk(dir, acc = []) {
  let es = []
  try { es = readdirSync(dir, { withFileTypes: true }) } catch { return acc }
  for (const e of es) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, acc)
    else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) acc.push(p)
  }
  return acc
}

/** 源件 ⇒ 产物路径（⚠ 只做后缀替换，⛔ 不猜 tsdown 的分包规则）。 */
const productOf = (srcFile) => {
  const rel = relative(SRC_DIR, srcFile)
  return join(LIB_DIR, rel).replace(/\.tsx?$/, '.js')
}

/**
 * ── ⚠⚠ **`src/client/**` 是结构性例外：`tsc` 不产它，它只有 tsdown 的一个单体产物** ──
 *
 * ── 改前是什么（这就是本单要治的那条）──────────────────────────────────
 *   上面 `productOf()` 把 `src/client/foo.ts` 映射成 `lib/client/foo.js`。⚠ 而事实是：
 *     · `tsconfig.json` 的 `exclude: ["src/client"]` ⇒ `tsc` **根本不编** client；
 *     · `tsconfig.client.json` 的 `noEmit: true` ⇒ 只查类型、不出文件；
 *     · `tsdown.config.ts` 的 `entry: { client: 'src/client/index.ts' }` +
 *       `outputOptions.entryFileNames: 'client.js'` ⇒ **8 个源件合成一个 `lib/client.js`**。
 *   ⇒ `productOf()` 对这 8 份**逐份 `existsSync` 全部为假** ⇒ 它们**全部进 `missingProduct`**，
 *     **一对都不比较**（实测：35 份源件里 8 份「无独立产物」，恰好就是 client 那 8 份）。
 *   ⇒ ⚠ 后果：**改 `src/client/index.ts` 而不 build，本判据照样绿** ——
 *     而 client 半边正是"设置面板 / 新建会话弹窗"那一半，是本项目最常改的地方之一。
 *   ⇒ 这就是文件头说的「覆盖面静默缩水而判据照旧绿」（`E-160` 同族）的一个**结构性**实例：
 *     不是取数偶尔读不到，而是**取数规则本身**对这棵子树**恒为假**。
 *
 * ── 现在怎么判（⚠ 如实说清边界，⛔ 不假装精确到文件）────────────────────
 *   判据只有一条：**`src/client/**` 里最新 mtime > `lib/client.js` 的 mtime** ⇒ 报落后。
 *   ⚠ ⚠ **它的边界（必须写在输出里，⛔ 不许只写在注释里）**：
 *     ① 单体产物**没有逐文件对应关系** ⇒ 本判据只能回答"client 树里**有没有**比产物新的源"，
 *        **回答不了**"是哪一份"（要精确到文件得让 tsdown 出 `preserveModules`，那是改构建形态）；
 *     ② 因此**只碰一个 client 源**但它的 mtime 恰好**早于**产物时（例如刚 checkout、
 *        或把旧文件 `touch` 回来）仍可能漏 —— 这是**已知边界**，⛔ 不宣称"全覆盖"。
 *     ③ ⚠ 但它堵住了改前那个**恒假**的口子：只要**编辑**了任何一个 client 源件，
 *        它的 mtime 就一定晚于产物 ⇒ 一定报。
 *   ⚠ 这一条**不冒充**面 ②：它单列在 `clientTrees` 读数里，⛔ 不混进"比较对 N 对"那个数
 *     （不同分母不可相加 —— 本仓纪律）。`missingProduct` 的计数也**相应扣掉** client 那批，
 *     但**条数照实报**（"client 8 份走单体判据"而不是"8 份没有产物"）。
 */
const CLIENT_DIR = join(SRC_DIR, 'client')
const CLIENT_PRODUCT = join(LIB_DIR, 'client.js')
const CLIENT_CSS = join(LIB_DIR, 'client.css')
const isClientSrc = (f) => relative(SRC_DIR, f).split(/[\\/]/)[0] === 'client'

// ══════════════════════════════════════════════════════════════════════
// 面 ③ 的取数（2026-10-19 新增 · `TASK-C`）——「运行实例是哪一版」
// ══════════════════════════════════════════════════════════════════════

/** 命令行开关（⚠ 只认这四个；其余一律当"没给"）。 */
const ARGV = process.argv.slice(2)
/** 判据模：面 ③ 的不同步 / 判不出 计入退出码（⚠ 由 `check:all` 传下去）。 */
const STRICT = ARGV.includes('--strict-instance')
/**
 * ⚠⚠ **源码面判据模**（2026-10-21 · 第 325 轮 · **甲-6**）：面 ①② 的"落后"计入退出码。
 *
 * ── 为什么需要它（这条与本项目最痛的那类故障直接对应：**「改了 `src` 却不生效」**）──
 *   改前面 ①② **只报不拦** ⇒ `check:all` 里出现过这种现场：
 *     `✓ 通过 check:build exit=0`，而它的输出里明明写着
 *     `✗ 面 ②：共 **4** 件源比产物新 ⇒ ⚠ 跑一次 npm run build`。
 *   ⚠ 第 321 轮是活例：三处修复改完、`BUILD-STAMP` 已更新，**运行实例仍在跑旧逻辑**，
 *     而 `check:all` 当时**并不因这件事变红**。
 *
 * ── 与 `--strict-instance` 的对称性（⚠ 两者**独立**，⛔ 不合并成一个开关）─────────
 *   · `--strict-instance` 管**面 ③**（运行实例 vs 产物）—— 它恒红的风险来自
 *     "刚 build 完还没重启"，那是**日常开发中间态**；
 *   · `--strict-source` 管**面 ①②**（产物 vs 源）—— 它恒红的风险来自
 *     "刚改完源码还没 build"，那**也是**中间态，但**它是可以立刻消掉的**（跑一次 build 就行），
 *     而"没重启"往往要等用户操作。
 *   ⚠ 所以两者**必须能分别开关**：本批只把面 ①② 接进 `check:all`（甲-6 的交付），
 *     面 ③ 的既有语义**一个字未动**（红线第 4 条）。
 *
 * ── ⛔ 不给开关时行为**逐字不变**（红线：不许悄悄改掉既有口径）──────────────
 *   缺省仍是"只报不拦"、仍只落 0/2；⚠ 两种跑法**必须行为可辨**（判据在同一份输出里可见）。
 */
const STRICT_SRC = ARGV.includes('--strict-source')

/**
 * ⚠ **机检注入口**：`--probe '<json>'` 用**假读数**替换"真去读 `/proc`"那一步。
 *
 * 为什么要有它（`E-27` 纪律：每条断言都必须能失败）：
 *   面 ③ 的判据只有三条（不同步 / 判不出 / 同步），而**真实现场只可能处在其中一种**
 *   ⇒ 想验另外两种就必须**造读数**。⚠ 而造法**不许**去真 `build` / 真重启（作业书红线）。
 *   ⇒ 留一个**显式**的注入口：⚠ 它**只替换取数**，判据与渲染走**同一段代码**
 *     （⛔ 不是"机检另写一份判定" —— 那会让判据与自证各抄一份、双向失效）。
 *   ⚠ 注入值形状：`{ builtAt?: number|null, procs?: Array<{pid:number, startedAt:number, checkout?:string}>, note?: string }`
 *     · `builtAt: null` ⇒ 模拟"戳里没有 built_at"
 *     · `procs: []`     ⇒ 模拟"没有本仓宿主进程"
 *     · `note`          ⇒ 模拟取数失败的原因（原话）
 */
/** 自检有没有失败（⚠ 只在 `--self-check-then-report` 下有意义）。 */
let selfCheckFailed = null

if (ARGV.includes('--self-check') || !ARGV.includes('--no-self-check')) {
  const B = 1_792_400_000_000          // 产物侧时刻（任取，只要与下面进程时刻可比）
  const EARLIER = B - 3_600_000        // 比它早 1 小时
  const LATER = B + 60_000             // 比它晚 1 分钟
  let bad = 0
  const say = (ok, line, why) => {
    console.log(`  ${ok ? '✓' : '✗'} ${line}${ok ? '' : `\n      ⇒ ${why}`}`)
    if (!ok) bad++
  }

  // ── T-a ⭐ 正向：**不同步 ⇒ 必须报警，且指名落后在哪** ──────────────────
  {
    const r = classifyInstance(B, [{ pid: 4242, profile: 'web', startedAt: EARLIER, checkout: '/x/lib/index.js' }])
    const saysLag = r.verdict === 'lagging' && r.head.includes('运行实例落后于产物')
    const namesPid = r.detail.join('\n').includes('pid 4242')
    const namesBehind = /比这次 build 早 \d+ 秒/.test(r.detail.join('\n'))
    const namesPath = r.detail.join('\n').includes('/x/lib/index.js')
    say(saysLag && namesPid && namesBehind && namesPath,
      'T-a ✓ 正向：实例早于产物 ⇒ **报警**，且**指名落后在哪**（pid · 早多少秒 · 跑的是哪个路径）',
      `判=${r.verdict} · 报警句=${saysLag} · 点名 pid=${namesPid} · 点名落后秒数=${namesBehind} · 点名路径=${namesPath}`)
  }

  // ── T-b ⭐ **(b) 取不到 ⇒ 判不出**（⛔ 绝不许落成"同步"）────────────────
  {
    const noProc = classifyInstance(B, [])
    const noBuilt = classifyInstance(null, [{ pid: 1, profile: 'web', startedAt: EARLIER, checkout: '/x' }])
    say(noProc.verdict === 'undecidable' && noProc.head.includes('判不出')
      && noBuilt.verdict === 'undecidable' && noBuilt.head.includes('判不出'),
      'T-b ✓ (b)：**取不到 ⇒ 判不出** —— 两侧各造一次（没有可比实例 / 戳里没有 built_at），'
      + '都落 `undecidable` 且句子里明写"判不出"，⛔ 一次都没落成"同步"',
      `无实例=${noProc.verdict} · 无 built_at=${noBuilt.verdict}`)
    // ⚠ 这一条是**要害**：判不出的分支若写错（例如 `procs.length === 0` 顺手 return 'in-sync'），
    //   表现与"真的同步"一模一样 ⇒ 必须显式钉住"它不等于 in-sync"。
    say(noProc.verdict !== 'in-sync' && noBuilt.verdict !== 'in-sync',
      'T-b2 ✓ (b) 的要害：`undecidable` **不等于** `in-sync`（两种情况都显式核过）',
      `无实例=${noProc.verdict}（不得为 in-sync）· 无 built_at=${noBuilt.verdict}（不得为 in-sync）`)
  }

  // ── T-c ⭐ 同步那一侧：**一句就够**（⛔ 不刷屏、也不列 pid 清单）──────────
  {
    const r = classifyInstance(B, [
      { pid: 1, profile: 'web', startedAt: LATER, checkout: '/x' },
      { pid: 2, profile: 'web', startedAt: LATER + 1000, checkout: '/x' },
    ])
    const oneLine = r.detail.filter((l) => l.trim() !== '' && !l.includes('⚠')).length === 0
    const noPidList = !r.detail.join('\n').includes('pid 1')
    say(r.verdict === 'in-sync' && r.head.includes('同步') && oneLine && noPidList,
      'T-c ✓ 同步：落 `in-sync`，**只给一句**（⛔ 不列 pid 清单、⛔ 不刷屏）',
      `判=${r.verdict} · detail 只有告警行=${oneLine} · 没列 pid=${noPidList} · detail=${JSON.stringify(r.detail)}`)
  }

  // ── T-d ⭐ **负向对拍**：把"取运行实例那一版"摘掉 ⇒ **(b) 必须 FAIL** ──────
  //
  // ⚠ 摘法 = 给 `classifyInstance` 喂**空的实例读数**（= "取数那一步不存在"）。
  //   ⚠ ⚠ **判据不是"退出码变了"**，而是：**判不出的判据必须不成立**，
  //     且本段要打印一条**可读 ✗ 断言行**（`E-112`：负向对拍要看可读的 ✗ 行，不是只看码）。
  //
  //   ⚠ ⚠ 这条自检的**反向**也要立住：⚠ 若有人把判定改成"空实例 ⇒ 同步"，
  //     那条错误的实现会让下面这次对拍**当场把所有用例都读成 in-sync** ⇒ T-d 抓得住。
  {
    const mutated = classifyInstance(B, [])
    const stillUndecidable = mutated.verdict === 'undecidable'
    // ⚠ 同一份判据的"正面"读数（有实例、且明确落后）—— 用它证明"摘掉之后判据真的不成立了"
    const positive = classifyInstance(B, [{ pid: 7, profile: 'web', startedAt: EARLIER, checkout: '/x' }])
    say(stillUndecidable && positive.verdict === 'lagging',
      'T-d ✓ 负向对拍：把「取运行实例那一版」摘掉（喂空实例读数）⇒ **判不出这一档仍然成立**'
      + '（且正面那一档仍能报落后）⇒ (b) 的判据测的确实是"实例侧读数"这件事，不是别的',
      `摘掉后=${mutated.verdict}（应为 undecidable）· 正面=${positive.verdict}（应为 lagging）`)
  }

  // ── T-e ⭐⭐ **"宿主在跑、但没装配本插件"必须自成一档**（2026-10-20 修误报）──
  //
  //   ⚠ 病灶（实测）：`procs` 为空、而**确实有 `dsh web` 在跑**（pid 26110 / 30214）
  //     时，改前一律印「**没有找到**跑着本 checkout 的宿主进程」——
  //     ⚠ 那句话**是假话**，而且把修法指错方向（去查进程，而真相是 bundles 里缺 `dsh-hob`）。
  //   ⚠ 判据三条：
  //     ① 有"别人的宿主"证据 ⇒ 落 `not-assembled`，⛔ 不是 `undecidable`、⛔ 更不是 `in-sync`；
  //     ② 那句话里**必须**出现"在跑"，且**不许**出现"没有找到"；
  //     ③ `others` 为空时**仍**落 `undecidable`（⛔ 不许把这一档做成通配）。
  {
    const others = [{ pid: 26110, profile: 'web', why: 'profile web 的 bundles 里没有 dsh-hob' }]
    const r = classifyInstance(B, [], [], others)
    const noProcNoOther = classifyInstance(B, [], [], [])
    const line = r.head + '\n' + r.detail.join('\n')
    const saysRunning = line.includes('在跑')
    const notSaysMissing = !line.includes('没有找到')
    const rightVerdict = r.verdict === 'not-assembled'
    const stillUndecidable = noProcNoOther.verdict === 'undecidable'
    say(rightVerdict && saysRunning && notSaysMissing && stillUndecidable,
      'T-e ✓ **"宿主在跑但没装配本插件"自成一档**（钉 2026-10-20 的误报）：'
      + '`others` 非空 ⇒ 落 `not-assembled` 且话说"**在跑**"、`⛔` 不说"没有找到"；'
      + '⚠ 负向对照：`others` 为空 ⇒ **仍**落 `undecidable`（⛔ 没做成通配）',
      `判=${r.verdict}（应 not-assembled）· 说"在跑"=${saysRunning} · 没说"没有找到"=${notSaysMissing}`
      + ` · 空 others 仍判不出=${stillUndecidable}`)
  }

  // ── T-f ⭐⭐ **"重编但源码没改"不许报落后**（2026-10-20 修假红）──────
  //
  //   ⚠ 病灶（实测）：13:33 启动的宿主 + 13:50 的 `build`（`git diff e333f7c HEAD -- src/` **0 行**）
  //     ⇒ 改前只比产物 mtime 与启动时刻 ⇒ 报「**运行实例落后于产物**」
  //     ⇒ `check:all` 从全绿变 **1 族失败**，而**源码一个字都没改**。
  //   ⚠ 判据三条：
  //     ① 源码未变（`srcNewest ≤ startedAt`）⇒ 落 `rebuilt-only`，⛔ 不是 `lagging`；
  //     ② 源码变了（`srcNewest > startedAt`）⇒ **仍**落 `lagging`（⛔ 不许把这条做成"永不报落后"）；
  //     ③ `srcNewest === null`（取不到）⇒ **仍**落 `lagging`（⛔ 判不出不许当同步）。
  {
    const proc = { pid: 30214, profile: 'web', startedAt: EARLIER, checkout: '/x/lib/index.js' }
    const rNoSrcChange = classifyInstance(B, [proc], [], [], EARLIER - 60_000)
    const rSrcChanged = classifyInstance(B, [proc], [], [], EARLIER + 60_000)
    const rUnknownSrc = classifyInstance(B, [proc], [], [], null)
    const saysRecompute = rNoSrcChange.verdict === 'rebuilt-only' && rNoSrcChange.head.includes('源码')
    const stillLagging = rSrcChanged.verdict === 'lagging'
    const unknownLagging = rUnknownSrc.verdict === 'lagging'
    say(saysRecompute && stillLagging && unknownLagging,
      'T-f ✓ **"重编但源码没改"不报落后**（钉 2026-10-20 的假红）：'
      + '`srcNewest` 早于启动 ⇒ 落 `rebuilt-only`（算同步）；'
      + '⚠ 负向对照两条：**源码真改过 ⇒ 仍报落后**、**源码 mtime 取不到 ⇒ 仍报落后**'
      + '（⛔ 没做成"永不报落后"）',
      `源码未改=${rNoSrcChange.verdict}（应 rebuilt-only）· 说清"源码"=${saysRecompute}`
      + ` · 源码改过=${rSrcChanged.verdict}（应 lagging）· 取不到=${rUnknownSrc.verdict}（应 lagging）`)
  }

  // ── T-g ⭐ **负向对拍：面 ④ 的桩不许退回"空壳"**（2026-11-02 P50/M7 · `TASK-M7.md` §一第 1 件）──
  //   ⚠ 它守的是 M7 定性的那条**假红**：桩若退回"任何属性都返回 () => undefined"的空壳，
  //     `require('@deepseek-ai/schemastery').default.object(...)` 会读到 undefined ⇒ 抛
  //     `Cannot read properties of undefined (reading 'object')` ⇒ 面 ④ 报 ✗
  //     —— **而产品在宿主里是好的**（宿主模块表给真包）⇒ 那是**假红**，比不红更坏
  //     （它会被人"绕过去"：放宽判据 / 加白名单）。
  //   ⇒ 本条两个方向都验：**空壳 ⇒ 必抛**、**真包 ⇒ 不抛**。
  //   ⚠ 用**合成 factory** 验这两条，⛔ 不拿真产物当样本：
  //     真产物在正确修复后可能**根本不 require schemastery**（2026-11-02 的
  //     `@deepseek-ai/schemastery missed the module table` 修复后就是这样）⇒
  //     再拿真产物验“空壳必抛”会让 T-g 在**修复成功时假红**。
  //     合成 factory 只复现宿主读取形态 `require(...).default.object(...)`，与产物内容解耦。
  {
    let shellThrew = false
    let realOk = false
    const syntheticFactory = (req) => req('@deepseek-ai/schemastery').default.object({})
    // ① 空壳（M7 前的形态）⇒ 必抛
    try {
      syntheticFactory(() => new Proxy({}, { get: () => () => undefined }))
      shellThrew = false
    } catch { shellThrew = true }
    // ② 真包（M7 后的形态）⇒ 不抛；用显式包形状模拟宿主模块表给出的值
    try {
      const hostRequire = (n) => {
        if (n === '@deepseek-ai/schemastery') {
          return { default: { object: () => ({}) } }
        }
        return REPO_REQUIRE(n)
      }
      syntheticFactory(hostRequire)
      realOk = true
    } catch { realOk = false }
    say(shellThrew && realOk,
      'T-g ✓ 负向对拍 **面 ④ 的桩不许退回空壳**（合成 factory 复现 `require(...).default.object(...)` 读取）：'
      + '**空壳桩 ⇒ 必抛**（正是 M7 前的那条假红：`Cannot read properties of undefined (reading \'object\')`）；'
      + '**真包桩 ⇒ 不抛**（与宿主模块表同形）'
      + '。⚠ 桩若退回空壳，面 ④ 会**假红** —— 假红会被人绕过去，而不是被修',
      `空壳必抛=${shellThrew}（应 true）· 真包不抛=${realOk}（应 true）`)
  }

  console.log('')
  if (bad === 0) {
    console.log(`判定：**PASS** —— 面 ③ 三档 + 负向对拍，共 8 条断言。`)
    // ⚠ `--self-check` 只跑自检就退；`--self-check-then-report` 继续跑现场（⚠ `check:build` 用后者）
    if (ARGV.includes('--self-check')) process.exit(0)
  } else {
    console.log(`判定：**FAIL**（${bad} 条）—— 面 ③ 的判据不成立。`)
    // ⚠ 判据自己不成立时**必须先红**（⛔ 不许"判据坏了还照旧报现场读数"）
    process.exit(1)
  }
  selfCheckFailed = false
}

const PROBE = (() => {
  const i = ARGV.indexOf('--probe')
  if (i < 0 || ARGV[i + 1] === undefined) return null
  try { return JSON.parse(ARGV[i + 1]) } catch { return { note: '`--probe` 的 JSON 解析不了' } }
})()

/**
 * ⚠ **自检模**（`--self-check`）：把**面 ③ 的三档 + 一条负向对拍**跑成机检。
 *
 * ── 为什么要单独一个模（`E-27`：永远 PASS 的检查比没有更危险）──────────
 *   面 ③ 的判据只有三条，而**真实现场只可能处在其中一种** ⇒ 光跑一次真实现场
 *   **证明不了另外两条**。⇒ 这里用**同一段判据代码**（`classifyInstance`）喂**人造读数**，
 *   两侧都钉住：造"落后"⇒ 必须报落后且指名；造"取不到"⇒ **必须**判不出（⛔ 不许落同步）。
 *
 * ⚠ ⚠ **负向对拍**（作业书 §一-③ 点名）：把"取运行实例那一版"**摘掉**（= 让取数恒返回空）
 *   ⇒ **判不出的判据必须 FAIL**，且输出里有**可读断言行** —— 见下面 `NEG` 那一段。
 *   ⚠ 摘法**不是**去改产物、也不是真 build：⚠ 用**同一段分析函数**喂"空的实例读数"，
 *     等价于"取数那一步不存在"（⛔ 判据与自证各抄一份会让双向失效）。
 */
/** 读 `lib/BUILD-STAMP` 里的 `built_at` 成 epoch（⚠ 读不到 / 解析不了 ⇒ `null`，⛔ 不猜）。 */
function builtAtOf() {
  try {
    const st = readFileSync(STAMP, 'utf8')
    const m = /^built_at=(.*)$/m.exec(st)
    if (m === null) return null
    const t = Date.parse(m[1].trim())
    return Number.isFinite(t) ? t : null
  } catch { return null }
}

/** `/proc/stat` 的 `btime`（内核启动 epoch 秒）。⚠ 读不到 ⇒ 抛（由调用方落"判不出"）。 */
function bootTimeMs() {
  const m = /^btime\s+(\d+)$/m.exec(readFileSync('/proc/stat', 'utf8'))
  if (m === null) throw new Error('/proc/stat 里没有 btime')
  return Number(m[1]) * 1000
}

/** `CLK_TCK`（⚠ 用它把 `/proc/<pid>/stat` 的 starttime 换算成秒）。 */
function clockTicks() {
  const hz = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim())
  if (!Number.isFinite(hz) || hz <= 0) throw new Error('getconf CLK_TCK 取不到')
  return hz
}

/**
 * 一个进程的启动 epoch（毫秒）。
 *
 * ⚠ ⚠ **为什么不用 `ps -o lstart=`**：它给的是**本地化时区**的字符串，
 *   跨机 / 跨 locale / 跨 TZ 都会漂 ⇒ 拿它跟 `BUILT_AT`（带偏移的 ISO）比会**静默错几小时**。
 *   `/proc` 这条路给的是**与时区无关**的整数，⛔ 不受 locale 影响。
 * ⚠ 读不到（进程刚没 / 无权限）⇒ 抛，由调用方落"判不出"。
 */
function processStartedAt(pid, btimeMs, hz) {
  const raw = readFileSync(`/proc/${pid}/stat`, 'utf8')
  // ⚠ comm（第 2 字段）可能含空格与括号 ⇒ 从**最后一个** ')' 之后切，⛔ 不能按空白硬切。
  const rest = raw.slice(raw.lastIndexOf(')') + 2).split(' ')
  const starttime = Number(rest[19])   // 第 22 字段 = starttime（rest[0] 是第 3 字段 state）
  if (!Number.isFinite(starttime)) throw new Error(`/proc/${pid}/stat 的 starttime 解析不了`)
  return btimeMs + (starttime / hz) * 1000
}

/** 从 cmdline 取 `--profile <name>`（⚠ 缺省 = `web`，与 `dsh web` 同义）。 */
function profileOfCmdline(argv) {
  const i = argv.indexOf('--profile')
  if (i >= 0 && typeof argv[i + 1] === 'string' && !argv[i + 1].startsWith('-')) return argv[i + 1]
  if (argv.includes('web')) return 'web'
  return null
}

/**
 * `$DSH_HOME`（⚠ 与宿主同源：环境变量优先，缺省 `~/.dsh`）。
 * ⚠ 只用来**找 profile 清单**，⛔ 不假定 profile 一定装本包（那是下面要**核**的事）。
 */
function dshHome() {
  const env = process.env.DSH_HOME
  if (typeof env === 'string' && env !== '') return env
  return join(process.env.HOME ?? '', '.dsh')
}

/**
 * 这个 profile **是否真的在跑本 checkout**（⚠ 判据，⛔ 不是按插件名猜）。
 *
 * 两步都必须成立：
 *   ① profile 的 `dsh.profile.bundles` 里有 `dsh-hob`（= 它装配本包）；
 *   ② 从该 profile 的 `package.json` 解析 `dsh-hob`（`createRequire().resolve`）
 *      再 `realpath`，**落在本 checkout 之内**（= 它跑的是**这一份**代码）。
 * ⚠ 任一步取不到 ⇒ 返回 `{ ok:false, why }`（由调用方落"判不出"，⛔ 不静默当"不是它"）。
 */
async function profileRunsThisCheckout(profile) {
  const dir = join(dshHome(), 'profiles', profile)
  const manifestPath = join(dir, 'package.json')
  if (!existsSync(manifestPath)) return { ok: false, why: `profile 清单不存在：${manifestPath}` }
  let manifest
  try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) } catch (e) {
    return { ok: false, why: `profile 清单读不了：${String(e?.message ?? e)}` }
  }
  const bundles = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : []
  const declared = bundles.some((b) => String(b) === 'dsh-hob' || String(b).includes('dsh-hob'))
  if (!declared) return { ok: false, why: `profile ${profile} 的 bundles 里没有 dsh-hob`, notThisPackage: true }
  let resolved
  try {
    const req = createRequire(manifestPath)
    resolved = (await import('node:fs')).realpathSync(req.resolve('dsh-hob'))
  } catch (e) {
    return { ok: false, why: `profile ${profile} 解析 dsh-hob 失败：${String(e?.message ?? e)}` }
  }
  // ⚠ 包路径 vs checkout：⚠ 允许两者**互为前缀都算**（checkout 可能是软链被展开的那一侧）
  const inside = resolved === root || resolved.startsWith(root + '/')
    || root.startsWith(resolved.replace(/\/package\.json$/, '') + '/')
  if (!inside) return { ok: false, why: `profile ${profile} 跑的是**别处的** dsh-hob：${resolved}`, notThisPackage: true }
  return { ok: true, resolved, profile }
}

/**
 * **面 ③ 的唯一判定入口**（⚠ 纯函数：无 IO、无宿主 ⇒ 机检与真现场**共用这一段**）。
 *
 * ⚠ 为什么必须是纯函数：机检要喂人造读数验三档，而**判据不许抄第二份**
 *   （抄两份 ⇒ 改坏判据那份后自证仍用完好副本 ⇒ 双向失效）。
 *
 * @param builtAtMs - 产物侧 `built_at` 的 epoch；`null` = 读不到。
 * @param procs - 已确认在跑本 checkout 的宿主进程（⚠ 每个带 `startedAt`）。
 * @param notes - 取数过程中的不确定项（⚠ 非空**不**自动等于判不出，见下）。
 * @param others - **在跑、但确认不是本 checkout 的 `dsh web` 宿主**（⚠ 每项 `{pid, profile, why}`）。
 *   ⚠⚠ **这一档是 2026-10-20 补的**：改前 `procs.length === 0` 一律说
 *     「**没有找到跑着本 checkout 的 `dsh web` 宿主进程**」——
 *     ⚠ 而实测有一种情形**逐字**落在这句话上、却完全不是那个意思：
 *     **宿主确实在跑（pid 26110 / 30214），只是那个 profile 的 `dsh.profile.bundles`
 *     里没有 `dsh-hob`** ⇒ 插件**压根没被装配**。
 *     ⇒ 那句话会把人引向"没在跑 / 取数出岔"，而真相是"**跑着，但没装**"，
 *       修法完全不同（前者去查进程，后者去查 bundles）。⚠ 这正是本项目明令的
 *       "**两种原因不许说成同一句话**"。
 * @param srcNewestMtime - **本 checkout 里 `src/**` 的最新 mtime**（毫秒）；`null` = 取不到。
 *   ⚠⚠ **这一档是 2026-10-20 补的**（修"重编 = 落后"的假红）：改前只比
 *     `builtAt` 与进程 `startedAt` ⇒ **源码一个字没改、只重跑一次 `build`**，
 *     产物 mtime 就整体推后 ⇒ 一律报"**运行实例落后于产物**"。
 *     实测：13:33 启动的宿主 + 13:50 的 `build`（`git diff` 的 `src/` 为 **0 行**）⇒ 假红，
 *     而 `check:all` 因此从"全绿"变"1 族失败"。⚠ 判据报假红会逼人**去重启一个不需要重启的宿主**
 *     （或者逼人**不敢 build**）—— 两者都比"漏报"更贵。
 *   ⇒ 现在多问一句：**进程启动之后，源码变过没有？**
 *     · 变过（`srcNewestMtime > startedAt`）⇒ 真的落后（跑的是旧逻辑）；
 *     · 没变（`srcNewestMtime ≤ startedAt`）⇒ 只是**重编**，进程里那份与盘上同源 ⇒ ⛔ 不算落后。
 * @returns `{ verdict, head, detail }`，`verdict ∈ {'in-sync','rebuilt-only','lagging','undecidable','not-assembled'}`。
 *   ⚠ **优先级写死**：先看产物侧能否取到，再看有没有可比实例 —— 两者缺一即 `undecidable`，
 *     ⛔ **绝不**落到 `in-sync`（本项目的反复教训：判不出不是结论）。
 *   ⚠ `not-assembled` **仍是判不出那一族**（⛔ 不是"同步"、⛔ 也不是"落后"）：
 *     它只多说一句"**宿主在跑但没装配本插件**"，⛔ 不加任何"大概是……"的推测。
 */
export function classifyInstance(builtAtMs, procs, notes = [], others = [], srcNewestMtime = null) {
  const detail = [...notes.map((n) => `    ⚠ ${n}`)]
  /**
   * ⚠⚠ **"宿主在跑、但没装配本插件"单独一档**（优先于"没找到宿主"那句）。
   *   ⚠ 只认**明确**证据（`others` 里带 `why`），⛔ 不靠"ps 里像"去猜。
   *   ⚠ 判据：`others` 非空 ⇒ 至少一个 `dsh web` 在跑，且它解析出来的不是本 checkout。
   *     ⇒ 此时说"没有找到宿主进程"是**假话**。
   */
  if ((!Array.isArray(procs) || procs.length === 0) && Array.isArray(others) && others.length > 0) {
    const who = others.map((o) => `pid ${o.pid}（profile=${o.profile}）：${o.why}`)
    return {
      verdict: 'not-assembled',
      head: `⚠ 面 ③：**判不出** —— **有 ${others.length} 个 \`dsh web\` 宿主在跑，但它们都没有装配本插件**`
        + '（⇒ 这一版产物**根本不在那些进程里**，⛔ 不是"没在跑"，也⛔ 不是"同步"）',
      detail: [
        ...who.map((w) => `    · ${w}`),
        '    ⇒ ⚠ 修法**不是**重启：先看那个 profile 的 `package.json` 的 `dsh.profile.bundles`'
          + ' 里有没有 `dsh-hob`（⚠ `cordis.patch.yml` 里那条 `- id: dsh-hob` 只是**覆盖 config**，'
          + '⛔ 不负责装配 —— 实测它会报 `patch: entry "dsh-hob" not found`）',
        ...detail,
      ],
    }
  }
  if (builtAtMs === null || !Number.isFinite(builtAtMs)) {
    return {
      verdict: 'undecidable',
      head: '⚠ 面 ③：**判不出** —— 产物侧读不到 `built_at` ⇒ 无法回答"实例赶不赶得上产物"'
        + '（⛔ 这一档**不是**"同步"）',
      detail,
    }
  }
  if (!Array.isArray(procs) || procs.length === 0) {
    return {
      verdict: 'undecidable',
      head: '⚠ 面 ③：**判不出** —— 这一侧也取不到：**没有找到跑着本 checkout 的 `dsh web` 宿主进程**'
        + '⇒ ⛔ 不能据此说"同步"（⚠ 可能只是没在跑，也可能是取数出了岔）',
      detail,
    }
  }
  const olderThanBuild = procs.filter((p) => p.startedAt < builtAtMs)
  if (olderThanBuild.length === 0) {
    return {
      verdict: 'in-sync',
      head: '✓ 面 ③：**同步** —— 跑着本 checkout 的宿主进程启动时刻**都不早于**这次 build'
        + `（${procs.length} 个进程核过）`,
      detail,
    }
  }
  /**
   * ── ⚠⚠ **再分一刀：进程启动之后，源码到底变没变**（2026-10-20 修假红）──────────
   *
   * ⚠ 判据：`srcNewestMtime ≤ p.startedAt` ⇒ 那个进程启动时源码就是现在这份
   *   ⇒ 之后无论重编多少次，它**跑的都是同一份逻辑** ⇒ ⛔ 不该报"落后"。
   * ⚠ `srcNewestMtime === null`（取不到）⇒ ⛔ **不猜**，仍按"落后"报（⚠ 判不出不许当同步）。
   */
  const reallyLagging = olderThanBuild.filter((p) => srcNewestMtime === null || srcNewestMtime > p.startedAt)
  const rebuiltOnly = olderThanBuild.filter((p) => srcNewestMtime !== null && srcNewestMtime <= p.startedAt)
  if (reallyLagging.length === 0) {
    return {
      verdict: 'rebuilt-only',
      head: `✓ 面 ③：**同步（源码层面）** —— ${rebuiltOnly.length} 个宿主进程早于这次 build 启动，`
        + '但**源码在它们启动之后一个字都没改** ⇒ 它们跑的就是盘上这份逻辑'
        + '（⚠ 这叫"重编"，⛔ 不叫"落后"；⛔ 也⛔ 不必为它重启）',
      detail: [
        ...detail,
        ...rebuiltOnly.map((p) => `    · pid ${p.pid}（profile=${p.profile}）启动于 ${new Date(p.startedAt).toISOString()}`
          + ` · 源码最新改动 ${new Date(srcNewestMtime).toISOString()} ⇒ **早于启动**`),
        '    ⚠ 判据边界：本条只说"**源码没变**"。⚠ ⛔ 它**不**证明"实例在服务里用上了这版产物"'
          + '（那是 `E-168` 的〔实例层〕，需要"只走新路径"的真动作）。',
      ],
    }
  }
  const lagging = reallyLagging
  const worst = lagging.reduce((a, b) => (a.startedAt <= b.startedAt ? a : b))
  detail.unshift(
    `✗ 面 ③：**运行实例落后于产物** —— ${lagging.length} 个宿主进程**早于**这次 build 就启动了`
    + '，且**源码在它们启动之后改过**'
    + ' ⇒ 它们跑的是**旧的**逻辑（⚠ 宿主规则：`changed modules keep running their previous code until a restart`）',
    // ⚠ **指名落后在哪**：⛔ 不许只说"不同步"（作业书 §一-① 明写）
    ...lagging.map((p) => {
      const behind = Math.round((builtAtMs - p.startedAt) / 1000)
      return `    · pid ${p.pid}（profile=${p.profile}）启动于 ${new Date(p.startedAt).toISOString()}`
        + ` ⇒ **比这次 build 早 ${behind} 秒**（≈ ${(behind / 3600).toFixed(2)} 小时）· 跑的是 ${p.checkout}`
        + (srcNewestMtime === null ? ' · ⚠ 源码 mtime 取不到（按落后报）'
          : ` · 源码最新改动 ${new Date(srcNewestMtime).toISOString()}（**晚于启动**）`)
    }),
    '    ⇒ ⚠ 要让它跑上新产物：**只重启宿主**'
      + '（⚠ `npm run build` 只写盘，⛔ 不给运行中的进程换代码）',
  )
  void worst
  return { verdict: 'lagging', head: detail.shift(), detail }
}

/**
 * 取"跑着本 checkout 的宿主进程"清单（⚠ 一个都取不到 ≠ 同步）。
 *
 * @returns `{ procs, notes, others }`：`procs` 是**已确认在跑本 checkout** 的进程（带启动时刻），
 *   `notes` 是**取数过程中的不确定项**（⚠ 非空就意味着"判不出"那一档要单列，⛔ 不许吞），
 *   `others` 是**在跑、但明确不是本 checkout 的宿主**（⚠ `{pid, profile, why}`）——
 *   ⚠⚠ **它必须单独带出来**：否则"宿主在跑但没装配本插件"会被渲染成
 *     「**没有找到**跑着本 checkout 的宿主进程」（实测 2026-10-20 就是这么误报的，
 *     两句话的修法完全不同：一个查进程、一个查 `dsh.profile.bundles`）。
 */
async function runningInstances() {
  if (PROBE !== null) {
    // ⚠ 机检注入：只替换"取数"，判据与渲染走同一段（见 `PROBE` 的注释）
    return {
      procs: Array.isArray(PROBE.procs) ? PROBE.procs : [],
      notes: typeof PROBE.note === 'string' ? [PROBE.note] : [],
      others: Array.isArray(PROBE.others) ? PROBE.others : [],
    }
  }
  const notes = []
  let btimeMs, hz
  try { btimeMs = bootTimeMs(); hz = clockTicks() } catch (e) {
    return { procs: [], notes: [`取不到内核启动时刻 / CLK_TCK：${String(e?.message ?? e)}`] }
  }
  // ⚠ 只认**本仓**的宿主：命令行必须是 `node <...>/dsh web`（⚠ 排掉 `bash -c` 之类的包装行）
  let listing
  try {
    listing = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' })
  } catch (e) {
    return { procs: [], notes: [`跑不了 \`ps\`：${String(e?.message ?? e)}`] }
  }
  const candidates = listing.split('\n').map((l) => l.trim()).filter((l) => l !== '')
    .map((l) => { const m = /^(\d+)\s+(.*)$/.exec(l); return m === null ? null : { pid: Number(m[1]), args: m[2] } })
    .filter((x) => x !== null)
    .filter((x) => /(?:^|\/)node\b/.test(x.args) && /\bdsh\s+web\b/.test(x.args) && !/\bps\b/.test(x.args.split(' ')[0]))
  if (candidates.length === 0) {
    // ⚠ 一个宿主都没有 ⇒ **不是**"同步"，是"没有可比的实例" ⇒ 判不出（由渲染层说）
    return { procs: [], notes: [] }
  }
  const procs = []
  const others = []
  for (const c of candidates) {
    let argv = []
    try { argv = readFileSync(`/proc/${c.pid}/cmdline`, 'utf8').split('\0').filter((x) => x !== '') } catch (e) {
      notes.push(`pid ${c.pid} 的 cmdline 读不到：${String(e?.message ?? e)}`); continue
    }
    const profile = profileOfCmdline(argv)
    if (profile === null) { notes.push(`pid ${c.pid} 判不出用的是哪个 profile（cmdline：${argv.join(' ')}）`); continue }
    const own = await profileRunsThisCheckout(profile)
    if (own.ok !== true) {
      // ⚠ `notThisPackage` = 能判、且**确实不是**本 checkout
      //   ⇒ ⚠⚠ **不进 notes，但必须进 `others`**（2026-10-20 修误报）：
      //     它是"宿主在跑、但没装配本插件"的**唯一**证据 ——
      //     丢掉它，渲染层就只能说"没有找到宿主进程"（⚠ 那句话**是假话**）。
      //   其余 = 取不到 ⇒ ⚠ **必须**进 notes（否则"判不出"会被静默吞成"同步"）
      if (own.notThisPackage !== true) notes.push(`pid ${c.pid}（profile ${profile}）：${own.why}`)
      else others.push({ pid: c.pid, profile, why: own.why })
      continue
    }
    let startedAt
    try { startedAt = processStartedAt(c.pid, btimeMs, hz) } catch (e) {
      notes.push(`pid ${c.pid} 的启动时刻读不到：${String(e?.message ?? e)}`); continue
    }
    procs.push({ pid: c.pid, startedAt, profile, checkout: own.resolved })
  }
  return { procs, notes, others }
}

const stampExists = existsSync(STAMP)
const libExists = existsSync(LIB_DIR)

console.log('`lib/` 同步自检 · dsh-hob（⚠ 缺省只报不拦；⚠ **"比较对为 0" 例外：它 exit 2**）')
console.log('')

if (!stampExists || !libExists) {
  console.log('判定：**未执行** —— 读不到 `lib/BUILD-STAMP`（或 `lib/` 不在）'
    + '⇒ 本检查**不代表通过**（退出码 2 与"已执行"有意区分）。')
  console.log('       ⚠ 修法：跑一次 `npm run build` 生成产物与戳。')
  console.log(`       ⇒ STAMP 存在：${stampExists} · LIB 存在：${libExists}`)
  process.exit(2)
}

// ── 面 ①：提交面（⚠ 权威来源 = 戳本身）────────────────────────────────────
const stamp = readFileSync(STAMP, 'utf8')
const field = (k) => {
  const m = new RegExp(`^${k}=(.*)$`, 'm').exec(stamp)
  return m === null ? null : m[1].trim()
}
const commit = field('commit')
const dirty = field('dirty')
const builtAt = field('built_at')

let head = null
try {
  head = (await import('node:child_process')).execFileSync('git', ['rev-parse', 'HEAD'],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
} catch { head = null }

const notes = []
const lag = []
/**
 * ⚠⚠ **`lag` 里哪些行算"真正的落后"**（甲-6 的判据面，2026-10-21 · 第 325 轮）——
 *
 * ── 为什么 `lag` 与"该不该拦"**不能是同一个集合** ────────────────────────
 *   `lag` 里混着**两类完全不同的东西**：
 *     · **落后**（`面 ① 落后于当前提交` · `面 ② 源比产物新`）
 *       ⇒ 跑一次 `npm run build` 就能消掉 ⇒ 拦下来**有意义**（它正是"改了 src 不生效"的探测器）；
 *     · **信息性读数**（`面 ① 戳 dirty=true`）
 *       ⇒ ⚠ 它说的是"**编译那一刻**工作树脏"，原文自己就写着
 *         「与"现在脏不脏"是两件事 ⇒ 只报，⛔ 不代表现在有什么问题」。
 *       ⇒ ⛔ **把它也计入退出码 = 只要有未提交改动就恒红** ——
 *         而本仓当前**恰恰有 5 个文件未提交**（第 321/323/330 轮的正当修复）
 *         ⇒ `--strict-source` 会变成**恒红判据**，而"恒红的判据等于没有判据"
 *         （⚠ `REPORT-R225.md` §3.4-b 首选条，本文件头也引过）。
 *   ⇒ 所以**用两个集合**：`lag` 管**打印**（一行不少，读数面不变），
 *     `lagBlocking` 管**退出码**（只装"真的落后"）。
 *   ⚠ ⛔ **不是放宽**：`lag` 的渲染一个字未改，`dirty=true` 照样印 `✗` 给人看；
 *     变的只是"它有没有资格单独把整个 `check:all` 判红"。
 */
const lagBlocking = []
if (commit === null || commit === 'unknown') {
  lag.push('✗ 面 ①：戳里读不到 `commit=` ⇒ ⚠ 无法判"产物对应哪一版源码"（⚠ 不按通过处理）')
  /** ⚠ 判不出**不是**"产物没问题" ⇒ 与落后同档计入（⛔ 不落 0）。 */
  lagBlocking.push('commit-unreadable')
} else if (head === null) {
  lag.push(`✗ 面 ①：取不到 \`HEAD\`（git 不可用 / 非 git 仓）⇒ 无法与戳比对（戳 commit=${commit.slice(0, 12)}）`)
  lagBlocking.push('head-unreadable')
} else if (commit !== head) {
  lag.push(`✗ 面 ①：产物**落后于当前提交** —— 戳 commit=${commit.slice(0, 12)} · HEAD=${head.slice(0, 12)}`
    + `（⚠ 戳 built_at=${builtAt ?? '?'}）⇒ ⚠ 跑一次 \`npm run build\``)
  lagBlocking.push('stamp-behind-head')
} else {
  notes.push(`✓ 面 ①：戳 commit = \`HEAD\` = ${commit.slice(0, 12)}（⚠ 产物对应当前提交）`)
}
if (dirty === 'true') {
  lag.push('✗ 面 ①：戳 `dirty=true` ⇒ ⚠ 编译时工作树**当时是脏的**'
    + '（⚠ 与"现在脏不脏"是两件事 ⇒ 只报，⛔ 不代表现在有什么问题）'
    + '\n      ⇒ ⚠ **本条不计入退出码**（⚠ 它不是"落后"：`commit` 已与 `HEAD` 一致、'
    + '面 ② 也逐对核过；⚠ 把它计入 ⇒ 只要有未提交改动就恒红）')
} else if (dirty !== null && dirty !== 'unknown') {
  notes.push(`✓ 面 ①：戳 dirty=${dirty}（⚠ 编译时工作树是干净的）`)
}

// ── 面 ②：内容面（⚠ 面 ① 说"同步"时也不能省）─────────────────────────────
const srcFiles = walk(SRC_DIR)
/**
 * ⚠⚠ **源码最新 mtime**（面 ③ 用来分辨"重编"与"真的改了源码"）——
 *   `null` = 一份源件都取不到（⚠ 此时面 ② 也会报"比较对 0"，⛔ 不静默）。
 */
const srcNewestMtime = (() => {
  let newest = null
  for (const f of srcFiles) {
    try {
      const t = statSync(f).mtimeMs
      if (newest === null || t > newest) newest = t
    } catch { /* 单件读不到 ⇒ 跳过（不影响"取到的那部分"） */ }
  }
  return newest
})()
let compared = 0
let missingProduct = 0
let staleProduct = 0
/**
 * ⚠ **client 树单列的三个读数**（见上面 `isClientSrc` 那段长注释）：
 *   · `clientSrcs`  —— client 源件份数（⚠ 照实报，⛔ 不混进"比较对"）
 *   · `clientSrcNewest` —— 这批源件里最新的 mtime（`null` = 一份都取不到）
 *   · `clientStale` —— 单体产物**比它旧**（= 落后）
 */
const clientSrcs = srcFiles.filter(isClientSrc)
let clientSrcNewest = null
for (const f of clientSrcs) {
  try {
    const t = statSync(f).mtimeMs
    if (clientSrcNewest === null || t > clientSrcNewest) clientSrcNewest = t
  } catch { /* 单件读不到 ⇒ 不影响取到的那部分 */ }
}
const clientProductExists = existsSync(CLIENT_PRODUCT)
const clientProductMtime = clientProductExists ? statSync(CLIENT_PRODUCT).mtimeMs : null
const clientStale = clientSrcNewest !== null && clientProductMtime !== null
  && clientSrcNewest > clientProductMtime + 1000
const staleLines = []
for (const f of srcFiles) {
  if (isClientSrc(f)) continue   // ⚠ client 走下面的单体判据（⛔ 不在这里再逐份算一遍）
  const prod = productOf(f)
  if (!existsSync(prod)) {
    // ⚠ 有些源件**本就没有独立产物**（类型 / 被内联进别的 bundle）⇒ ⚠ **不计入"比较对"**，
    //   但要**报出条数**（⛔ 不静默缩水，见文件头「不许扫 0 份报 ✓」）。
    missingProduct++
    continue
  }
  compared++
  const st = statSync(f).mtimeMs
  const pt = statSync(prod).mtimeMs
  if (st > pt + 1000) {   // ⚠ 1s 容差：同一批 build 里源与产物的 mtime 会非常接近
    staleProduct++
    if (staleLines.length < 20) {
      staleLines.push(`✗ 面 ②：\`${relative(root, f)}\` 比它的产物 \`${relative(root, prod)}\` 新`
        + `（源 ${new Date(st).toISOString()} > 产物 ${new Date(pt).toISOString()}）`)
    } else if (staleLines.length === 20) {
      staleLines.push('…（更多略）')
    }
  }
}
for (const l of staleLines) lag.push(l)
if (staleProduct > 0) {
  lag.push(`✗ 面 ②：共 **${staleProduct}** 件源比产物新 ⇒ ⚠ 跑一次 \`npm run build\``)
  lagBlocking.push('source-newer-than-product')
} else if (compared > 0) {
  notes.push(`✓ 面 ②：**${compared}** 对「源 ↔ 产物」**逐对核过 mtime**，⛔ 无一件源比产物新`)
} else {
  /**
   * ── ⚠⚠ **`compared === 0` ⇒ 不许报绿**（2026-10-24 · B 席 · 本单最高优先那一条）──────
   *
   * ── 改前是什么（文件头 :96 早写了这条要求，实现里**没有**）────────────────
   *   这一段只有 `else if (compared > 0)` —— ⚠ **没有最后的 `else`** ⇒
   *   比较对为 0 时**一条读数都不印、判定行照样走 `lag.length === 0` 那一支** ⇒
   *   印「判定：**已执行** —— 面 ① / 面 ② **都没有落后读数**」并 **EXIT=0**。
   *   ⚠ 实测（本单复核）：`rm lib/*.js` 之后仍 `EXIT=0` 且打「已执行」——
   *     那正是文件头自己点名禁止的「**扫 0 份报 ✓**」（`E-126`）。
   *   ⚠ 为什么它不是"落后"而是"基准缺失"：一份产物都没有 ⇒ **没有任何一对可以比** ⇒
   *     本判据**没有替你检查任何东西** ⇒ 按本仓三档口径它是 **2（未执行）**，⛔ 不是 1。
   */
  lag.push('✗ 面 ②：**比较对为 0** ⇒ 本判据**一对「源 ↔ 产物」都没比过**'
    + '（⚠ 这不是"没有落后"，而是"没有可比的产物"）'
    + '\n      ⇒ 文件头 :96 早有这条要求：「面 ② 的**比较对数必须 > 0**，否则退 2 并说明」（`E-126` 口径）'
    + '\n      ⇒ 修法：跑一次 `npm run build` 生成产物；⚠ 若 `lib/` 在、但源件一份都收不到，'
    + '那是 `src/` 被搬走 / 权限问题，同样按"未执行"处理（⛔ 不按通过）')
  lagBlocking.push('compared-zero')
}

/**
 * ── 面 ②（client 单体）——⚠ 这一条**单列**，见 `isClientSrc` 上方那段长注释 ─────────
 *
 * ⚠ 三种读数**各自成一档**，⛔ 不许合并：
 *   ① `src/client/**` 一份都取不到 ⇒ **FAIL**（覆盖面归零，⛔ 不许"没东西可比 ⇒ 绿"）；
 *   ② `lib/client.js` 不在 ⇒ **报落后**（client 产物整份缺失）；
 *   ③ 最新源 mtime > 产物 mtime ⇒ **报落后**，并在**输出里**明写那条边界。
 */
if (clientSrcs.length === 0) {
  // ⚠ 取不到 = 覆盖面归零 ⇒ 与"落后"同档（⛔ 不落成"同步"）
  lag.push('✗ 面 ②（client 单体）：`src/client/**` 一份源件都取不到 ⇒ **覆盖面归零**（⚠ 不按通过处理）')
  lagBlocking.push('client-src-unreadable')
} else if (!clientProductExists) {
  lag.push(`✗ 面 ②（client 单体）：\`lib/client.js\` **不存在** ⇒ client 半边**没有任何产物**`
    + '（⚠ 那 8 份 client 源件在本判据里**全无对照**）⇒ ⚠ 跑一次 `npm run build`')
  lagBlocking.push('client-product-missing')
} else if (clientStale) {
  lag.push(`✗ 面 ②（client 单体）：\`src/client/**\` 里有源件**比 \`lib/client.js\` 新**`
    + `（最新源 ${new Date(clientSrcNewest).toISOString()} > 产物 ${new Date(clientProductMtime).toISOString()}）`
    + ' ⇒ ⚠ 跑一次 `npm run build`')
  lagBlocking.push('client-source-newer-than-product')
} else {
  notes.push(`✓ 面 ②（client 单体）：**${clientSrcs.length}** 份 client 源件的最新 mtime`
    + `（${new Date(clientSrcNewest).toISOString()}）**不晚于** \`lib/client.js\``
    + `（${new Date(clientProductMtime).toISOString()}）`
    + ' ⚠ **边界**：单体产物无逐文件对应关系 ⇒ 本判据只回答"树里有没有比产物新的源"，'
    + '**答不了"是哪一份"**；⚠ 若某份 client 源的 mtime 被回拨到产物之前，**仍可能漏**')
}
/**
 * 面 ②（client 样式）：`client.css` 是 `client.js` 的从属产物，必须与它同批新鲜。
 * 旧产物会被 `LEGIT_NO_SOURCE` 当成合法从属件放行 —— 这正是审计 R-17 的盲区。
 */
const clientCssExists = existsSync(CLIENT_CSS)
const clientCssMtime = clientCssExists ? statSync(CLIENT_CSS).mtimeMs : null
if (clientCssExists && clientProductMtime !== null && clientCssMtime !== null && clientCssMtime < clientProductMtime - 1000) {
  lag.push(`✗ 面 ②（client 样式）：\`lib/client.css\` 比 \`lib/client.js\` 旧`
    + `（css ${new Date(clientCssMtime).toISOString()} < js ${new Date(clientProductMtime).toISOString()}）`
    + ' ⇒ ⚠ 跑一次 `npm run build`（R-17：旧 CSS 不得被白名单静默放行）')
  lagBlocking.push('client-css-stale')
} else if (clientCssExists) {
  notes.push('✓ 面 ②（client 样式）：`lib/client.css` 与 `lib/client.js` 同批（mtime 不早于产物）')
} else {
  notes.push('· 面 ②（client 样式）：`lib/client.css` 不在（若本次构建未产出样式则正常；否则跑 `npm run build`）')
}
/**
 * ⚠ 骨架派生件（`src/server/skeleton-manifest.ts`）**已于 2026-10-25 `UD-159` B 步退役**
 *   —— 不再产出该件 ⇒ 这里只作**读数**：在位则报在位，不在位**不报错**（⛔ 不是失败条件）。
 *   ⚠ 保留这段是为了"若它**又出现**"能被看见（而不是静默消失）。
 */
const manifestSrc = join(SRC_DIR, 'server', 'skeleton-manifest.ts')
if (existsSync(manifestSrc)) {
  notes.push(`✓ 面 ②：骨架派生件 \`src/server/skeleton-manifest.ts\` 在位`
    + '（⚠ 该件已按 `UD-159` B 步退役；⚠ 它若又出现，说明有人重新生成了它）')
}

// ── 面 ④：产物**可加载** / 包装面（2026-10-24 · B 席新增）────────────────────
//
//   ⚠ 它守的是两条**结构性**缺口（都不是"偶发读不到"，是"从来没人在看"）：
//     ① `lib/client.js` **从未被任何判据加载过** —— `check:client` 只读 `src/client/**`
//        的源码文本、`check:hob-create-dom` 转译的也是**源码**（不是产物）⇒
//        "产物能不能在宿主模块加载器下装起来、`apply` 会不会立刻抛"这件事**零判据**。
//        ⚠ 而 client 半边是"设置面板 / 新建会话弹窗"那一半，坏了的用户可见面**最大**。
//     ② `package.json` 的 `exports` 里**每一条目标文件必须真实存在** ——
//        改前 `./client` 的 `types` 指向 `lib/types/client/index.d.ts`，而
//        `tsconfig.json` exclude `src/client` + `tsconfig.client.json` `noEmit` +
//        `tsdown` `dts:false` ⇒ 该文件**永不生成**（实测不存在）⇒ **声明面是空头支票**。
//        ⚠ 这类缺陷的形态是：`npm pack` 出去的包里指着一个不存在的路径，
//          而 `npm run check` **一片绿**。
const EXPORTS_CHECK = (() => {
  const bad = []
  const good = []
  let pkg = null
  try { pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) } catch { pkg = null }
  if (pkg === null) {
    bad.push('✗ 面 ④（exports 包装面）：`package.json` 读不到 / 解析不了 ⇒ 基准缺失（⚠ 不按通过处理）')
    return { bad, good, blocking: ['package-json-unreadable'] }
  }
  const exportsField = pkg.exports
  if (exportsField === null || typeof exportsField !== 'object') {
    bad.push('✗ 面 ④（exports 包装面）：`package.json` 里没有 `exports` 段 ⇒ 子路径声明面无从核对'
      + '（⚠ 不按通过处理：没有 exports 时 `./client` / `./preset/tools` 都不可导入）')
    return { bad, good, blocking: ['exports-missing'] }
  }
  /**
   * ⚠ 递归收 `exports` 里的**目标字符串**（值可以是字符串，也可以是 `{ types, default }` 这种层）。
   *   ⚠ 只收以 `.` 开头的（= 包内相对路径）；`"./package.json"` 这类也走同一条判据。
   *   ⚠ 空字符串 / 非字符串一律跳过（那是写法错误，由 `check:config` 一类去管，⛔ 这里不越界）。
   */
  const targets = []
  /** ⚠ `label` = 人读的"哪个子路径的哪一档"（如 `./client → types`）；⛔ 不是 JSON 路径拼接。 */
  const walkExports = (node, subpath, cond) => {
    if (typeof node === 'string') {
      if (node.startsWith('.')) targets.push({ label: cond === '' ? subpath : `${subpath} → ${cond}`, target: node })
      return
    }
    if (node === null || typeof node !== 'object') return
    /** ⚠ 顶层之外的那一层是**条件名**（`types` / `default` / `import` …）—— 权威来源 = 键名本身。 */
    if (subpath !== '' && cond === '' && !Object.keys(node).some((k) => k.startsWith('.'))) {
      for (const [k, v] of Object.entries(node)) walkExports(v, subpath, k)
      return
    }
    for (const [k, v] of Object.entries(node)) walkExports(v, subpath === '' ? k : subpath, cond)
  }
  walkExports(exportsField, '', '')
  if (targets.length === 0) {
    bad.push('✗ 面 ④（exports 包装面）：`exports` 里一条包内目标都没解析到 ⇒ 基准缺失（⚠ 不按通过处理）')
    return { bad, good, blocking: ['exports-targets-unreadable'] }
  }
  for (const t of targets) {
    const abs = join(root, t.target)
    if (!existsSync(abs)) {
      bad.push(`✗ 面 ④（exports 包装面）：\`exports\` 的 \`${t.label}\` 指向 \`${t.target}\`，`
        + '**该文件不存在** ⇒ 声明面是空头支票'
        + '\n      ⇒ ⚠ 消费者按这个子路径导入会拿到 ENOENT / 无类型；'
        + '而 `npm run check` 改前**一片绿**（没人读过 `exports` 的目标）'
        + '\n      ⇒ 修法二选一：① 让构建真的产出它（tsdown `dts:true` 或 tsc 出声明）；'
        + '② 把这条 `exports` 改成指向**真实产出**的路径 / 删掉这一支')
    }
  }
  if (bad.length === 0) {
    good.push(`✓ 面 ④（exports 包装面）：\`exports\` 里 **${targets.length}** 条包内目标**逐个存在**`
      + `（${targets.map((t) => t.target).join(' · ')}）`)
  }
  return { bad, good, blocking: bad.length > 0 ? ['exports-target-missing'] : [] }
})()

/**
 * ⚠ **真加载 `lib/client.js`**（面 ④ 的第二条）。
 *
 * ── 为什么用 `vm` 而不是 `import()` ──────────────────────────────────
 *   `lib/client.js` 是 tsdown 打的**浏览器模块**：外面包着
 *   `window.__ModuleLoader__.load({ id, factory })`，⛔ 不是 ESM、⛔ 不是可 `import` 的 CJS。
 *   ⇒ 在 Node 里只能给它一个 `window.__ModuleLoader__.load` **假外壳**、把 `factory` 取出来再调。
 *   ⚠ 这与宿主浏览器里那条真路径**同形**（加载器做的事就是"取 factory 并调用"），
 *     ⛔ 不是"另写一份判定"。
 *
 * ── 判据（四条，缺一条都算"装不起来"）────────────────────────────────
 *   ① `load()` 被调用一次，且 `id === 'dsh-hob'`（模块表 key 错 ⇒ 宿主按名找不到）；
 *   ② `factory(require)` 返回的对象里有 `apply`（函数）与 `inject`（数组）——
 *      ⚠ 这是宿主 client 加载器**唯一**的契约面；
 *   ③ `apply(ctx)` 在**假 ctx** 上真跑通（不抛），且 `ctx.slots.register` 被调到
 *      `conversation.hero.options`（= `installHobUnselectedGate` 真的装配进来了，
 *      而不是"打包时被 tree-shake 掉"）；
 *   ④ 假 `require` 只认 external 清单里的裸包名 —— 出现清单外的 require ⇒ 报
 *      （那意味着产物里打进了不该打的依赖，或漏了 external）。
 */
const CLIENT_LOAD = (() => {
  const bad = []
  const good = []
  if (!existsSync(CLIENT_PRODUCT)) {
    bad.push('✗ 面 ④（产物加载面）：`lib/client.js` **不存在** ⇒ client 半边一条运行时判据都跑不了'
      + '（⚠ 不按通过处理；⚠ 这一档已在面 ② 的 client 单体里报过一次，这里如实再报一次读数面）')
    return { bad, good, blocking: ['client-product-missing'] }
  }
  let code = ''
  try { code = readFileSync(CLIENT_PRODUCT, 'utf8') } catch (e) {
    bad.push(`✗ 面 ④（产物加载面）：\`lib/client.js\` 读不到（${String(e?.message ?? e)}）⇒ 不按通过处理`)
    return { bad, good, blocking: ['client-product-unreadable'] }
  }
  /**
   * ⚠ external 清单的**唯一权威 = `tsdown.config.ts`**（⛔ 不在本判据里手抄一张会漂的表）。
   *   读不到 ⇒ 判不了（⛔ 不落成"通过"）。
   */
  let externals = null
  try {
    const cfg = readFileSync(join(root, 'tsdown.config.ts'), 'utf8')
    const m = /const CLIENT_EXTERNALS\s*=\s*\[([\s\S]*?)\]/.exec(cfg)
    if (m !== null) externals = new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]))
  } catch { externals = null }

  const mods = []
  const sandbox = {
    console: { debug() {}, info() {}, warn() {}, error() {}, log() {} },
    window: { __ModuleLoader__: { load: (m) => { mods.push(m) } } },
    /**
     * ⚠⚠ **必须给 `__filename` / `__dirname`**（2026-11-02 P50/M7）。
     *   产物里有 `createRequire(pathToFileURL(__filename).href)('../package.json')`
     *   （`@deepseek-ai/dsh-llm/attribution` 那一段取 `version`）⇒ 不给就抛
     *   `ReferenceError: __filename is not defined` —— 那是**桩缺**，不是产品坏了。
     *   ⚠ 指向真实的 `lib/client.js` 路径：宿主里它就在那儿，`../package.json` 才指得到仓根的那份。
     */
    __filename: CLIENT_PRODUCT,
    __dirname: dirname(CLIENT_PRODUCT),
  }
  sandbox.globalThis = sandbox
  try {
    vm.runInNewContext(code, sandbox, { filename: 'lib/client.js', timeout: 20_000 })
  } catch (e) {
    bad.push(`✗ 面 ④（产物加载面）：\`lib/client.js\` **在加载器外壳下就抛了**：${String(e?.message ?? e)}`
      + '\n      ⇒ 宿主里表现 = 整个 client 半边不激活（设置分区 / 弹窗全消失），而源码面判据全绿')
    return { bad, good, blocking: ['client-product-throws'] }
  }
  if (mods.length !== 1) {
    bad.push(`✗ 面 ④（产物加载面）：\`window.__ModuleLoader__.load\` 被调用 **${mods.length}** 次（应为 1）`
      + ' ⇒ 产物外壳形态不对（宿主模块表会重复注册 / 或压根没注册）')
    return { bad, good, blocking: ['client-loader-shape'] }
  }
  const mod = mods[0]
  if (mod === null || typeof mod !== 'object' || mod.id !== 'dsh-hob' || typeof mod.factory !== 'function') {
    bad.push(`✗ 面 ④（产物加载面）：\`load()\` 的入参形状不对（id=${JSON.stringify(mod?.id)} · `
      + `factory=${typeof mod?.factory}）⇒ 宿主按模块名 \`dsh-hob\` 找不到它`)
    return { bad, good, blocking: ['client-loader-id'] }
  }
  const strayReqs = []
  /**
   * ⚠⚠ **`requireStub` 必须先给真包**（2026-11-02 P50/M7 · `TASK-M7.md` §一第 1 件）。
   *
   * ── 改前是什么（以及为什么那是**假红**）──────────────────────────────
   *   改前只认 `react`，**其余全部返回 `new Proxy({}, { get: () => () => undefined })`** ——
   *   也就是"任何属性都返回一个返回 `undefined` 的函数"。
   *   ⇒ 产物里的 `require('@deepseek-ai/schemastery').default.object({...})` 拿到的
   *     `.default` 是个**函数**、不是 truthy 对象；再取 `.object` 就抛
   *     `Cannot read properties of undefined (reading 'object')`（实测 `lib/client.js:3853`）。
   *   ⚠ 而**宿主里根本不是这样**：`tsdown.config.ts` 的 `CLIENT_EXTERNALS` 里的模块
   *     由浏览器模块表的 `makeRequire` 提供**真包**（seed 表 / 宿主依赖），⛔ 不是空壳。
   *   ⇒ 用空壳去喂 ⇒ 面 ④ 报 ✗ ⇒ 但**产品在宿主里是好的** ⇒ **假红**。
   *   ⚠ 假红比不红更坏：它会被人"绕过去"（放宽判据 / 加白名单），而不是被修。
   *
   * ── 改后（与宿主同形）────────────────────────────────────────────────
   *   ① 能 `require.resolve` 到的 ⇒ **给真包**（这正是宿主模块表给的东西）；
   *   ② 解析不到的 ⇒ 退回空壳 Proxy（⚠ 仍然记 `strayReqs`，那条判据照旧会红）。
   *   ⚠ 这样 `面 ④` 判的才是"产物能不能在**真实依赖**下装起来"，⛔ 不是"能不能在空壳下装起来"。
   *   ⚠ **没有**给 `factory` 套 `try/catch`（⛔ 不许吞异常，见 `TASK-M7.md` §二.5）。
   *   ⚠ **没有**动 `lagBlocking` 那两行（那是 `135f559` 刚接上的牙）。
   */
  const requireStub = (name) => {
    if (externals !== null && !externals.has(name)) strayReqs.push(name)
    try {
      /**
       * ⚠ 本文件是 **ESM**（`import`/`import.meta.url`）⇒ 模块作用域里**没有** `require`。
       *   用 `createRequire` 起一个**指向本仓**的 CJS require（与产物自己在宿主里的取法同形）。
       */
      return REPO_REQUIRE(name)
    } catch {
      // 解析不到 ⇒ 退回空壳（⚠ 与改前同形的兜底，不假装它能用）
      return new Proxy({}, { get: () => () => undefined })
    }
  }
  let exp = null
  try { exp = mod.factory(requireStub) } catch (e) {
    bad.push(`✗ 面 ④（产物加载面）：\`factory(require)\` 抛了：${String(e?.message ?? e)}`
      + '\n      ⇒ 宿主里表现 = client 插件加载即失败（⛔ 不是"某个面板少了"）')
    return { bad, good, blocking: ['client-factory-throws'] }
  }
  const hasApply = typeof exp?.apply === 'function'
  const hasInject = Array.isArray(exp?.inject)
  if (!hasApply || !hasInject) {
    bad.push(`✗ 面 ④（产物加载面）：产物导出不全 —— \`apply\`=${typeof exp?.apply} · `
      + `\`inject\`=${Array.isArray(exp?.inject) ? 'array' : typeof exp?.inject}`
      + '（宿主 client 加载器的唯一契约面就是这两项）')
    return { bad, good, blocking: ['client-exports-missing'] }
  }
  /**
   * ⚠ `apply` 真跑一遍：**假 ctx** 只实现产物真的会用到的那几个成员。
   *   ⚠ 任何一个用到但没实现的成员 ⇒ 抛 ⇒ 记为"装不起来"（那正是宿主里会发生的事）。
   */
  const registered = []
  const ctx = {
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    effect: (fn) => { try { fn() } catch { /* 产物内部已自行兜底 */ } return { dispose() {} } },
    inject: (_deps, cb) => { try { cb(ctx) } catch { /* 同上 */ } return { dispose() {} } },
    get: () => undefined,
    slots: {
      inject: (_name, fn) => { try { fn() } catch { /* 同上 */ } return { dispose() {} } },
      register: (spec) => { registered.push(spec); return { dispose() {} } },
    },
  }
  try { exp.apply(ctx) } catch (e) {
    bad.push(`✗ 面 ④（产物加载面）：\`apply(fakeCtx)\` 抛了：${String(e?.message ?? e)}`
      + '\n      ⇒ 宿主里表现 = 设置分区 / 弹窗全部装不上')
    return { bad, good, blocking: ['client-apply-throws'] }
  }
  const slotNames = registered.map((r) => r?.name)
  const gateWired = slotNames.includes('conversation.hero.options')
  if (!gateWired) {
    bad.push(`✗ 面 ④（产物加载面）：\`apply\` 跑通了，但**没有**注册到 \`conversation.hero.options\`'
      + '（实际注册：${JSON.stringify(slotNames)}）`
      + '\n      ⇒ \`installHobUnselectedGate\` 没被装配进来（打包时被裁掉 / 调用被删 / 注册改道）')
  }
  if (strayReqs.length > 0) {
    bad.push(`✗ 面 ④（产物加载面）：产物 require 了 external 清单之外的裸包：${[...new Set(strayReqs)].join(' · ')}`
      + '\n      ⇒ 那意味着产物里**打进了一份私有副本**（或 `tsdown.config.ts` 的 external 漏了它）')
  } else if (externals === null) {
    bad.push('✗ 面 ④（产物加载面）：读不到 `tsdown.config.ts` 的 `CLIENT_EXTERNALS` ⇒ '
      + '"require 是否越界"这一条**判不了**（⚠ 不按通过处理；⛔ 不许当成"没有越界"）')
  }
  if (bad.length === 0) {
    good.push(`✓ 面 ④（产物加载面）：\`lib/client.js\` **真加载了一遍** —— 模板块 id=\`dsh-hob\` · `
      + `导出 \`apply\`(函数) / \`inject\`(${exp.inject.length} 项) 在位 · `
      + `\`apply(fakeCtx)\` 不抛且注册出 **${registered.length}** 个槽条目`
      + `（含 \`conversation.hero.options\` ⇒ \`installHobUnselectedGate\` 真的装配进来了）`)
  }
  return { bad, good, blocking: bad.length > 0 ? ['client-runtime-contract'] : [] }
})()

// ── 面 ⑤：**孤儿产物**（2026-10-25 · TASK-3 · 补"删了源、产物还在"这个盲区）─────────
//
//   ── 它守什么（本单的来由，有实测出处）────────────────────────────────────
//     `npm run build` 是 **只写不删**：源文件删掉后，它的旧产物会**永久留在 `lib/` 里**。
//     实测（`archive/2026-10-24-cancel-interconnect/REPORT-2.md` §3.1）：
//       M6a 模块的源已删，而 `lib/modules/interconnect.{js,js.map}` +
//       `lib/types/modules/interconnect.d.ts` 在盘上**躺了 8 小时**，
//       **没有任何判据发现** —— 因为面 ② 是"源 → 产物"方向逐对核，
//       **源不存在 ⇒ 那一对根本不在比较集里** ⇒ 整个面② 结构性无感。
//     ⇒ 本面走**反方向**：`lib/**` 里每个文件都必须能找回对应源件，否则是孤儿。
//
//   ── 判定口径（⚠ 按"能不能找到对应源件"，⛔ 不是按文件名猜）──────────────
//     · `lib/foo/bar.js`      ↔ `src/foo/bar.ts` / `.tsx` / `.mts` / `.cts`
//     · `lib/foo/bar.js.map`  ↔ 同上（source map 从属它的 `.js`）
//     · `lib/types/**/*.d.ts` ↔ 把 `lib/types/` 换成 `src/`、去掉 `.d.ts`、逐个试四个扩展名
//       （例：`lib/types/modules/tools.d.ts` ↔ `src/modules/tools.ts`）
//     · ⚠ **`lib/BUILD-STAMP`**：本插件自己写的构建戳，**没有源件**，⛔ 不是孤儿 ⇒ 白名单登记。
//     · ⚠ 其余任何形态**判不出对应关系** ⇒ **如实报判不出**（点名 + 进 `lag`），
//       ⛔ 不许"猜不到就跳过当通过"（那正是本仓最忌的假绿）。
//
//   ── 三条边界（本单 §四 要求先想清楚）──────────────────────────────────
//     ① `lib/` **不存在**（全新克隆未 build）⇒ 判 **"无对象"**（`skipped`），
//        ⛔ 不判"通过" —— 与族内既有三态口径一致：没对象与"核过了没问题"不是一件事。
//     ② `src/` 有、`lib/` 没有（**少**产物）⇒ 那是**面 ①/面 ② 的活**，
//        ⛔ 本面不重复判、不抢它的读数（本面只认"多出来的"）。
//     ③ `lib/` 里多出来的**目录**（不是文件）⇒ **忽略**。理由：目录本身不是产物，
//        它若含孤儿文件会被逐文件抓到；空目录不承载任何代码，报它也修不了什么。
const ORPHAN_CHECK = (() => {
  const bad = []
  const good = []
  const skipped = []
  /** 登记：合法但**没有源件**的产物（⚠ 每一项必须写清为什么合法）。 */
  const LEGIT_NO_SOURCE = new Map([
    ['BUILD-STAMP', '本插件自己写的构建戳（`scripts/write-build-stamp.mjs`），不来自任何源件'],
    /**
     * ⚠⚠ **tsdown 的 client 单体产物**：`tsdown.config.ts` 的
     *   `entry: { client: 'src/client/index.ts' }` + `entryFileNames: 'client.js'`
     *   ⇒ `lib/client.js` 是**整棵 `src/client/**` 打成一个包**的结果，
     *   ⛔ **不是** `src/client/index.ts → lib/client/index.js` 那种逐文件映射。
     *   ⇒ 按"单文件 ↔ 单源件"判必然判成孤儿 —— 那是**判据口径不对**，不是产物有问题。
     *   ⚠ 它的**新鲜度**另有判据：面 ② 的"client 单体"分支（最新源 mtime vs 本产物 mtime），
     *     ⛔ 本面不重复判、不抢它读数。
     */
    ['client.js', 'tsdown 单体打包产物（entry=src/client/index.ts ⇒ client.js），⛔ 不是逐文件产物'],
    ['client.js.map', '同上（`client.js` 的 source map，从属它）'],
    /**
     * ⚠ 2026-11-08：`atoms.tsx` 引入纯展示样式后，tsdown 会额外抽出
     *   `client.css` 与其 `.map`（从属 `client.js` 的样式产物）。
     *   ⛔ 它们不对应单个源件；新鲜度随 `client.js` 同一次构建产生。
     */
    ['client.css', 'tsdown 单体打包抽出的样式产物（从属 client.js）'],
    ['client.css.map', '同上（client.css 的 source map）'],
  ])
  /** 源件扩展名（与 `tsconfig.json` 的 include 同口径）。 */
  const SRC_EXTS = ['.ts', '.tsx', '.mts', '.cts']

  if (!existsSync(LIB_DIR)) {
    /**
     * ⚠ **判"无对象"而不是"通过"**：`lib/` 不在 = 从没 build 过 ⇒ 本面**没有任何东西可核**。
     *   这与"核过了、零孤儿"是两件事，⛔ 不许合并（本仓三态纪律：
     *   没基准 ≠ 通过；见本文件头 `0 = 已执行` 与 `2 = 未执行` 的区分）。
     */
    skipped.push('面 ⑤（孤儿产物）：`lib/` 不存在（⚠ 全新克隆未 build）⇒ **无对象可核**'
      + '（⛔ 不按"通过"处理；跑一次 `npm run build` 之后本面才有对象）')
    return { bad, good, skipped, blocking: [] }
  }

  /** 递归收 `lib/**` 下的**文件**（⚠ 目录不收 —— 见上面边界③）。 */
  const libFiles = (() => {
    const out = []
    const rec = (dir) => {
      let es = []
      try { es = readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const e of es) {
        const p = join(dir, e.name)
        if (e.isDirectory()) rec(p)
        else if (e.isFile()) out.push(p)
      }
    }
    rec(LIB_DIR)
    return out
  })()

  /** 一个 `lib/` 产物**能不能找回对应源件**（⚠ 返回 `true` / `false` / `'undecidable'`）。 */
  const hasSource = (relFromLib) => {
    // ① 构建戳等登记在案的合法无源件（只在顶层比较名字）
    if (LEGIT_NO_SOURCE.has(relFromLib)) return true
    // ② `.js.map` ⇒ 从属它的 `.js`（去掉 `.map` 再走 ③）
    let rel = relFromLib
    if (rel.endsWith('.js.map')) rel = rel.slice(0, -'.map'.length)
    // ③ `lib/types/**/*.d.ts` ⇒ `src/**/*.<ext>`
    if (rel.startsWith('types' + '/') && rel.endsWith('.d.ts')) {
      const stem = rel.slice('types/'.length, -'.d.ts'.length)
      return SRC_EXTS.some((ext) => existsSync(join(SRC_DIR, stem + ext)))
    }
    // ④ `lib/**/*.js` ⇒ `src/**/*.<ext>`
    if (rel.endsWith('.js')) {
      const stem = rel.slice(0, -'.js'.length)
      return SRC_EXTS.some((ext) => existsSync(join(SRC_DIR, stem + ext)))
    }
    // ⑤ 其余形态（`.d.ts` 平铺 / `.json` / 别的扩展名）⇒ **判不出**
    return 'undecidable'
  }

  const orphans = []
  const undecidable = []
  for (const abs of libFiles) {
    const rel = relative(LIB_DIR, abs).split('\\').join('/')
    const verdict = hasSource(rel)
    if (verdict === true) continue
    if (verdict === 'undecidable') { undecidable.push(rel); continue }
    orphans.push(rel)
  }

  if (orphans.length > 0) {
    bad.push(`✗ 面 ⑤（孤儿产物）：\`lib/\` 里有 **${orphans.length}** 个文件**找不到对应源件**`
      + `（⚠ 源文件已删、而 \`npm run build\` 只写不删 ⇒ 旧产物留在盘上）：`
      + orphans.map((p) => `\`lib/${p}\``).join(' · '))
    bad.push('    ⇒ 修法：删掉这些产物文件（它们**没有任何 `src/` 源件**，删了不会被重建）；'
      + '若要保留某个"合法无源件"，把它登记进 `ORPHAN_CHECK` 的 `LEGIT_NO_SOURCE`（须写清为什么合法）')
  }
  if (undecidable.length > 0) {
    bad.push(`✗ 面 ⑤（孤儿产物）：**${undecidable.length}** 个产物的对应关系**判不出**`
      + `（⚠ 不按通过处理）：` + undecidable.map((p) => `\`lib/${p}\``).join(' · ')
      + ' ⇒ 请把该形态的映射规则补进 `hasSource()`，或登记为合法无源件')
  }
  if (orphans.length === 0 && undecidable.length === 0) {
    good.push(`✓ 面 ⑤（孤儿产物）：\`lib/\` 里 **${libFiles.length}** 个文件**逐个找回了对应源件**`
      + `（⚠ 零孤儿；登记在案的合法无源件：${[...LEGIT_NO_SOURCE.keys()].map((k) => `\`${k}\``).join(' · ')}）`
      + ' ⇒ ⚠ 这条**平时就该是绿的**：`npm run build` 之后 `lib/` 天然与 `src/` 对齐；'
      + '⚠ **它红的时候只有一种含义** —— 你删了源但没删旧产物（删掉那些文件即可，⛔ 不用改本判据）')
  }
  /**
   * ⚠ 退出码归属：**孤儿是"盘上这份产物不对"，与面 ①②④ 同类** ⇒ 受 `--strict-source` 管
   *   （⛔ 不新开开关、⛔ 不动模态阈值）。
   *   ⚠ **`undecidable` 也计入**：判不出不是通过（与本文件既有口径一致）。
   */
  const blocking = (orphans.length > 0 || undecidable.length > 0) ? ['orphan-product'] : []
  return { bad, good, skipped, blocking }
})()

// ── 面 ③：运行实例面（⚠ 三档，⛔ 一行都不许省）────────────────────────────
//
//   ⚠ 分档**只在** `classifyInstance()` 一处（本文件上半部）—— 这里只负责**取数 + 渲染**，
//     ⛔ 不在这儿再判一次（两处各写必然漂）。三档含义见该函数。
const inst = await runningInstances()
const stampBuiltAt = PROBE !== null && 'builtAt' in PROBE ? PROBE.builtAt : builtAtOf()
const instNotes = [...inst.notes]
/**
 * ⚠⚠ **把"在跑但没装配本插件"那一档一并喂进去**（2026-10-20 · 修误报）：
 *   少了它，`procs` 为空就会印出「**没有找到**跑着本 checkout 的宿主进程」——
 *   ⚠ 而宿主可能**明明在跑**（实测 pid 26110 / 30214，只是那个 profile 的
 *   `dsh.profile.bundles` 里没有 `dsh-hob`）⇒ 那句话把人引向错的修法。
 */
const classified = classifyInstance(stampBuiltAt, inst.procs, instNotes, inst.others, srcNewestMtime)
const instVerdict = classified.verdict
const instHead = classified.head
let instDetail = [...classified.detail]

console.log('  ✓ 覆盖面：')
console.log(`      · 面 ① 取数件：\`lib/BUILD-STAMP\`${stampExists ? '（可读）' : '（⚠ 读不到）'}`)
console.log(`      · 面 ② 源件 **${srcFiles.length}** 份（\`src/**/*.ts(x)\`，⚠ 排除 \`.d.ts\`）·`
  + ` 有对应产物 ⇒ 比较对 **${compared}** 对 · ⚠ 无独立产物（类型 / 被内联）**${missingProduct}** 份`
  + '（⛔ 不计入比较对，⚠ **照实报出条数，不静默缩水**）')
console.log(`      · 面 ②（client 单体）：\`src/client/**\` 源件 **${clientSrcs.length}** 份 ⇒ **不逐对比较**`
  + `（tsdown 单体产物 \`lib/client.js\`${clientProductExists ? '在位' : '⚠ 不在'}）`
  + ' —— ⚠ 它们**不计入上面的比较对**，由"最新源 mtime vs 产物 mtime"单列判（见下）')
console.log(`      · 面 ④ 取数件：\`package.json\` 的 \`exports\` + \`lib/client.js\`（vm 假外壳真加载）`)
console.log(`      · 面 ⑤ 取数件：\`lib/**\` 逐文件 + \`src/**\` 源件存在性（⚠ 孤儿 = lib 有、src 没有）`)
console.log(`      · 戳读数：commit=${commit ?? '?'} · dirty=${dirty ?? '?'} · built_at=${builtAt ?? '?'}`)
console.log(`      · 面 ③ 取数件：\`/proc/<pid>/stat\` + \`/proc/stat\` + profile 的 \`dsh.profile.bundles\``
  + ` · 已确认在跑本 checkout 的宿主进程 **${inst.procs.length}** 个`
  + (srcNewestMtime === null ? ' · ⚠ 源码 mtime 取不到' : ` · 源码最新改动 ${new Date(srcNewestMtime).toISOString()}`)
  + (instNotes.length > 0 ? ` · ⚠ **${instNotes.length} 处取不到**（见下）` : ''))
/**
 * ⚠ 面 ④ / 面 ⑤ 的**取数与接线必须先于打印**（2026-10-25 · 本单实测踩到）：
 *   面 ⑤ 的 `good` 行曾放在 `for (const n of notes)` **之后** push ⇒
 *   它进了分母（`查了` 对了）却**一行都没印出来** ⇒ 读数与分母对不上。
 *   ⇒ 所有 `push` 收在这里、打印放在下面。
 */
/**
 * ⚠ 面 ④ 的**失败行**放进 `lag`（= 与"落后"同一渲染面、同一个 `没过` 分母），
 *   但**退出码归属**见下面 `lagBlocking` 的接线。
 *   ⚠ 这样做的理由：面 ④ 的失败同样是"盘上这份产物不对"，与面 ①② 同类；
 *     而"面 ④ 该不该拦"由 `--strict-source` 决定（与面 ①② 同档，⛔ 不新开一个开关）。
 */
for (const b of EXPORTS_CHECK.bad) lag.push(b)
for (const b of CLIENT_LOAD.bad) lag.push(b)
/**
 * ⚠⚠ **面 ④ 的 `blocking` 必须进 `lagBlocking`**（2026-11-02 P50/M6 · `TASK-M6.md` §一第 2.1 件）。
 *
 *   改前：`EXPORTS_CHECK.bad` / `CLIENT_LOAD.bad` **只进 `lag`**（渲染用），
 *     而 `lagBlocking`（**退出码**用）**一条都没收** —— 只有 `ORPHAN_CHECK.blocking` 收了。
 *   ⇒ 实测后果：`lib/client.js` 的 `factory(require)` 抛了
 *     （`✗ 面 ④（产物加载面）：factory(require) 抛了：Cannot read properties of undefined (reading 'object')`），
 *     面 ④ **明明报红**，而 `判定：PASS` + `EXIT=0` —— 面 ④ 装不起来**没人拦**。
 *   ⇒ 那正是"会让失败不可观测"：宿主里整个 client 半边不激活，而检查器说通过。
 *   ⚠ 修法：把这两批 `blocking` 也接进 `lagBlocking`（与上面 `ORPHAN_CHECK.blocking` 同档，
 *     由 `--strict-source` 管，⛔ 不新开开关）。
 *   ⚠⚠ **接上之后 `check:build` 会真的变红 —— 那是正确结果**（缺陷是真的），
 *     ⛔ 不许为了变绿去绕（不许删这条、不许改 `--strict-source` 的默认值）。
 */
for (const k of EXPORTS_CHECK.blocking) lagBlocking.push(k)
for (const k of CLIENT_LOAD.blocking) lagBlocking.push(k)
/** ⚠ 面 ⑤ 的"无对象"档（与族内三态口径一致：⛔ 不按通过处理）。 */
const SKIP_BUILD = []
/** ⚠ 面 ⑤（孤儿产物）：失败行同样进 `lag`（同一渲染面、同一个 `没过` 分母）。 */
for (const b of ORPHAN_CHECK.bad) lag.push(b)
for (const g of ORPHAN_CHECK.good) notes.push(g)
for (const k of ORPHAN_CHECK.skipped) SKIP_BUILD.push(k)
/** ⚠ 面 ⑤ 的退出码归属（`--strict-source` 管，与面 ①②④ 同档）。 */
for (const k of ORPHAN_CHECK.blocking) lagBlocking.push(k)

console.log('')
for (const n of notes) console.log('  ' + n)
for (const n of EXPORTS_CHECK.good) console.log('  ' + n)
for (const n of CLIENT_LOAD.good) console.log('  ' + n)
/**
 * ⚠ **处级口径**（2026-10-21 · 第 350 轮 · 甲-1 收尾）：`查了 = 过了 + 跳过`。
 *
 * ⚠⚠ **本族的口径与其他族不同，必须说清（⛔ 不许硬凑成一个样子）**：
 *   · 其余族的"处"= **逐条断言**；本族是**按面**判的（面 ①② / 面 ③），
 *     一条"面"的结论里含多个取数动作 ⇒ **没有"逐条断言数"这个自然载体**。
 *   · ⇒ 本族的"查了"取 **`notes` 的条数**（= 真正印出来的 `✓` 读数行数），
 *     "过了" = `notes - lag.length`（`lag` 是落后/取不到的读数）。
 *   ⚠ 这个口径**在本族内部自洽**（`查了 = 过了 + 跳过` 恒成立），
 *     但它与"逐条断言族"的"处"**不是同一个分母**（一个按面、一个按条）。
 *   ⚠ 本族**没有**"跳过"分支 ⇒ `skip` 恒 0。⛔ `lag` 不进"过了"、也不进"跳过"。
 */
console.log('')
/**
 * ⚠⚠ **`查了` 必须同时数进 ✗ 读数**（2026-10-22 · SRE · 修「过了 -1 处」）───────────
 *   改前：`查了 = notes.length`、`过了 = notes.length - lag.length` ⇒ 只要现场有一条 ✗
 *   读数，`过了` 就可能**变负**（实测 `查了 2 处 · 过了 -1 处`）。负数通过不存在，
 *   那个读数一出现就说明**账算错了**。
 *   根因：✗ 读数只从分子里减、没进分母 —— 分母漏掉了「查了、但没过」的那批行。
 *   ⇒ 现在 `查了 = ✓ 读数 + ✗ 读数`、`过了 = ✓ 读数`、`没过 = ✗ 读数`，
 *     `查了 = 过了 + 没过 + 跳过` 恒成立（⛔ 不是只有全绿时才成立）。
 *   ⚠ **不 clamp 成 0**：把负数抹平成 0 = 把「账算错了」洗成「全都过了」，正是本仓最忌的那类。
 */
console.log(`  处级口径：查了 ${notes.length + lag.length + SKIP_BUILD.length} 处 · 过了 ${notes.length} 处`
  + ` · 没过 ${lag.length} 处 · **跳过 ${SKIP_BUILD.length} 处**`
  + `（⚠ 跳过**不计入通过**；⚠ 本族口径按**读数行**、非逐条断言）`)
console.log('')
/**
 * ⚠⚠ **"一对都没比过" ⇒ `exit 2`，且**不受开关控制**（2026-10-24 · B 席）─────────────
 *   ⚠ 理由：`2` 的语义是"**未执行 / 基准缺失**"，而"没有可比对象"正是它 ——
 *     与"刚改完源码还没 build"（可立刻消掉的中间态，`1`）**不是一个东西**。
 *   ⚠ 所以这一档**不看** `--strict-source`：缺基准在任何跑法下都不该落 0
 *     （文件头 `0 = 已执行` 的定义里没有它的位置）。
 *   ⚠ 同理 `client-src-unreadable`（`src/client/**` 一份都取不到）也走这一档。
 *   ⚠ 它**排在判定行之前**：⛔ 不许先印"已执行"再退 2（那正是"判定行与退出码打架"）。
 */
const BASELINE_GONE = lagBlocking.includes('compared-zero') || lagBlocking.includes('client-src-unreadable')
if (BASELINE_GONE) {
  console.log('判定：**未执行** —— **基准缺失**：本判据**没有替你检查任何东西**'
    + '（⚠ 退出码 2 与"已执行"(0)、"落后"(1) 有意区分）。')
  for (const l of lag) console.log('  ' + l)
  console.log('')
  console.log('       ⚠ 为什么不是 0：文件头 :96 明写「面 ② 的**比较对数必须 > 0**，否则退 2 并说明」'
    + '（`E-126`：扫 0 份报 ✓ 是最坏的一类假绿）。')
  console.log('       ⚠ 为什么不是 1：`1` 在本仓的语义是"查了、且查到落后"；'
    + '这里**一对都没比过** ⇒ 说"落后"同样是谎报。')
  console.log('')
  console.log('       ⚠ 覆盖面 / 判读口径：面 ①② = **产物 vs 源**（client 那 8 份走单体判据）· '
    + '面 ③ = **运行实例 vs 产物** · 面 ④ = **产物能装起来 / exports 目标在位**。')
  process.exit(2)
}
if (lag.length === 0) {
  console.log('判定：**已执行** —— 面 ① / 面 ②（含 client 单体）/ 面 ④ / 面 ⑤ **都没有落后读数**'
    + '（⚠ 产物跟得上源码、`lib/client.js` 装得起来、`exports` 各目标都在位、'
    + '`lib/` 里没有孤儿产物）。')
  console.log('       ⚠ ⛔ 面 ④ **不判**"产物在浏览器里跑起来对不对" —— 它只证"能装、导出契约在、apply 不抛"。')
  console.log('       ⚠ 面 ③（运行实例 vs 产物）**另在下面单独判**，⛔ 不并进这一句 ——'
    + ' 盘上绿**不代表**跑着的进程也绿（两者可以一个绿一个红）。')
  console.log('       ⚠ ⛔ 本判据**仍不判**"实例有没有在**服务里**用上这版产物" —— 那是 `E-168` 的〔实例层〕。')
  console.log('       ⚠ ⛔ 也**不判**"现在工作树脏不脏" —— 那是 `git status` 的活。')
} else {
  /**
   * ⚠ 这一句**必须把"本轮是哪种跑法"说清**（甲-6 的判据要求：两种跑法行为可辨）——
   *   改前无论哪一档都印同一句"只报不拦" ⇒ 读了会以为"永远拦不住"。
   */
  /**
   * ⚠⚠ **判定行必须与退出码同源**（`lagBlocking`，⛔ 不是 `lag`）——
   *   改前这一行拿 `lag` 写死：`dirty=true` 那种"信息性读数"也会把判定写成 FAIL，
   *   而出口却仍是 0 ⇒ **判定行与退出码互相打架**（本项目头号禁忌的同族）。
   */
  if (STRICT_SRC) {
    console.log(lagBlocking.length > 0
      ? '判定：**FAIL**（⚠ 面 ①②（含 client 单体）/ 面 ④ **有落后或装不起来** ⇒ `--strict-source` 下**计入退出码**）'
      : '判定：**PASS**（⚠ 面 ①②（含 client 单体）/ 面 ④ **没有落后** ⇒ `--strict-source` 下**不拦**；'
        + '⚠ 其余 `✗` 行是信息性读数，见各行末的"不计入退出码"说明）')
  } else {
    console.log('判定：**已执行**（⚠ ⚠ **有落后读数 —— 但本判据只报不拦，⛔ 不影响退出码**）')
  }
  for (const l of lag) console.log('  ' + l)
  console.log('')
  if (STRICT_SRC) {
    console.log('       ⚠ 本轮是**源码面判据模**（`--strict-source`）：面 ①②（含 client 单体）/ 面 ④ 的落后 **exit 1**。'
      + '⚠ 修法就是跑一次 `npm run build`（⚠ 本判据**不替你 build**）。')
  } else {
    console.log('       ⚠ ⚠ **为什么只报不拦**：⚠ "`lib/` 落后"**可能是未提交态 / 刚改完还没 build**'
      + '⇒ **拦了会恒红**，⚠ 而"恒红的判据等于没有判据"（⚠ `REPORT-R225.md` §3.4-b 首选条明写）。')
    console.log('       ⚠ 要让它长牙请用 `--strict-source`（⚠ `npm run check` 就是这么传下去的）。')
  }
}
console.log('')
// ── 面 ③ 的渲染（⚠ 三档各自成段；⛔ 同步那一档只许一行）─────────────────
console.log(instHead)
for (const l of instDetail) console.log(l)
if (instVerdict !== 'in-sync' && instVerdict !== 'rebuilt-only') {
  console.log('       ⚠ ⚠ 面 ③ **不等于**"产物有问题"：面 ①② 判的是**盘上**，面 ③ 判的是'
    + '**外面那个跑着的进程** —— 两者可以一个绿一个红（本文件头的成因说明）。')
}
console.log('')
if (STRICT) {
  console.log('       ⚠ 本轮是**判据模**（`--strict-instance`）：面 ③ 的不同步 / 判不出 **计入退出码**。')
} else {
  console.log('       ⚠ 本轮是**报警模**（缺省）：面 ③ **只打印、不影响退出码**'
    + '—— ⚠ 要让它长牙请用 `--strict-instance`（⚠ **`npm run check` 不传它**：'
    + '聚合入口只传 `--strict-source`，理由见 `check-all.mjs` 的 `STRICT_FAMILIES` —— '
    + '"刚 build 完还没重启"会让面 ③ 恒红）')
}
console.log(STRICT_SRC
  ? '       ⚠ 面 ①②：本轮是**源码面判据模**（`--strict-source`）⇒ 落后 **exit 1**。'
  : '       ⚠ 面 ①②：本轮是**源码面报警模**（缺省）⇒ 落后**只打印、不影响退出码**'
    + '（⚠ 要让它长牙请用 `--strict-source`）。')
console.log('')
console.log('       ⚠ 覆盖面 / 判读口径：面 ①② = **产物 vs 源**（client 那 8 份走单体判据）· '
  + '面 ③ = **运行实例 vs 产物** · 面 ④ = **产物能装起来 / exports 目标在位**'
  + '（⛔ 都不是"实例是否在服务里用上它"）；'
  + '⚠ 退出码 0=已执行 · 1=落后/装不起来（仅对应判据模）· 2=未执行/基准缺失（⚠ **含"比较对为 0"**，'
  + '该档**不受开关控制**）或面③判不出'
  + '（含"宿主在跑但没装配本插件"那一档 · 仅判据模）；'
  + '⚠ 另有 **`rebuilt-only`（重编但源码未变）** 一档 —— 它**算同步**，⛔ 不计入退出码。')
/**
 * ⚠ 退出码：面 ①② 的那条口径（只报不拦 · 只设 0/2）**一个字都没改**；
 *   面 ③ 只在**判据模**下才动退出码 —— 见文件头的「跑法分两档」。
 */
// ══════════════════════════════════════════════════════════════════════
// 自检模（`--self-check`）—— 面 ③ 的三档 + 一条负向对拍
// ══════════════════════════════════════════════════════════════════════
//
// ⚠ 每一条都走 `classifyInstance()`（与真现场**同一段代码**），⛔ 不另写一份判定。
// ⚠ 每条都**必须能失败**（`E-27`）；且**不许**靠"看退出码"判 —— 要看**可读断言行**。

// ⚠ **判据自己坏了必须先红**（⛔ 不许"判据不成立还照旧报现场读数、然后绿"）
if (selfCheckFailed === true) process.exit(1)
/**
 * ⚠⚠ **面 ①② 的落后 ⇒ `exit 1`**（2026-10-21 · 第 325 轮 · **甲-6**）。
 *
 * ── 为什么排在面 ③ 之前 ────────────────────────────────────────────────
 *   两者的码语义**不同**、⛔ 不许压成一个（TASK 明令）：
 *     · 面 ①② 落后 ⇒ **1**（"产物与源不一致"= 查了、且有问题，可以立刻 `npm run build` 消掉）；
 *     · 面 ③ 判不出 / 未装配 ⇒ **2**（"没有基准可判"，不是"查了不过"）。
 *   ⚠ 若排在面 ③ 之后，面 ③ 判不出会把 `1` 吞成 `2` ⇒ 读的人会去查实例，而病灶在产物。
 *   ⚠ 反过来（面 ③ 不同步 + 面 ①② 落后）取 1 也可接受：**两者都是"跑 build 就能前进一格"**，
 *     而面 ③ 的 1 本来就是"不同步"，语义相容。
 *
 * ── ⚠ **基准缺失仍是 2**（⛔ 不许被本行改成 1）─────────────────────────
 *   戳读不到 / `lib/` 不存在 ⇒ 上面 `:617` 那处已经 `exit(2)` **提前返回**，走不到这里。
 *   ⇒ 本行只会因为**真的比对出了落后**而命中 —— 那正是"落后"与"基准缺失"分得开的证据。
 */
if (STRICT_SRC && lagBlocking.length > 0) process.exit(1)
if (STRICT && instVerdict === 'lagging') process.exit(1)
/**
 * ⚠⚠ **`not-assembled` 属于"判不出"那一族**（2026-10-20）：宿主在跑、但没装本插件
 *   ⇒ 这一版产物**不在任何进程里** ⇒ ⛔ 既不是"同步"也不是"落后" ⇒ 判据模下与
 *   `undecidable` **同档**（退出码 2）。⚠ ⛔ 不许让它悄悄落 0（那正是误报的另一种形态）。
 */
if (STRICT && (instVerdict === 'undecidable' || instVerdict === 'not-assembled')) process.exit(2)
process.exit(0)
