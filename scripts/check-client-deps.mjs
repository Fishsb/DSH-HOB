#!/usr/bin/env node
/**
 * client 半边「宿主服务取用」静态核对 —— 钉住**第 3 轮那个真实故障**的形态，防复发。
 *
 * ══ 它防的是什么（现象 · 根因 · 后果）════════════════════════════════════════
 *   **现象**：设置面板「新建会话默认」卡片里，「候选来源」一行是红字
 *   `cannot get property "remote.agentPresets" without inject`，两个下拉都选不了。
 *
 *   **根因**：`src/client/catalog.ts` 先 `ctx.get('remote')`（这一步**免 inject**，正常），
 *   随后对拿到的服务做**属性访问** `remote.agentPresets` / `remote.session`。
 *   而 `src/client/index.ts` 的**模块级** `export const inject = ['slots']` 未声明这两个
 *   命名空间 ⇒ cordis 的 reflect **get 陷阱**抛错
 *   （`@deepseek-ai/cordis/src/reflect.ts:144` 造错、`:163` 抛出；`lib/index.js:676` / `:691`）。
 *
 *   **为什么不是"宿主没数据"**：第 2 轮读数（5 预设 / 3 组 6 模型）证明的是**宿主侧有数据**，
 *   **不证明面板能取到** —— 两条不是一回事。而**重启也不会有用**：门禁是**声明**问题。
 *
 *   **为什么机检能防住**：这类缺陷**在类型层面完全合法**（`any` 上没有约束）、
 *   在构建层面**静默通过**（tsdown 照常出产物）、在运行时**只表现为红字**。
 *   能抓住它的只有"读代码看有没有**属性访问**"这一层 —— 正是本脚本。
 *
 * ══ 断言口径（**不许静默放宽** —— 改本文件前先读完这一节）══════════════════
 *
 *   **A（核心 · 零命中）** client 代码里**不得出现**对 Remote 命名空间的属性访问：
 *      · `ctx.remote`（任何形态）—— 它是「先拿 remote 再点命名空间」的入口；
 *      · `.agentPresets` / `.session` 这类**紧跟表达式**（非字符串字面量）的属性访问。
 *      判据 = 剥离注释/字符串后，命中数 **0**。
 *      ⚠ 为什么只扫描**代码**（剥离后）：注释里**必须允许**出现这些字（本仓的注释
 *        正是靠写清"不许这么写"来防复发的）。故剥离器本身要有牙 —— 见 §自检。
 *
 *   **B（正向 · 必须走免 inject 读法）** 两个命名空间只能经 `ctx.get(<常量>)` 取：
 *      · `catalog.ts` 必须有 `serviceOf(` 定义，且体内用 `get(`（免 inject 读法）；
 *      · 两个命名空间的**逐字名字**必须收在两个常量里，且值与宿主实际注册名一致。
 *
 *   **C（逐字名锚定）** 常量值必须**恰好**是 `remote.agentPresets` / `remote.session`。
 *      出处（**读出来的，不是猜的**）：
 *        `@deepseek-ai/dsh-api-gateway/lib/client.js:2040-2042`
 *          `function remoteServiceKey(namespace) { return \`remote.${namespace}\` }`
 *        `:1743` `createNamespace()` → `ownerCtx.plugin({ name: remoteServiceKey(name), … })`
 *        `@deepseek-ai/dsh-api-remotes/lib/client.js:4631`（`namespace: "agentPresets"`）
 *        `:11475`（`session/modelCatalog` 描述符，`namespace: "session"`）
 *
 *   **D（禁止的修法）** `index.ts` 的**模块级** `export const inject` 里
 *      **不得**出现 `remote.*` —— 那是**加载门禁**：命名空间缺席时**整个 client 插件
 *      不激活** ⇒ 设置分区**整体消失**，属回归（E-02 / E-41 实测对照）。
 *      同时**必须**仍声明 `slots`（`apply` 里访问 `ctx.slots` 是硬依赖）。
 *
 *   **E（Fiber 用法）** `ctx.inject(...)` 的返回值是 **Fiber 对象**，**不可调用**：
 *      清理必须写 `.dispose?.()`。写成 `off?.()` / `off()` ⇒ FAIL
 *      （实测：`typeof off === 'object'`、`off.constructor.name === 'Fiber'`；
 *       该清理函数挂在 `ctx.effect` 上 ⇒ 卸载/**热重载**时必被调用 ⇒ 每次都抛，
 *       且因发生在卸载期而不易被发现）。
 *
 *   **F（不得静默当空清单）** 命名空间未就绪时**必须**如实把状态置为 `error`
 *      （用户看到红字 + 可点「重新读取」），**不许**默默当空列表 ——
 *      后者会让"加载失败"看起来像"宿主里一个预设都没有"。
 *
 *   **G（重试必须真的能重发）** `inflight` 的复位**不得**写在 async IIFE 体内。
 *      **实测陷阱（本轮真踩到）**：`async` 箭头函数体会**同步**执行到第一个 `await`；
 *      "命名空间缺席"分支在**任何 await 之前**就 return ⇒ 体内 `finally { inflight = null }`
 *      **先**跑，随后 `inflight = (async () => …)()` 的赋值**后**执行、把 `null` 覆盖成
 *      那个已完成的 promise ⇒ `inflight` **永久非 null** ⇒ 用户点「重新读取」**毫无反应**，
 *      命名空间到齐后的自动补读也一起失效（而 `status` 还停在 error，像"重试没生效"）。
 *      判据：`loadCatalog` 体内不得出现 `finally` 形式复位；必须有**守卫式**复位
 *      （`if (inflight === run) inflight = null`）。
 *
 *   **H（`configForms` 是正例，不得被误伤）** `settings.ts` 经
 *      `ctx.inject(['configForms'], cb)` **已声明**依赖 ⇒ **不在** A 的禁止之列。
 *      本脚本须证明"已声明"这条路径**认得出**（否则 A 就成了"凡 ctx.X 一律禁"的错误口径）。
 *      判据：`configForms` 必须出现在某条 `ctx.inject([...])` 里。
 *
 *   **I（渲染值必须来自外部存储 · 本轮新增）** 设置面板渲染用的值**不得**在渲染期
 *      直调 `form.getSnapshot()`：那样值的变化**进不了 React 的订阅**，宿主写入成功后
 *      不重渲染，界面停在旧值（用户报障「写入成功但下拉不回显」的形态）。
 *      判据三件（缺一即 FAIL）：
 *        · I-1 `settings-panel.tsx` 必须有 `useSyncExternalStore(subscribeSettingsForm,
 *              getSettingsSnapshot, …)`，且该文件里**零** `form.getSnapshot()`；
 *        · I-2 `settings.ts` 必须把 **form 自身**接上订阅
 *              （`formUnsubscribe = form.subscribe(...)`），有释放口 `releaseForm()`
 *              且 `setSettingsForm()` 换 form 前**先**调它（不泄漏）；
 *        · I-3 `getSettingsSnapshot()` 必须**透传**宿主快照
 *              （`currentForm?.getSnapshot()`），**不得**自己新建对象
 *              （引用每次新建 ⇒ `useSyncExternalStore` 无限重渲染）。
 *      ⚠ 为什么必须机检：宿主那半边的通知链**在类型与构建层面完全看不出来**
 *        （`subscribe` 存在但不被调用照样编译通过、构建通过、只在运行时表现为旧值）。
 *
 *   **J（预设名与 DSH 一致 + 面板跟随语言 + 控件改宿主样式 · 第 8 轮新增）**
 *      用户报障三条（预设名与 DSH 不一致 / 不跟随语言 / 下拉框是默认样式）的机检。
 *      判据四件（各自能独立失败，**不许合并**）：
 *        · J-1 **零原生 `<select`**：面板源码里不得出现 `<select` —— 三个控件必须走
 *              宿主 `Menu`（`@deepseek-ai/dsh-client-ui-primitives`），
 *              键盘/焦点语义由它负责（另有 `<select` 就说明有人又写回了原生控件）。
 *        · J-2 **预设名走本地化解析且键名回退有兜底**：`i18n.ts` 必须有
 *              `presetDisplayName()`，且其中**必须**出现"取回键名即判为取不到"的判据
 *              （`out !== key`）**与**逐级兜底（宿主 ns → 本插件 ns → 自备词条 → 裸 id）。
 *              ⚠ 宿主 `translate()` 取不到时**返回键名本身**
 *              （`dsh-client-locale/lib/client.js:1425` 的 `?? key`）——
 *              少了这条判据，面板会把 `presetStandardName` 当名字显示给用户。
 *        · J-3 **语言服务取用零裸属性访问**：`locale` 只能经 `ctx.inject(['locale'], cb)`
 *              + `cb.get('locale')` 取；出现 `ctx.locale` / `.locale.` 这类属性访问即 FAIL
 *              （会撞 cordis 门禁 —— E-100；A-3 已覆盖 `ctx.<名>`，这里补"服务成员"那一层）。
 *        · J-4 **不得进模块级 inject**：`index.ts` 的 `export const inject` 里
 *              **不得**出现 `locale` —— 那是**加载门禁**：`dsh-client-locale` 缺席会让
 *              整个 client 插件不激活 ⇒ 设置分区整体消失（E-02 / E-41）。
 *        · J-5 **两份词典键集一致**：面板导出的 `PANEL_DICTIONARIES` 中英键集必须
 *              **完全相同**（宿主 `register` 做双语平衡校验；键集不一致会让某语言下
 *              静默显示键名）。判据 = 从源码字面量解析两份键名并逐键比对。
 *
 *   ⚠ **每条断言都必须能失败**（E-27：恒真的检查比没有更危险）。
 *      交付时逐条做过负向对拍（原始读数见回报）：本断言 I 用"**摘掉订阅再跑**"做了
 *      真实文件的**摘除/还原**对拍 —— 摘掉 `form.subscribe(...)` ⇒ I-2 FAIL；还原 ⇒ PASS。
 *      J 组同样逐条对拍：`<select` 放回 ⇒ J-1 FAIL；删掉键名判据 ⇒ J-2 FAIL；
 *      写 `ctx.locale` ⇒ J-3 FAIL；`inject` 加 `locale` ⇒ J-4 FAIL；键集删一键 ⇒ J-5 FAIL。
 *
 * ══ 与既有脚本的关系（**不得互相影响**）════════════════════════════════════
 *   **只读** `src/client/**` 与 `node_modules/@deepseek-ai/cordis`（后者只用于取
 *   "哪些 ctx 成员本来就免 inject"的**基准**），**不写**任何文件（含"自动修好"）。
 *   与 `check:config`（配置面）、`check:presets`（预设契约）、`check:gitignore`
 *   （入库规则）互不覆盖。
 *
 * 用法：node scripts/check-client-deps.mjs      （或 npm run check:client）
 * 退出码：0 = 全通过；1 = 有违规（逐条打印）
 * ⚠ 零第三方依赖（本仓纪律）：注释/字符串剥离是**逐字符状态机**，不是正则 ——
 *   用正则处理字符串本身就是 E-27 那类"假通过"的温床。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const CLIENT_DIR = join(root, 'src', 'client')
const CORDIS_DIR = join(root, 'node_modules', '@deepseek-ai', 'cordis')
const INDEX_TS = join(CLIENT_DIR, 'index.ts')
const CATALOG_TS = join(CLIENT_DIR, 'catalog.ts')
const SETTINGS_TS = join(CLIENT_DIR, 'settings.ts')
const PANEL_TSX = join(CLIENT_DIR, 'settings-panel.tsx')
/** 面板样式（第 9 轮断言 K 要在里面读 CSS 规则）。 */
const PANEL_STYLES_TS = join(CLIENT_DIR, 'panel-styles.ts')

const fail = []
const note = []
/**
 * ── ⚠⚠ **第三态 `skip`**（2026-10-21 · 第 350 轮 · 甲-1 收尾）─────────────────
 *   跳过类**不进 `note`（= 通过）、不进 `fail`（= 失败）**，单独成档。
 *   ⚠ 本族目前**没有**跳过类调用点（实测 grep 0 处）⇒ 这个收集器恒空；
 *     留着它是为了**口径统一**：`check:all` 要能从**每一族**读到同形的一行，
 *     ⛔ 不许"因为本族没有跳过就不印那行"（"没有跳过"本身是读数）。
 */
const skip = []
const noteSkip = (m) => skip.push(m)
const bad = (m) => fail.push(m)
const ok = (m) => note.push(m)

function readOr(path, label) {
  try {
    return readFileSync(path, 'utf8')
  } catch (e) {
    bad(`读不到 ${label}（${path}）：${String(e?.message ?? e)} —— 基准缺失 ⇒ 不按通过处理`)
    return ''
  }
}

// ══════════════════════════════════════════════════════════════════════════
// §1 逐字符剥离器：注释 + 字符串 + 模板串 ⇒ 只留**可执行代码**
// ══════════════════════════════════════════════════════════════════════════
/**
 * 把 TS/TSX 源码里的注释与字符串字面量替换成**等长空格**（保留行列位置便于报行号）。
 *
 * ⚠ **为什么必须逐字符**：`remote.agentPresets` 这个串在本仓的**注释里刻意存在**
 *   （写"不许这么写"就是防复发的手段）。若用正则粗剥，要么误伤注释、要么漏掉
 *   字符串里的真实访问 —— 两个方向都会让断言失真。
 *
 * ⚠ 已知边界（**如实声明，不假装完备**）：正则字面量 `/…/` 不单独识别，
 *   按除法运算符处理。本仓 `src/client/**` 现有代码不含正则字面量；
 *   若将来引入，需在此处补一条状态（脚本会在下方 §自检里对
 *   "剥离是否生效"持续自证，但**不**能证明正则字面量这一条）。
 *
 * @param src - 源码全文。
 * @returns 与 src **等长**的、注释与字符串均被空格覆盖的串。
 */
function stripCommentsAndStrings(src) {
  const out = Array.from(src)
  const n = src.length
  let i = 0
  /** 把 [from, to) 区间覆盖成空格（换行保留，避免报错行号漂移）。 */
  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k++) if (out[k] !== '\n') out[k] = ' '
  }
  while (i < n) {
    const c = src[i]
    const c2 = src[i + 1]
    // 行注释
    if (c === '/' && c2 === '/') {
      let j = i + 2
      while (j < n && src[j] !== '\n') j++
      blank(i, j)
      i = j
      continue
    }
    // 块注释
    if (c === '/' && c2 === '*') {
      let j = i + 2
      while (j < n && !(src[j] === '*' && src[j + 1] === '/')) j++
      j = Math.min(j + 2, n)
      blank(i, j)
      i = j
      continue
    }
    // 字符串 '…' / "…"
    if (c === "'" || c === '"') {
      let j = i + 1
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue }
        if (src[j] === c) { j++; break }
        if (src[j] === '\n') break // 未闭合：不越过行，避免整份文件被吃掉
        j++
      }
      blank(i, j)
      i = j
      continue
    }
    // 模板串 `…`（含 ${ } 嵌套：按花括号深度跳过，${} **内部仍是代码**⇒只剥字面部分）
    if (c === '`') {
      blank(i, i + 1)
      let j = i + 1
      while (j < n) {
        if (src[j] === '\\') { blank(j, j + 2); j += 2; continue }
        if (src[j] === '`') { blank(j, j + 1); j++; break }
        if (src[j] === '$' && src[j + 1] === '{') {
          // 进入插值：内部是**代码**，保留；按深度找到配对的 }
          let depth = 1
          j += 2
          while (j < n && depth > 0) {
            if (src[j] === '{') depth++
            else if (src[j] === '}') depth--
            j++
          }
          continue
        }
        blank(j, j + 1)
        j++
      }
      i = j
      continue
    }
    i++
  }
  return out.join('')
}

/** 带 1 基行号的命中列表：`[{ line, text }]`。 */
/**
 * **负向对拍（N-CLI · 2026-10-30 P7）**：`stripCommentsAndStrings` 必须真的把**字符串里的**
 * ⚠ 先自证夹具坏掉：同一段 `serviceOf(...)` 分别放进代码/字符串/注释，先断言三者的剥离结果为 true/false/false。
 * `serviceOf(...)` 剥掉 —— 否则"文档/示例里提到一次"会被当成"代码里用了"。
 * ⚠ 本族此前 0 条负向对拍（M-1 实测）。
 */
function nCliNegCtl() {
  const inCode = 'const a = serviceOf(NS_SESSION)'
  const inString = 'const doc = "serviceOf(NS_SESSION) 这样用"'
  const inComment = '// 用法：serviceOf(NS_SESSION)'
  const codeHit = stripCommentsAndStrings(inCode).includes('serviceOf')
  const strHit = stripCommentsAndStrings(inString).includes('serviceOf')
  const cmtHit = stripCommentsAndStrings(inComment).includes('serviceOf')
  const reallyBites = codeHit === true && strHit === false && cmtHit === false
  if (!reallyBites) {
    bad(`N-CLI · 负向对拍**没咬住**：真代码=${codeHit}（应 true）· 字符串=${strHit}（应 false）· 注释=${cmtHit}（应 false）`
      + ' ⇒ 剥离器哑了（或过剥）')
  } else {
    ok('N-CLI ✓ 负向对拍（同一段 `serviceOf(NS_SESSION)` 分别放进 代码 / 字符串 / 注释）⇒ 只有真代码被算命中，字符串与注释**已被剥掉**')
  }
}
nCliNegCtl()

function hitsWithLines(stripped, re) {
  const res = []
  const lines = stripped.split('\n')
  for (let k = 0; k < lines.length; k++) {
    const re2 = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
    let m
    while ((m = re2.exec(lines[k])) !== null) {
      res.push({ line: k + 1, text: m[0].trim() })
      if (m.index === re2.lastIndex) re2.lastIndex++
    }
  }
  return res
}

// ══════════════════════════════════════════════════════════════════════════
// §2 基准：哪些 `ctx.<名字>` **本来就免 inject**（从 cordis 自身派生，不手抄）
// ══════════════════════════════════════════════════════════════════════════
/**
 * 从 cordis 源码派生"免 inject 的 ctx 成员"集合。
 *
 * 判据（**从实现读出来的**，不是猜的）：`ctx.<x>` **不抛**当且仅当
 *   `Reflect.has(target, prop)` 为真（`reflect.ts:140-142` 直接返回，**不过门禁**），
 *   或该 prop 是 `accessor`（`:147-149`）。
 *   · cordis 把核心服务方法 **mixin** 到 ctx 上 ⇒ 它们是**原型上的属性** ⇒ 免 inject。
 *     出处：`src/reflect.ts:219-222` 的四处 `this.mixin(...)`。
 *   · `logger` / `events` / `reflect` / `registry` / `root` / `fiber` 是
 *     `Context` 的**自有属性**（`src/context.ts:76-80`、`:29-33`）⇒ 同样免 inject。
 *
 * ⚠ **基准读不到 ⇒ FAIL**（**不**降级为"跳过这条"）：跳过等于"基准缺失就默认通过"，
 *   正是本仓反复盯防的假通过形态。
 *
 * @returns {Set<string>} 免 inject 的 ctx 成员名。
 */
function deriveCtxFreeMembers() {
  const set = new Set(['logger', 'events', 'reflect', 'registry', 'root', 'fiber'])
  const reflectPath = join(CORDIS_DIR, 'src', 'reflect.ts')
  const contextPath = join(CORDIS_DIR, 'src', 'context.ts')
  if (!existsSync(reflectPath) || !existsSync(contextPath)) {
    bad(`读不到 cordis 源码（${reflectPath} / ${contextPath}）—— "哪些 ctx 成员免 inject"的**基准**缺失 ⇒ 不按通过处理`)
    return set
  }
  const reflectSrc = readFileSync(reflectPath, 'utf8')
  // 抓 `this.mixin('<source>', ['a','b',…])`
  const mixinCalls = reflectSrc.match(/this\.mixin\(\s*'[^']+'\s*,\s*\[[^\]]*\]\s*\)/g) ?? []
  if (mixinCalls.length === 0) {
    bad('cordis reflect.ts 里一条 `this.mixin(...)` 都没解析到（解析口径可能已漂 ⇒ 不按通过处理）')
    return set
  }
  let mixed = 0
  for (const call of mixinCalls) {
    const listPart = call.slice(call.indexOf('['))
    for (const m of listPart.matchAll(/'([A-Za-z_$][\w$]*)'/g)) { set.add(m[1]); mixed++ }
  }
  if (mixed === 0) bad('cordis 的 mixin 名单里一个成员名都没解析到（⇒ 基准为空，不按通过处理）')
  else ok(`免 inject 基准（从 cordis 自身派生）：${mixed} 个 mixin 成员 + ${6} 个自有属性`)
  return set
}

// ══════════════════════════════════════════════════════════════════════════
// §3 读取 client 源码
// ══════════════════════════════════════════════════════════════════════════
const clientFiles = (() => {
  try {
    return readdirSync(CLIENT_DIR).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx')).sort()
  } catch (e) {
    bad(`读不到 ${CLIENT_DIR}：${String(e?.message ?? e)} ⇒ 不按通过处理`)
    return []
  }
})()

if (clientFiles.length === 0) {
  bad('src/client/ 下一个 .ts/.tsx 都没有（基准缺失 ⇒ 不按通过处理）')
}

const indexSrc = readOr(INDEX_TS, 'client 入口（index.ts）')
const catalogSrc = readOr(CATALOG_TS, '候选来源（catalog.ts）')
const settingsSrc = readOr(SETTINGS_TS, '设置绑定（settings.ts）')
const panelSrc = readOr(PANEL_TSX, '设置面板（settings-panel.tsx）')
const panelStylesSrc = readOr(PANEL_STYLES_TS, '面板样式（panel-styles.ts）')

/**
 * 每份源码的**两种视图** —— 这是本脚本的关键区分，混用就会造出"假通过/假失败"：
 *   · `rawOf`  = **原始**源码 —— 用于**抽字符串字面量**（inject 名单、常量值、`status:'error'`）。
 *     ⚠ 若用剥离态去抽字面量，字符串**已被空格覆盖** ⇒ 什么都抽不到
 *       （本脚本首版就踩了这个：`declaredModule` 变成空数组而**不报错**）。
 *   · `codeOf` = 注释/字符串/模板串字面量**已剥空** —— 用于**检测属性访问**。
 *     ⚠ 若用原始态去检测，本仓注释里刻意写下的反例（"不许这么写 `remote.agentPresets`"）
 *       会被当成真违规 ⇒ 假失败。
 */
const rawOf = new Map()
const codeOf = new Map()
for (const f of clientFiles) {
  const src = readFileSync(join(CLIENT_DIR, f), 'utf8')
  rawOf.set(f, src)
  codeOf.set(f, stripCommentsAndStrings(src))
}

// ══════════════════════════════════════════════════════════════════════════
// §4 解析「已声明」：模块级 inject + 所有 ctx.inject([...])
// ══════════════════════════════════════════════════════════════════════════
/**
 * 模块级 `export const inject = [...]` 声明的名字。
 *
 * ⚠ 在**剥离态里定位**（避免注释里的示例被当成真声明），但**取字面量必须在原始态**
 *   —— 剥离态把引号内容换成空格了，只能在剥离态拿偏移、回原始态取串。
 */
function moduleInjectList(rawSrc) {
  const code = stripCommentsAndStrings(rawSrc)
  const m = /export\s+const\s+inject\s*=\s*\[([^\]]*)\]/.exec(code)
  if (m === null) return null
  const listText = rawSrc.slice(m.index, m.index + m[0].length)
  return [...listText.matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] ?? x[2])
}
/** 全部 `ctx.inject([...], …)` / `.inject([...], …)` 里声明的名字（正则**字面量**层面）。 */
function allReactiveInjectNames() {
  const names = new Set()
  const lists = []
  const constMap = new Map()
  for (const [f, raw] of rawOf) {
    const code = stripCommentsAndStrings(raw)
    // 定位在剥离态（躲开注释里的示例），取字面量回原始态
    // ⚠ 不能排除 `ctx.` 前缀：真实调用就是 `ctx.inject([...])`。
    //   只排除**标识符续写**（`fooInjct`/`x_inject` 那类），并用**词边界 + 点号**两种合法前缀。
    for (const m of code.matchAll(/(?:^|[^\w$])(?:[A-Za-z_$][\w$]*\s*\.\s*)?inject\s*\(\s*\[[^\]]*\]/gm)) {
      const line = code.slice(0, m.index).split('\n').length
      const rawSlice = raw.slice(m.index, m.index + m[0].length)
      const parts = [...rawSlice.matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] ?? x[2])
      lists.push({ file: f, line, parts })
      for (const p of parts) names.add(p)
    }
    // 常量表：同样"剥离态定位、原始态取值"
    for (const m of code.matchAll(/(?:const|let|var)\s+([A-Z][A-Z0-9_]*)\s*=\s*['"][^'"]*['"]/g)) {
      const rawSlice = raw.slice(m.index, m.index + m[0].length)
      const v = /=\s*['"]([^'"]*)['"]/.exec(rawSlice)
      if (v !== null) constMap.set(m[1], v[1])
    }
  }
  // ⚠ 常量间接（`ctx.inject([NS_AGENT_PRESETS, NS_SESSION], …)`）：把**已知常量**的值也算进来。
  for (const l of lists) for (const p of l.parts) if (constMap.has(p)) names.add(constMap.get(p))
  return { names, lists, constMap }
}

const declaredModule = moduleInjectList(indexSrc)
const reactive = allReactiveInjectNames()

if (declaredModule === null) {
  bad('`src/client/index.ts` 里找不到可解析的 `export const inject = [...]`（解析口径可能已漂 ⇒ 不按通过处理）')
}

// ══════════════════════════════════════════════════════════════════════════
// §5 断言 A —— 不得出现 Remote 命名空间的**属性访问**（核心）
// ══════════════════════════════════════════════════════════════════════════

/**
 * A-2 的**唯一**检测器：Remote 命名空间的链式**属性访问**。
 *
 * ⚠ **必须在这里定义一次、由断言与 §12 自检共用**（本脚本实测教训）：
 *   首版把同一条正则**抄了两份**（断言一份、自检一份）⇒ 把断言那份改坏后，
 *   自检**仍用自己那份完好副本**去测 ⇒ 自检报"通过"而断言已哑 ⇒ **双向失效**。
 *   这正是"检查没牙"的形态，且比单纯漏报更危险（它让人相信检查还在工作）。
 *   现已提为常量：改坏它，§12 的自检**立刻**报 FAIL。
 */
const NS_PROP = /(?:[A-Za-z_$][\w$]*|\)|\])\s*\.\s*(agentPresets|session)\b/g

/** A-1 的**唯一**检测器（`ctx.remote` 任何形态），与 A-2 同理共用。 */
const CTX_REMOTE = /\bctxRef?\.remote\b|\bctx\.remote\b/g

/** E 的**唯一**检测器（把 ctx.inject 返回值当函数调，含可选链 `?.()`）。 */
const FIBER_CALLED = /\b(off|disposer|subscription|sub)\s*\??\.?\s*\(\s*\)/g

/**
 * I 组的**唯一**检测器（本轮新增）—— 与 §11c 自证**共用同一份常量**。
 *
 * ⚠ 为什么必须共用（本脚本 §5 的实测教训）：同一条判据若在断言与自证里各抄一份，
 *   改坏断言那份后自证**仍用自己的完好副本** ⇒ 自证报"通过"而断言已哑 ⇒ **双向失效**。
 */
/** I-1：渲染期直调宿主快照（**必须为 0**）。 */
const GETSNAP = /\bform\s*\??\.\s*getSnapshot\b/g
/** I-2a：规范的订阅赋值（disposer 必须被存下来，否则没有释放口）。 */
const FORM_SUBSCRIBE = /formUnsubscribe\s*=\s*form\s*\.\s*subscribe\s*\(/
/** I-2b：只要调了 `form.subscribe(` 就算（用来区分"完全没接"与"接了但没存 disposer"）。 */
const FORM_SUBSCRIBE_ANY = /\bform\s*\.\s*subscribe\s*\(/
/** I-3a：`getSettingsSnapshot()` 的函数体（用于判"透传 vs 自建对象"）。 */
const SNAP_FN = /export\s+function\s+getSettingsSnapshot\s*\([^)]*\)\s*:[^{]*\{([\s\S]*?)\n\}/
/** I-3b：体内有**透传**宿主快照。 */
const SNAP_PASSTHRU = /currentForm\s*\??\.\s*getSnapshot\s*\(/
/** I-3c：体内**新建对象**（展开或字面量）—— 引用会每次变 ⇒ 无限重渲染。 */
const SNAP_NEW_OBJECT = /\{\s*\.\.\.|\{\s*(status|value|writable|mode)\s*:/

const ctxFree = deriveCtxFreeMembers()

{
  // A-1: `ctx.remote`（任何形态）—— "先拿 remote 再点命名空间"的入口
  let total = 0
  for (const [f, code] of codeOf) {
    for (const h of hitsWithLines(code, CTX_REMOTE)) {
      bad(`A-1 · ${f}:${h.line} 出现 \`ctx.remote\` 属性访问（${h.text}）—— 应改为 ctx.get('<逐字名>')`)
      total++
    }
  }
  if (total === 0) ok('A-1 ✓ client 代码零 `ctx.remote` 属性访问')

  // A-2: 对 Remote 命名空间的链式属性访问（`.agentPresets` / `.session` 紧跟**表达式**）
  //      判据：点号前是标识符/右括号/右方括号（⇒ 是表达式），**不是**字符串片段（字符串已剥离）。
  let total2 = 0
  for (const [f, code] of codeOf) {
    for (const h of hitsWithLines(code, NS_PROP)) {
      bad(`A-2 · ${f}:${h.line} 对 Remote 命名空间做了**属性访问**（${h.text}）—— `
        + '会撞 cordis inject 门禁抛 `cannot get property "remote.<ns>" without inject`；应改为 ctx.get(\'<逐字名>\')')
      total2++
    }
  }
  if (total2 === 0) ok('A-2 ✓ client 代码零 Remote 命名空间链式属性访问')

  // A-3: 其余 `ctx.<名字>` 必须在（免 inject 基准 ∪ 已声明）里 —— 防"别处又长出一个"
  let total3 = 0
  for (const [f, code] of codeOf) {
    for (const h of hitsWithLines(code, /\bctx\.([A-Za-z_$][\w$]*)/g)) {
      const name = /\.([A-Za-z_$][\w$]*)/.exec(h.text)?.[1]
      if (name === undefined) continue
      if (ctxFree.has(name)) continue
      if ((declaredModule ?? []).includes(name)) continue
      if (reactive.names.has(name)) continue
      bad(`A-3 · ${f}:${h.line} \`ctx.${name}\` 既不在免 inject 基准里，也未声明依赖`
        + '（模块级 inject 或 ctx.inject）—— 会抛 `cannot get property "…" without inject`')
      total3++
    }
  }
  if (total3 === 0) ok(`A-3 ✓ 其余 \`ctx.<名>\` 访问（免 inject 基准 ∪ 已声明）全部对得上`)

  if (total + total2 + total3 === 0) ok('A ✓ **零裸属性访问**（本轮的原始缺陷形态已不可能再现）')
}

// ══════════════════════════════════════════════════════════════════════════
// §6 断言 B/C —— 免 inject 读法在位 + 逐字名锚定
// ══════════════════════════════════════════════════════════════════════════
{
  const catalogCode = codeOf.get('catalog.ts') ?? ''
  const catalogRaw = rawOf.get('catalog.ts') ?? ''
  // B-1: serviceOf 定义存在且体内用 get(
  const svcDef = /function\s+serviceOf\s*\([^)]*\)\s*:\s*[^{]*\{([\s\S]*?)\n\}/.exec(catalogCode)
  if (svcDef === null) {
    bad('B-1 · catalog.ts 里找不到 `serviceOf()` 定义 —— 免 inject 读法的唯一入口不在了')
  } else if (!/\.get\s*\(/.test(svcDef[1])) {
    bad('B-1 · `serviceOf()` 体内没有 `.get(` —— 免 inject 读法被改掉了（会退回属性访问）')
  } else {
    ok('B-1 ✓ `serviceOf()` 走 `ctx.get(<逐字名>)`（免 inject 读法，不抛）')
  }

  // C: 逐字名常量（值必须与宿主实际注册名一致）
  // ⚠ 取**常量值**必须回原始态（剥离态里引号内容已成空格 ⇒ 抽出空串而静默失真）
  const cAG = /const\s+NS_AGENT_PRESETS\s*=\s*'([^']*)'/.exec(catalogRaw) ?? /const\s+NS_AGENT_PRESETS\s*=\s*"([^"]*)"/.exec(catalogRaw)
  const cSE = /const\s+NS_SESSION\s*=\s*'([^']*)'/.exec(catalogRaw) ?? /const\s+NS_SESSION\s*=\s*"([^"]*)"/.exec(catalogRaw)
  const EXPECT = { NS_AGENT_PRESETS: 'remote.agentPresets', NS_SESSION: 'remote.session' }
  if (cAG === null) bad('C · catalog.ts 里找不到 `NS_AGENT_PRESETS` 常量（逐字名收口点不见了）')
  else if (cAG[1] !== EXPECT.NS_AGENT_PRESETS) {
    bad(`C · NS_AGENT_PRESETS = ${JSON.stringify(cAG[1])}，但宿主实际注册名是 ${JSON.stringify(EXPECT.NS_AGENT_PRESETS)}`
      + '（出处：dsh-api-gateway/lib/client.js:2040-2042 `remoteServiceKey` → `remote.${namespace}`；'
      + 'namespace 见 dsh-api-remotes/lib/client.js:4631）')
  } else ok(`C ✓ NS_AGENT_PRESETS = ${JSON.stringify(cAG[1])}（与宿主 remoteServiceKey 派生名一致）`)
  if (cSE === null) bad('C · catalog.ts 里找不到 `NS_SESSION` 常量（逐字名收口点不见了）')
  else if (cSE[1] !== EXPECT.NS_SESSION) {
    bad(`C · NS_SESSION = ${JSON.stringify(cSE[1])}，但宿主实际注册名是 ${JSON.stringify(EXPECT.NS_SESSION)}`
      + '（同上出处；namespace 见 dsh-api-remotes/lib/client.js:11475 `session/modelCatalog`）')
  } else ok(`C ✓ NS_SESSION = ${JSON.stringify(cSE[1])}（与宿主 remoteServiceKey 派生名一致）`)

  // B-2: 两个常量**真的被用于取服务**（而不是定义了却仍裸访问）
  for (const [constName, want] of Object.entries(EXPECT)) {
    if (constName === 'NS_AGENT_PRESETS' && cAG === null) continue
    if (constName === 'NS_SESSION' && cSE === null) continue
    if (!new RegExp(`serviceOf\\(\\s*${constName}\\s*\\)`).test(catalogCode)) {
      bad(`B-2 · catalog.ts 没有用 \`serviceOf(${constName})\` 取 ${wrap(want)} —— 常量定义了却没走免 inject 读法`)
    } else ok(`B-2 ✓ 经 \`serviceOf(${constName})\` 取 ${wrap(want)}`)
  }
}
function wrap(s) { return '`' + s + '`' }

// ══════════════════════════════════════════════════════════════════════════
// §7 断言 D —— 模块级 inject 不得含 Remote 命名空间（被明令禁止的修法）
// ══════════════════════════════════════════════════════════════════════════
{
  if (declaredModule !== null) {
    const remoteEntries = declaredModule.filter((n) => n.startsWith('remote.') || n === 'remote')
    if (remoteEntries.length > 0) {
      bad(`D · index.ts 的模块级 \`export const inject\` 含 ${remoteEntries.map(wrap).join(' / ')}`
        + ' —— 那是**加载门禁**：dsh-api-remotes 缺席时**整个 client 插件不激活** ⇒ '
        + '设置分区整体消失（回归）。这两个命名空间只能走 ctx.inject 或免 inject ctx.get。')
    } else {
      ok(`D ✓ 模块级 inject = [${declaredModule.map(wrap).join(', ')}] —— 不含 Remote 命名空间（设置分区不会整体消失）`)
    }
    // 正例：slots 必须仍声明（apply 里访问 ctx.slots 是硬依赖）
    if (!declaredModule.includes('slots')) {
      bad('D · 模块级 inject 里缺 `slots` —— apply 里访问 ctx.slots 会抛门禁错（本插件的硬依赖）')
    } else ok('D ✓ 模块级 inject 仍含 `slots`（apply 的 ctx.slots 硬依赖在位）')
  }
}

// ══════════════════════════════════════════════════════════════════════════
// §8 断言 E —— ctx.inject 的返回值按 Fiber 用（`.dispose`），不得写成 `off()`
// ══════════════════════════════════════════════════════════════════════════
{
  let badCount = 0
  /**
   * 判据：`<标识符>(` **或** `<标识符>?.(` —— 即"把某个值当函数调用"。
   *
   * ⚠ **可选链要写成 `\?\.` 而不是 `\??`**（本脚本首版的实测教训）：
   *   `off?.()` 里 `?.` 是**两个字符**，`\??\(` 只允许 0/1 个 `?`、其后必须紧跟 `(`，
   *   ⇒ **匹配不到** `off?.()`，于是负向对拍时**假通过**（注入了 `off?.()` 却仍 PASS）。
   *   这正是本仓 E-27 那类"检查没牙"的形态，故在此写明并纳入 §12 自检。
   */
  for (const [f, code] of codeOf) {
    for (const h of hitsWithLines(code, FIBER_CALLED)) {
      bad(`E · ${f}:${h.line} 把 ctx.inject(...) 的返回值当**函数**调用（${h.text}）—— `
        + '返回值是 **Fiber 对象**（typeof === "object"），实测会抛 `TypeError: … is not a function`；应写 `.dispose?.()`')
      badCount++
    }
  }
  if (badCount === 0) ok('E ✓ 未发现"把 Fiber 当函数调"的清理写法')

  // 正向：至少一处 `.dispose` 清理（证明两处绑定都按 Fiber 收口）
  let disposeSites = 0
  for (const [f, code] of codeOf) {
    for (const h of hitsWithLines(code, /\.dispose\b/g)) { void f; void h; disposeSites++ }
  }
  if (disposeSites === 0) bad('E · 一处 `.dispose` 清理都没有 —— 两处 ctx.inject 绑定的清理路径缺失')
  else ok(`E ✓ ${disposeSites} 处清理走 \`.dispose\``)
}

// ══════════════════════════════════════════════════════════════════════════
// §9 断言 F —— 命名空间未就绪时不得静默当空清单（失败必须如实显示 + 可重试）
// ══════════════════════════════════════════════════════════════════════════
{
  const catalogCode = codeOf.get('catalog.ts') ?? ''
  const catalogRawF = rawOf.get('catalog.ts') ?? ''
  if (!/status:\s*'error'/.test(catalogRawF)) {
    bad("F · catalog.ts 里没有任何 `status: 'error'` —— 失败路径被静默吞成了空清单/正常态")
  } else ok("F ✓ 失败路径如实置 `status: 'error'`（红字 + 可重试，不静默当空清单）")

  // 具体到"命名空间未就绪"这一支：该 `if` 的**语句块内**必须带 status: 'error'
  const missingBranch = /if\s*\(\s*presetsNs\s*===\s*undefined\s*\|\|\s*catalogNs\s*===\s*undefined\s*\)/.exec(catalogCode)
  if (missingBranch === null) {
    bad('F · catalog.ts 里找不到"命名空间未就绪"分支 —— 未就绪的判定被删了（会退化成读到 undefined 后静默）')
  } else {
    // ⚠ 用**花括号配对**取该分支自己的块（不是"接下来 N 个字符"）——
    //   首版用固定窗口 ⇒ 负向对拍假通过（证据来自窗口里**别的**语句）。
    const block = balancedBlock(catalogCode, missingBranch.index)
    if (block === null) {
      bad('F · 「命名空间未就绪」分支的花括号无法配对（源码形态读不准 ⇒ 不按通过处理）')
    } else {
      // 判据在**剥离态**取到块，回**原始态**同位置找字符串字面量：
      //   status: 'error' 里的 'error' 在剥离态已成空格 ⇒ 必须在原始态查。
      const at = catalogCode.indexOf(block)
      const rawBlock = catalogRawF.slice(at, at + block.length)
      if (!/status:\s*'error'/.test(rawBlock)) {
        bad("F · 「命名空间未就绪」分支里没有 `status: 'error'` —— 该失败会被静默吞掉"
          + '（表现为"宿主里一个预设都没有"而不是"读取失败"，且用户无从得知可重试）')
      } else ok("F ✓ 「命名空间未就绪」分支如实报 error（含未挂载的命名空间名，块内配对判定）")
    }
  }
}

/**
 * 从 `startIndex` 处的 `{` 起做**花括号配对**，返回 `{...}`（含花括号）的原文。
 *
 * ⚠ **为什么必须是配对而不是"取接下来 N 个字符"**（本脚本首版的实测教训）：
 *   首版 F 断言用 `slice(idx, idx + 900)` 取窗口，结果**负向对拍时假通过** ——
 *   注入"命名空间缺席 ⇒ 静默当空清单"后仍然 PASS，因为 900 字符窗口越过了该分支的
 *   收尾 `}`，把**后面另一个**（预设读取失败的）`status: 'error'` 当成了证据。
 *   ⇒ 判据必须锚在**本语句块内部**，否则"证据"可以来自别处（E-27 的假通过形态）。
 *
 * @param src - 源码（**剥离态**用，避免注释里的花括号干扰配对）。
 * @param startIndex - 指向某语句起始处；函数会向后找第一个 `{`。
 * @returns 配对到的块文本；找不到 `{` 或**括号不平衡**时返回 `null`（⇒ 调用方须 FAIL，
 *          **不得**降级为"取一段窗口" —— 降级正是上面那个假通过的来源）。
 */
function balancedBlock(src, startIndex) {
  const open = src.indexOf('{', startIndex)
  if (open < 0) return null
  let depth = 0
  for (let i = open; i < src.length; i++) {
    const c = src[i]
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return src.slice(open, i + 1)
    }
  }
  return null // 不平衡 ⇒ 交给调用方 FAIL，不猜
}

// ══════════════════════════════════════════════════════════════════════════
// §10 断言 G —— inflight 复位必须"在赋值之后"（异步 IIFE 同步段覆盖陷阱）
// ══════════════════════════════════════════════════════════════════════════
{
  const catalogCode = codeOf.get('catalog.ts') ?? ''
  const fnStart = catalogCode.indexOf('export function loadCatalog')
  if (fnStart < 0) {
    bad('G · 找不到 `loadCatalog` —— 重试/去重闸门的落点读不到')
  } else {
    const body = catalogCode.slice(fnStart)
    // 反例：体内 finally 复位（会被同步段执行、随后被赋值覆盖）
    const finallyReset = /finally\s*\{[^}]*inflight\s*=\s*null/.test(body)
    if (finallyReset) {
      bad('G · `inflight = null` 写在 async IIFE 的 `finally` 里 —— 实测陷阱：异步函数体**同步**执行到第一个 await，'
        + '而"命名空间缺席"分支在 await 之前就 return ⇒ finally **先**跑、'
        + '`inflight = (async () => …)()` 的赋值**后**执行并把 null 覆盖成已完成的 promise ⇒ '
        + '`inflight` 永久非 null ⇒ 点「重新读取」毫无反应。复位必须挂在 promise 链上。')
    } else ok('G ✓ `inflight` 复位不在 async IIFE 体的 `finally` 里（避开同步段覆盖陷阱）')

    // 正例：守卫式复位（把赋值结果先存变量，复位时校验"还是我这一笔"）
    if (!/if\s*\(\s*inflight\s*===\s*\w+\s*\)\s*inflight\s*=\s*null/.test(body)) {
      bad('G · 找不到守卫式复位 `if (inflight === <本笔>) inflight = null` —— '
        + '"还是我这一笔才复位"的保护缺失（并发下可能抹掉别人的在飞请求）')
    } else ok('G ✓ 复位是守卫式（`if (inflight === <本笔>) inflight = null`，不抹掉别人的在飞请求）')
  }
}

// ══════════════════════════════════════════════════════════════════════════
// §11 断言 H —— `configForms` 是"已声明"的正例，必须被认得出（防 A 口径过宽）
// ══════════════════════════════════════════════════════════════════════════
{
  const decl = reactive.lists.filter((l) => l.parts.includes('configForms'))
  if (decl.length === 0) {
    bad('H · 没有任何 `ctx.inject([…\'configForms\'…])` —— settings.ts 的依赖声明不见了'
      + '（则 A 的"已声明"这条路径无从体现，且 form 会永远读不到）')
  } else {
    ok(`H ✓ \`configForms\` 经 ctx.inject 已声明（${decl.map((d) => `${d.file}:${d.line}`).join(', ')}）—— 不在 A 的禁止之列`)
  }
  // 并且 settings.ts 里确实用它（正例闭环）
  const settingsCode = codeOf.get('settings.ts') ?? ''
  if (!/configForms/.test(settingsCode)) {
    bad('H · settings.ts 里没用到 configForms —— 绑定路径可能已被改坏')
  } else ok('H ✓ settings.ts 经已声明的 `configForms` 读配置面')
}

// ══════════════════════════════════════════════════════════════════════════
// §11b 断言 I —— 渲染值来自外部存储，且该存储**订阅了 form 自身**（本轮新增）
// ══════════════════════════════════════════════════════════════════════════
/**
 * 防的是**第 7 轮那个用户报障**的形态：设置面板写入成功（有回显文案），
 * 但切换后的**下拉框不回显** —— 用户看到"已写入"却看不到选中项变了。
 *
 * ⚠ **为什么类型/构建抓不住**：宿主 `ConfigForm.subscribe()` **存在但不被调用**
 *   照样编译通过、构建通过（`lib/client.js` 照常出产物），只在运行时表现为"永远旧值"。
 *   能抓住它的只有"读代码看那根线接没接上" —— 正是本节。
 *
 * 判据三件（各自能独立失败，**不许合并成一条**）：
 *   · I-1 面板必须经 `useSyncExternalStore` 消费**值快照**，且**零** `form.getSnapshot()`
 *         —— 渲染期直调宿主快照＝值的变化进不了 React 订阅。
 *   · I-2 `settings.ts` 必须**调** `form.subscribe(...)` 并把 disposer 存下来，
 *         且在**换 form 之前**释放旧订阅（否则泄漏 / 宿主通知进不来）。
 *   · I-3 `getSettingsSnapshot()` 必须**透传**宿主快照的缓存引用，
 *         **不得**自己新建对象（引用每次都变 ⇒ `useSyncExternalStore` 无限重渲染）。
 */
{
  const panelCode = codeOf.get('settings-panel.tsx') ?? ''
  const panelRaw = rawOf.get('settings-panel.tsx') ?? ''
  const settingsCode2 = codeOf.get('settings.ts') ?? ''
  const settingsRaw2 = rawOf.get('settings.ts') ?? ''

  // ── I-1 面板消费 value 快照，且不再渲染期直调 form.getSnapshot() ──────────
  //   定位在**剥离态**（注释里刻意写了"不能再写成 form?.getSnapshot?.()"这句话，
  //   若用原始态检测会**假失败**）—— 这正是本脚本 §3 区分两种视图的原因。
  if (!/useSyncExternalStore\s*\(\s*subscribeSettingsForm\s*,\s*getSettingsSnapshot\b/.test(panelCode)) {
    bad('I-1 · settings-panel.tsx 没有 `useSyncExternalStore(subscribeSettingsForm, getSettingsSnapshot, …)`'
      + ' —— 渲染值没接外部存储 ⇒ 宿主写入后不重渲染，下拉框停在旧值')
  } else ok('I-1a ✓ 面板经 `useSyncExternalStore` 消费值快照 `getSettingsSnapshot`')
  {
    const badCalls = hitsWithLines(panelCode, GETSNAP)
    if (badCalls.length > 0) {
      bad(`I-1 · settings-panel.tsx:${badCalls[0].line} 仍在渲染期直调 \`form.getSnapshot()\`（${badCalls[0].text}）`
        + ' —— 值的变化**进不了 React 的订阅**，写入成功后不会重渲染（用户报障形态）；'
        + '应改从 `getSettingsSnapshot` 的值快照取')
    } else ok('I-1b ✓ 面板里零 `form.getSnapshot()`（值只从外部存储的快照取）')
  }
  //   正向：面板确实把快照传下去了（不是拿到却不用）
  if (!/settings=\{settings\}/.test(panelRaw)) {
    bad('I-1 · settings-panel.tsx 里看不到把值快照传给 `SpawnDefaultsCard`（`settings={settings}`）'
      + ' —— 消费了却不往下传，下半张卡片仍是旧值')
  } else ok('I-1c ✓ 值快照确实下传给「新建会话默认」卡片（`settings={settings}`）')

  // ── I-2 settings.ts 真的订阅了 form 自身，且换 form 前释放 ────────────────
  if (!FORM_SUBSCRIBE_ANY.test(settingsCode2)) {
    bad('I-2 · settings.ts 里没有 `form.subscribe(...)` —— **宿主那半边没订阅**；'
      + '宿主 `ConfigForm.subscribe`（dsh-client-ui-settings/lib/client.js:1142-1144 → store.subscribe）'
      + '写入成功后会经 `mirror.acceptView`（:1190）→ `mirror.subscribe(() => derive())`（:1127-1131）'
      + '→ `store.update`（:1221-1243）通知；不订阅则本模块只在"form 就绪那一次"通知过 ⇒ 永远旧值')
  } else ok('I-2a ✓ `form.subscribe(...)` 在位（接上了宿主那半边的通知链）')
  if (!FORM_SUBSCRIBE.test(settingsCode2)) {
    bad('I-2 · `form.subscribe(...)` 的返回值没有存进 `formUnsubscribe` —— '
      + '订阅没有释放口（换 form / 卸载时泄漏，且无法先释放旧订阅）')
  } else ok('I-2b ✓ disposer 存进 `formUnsubscribe`（换 form 前可释放）')
  if (!/function\s+releaseForm\s*\(/.test(settingsCode2)) {
    bad('I-2 · settings.ts 里找不到释放函数 `releaseForm()` —— 释放路径缺失')
  } else {
    // 换 form 分支里必须**先**释放再挂新订阅（顺序错 = 旧订阅泄漏）
    const setStart = settingsCode2.indexOf('export function setSettingsForm')
    if (setStart < 0) bad('I-2 · 找不到 `setSettingsForm` —— 订阅接线点被改没了')
    else {
      const body = settingsCode2.slice(setStart)
      const releaseAt = body.indexOf('releaseForm()')
      const subscribeAt = body.search(FORM_SUBSCRIBE)
      if (releaseAt < 0) bad('I-2 · `setSettingsForm` 体内没有调 `releaseForm()` —— 换 form 时旧订阅不被释放（泄漏）')
      else if (subscribeAt >= 0 && releaseAt > subscribeAt) {
        bad('I-2 · `setSettingsForm` 里**先**订阅新 form、**后**释放旧订阅 —— 顺序反了，旧订阅泄漏')
      } else ok('I-2c ✓ `setSettingsForm` 换 form 时先 `releaseForm()` 再挂新订阅（不泄漏）')
      // 幂等：同一个 form 重复设置必须提前返回（不叠加订阅）
      if (!/form\s*===\s*currentForm/.test(body)) {
        bad('I-2 · `setSettingsForm` 没有"同一个 form 幂等"的守卫（`form === currentForm`）'
          + ' —— 重复设置会**叠加订阅**（宿主 form 被同一份回调订阅多次，成倍重渲染）')
      } else ok('I-2d ✓ `setSettingsForm` 对同一个 form 幂等（不叠加订阅）')
    }
  }

  // ── I-3 getSettingsSnapshot 必须透传（不新建对象）─────────────────────────
  const snapFn = SNAP_FN.exec(settingsCode2)
  if (snapFn === null) {
    bad('I-3 · settings.ts 里找不到 `getSettingsSnapshot()` —— `useSyncExternalStore` 的值入口不在了')
  } else if (!SNAP_PASSTHRU.test(snapFn[1])) {
    bad('I-3 · `getSettingsSnapshot()` 体内没有**透传** `currentForm?.getSnapshot()` —— '
      + '值入口没接宿主快照（等于没有外部存储）')
  } else if (SNAP_NEW_OBJECT.test(snapFn[1])) {
    bad('I-3 · `getSettingsSnapshot()` 体内**新建了对象**（展开/字面量）—— '
      + '引用每次都变 ⇒ `useSyncExternalStore` 会无限重渲染；应**直接透传**宿主快照')
  } else ok('I-3 ✓ `getSettingsSnapshot()` 直接透传宿主快照（引用稳定：变才换）')
}

// ══════════════════════════════════════════════════════════════════════════
// §11c 断言 I 的自证 —— 检测器必须**能各自证伪**（不许恒真）
// ══════════════════════════════════════════════════════════════════════════
{
  const selfFailI = []
  // GETSNAP 检测器（渲染期直调宿主快照）：带 `form?.getSnapshot?.()` 的样例必须**被检出**；
  // 注释里的那句反例（本仓刻意写着"不能再写成 form?.getSnapshot?.()"）必须**不被检出**。
  if (hitsWithLines(stripCommentsAndStrings('const s = form?.getSnapshot?.()\n'), GETSNAP).length !== 1) {
    selfFailI.push('I-1 检测器匹配不到 `form?.getSnapshot?.()`（⇒ 摘掉外部存储会假通过）')
  }
  if (hitsWithLines(stripCommentsAndStrings('// 不能再写成 form?.getSnapshot?.()\n'), GETSNAP).length !== 0) {
    selfFailI.push('I-1 检测器对**注释里**的反例误报（注释里刻意写着这句话 ⇒ 会造出假失败）')
  }
  // 订阅/释放的样例必须命中
  const sOk = 'formUnsubscribe = form.subscribe(() => { emit() })'
  if (!FORM_SUBSCRIBE.test(sOk)) selfFailI.push('I-2 检测器匹配不到规范的订阅赋值')
  if (!FORM_SUBSCRIBE_ANY.test(sOk)) selfFailI.push('I-2 检测器匹配不到 `form.subscribe(...)`')
  // 透传样例必须过、自建对象样例必须被拒（判据与断言 I-3 用**同一对正则**）
  const mOk = SNAP_FN.exec('export function getSettingsSnapshot(): SettingsSnapshot | null {\n  return currentForm?.getSnapshot() ?? null\n}')
  const mBad = SNAP_FN.exec('export function getSettingsSnapshot(): SettingsSnapshot | null {\n  const s = currentForm?.getSnapshot()\n  return { ...s }\n}')
  if (mOk === null || !SNAP_PASSTHRU.test(mOk[1])) selfFailI.push('I-3 检测器对**透传**样例判不出"有透传"')
  if (mBad === null || !SNAP_NEW_OBJECT.test(mBad[1])) selfFailI.push('I-3 检测器对"自建对象"样例漏报（⇒ 无限重渲染那个坑会溜过去）')
  if (selfFailI.length > 0) {
    bad(`断言 I 的自证失败（**检测器本身不可信** ⇒ 不按通过处理）：${selfFailI.join('；')}`)
  } else ok('自证 I ✓ 三个检测器双向对拍（命中样例 / 不误报注释 / 拒自建对象）')
}

// ══════════════════════════════════════════════════════════════════════════
// §11d 断言 J —— 预设名与 DSH 一致 + 面板跟随语言 + 控件改宿主样式（第 8 轮新增）
// ══════════════════════════════════════════════════════════════════════════
{
  const panelCodeJ = codeOf.get('settings-panel.tsx') ?? ''
  const panelRawJ = rawOf.get('settings-panel.tsx') ?? ''
  const i18nCode = codeOf.get('i18n.ts') ?? ''
  const i18nRaw = rawOf.get('i18n.ts') ?? ''

  // ── J-1 零原生 `<select` ─────────────────────────────────────────────────
  //   判据在**剥离态**（注释里刻意写着"原生 `<select>` 已全部删除"这类句子，
  //   用原始态检测会**假失败** —— 这正是本脚本区分两种视图的原因）。
  {
    const hits = hitsWithLines(panelCodeJ, /<\s*select\b/g)
    if (hits.length > 0) {
      bad(`J-1 · settings-panel.tsx:${hits[0].line} 出现原生 \`<select\`（${hits[0].text}）—— `
        + '第 8 轮已把三个控件换成宿主 `Menu`（与 DSH 模型选择器同源）；'
        + '原生控件会退回到"浏览器默认样式"（用户报障③）')
    } else ok('J-1 ✓ 面板零原生 `<select`（三个控件走宿主 Menu）')
    //   正向：宿主 Menu 真的被用上了（不是"删了 select 但什么都没换"）
    if (!/\bMenu\b/.test(panelCodeJ) || !/MenuItemButton/.test(panelCodeJ)) {
      bad('J-1 · settings-panel.tsx 里找不到 `Menu` / `MenuItemButton` —— '
        + '控件换成宿主套件的另一半没做（只删了 `<select` 不等于换控件）')
    } else ok('J-1 ✓ 面板经 `Menu` + `MenuItemButton` 渲染选项（宿主套件在位）')
  }

  // ── J-2 预设名走本地化解析，且**键名回退有兜底** ─────────────────────────
  {
    const fnStart = i18nCode.indexOf('export function presetDisplayName')
    if (fnStart < 0) {
      bad('J-2 · i18n.ts 里找不到 `presetDisplayName()` —— 预设名不再走本地化解析'
        + '（内置四个会退回裸 id，用户报障①复发）')
    } else {
      const body = i18nCode.slice(fnStart, i18nCode.indexOf('\n}', fnStart))
      // ① 内置判定：**name 缺席**且 id 在表里（与宿主 `isBuiltInPreset()` 同判据）
      if (!/row\.name\s*===\s*undefined/.test(body) || !/BUILT_IN_PRESET_KEYS\s*\[/.test(body)) {
        bad('J-2 · `presetDisplayName()` 没有"`name === undefined` 且 id 在表里"的内置判定 —— '
          + '与宿主 `isBuiltInPreset()`（dsh-client-ui-agent-preset/lib/client.js:249-251）不同口径')
      } else ok('J-2a ✓ 内置判定与宿主同口径（name 缺席 + id 在 BUILT_IN_PRESET_KEYS 表里）')
      // ② **键名回退兜底**：宿主 translate() 取不到时返回键名，必须判成"没取到"
      if (!/out\s*!==\s*key/.test(i18nCode)) {
        bad('J-2 · i18n.ts 里没有"取回键名即判为取不到"的判据（`out !== key`）—— '
          + '宿主 `translate()` 查不到时**返回键名本身**（dsh-client-locale/lib/client.js:1425 的 `?? key`），'
          + '少了这条就会把 `presetStandardName` 当名字显示给用户（任务书 §2-A.2 红线）')
      } else ok('J-2b ✓ 有"返回键名 ⇒ 判为没取到"的兜底判据（`out !== key`）')
      // ③ 逐级兜底：宿主 ns → 本插件 ns → 自备词条
      if (!/HOST_PRESET_NS/.test(i18nCode) || !/PRESET_FALLBACK/.test(i18nCode)) {
        bad('J-2 · i18n.ts 缺少逐级兜底（宿主 ns `settings.agentPreset` + 自备词条表）—— '
          + '宿主插件缺席时预设名会变成裸 id 或键名')
      } else ok('J-2c ✓ 逐级兜底在位（宿主 ns → 本插件 ns → 自备词条 → 裸 id）')
      // ④ 四条自备词条**逐字同宿主**（宿主 :309/:311/:313/:315）。
      //    判据取**原始态**（剥离态里字符串已成空格 ⇒ 什么都抽不到，是本脚本 §3 的实测教训）。
      const WANT = { presetStandardName: '标准模式', presetPtcName: 'PTC 模式', presetMinimalName: '极简模式', presetCordisName: '创造模式' }
      const missing = Object.entries(WANT).filter(([k, v]) => !new RegExp(`${k}:\\s*\\{\\s*zh:\\s*'${v}'`).test(i18nRaw))
      if (missing.length > 0) {
        bad(`J-2 · 自备词条与宿主不逐字一致：${missing.map(([k, v]) => `${k} 期望 '${v}'`).join('；')}`
          + '（出处：dsh-client-ui-agent-preset/lib/client.js:309/311/313/315）')
      } else ok('J-2d ✓ 四条自备词条与宿主逐字一致（标准模式 / PTC 模式 / 极简模式 / 创造模式）')
    }
  }

  // ── J-3 语言服务取用零裸属性访问 ─────────────────────────────────────────
  {
    // ⚠ 判据必须**收得够宽**（本轮负向对拍抓出来的真缺口）：
    //   第一版只写 `\bctx\s*\.\s*locale\b`，于是把
    //   `const locale = localeCtx.locale`（用 inject 回调参数的裸属性访问）
    //   **漏了过去** —— 而这恰恰是"以为走了免 inject、其实还是属性访问"的真实形态
    //   （与 E-100 的原始缺陷同型：`ctx.get('remote')` 之后 `remote.agentPresets`）。
    //   ⇒ 判据改成"**任何接收者**上的 `.locale` 成员访问"（`X.locale`），
    //     因为语言服务在本仓只允许经 `get('locale')` 取；注释已在剥离态抹掉，
    //     故文档里刻意写的反例（`ctx.locale.register`）不会造成假失败。
    let hits = 0
    for (const [f, code] of codeOf) {
      for (const h of hitsWithLines(code, /\b[A-Za-z_$][\w$]*\s*\.\s*locale\b/g)) {
        bad(`J-3 · ${f}:${h.line} 出现语言服务的**裸属性访问**（${h.text}）—— `
          + '会撞 cordis 门禁（E-100：免 inject 的只有"把服务读出来"这一步）；'
          + '应改用 `cb.get(\'locale\')` 读出来之后再调它的方法')
        hits++
      }
    }
    if (hits === 0) ok('J-3a ✓ client 代码零语言服务裸属性访问（`X.locale` 与 `ctx.locale` 都零命中）')
    //   正向：确实经 ctx.inject(['locale']) + get('locale') 取用
    //   ⚠ 这两条必须在**原始态**取 —— 剥离态把 `'locale'` 里的引号内容换成空格了
    //     （本脚本 §3 的实测教训：用剥离态抽字面量 ⇒ 什么都抽不到而**不报错**）。
    if (!/inject\s*\(\s*\[\s*['"]locale['"]\s*\]/.test(i18nRaw)) {
      bad('J-3 · i18n.ts 里没有 `ctx.inject([\'locale\'], …)` —— 反应式绑定缺失'
        + '（语言服务晚就绪时会静默拿不到，E-01）')
    } else ok('J-3b ✓ 经 `ctx.inject([\'locale\'], …)` 反应式订阅（E-01）')
    if (!/get\(\s*['"]locale['"]\s*\)/.test(i18nRaw)) {
      bad('J-3 · i18n.ts 里没有 `get(\'locale\')` —— 取用没走免 inject 读法（E-100）')
    } else ok('J-3c ✓ 经 `get(\'locale\')` 免 inject 现读（E-100）')
  }

  // ── J-4 locale 不得进模块级 inject（加载门禁）────────────────────────────
  {
    if (declaredModule !== null && declaredModule.includes('locale')) {
      bad('J-4 · index.ts 的模块级 `export const inject` 含 `locale` —— 那是**加载门禁**：'
        + 'dsh-client-locale 缺席时**整个 client 插件不激活** ⇒ 设置分区整体消失（回归，E-02/E-41）')
    } else ok(`J-4 ✓ 模块级 inject = [${(declaredModule ?? []).join(', ')}] —— 不含 \`locale\`（分区不会整体消失）`)
  }

  // ── J-5 两份词典键集完全一致（宿主 register 的双语平衡）──────────────────
  {
    // ⚠ 取键名必须回**原始态**（剥离态里引号内容已成空格 ⇒ 抽出空集而静默失真）。
    const keysOf = (name) => {
      const at = i18nRaw.length
      void at
      const m = new RegExp(`const\\s+${name}\\s*:\\s*Record<string,\\s*string>\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`).exec(panelRawJ)
      if (m === null) return null
      return [...m[1].matchAll(/(?:^|\n)\s*(?:'([^']+)'|([A-Za-z_$][\w$]*))\s*:/g)].map((x) => x[1] ?? x[2])
    }
    const zhKeys = keysOf('PANEL_ZH')
    const enKeys = keysOf('PANEL_EN')
    if (zhKeys === null || enKeys === null) {
      bad('J-5 · 面板里找不到 `PANEL_ZH` / `PANEL_EN` 两份词典字面量 —— 语言跟随无从判定（不按通过处理）')
    } else {
      const zhSet = new Set(zhKeys), enSet = new Set(enKeys)
      const onlyZh = [...zhSet].filter((k) => !enSet.has(k))
      const onlyEn = [...enSet].filter((k) => !zhSet.has(k))
      if (onlyZh.length > 0 || onlyEn.length > 0) {
        bad(`J-5 · 两份词典键集不一致（zh 独有：${onlyZh.join(', ') || '无'}；en 独有：${onlyEn.join(', ') || '无'}）`
          + ' —— 键集不一致会让某语言下**静默显示键名**（宿主 register 做双语平衡校验）')
      } else if (zhSet.size === 0) {
        bad('J-5 · 两份词典都解析到 0 个键（解析口径可能已漂 ⇒ 不按通过处理）')
      } else ok(`J-5 ✓ 两份词典键集一致（各 ${zhSet.size} 键）`)
      // 正向：面板**必须**经 t() 取词（不是把字典放着不用）
      if (!/\bt\(\s*'/.test(panelCodeJ)) {
        bad('J-5 · 面板里找不到 `t(\'…\')` 取词调用 —— 词典存在却没接上取词入口')
      } else ok('J-5 ✓ 面板经 `t(…)` 取词（词典真的被消费）')

      // ── J-6（第 11 轮新增）：词典的**用户可见字符串**里零 markdown 标记 ──────
      //   ⚠ 为什么单独立一条（用户截图实证 · 2026-10-10）：
      //     词典值会被**当纯文本**渲染（`t()` 返回字符串，React 按文本节点插入），
      //     所以 `它**不会被采用**` 会**字面显示两个星号** —— 用户看到的就是那串星号，
      //     并直接问"你搞得这是什么东西"。
      //   ⚠ 判据只扫**字符串字面量内部**（本仓注释里用 markdown 是书写习惯、也是允许的）；
      //     并跳过"键"那种形态（`'a.b.c'` / `'abc'` 无空格）。
      {
        const offenders = []
        // ⚠ 分别取两份词典的**块**（各自 matchAll 字面量）
        for (const dictName of ['PANEL_EN', 'PANEL_ZH']) {
          const m = new RegExp(`const\\s+${dictName}\\s*:\\s*Record<string,\\s*string>\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`).exec(panelRawJ)
          if (m === null) continue
          for (const lit of m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)) {
            const v = lit[1]
            if (/^[A-Za-z][\w.]*$/.test(v)) continue // 跳过"键"形态
            if (v.includes('**') || v.includes('`') || v.includes('__')) {
              offenders.push(`${dictName}: ${JSON.stringify(v.slice(0, 50))}`)
            }
          }
        }
        if (offenders.length > 0) {
          bad(`J-6 · 词典的用户可见字符串含 **markdown 标记**（会被字面渲染成字符）：${offenders.join(' ; ')}`)
        } else ok('J-6 ✓ 词典用户可见字符串零 markdown 标记（`**` / 反引号 / `__`）')

        // ── J-7（2026-11-06）：**Hob 的角色定位必须是“项目总代理”** ──────────
        //   只改 README / 术语而不改设置页，用户在选择器旁看到的仍是旧定位；
        //   `PANEL_EN` 与 `PANEL_ZH` 各钉一次，避免只改其中一种语言。
        const enBlock = new RegExp(`const\\s+PANEL_EN\\s*:\\s*Record<string,\\s*string>\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`).exec(panelRawJ)?.[1] ?? ''
        const zhBlock = new RegExp(`const\\s+PANEL_ZH\\s*:\\s*Record<string,\\s*string>\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`).exec(panelRawJ)?.[1] ?? ''
        const rolePins = [
          ['PANEL_EN 标题 = project agent', enBlock, "sectionTitle: 'Hob project agent'"],
          ['PANEL_EN 说明 = project agent preset', enBlock, 'Hob is the project agent preset'],
          ['PANEL_ZH 标题 = 项目总代理', zhBlock, "sectionTitle: 'Hob 项目总代理'"],
          ['PANEL_ZH 说明 = 项目总代理预设', zhBlock, '「Hob」是项目总代理预设'],
        ]
        const roleMiss = rolePins.filter(([, block, s]) => !block.includes(s))
        const roleStale = [
          ['PANEL_EN 旧标题 project owner', enBlock, 'Hob project owner'],
          ['PANEL_EN 旧说明 project owner preset', enBlock, 'project owner preset'],
          ['PANEL_ZH 旧标题 项目总负责人', zhBlock, 'Hob 项目总负责人'],
          ['PANEL_ZH 旧说明 项目总负责人预设', zhBlock, '项目总负责人预设'],
        ].filter(([, block, s]) => block.includes(s))
        if (roleMiss.length > 0) {
          bad(`J-7 · 设置页角色定位未跟上“项目总代理”（${roleMiss.map(([l]) => l).join(' / ')}）`)
        } else if (roleStale.length > 0) {
          bad(`J-7 · 设置页仍残留旧“项目总负责人”定位（${roleStale.map(([l]) => l).join(' / ')}）`)
        } else ok('J-7 ✓ 设置页中英文两套文案均为“项目总代理”，旧定位零残留')
      }
    }
  }
}

// ══════════════════════════════════════════════════════════════════════════
// §11e 断言 J 的自证 —— 检测器必须**能各自证伪**（不许恒真）
// ══════════════════════════════════════════════════════════════════════════
{
  const selfFailJ = []
  // J-1：`<select` 必须命中；注释里的那句反例必须不命中
  if (hitsWithLines(stripCommentsAndStrings('<select value={x} />\n'), /<\s*select\b/g).length !== 1) {
    selfFailJ.push('J-1 检测器匹配不到 `<select`（⇒ 原生控件放回会假通过）')
  }
  if (hitsWithLines(stripCommentsAndStrings('// 原生 `<select>` 已全部删除\n'), /<\s*select\b/g).length !== 0) {
    selfFailJ.push('J-1 检测器对**注释里**的反例误报（会造出假失败）')
  }
  // J-3：语言服务的**任何**裸属性访问都必须命中（含 inject 回调参数那一形态）
  if (hitsWithLines(stripCommentsAndStrings('const x = ctx.locale.bind(ns)\n'), /\b[A-Za-z_$][\w$]*\s*\.\s*locale\b/g).length !== 1) {
    selfFailJ.push('J-3 检测器匹配不到 `ctx.locale`（⇒ 属性访问会漏报）')
  }
  //   ⚠ 这条是**本轮负向对拍抓出来的真缺口**：第一版判据只认 `ctx.locale`，
  //     于是 `localeCtx.locale`（inject 回调参数的裸访问）**假通过**。
  if (hitsWithLines(stripCommentsAndStrings('const locale = localeCtx.locale\n'), /\b[A-Za-z_$][\w$]*\s*\.\s*locale\b/g).length !== 1) {
    selfFailJ.push('J-3 检测器匹配不到 `localeCtx.locale`（回调参数上的裸属性访问 ⇒ 会假通过）')
  }
  //   正确写法不得误报
  if (hitsWithLines(stripCommentsAndStrings("const locale = localeCtx.get('locale')\n"), /\b[A-Za-z_$][\w$]*\s*\.\s*locale\b/g).length !== 0) {
    selfFailJ.push('J-3 检测器对正确写法 `get(\'locale\')` 误报')
  }
  // J-2：键名判据与兜底的样例必须命中
  if (!/out\s*!==\s*key/.test('const out = bound(key)\nif (typeof out === "string" && out !== key) return out')) {
    selfFailJ.push('J-2 检测器匹配不到 `out !== key` 的键名判据样例')
  }
  // J-5：键名抽取器对两份键集样例必须都解析得出
  const sample = "const PANEL_ZH: Record<string, string> = {\n  a: '阿',\n  'b.c': '波',\n}\n"
  const got = [...(/const\s+PANEL_ZH\s*:\s*Record<string,\s*string>\s*=\s*\{([\s\S]*?)\n\}/.exec(sample)?.[1] ?? '').matchAll(/(?:^|\n)\s*(?:'([^']+)'|([A-Za-z_$][\w$]*))\s*:/g)].map((x) => x[1] ?? x[2])
  if (got.length !== 2 || got[0] !== 'a' || got[1] !== 'b.c') selfFailJ.push(`J-5 键名抽取器解析不到样例键（得到 ${JSON.stringify(got)}）`)
  if (selfFailJ.length > 0) {
    bad(`断言 J 的自证失败（**检测器本身不可信** ⇒ 不按通过处理）：${selfFailJ.join('；')}`)
  } else ok('自证 J ✓ 四个检测器双向对拍（select / ctx.locale / 键名判据 / 词典键抽取）')
}

// ══════════════════════════════════════════════════════════════════════════
// §11f 断言 K —— 下拉触发按钮**必须有控件外观**（第 9 轮新增）
// ══════════════════════════════════════════════════════════════════════════
/**
 * 防的是**第 9 轮那个用户报障**的形态：「下拉框看不到样式就是可以点，
 * 但是按钮没有凸显样式」—— 三个触控件看着就是"一行灰字 + 一个箭头"，
 * 无描边、无底色，看不出是能点的控件。
 *
 * ⚠ **根因不是"没抄准"，是"抄错了对象"**：第 8 轮逐条抄的是宿主
 *   `ui-model-selection` 的 `.trigger`，那份样式**本身就是无边框无底色的**
 *   （`background:0 0;border:none;padding:0 4px 0 8px`）—— 它在宿主里之所以能看，
 *   是因为**嵌在输入框内部**，那圈描边与底色由外层提供
 *   （`dsh-client-ui-primitives/lib/Input.module.css:1-14` 的 `.wrap`）。
 *   搬进设置页单独用 ⇒ 丢了外层 ⇒ 看着就是一段灰字。
 *   ⇒ 该抄的是宿主**设置页控件**的度量：
 *     `dsh-client-ui-primitives/lib/settings-form/fields.module.css`
 *       `.input` **`:107-117`**：描边 `border:0.5px solid var(--dsw-alias-border-l4)`、
 *         底色 `background:var(--dsw-alias-bg-layer-3)`、`border-radius`、内边距、高度。
 *
 * 判据两件（各自能独立失败）：
 *   · K-1 **必须有描边与底色**：`.dsh-hob-trigger` 规则体内**必须**出现
 *         `border:` 声明（且值里含 `solid` 或非 `none`）**与** `background:` 声明
 *         （且值不是 `0 0` / `none` / `transparent`）。
 *   · K-2 **不得再出现"无边框"写法**：该规则内不得有 `border:none` / `border:0` /
 *         `background:0 0` / `background:none` —— 那正是本轮的缺陷形态。
 *   ⚠ 判据只看**该选择器的规则体**（不扫全文件）：`panel-styles.ts` 里别的规则
 *     （如链接式按钮 `.dsh-hob-link-btn`）**本来就该**无边框，误伤会造出假失败。
 */
{
  const css = panelStylesSrc
  // 取 `.dsh-hob-trigger{…}` 的规则体 —— 该规则在模板串里被拼成**多条相邻片段**，
  // 故用"从选择器起到下一个选择器 `.dsh-hob-trigger[-:]` 之前"的窗口，
  // 再在所有片段里找声明（不去解析完整 CSS，够用且不脆）。
  const at = css.indexOf('.dsh-hob-trigger{')
  if (at < 0) {
    bad('K-1 · panel-styles.ts 里找不到 `.dsh-hob-trigger{` 规则 —— 触发按钮的样式落点不见了')
  } else {
    // 到下一个 `.dsh-hob-trigger` 选择器（含 :hover / :focus-visible / :disabled）或文件尾
    const rest = css.slice(at + 1)
    const nextAt = rest.indexOf('.dsh-hob-trigger')
    const body = nextAt < 0 ? rest : rest.slice(0, nextAt)
    // 该规则的"基本态"体：从 `.dsh-hob-trigger{` 到本片段拼接结束（下一个选择器前）
    //   ⚠ 模板串把基本态拆成了 6 个相邻片段，窗口里同时含这些片段。
    // ⚠ `border:0` 的判据**必须用 `(?![:digit:].)`**（本轮实测抓到的真缺口）：
    //   写成 `\b` 时 `border:0.5px solid …` 也会命中（`0` 后面是 `.`，`\b` 成立）
    //   ⇒ **正确写法被判成缺陷**、自证当场报误报。
    const isNoBorder = /border\s*:\s*(none|0)(?![\d.])/.test(body) || /background\s*:\s*(0\s+0|none|transparent)\b/.test(body)
    const hasBorder = /border\s*:\s*[^;]*(solid|border-l\d)/.test(body)
    const hasBg = /background\s*:\s*var\(--dsw-/.test(body)
    if (!hasBorder) {
      bad('K-1 · `.dsh-hob-trigger` 规则里没有**描边**声明 —— 上轮抄的 `.trigger` 是'
        + '"嵌在输入框里的无边框按钮"，单独放进设置页就没有边框了（用户报障的形态）。'
        + '应照宿主设置页控件 `settings-form/fields.module.css:107-117` 的 `.input` 加'
        + '`border:0.5px solid var(--dsw-alias-border-l4)`')
    } else ok('K-1 ✓ 触发按钮有描边声明（`border: … solid …`）')
    if (!hasBg) {
      bad('K-1 · `.dsh-hob-trigger` 规则里没有**底色**（`background:var(--dsw-…)`）—— '
        + '应照 `.input` 的 `background:var(--dsw-alias-bg-layer-3)`')
    } else ok('K-1 ✓ 触发按钮有底色（`background:var(--dsw-…)`）')
    if (isNoBorder) {
      bad('K-2 · `.dsh-hob-trigger` 规则里仍出现**无边框写法**（`border:none` / `border:0` / '
        + '`background:0 0` / `background:none`）—— 那正是"看着不像控件"的形态，'
        + '必须整体替换成带描边+底色的度量')
    } else ok('K-2 ✓ 触发按钮规则里零"无边框/无底色"写法')
    //   正向：三态齐（hover / focus-visible / disabled）—— 用户要求"三态齐"
    const states = [
      ['.dsh-hob-trigger:hover', 'hover'],
      ['.dsh-hob-trigger:focus-visible', 'focus-visible'],
      ['.dsh-hob-trigger:disabled', 'disabled'],
    ]
    const missingStates = states.filter(([sel]) => !css.includes(sel))
    if (missingStates.length > 0) {
      bad(`K-1 · 触发按钮缺状态样式：${missingStates.map(([, l]) => l).join(' / ')} —— 三态要齐`)
    } else ok('K-1 ✓ 触发按钮三态齐（hover / focus-visible / disabled）')
  }
}

// ══════════════════════════════════════════════════════════════════════════
// §11g 断言 K 的自证 —— 检测器必须**能各自证伪**（不许恒真）
// ══════════════════════════════════════════════════════════════════════════
{
  const selfFailK = []
  // 无边框样例必须被检出；带描边样例不得误报
  const badSample = '.dsh-hob-trigger{cursor:pointer;background:0 0;border:none;padding:0 4px 0 8px}'
  const goodSample = '.dsh-hob-trigger{height:34px;border:0.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-3)}'
  const noBorderRe = /border\s*:\s*(none|0)(?![\d.])/
  const bgNoneRe = /background\s*:\s*(0\s+0|none|transparent)\b/
  const borderRe = /border\s*:\s*[^;]*(solid|border-l\d)/
  const bgRe = /background\s*:\s*var\(--dsw-/
  if (!(noBorderRe.test(badSample) && bgNoneRe.test(badSample))) selfFailK.push('K-2 检测器认不出无边框样例')
  if (!(borderRe.test(badSample) === false)) selfFailK.push('K-1 检测器把 `border:none` 当成了描边（会假通过）')
  if (!bgRe.test(badSample)) { /* 期望为 false */ } else selfFailK.push('K-1 检测器把 `background:0 0` 当成了底色')
  if (!borderRe.test(goodSample)) selfFailK.push('K-1 检测器对带描边样例漏报')
  if (!bgRe.test(goodSample)) selfFailK.push('K-1 检测器对带底色样例漏报')
  if (noBorderRe.test(goodSample) || bgNoneRe.test(goodSample)) selfFailK.push('K-2 检测器对正确样例误报')
  if (selfFailK.length > 0) {
    bad(`断言 K 的自证失败（**检测器本身不可信** ⇒ 不按通过处理）：${selfFailK.join('；')}`)
  } else ok('自证 K ✓ 描边检测器与"无边框"检测器双向对拍（含 `border:none` 不得被当成描边）')
}

// ══════════════════════════════════════════════════════════════════════════
// §12 自检（**让"检查自己"也有牙**）：剥离器与检测器必须能各自证伪
// ══════════════════════════════════════════════════════════════════════════
{
  const selfFail = []
  // ① 剥离器：注释与字符串里的 `ctx.remote` **必须被剥掉**
  const s1 = stripCommentsAndStrings('// ctx.remote.x\nconst a = "ctx.remote.y"\n/* .agentPresets */\n')
  if (/ctx\.remote/.test(s1) || /agentPresets/.test(s1)) selfFail.push('剥离器没剥掉注释/字符串里的 ctx.remote')
  // ② 剥离器：真实**代码**访问**必须保留**
  const s2 = stripCommentsAndStrings('const r = ctx.remote\nconst z = remote.agentPresets\n')
  if (!/ctx\.remote/.test(s2) || !/\.agentPresets/.test(s2)) selfFail.push('剥离器把真实代码访问也剥掉了（会导致漏报）')
  // ③ 检测器 A-1：给的样例必须命中
  if (hitsWithLines(s2, CTX_REMOTE).length !== 1) selfFail.push('A-1 检测器对样例漏报')
  // ④ 检测器 A-2：`remote.agentPresets` 必须命中；而**纯字符串**不得命中
  if (hitsWithLines(s2, NS_PROP).length !== 1) selfFail.push('A-2 检测器对样例漏报/误报')
  const s3 = stripCommentsAndStrings("const NS = 'remote.agentPresets'\n")
  if (hitsWithLines(s3, NS_PROP).length !== 0) selfFail.push('A-2 对字符串常量误报（应当被剥离）')
  // ⑤ 模板串里**插值内的代码**不得被剥掉（否则漏报）
  const s4 = stripCommentsAndStrings('const t = `x ${ctx.get("a").agentPresets} y`\n')
  if (!/\.agentPresets/.test(s4)) selfFail.push('剥离器把模板串插值内的代码也剥掉了（会漏报）')
  // ⑥ `balancedBlock` 必须**只**取到本分支的块，不得越界吞掉后面的兄弟语句。
  //    ⚠ 这条是**本轮负向对拍抓出来的真缺口**：首版 F 断言用固定长度窗口，
  //      于是"命名空间缺席 ⇒ 静默空清单"的注入**假通过**（证据来自窗口里别的语句）。
  const s5 = 'if (a === undefined) { update({ status: 1 }) } else { update({ status: 2 }) }'
  const blk = balancedBlock(s5, 0)
  if (blk === null || /status: 2/.test(blk)) selfFail.push('balancedBlock 越界（把 else 分支也吞进来了）⇒ F 断言会假通过')
  if (blk !== null && !/status: 1/.test(blk)) selfFail.push('balancedBlock 取错了块')
  // ⑦ 花括号不平衡时必须返回 null（**不得**降级成"取一段窗口"）
  if (balancedBlock('if (a) { update({', 0) !== null) selfFail.push('balancedBlock 对不平衡花括号返回了非 null（会静默取一段窗口 ⇒ 假通过）')
  // ⑧ E 的检测器必须认得**可选链**调用 `off?.()`（本轮负向对拍抓出的第二个真缺口：
  //    首版判据 `\??\(` 匹配不到 `?.()` ⇒ 注入 `off?.()` 仍 PASS）
  for (const bad_ of ['off?.()', 'off()', 'disposer?.()']) {
    FIBER_CALLED.lastIndex = 0
    if (!FIBER_CALLED.test(bad_)) selfFail.push(`E 检测器匹配不到 ${JSON.stringify(bad_)}（⇒ 注入该写法会假通过）`)
  }
  for (const good_ of ['off?.dispose()', 'void off.dispose()']) {
    FIBER_CALLED.lastIndex = 0
    if (FIBER_CALLED.test(good_)) selfFail.push(`E 检测器对正确写法 ${JSON.stringify(good_)} 误报`)
  }

  if (selfFail.length > 0) {
    bad(`自检失败（**检查本身不可信** ⇒ 不按通过处理）：${selfFail.join('；')}`)
  } else {
    ok('自检 ✓ 剥离器（注释/字符串/模板串字面量）+ 检测器（A-1/A-2）双向对拍均通过')
  }
}

// ══════════════════════════════════════════════════════════════════════════
// J-21 · O-21（REVIEW D-14 裁定 B）：**契约措辞必须与面板现状一致**
// ══════════════════════════════════════════════════════════════════════════
/**
 * ── 它守什么 ────────────────────────────────────────────────────────
 *   `i18n.ts` 的 `t()` 契约原写「**所有**面向用户的文案都经它」—— 那是**假的**：
 *   `project-panel.tsx` 一处都没调（实测 `t(` = 0）。
 *   ⚠ 害处不是「少翻译了」，是**让每一次「i18n 已覆盖」的复核都被这一条推翻**：
 *     读契约的人会以为面板已接入，于是不会去查它。
 *
 * ── 裁定 B（主控拍板 · `§7.4 D-14`）────────────────────────────────
 *   > **B 先落地、A 另开单**：当前的问题不是「没翻译」而是「文档说全都走 t()、
 *   > 实际最大一屏零接入」—— 先把契约说准。
 *
 * ── 判据（**两个方向**，⛔ 只测一边会退化成「恒绿」）───────────────
 *   ① 契约里**必须**有「仅中文 / 未接入」这句如实声明；
 *   ② 契约里**必须不**再出现「所有面向用户的文案都经它」这种假承诺；
 *   ③ ⚠ 事实核对：`project-panel.tsx` 的 `t(` 计数**必须**与契约声明一致 ——
 *      现在契约说「零接入」⇒ 实测必须真的是 0；
 *      哪天有人开始迁移，本条**会红**，提醒同步改措辞（⛔ 不许只改代码不改契约）。
 */
{
  const { readFileSync: rf } = await import('node:fs')
  const { join: pj } = await import('node:path')
  const i18nSrc = rf(pj(root, 'src', 'client', 'i18n.ts'), 'utf8')
  const panelSrc = rf(pj(root, 'src', 'client', 'project-panel.tsx'), 'utf8')
  const p = []
  /**
   * ① 如实声明在位。
   * ⚠ 两个合法状态都算：**未开始**（「仅中文（未接入）」）或**已开始**（「部分接入」）。
   *   ⛔ 不许只认一种 —— 那会在迁移进行中恒红，逼人把判据删掉。
   */
  /**
   * ⚠ 三个合法状态：**未开始** / **进行中** / **已完成**（2026-11-11 A 方案收尾后新增第三个）。
   *   ⛔ 只认前两个会在「已完成」时恒红 —— 那会逼人把判据删掉。
   */
  if (!/仅中文（未接入）|部分接入|A 方案已完成/.test(i18nSrc)) {
    p.push('契约里既没有「仅中文（未接入）」也没有「部分接入」⇒ 读的人不知道面板到底接没接 i18n')
  }
  /** ② 假承诺必须消失 */
  if (/所有面向用户的文案都经它/.test(i18nSrc)) {
    p.push('契约里仍有「所有面向用户的文案都经它」这个假承诺（O-21 复发）')
  }
  /**
   * ③ 事实核对：契约声明必须与**真实调用**一致。
   *
   * ⚠⚠ **必须先剥注释再数**（2026-11-11 实测踩过）：裸数 `\bt\(` 会把
   *   文件头注释里的 `t()` / `t( 计数 = 0` 也算进去 ——
   *   实测：渲染代码里只有 **1 处**，裸数却得 **5**。
   *   ⚠ 这与 §73.4（D-150 扫到自己注释）、§70.2（扫到自己输出行）是**同一类**。
   */
  const panelCode = panelSrc
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
  const tCalls = (panelCode.match(/\bt\(/g) ?? []).length
  /**
   * ⚠ 契约声明的是「**仅中文（未接入）**」= 全量未迁。
   *   现在开始迁了 ⇒ 契约必须改成「**部分接入**」并把已迁范围说清。
   *   判据：契约里必须出现 `部分接入` 这个词，且给出 `t()` 的真实处数。
   */
  if (tCalls !== 0) {
    if (!/部分接入|A 方案已完成/.test(i18nSrc)) {
      p.push(`\`project-panel.tsx\` 已有 ${tCalls} 处 \`t()\` 调用，但契约仍写「仅中文（未接入）」`
        + ' ⇒ 请同步改契约措辞为「部分接入」并写明范围（⛔ 不许只改代码不改契约）')
    } else if (!/t\(\)`? 调用处数 = \d+|t\(\)`? 处/.test(i18nSrc)) {
      p.push('契约里没有写出 `t()` 的实测处数 ⇒ 读的人无法核对进度')
    }
  }
  /**
   * ⚠⚠ **④ 每个被引用的词条键都必须在词典里**（2026-11-11 · A 方案第 6 轮实测踩到）。
   *
   *   病：我把 11 处渲染改成 `stageText('stages.xxx')`，但**词典里没加对应键**
   *   ⇒ `t()` 取不到 ⇒ 退回键名 ⇒ **界面上直接显示 `stages.residualUnknown`**。
   *   而当时**没有任何断言会红** —— 是 S-46（残余风险那句）偶然咬住的。
   *
   *   ⚠ 这是本仓明令禁止的形态（J-2「任何取词入口都不许把键名当文案」）。
   *   ⇒ 判据：**源码里出现的每个 `stageText('k')` / `t('k')`，`k` 必须在 ZH 与 EN 两份词典里都存在**。
   *   ⚠ 双向：只有 ZH 没有 EN ⇒ 英文界面漏；只有 EN 没有 ZH ⇒ 中文界面漏。
   */
  {
    /** ⚠ 同 `iEn`：**用声明定位**，⛔ 不用 `indexOf('STAGES_DICT_ZH')`。 */
    const iZh = panelCode.indexOf('const STAGES_DICT_ZH')
    const zhBlock = panelCode.slice(iZh, panelCode.indexOf('const STAGES_DICT_EN', iZh > 0 ? iZh : 0))
    /**
     * ⚠⚠ **必须找 `addDictionaryLayer(` 的调用，⛔ 不是第一次出现这个名字**（实测踩过）：
     *   它第一次出现在**注释**里（`见 addDictionaryLayer 的说明`），早于词典 ⇒ 切片长度 0。
     *   那会让 `keysEn` 恒空 ⇒ 判据报「全部键英文缺失」的**假红**（33 条）。
     */
    /**
     * ⚠⚠ **必须用「声明」定位，⛔ 不能用 `indexOf('STAGES_DICT_EN')`**（2026-11-11 实测踩过）：
     *   那个名字**先出现在注释里**（`@link STAGES_DICT_EN` 之类），
     *   `indexOf` 取到注释位置 ⇒ `enBlock` **从注释中间开始** ⇒
     *   词典条目被截掉一部分 ⇒ `keysEn` 少几条 ⇒ **本该红的漏报成绿**。
     *   ⚠ 实测后果：`gate1` / `gate2` / `gate6` 只有 ZH 没有 EN，而 J-21 **报「全部存在」**。
     *   ⚠ 这与 §70.2/§73.4/§82.3/§87.4/§98.2/§108.1 同一类的**第 7 次**，
     *     但这次是「**定位基准取错**」而不是「匹配模式过窄」。
     */
    const iEn = panelCode.indexOf('const STAGES_DICT_EN')
    const iAdd = panelCode.indexOf('addDictionaryLayer(', iEn > 0 ? iEn : 0)
    const enBlock = panelCode.slice(iEn, iAdd > iEn ? iAdd : panelCode.length)
    const keysZh = new Set([...zhBlock.matchAll(/'(stages\.[A-Za-z.0-9]+)':/g)].map((m) => m[1]))
    const keysEn = new Set([...enBlock.matchAll(/'(stages\.[A-Za-z.0-9]+)':/g)].map((m) => m[1]))
    /** 源码里真正被引用的键（⚠ 只在 ZH/EN 两个块**之外**找，否则会把定义当成引用）。 */
    const codeOutsideDict = panelCode.slice(0, panelCode.indexOf('STAGES_DICT_ZH'))
      + panelCode.slice(panelCode.indexOf('addDictionaryLayer'))
    /**
     * ⚠⚠ **必须同时认 `stageFmt`**（2026-11-11 实测踩过）：
     *   改前只匹配 `stageText('…')` ⇒ 凡经 `stageFmt('…', {...})` 用的词条
     *   **全部被误判成「未引用」** —— 实测报了 32 个，而真实只有 **0** 个。
     *   ⚠ 这与 §70.2 / §73.4 / §82.3 / §87.4 / §98.2 是**同一类**的第 6 次：
     *     **判据的匹配模式没有跟上实现的新形态**。
     *   ⇒ 现在用一条正则同时接受两种调用形态。
     */
    const used = new Set(
      [...codeOutsideDict.matchAll(/stage(?:Text|Fmt)\('(stages\.[A-Za-z.0-9]+)'/g)].map((m) => m[1]),
    )
    const missingZh = [...used].filter((k) => !keysZh.has(k))
    const missingEn = [...used].filter((k) => !keysEn.has(k))
    /** ⚠ 反向：词典里有但没人用的键 = T-候选死词条（只报不拦，避免误伤刚加待用的）。 */
    const unused = [...keysZh].filter((k) => !used.has(k))
    if (missingZh.length > 0) {
      p.push(`这些键**被引用但 ZH 词典里没有** ⇒ 中文界面会直接显示键名：${missingZh.join(' · ')}`)
    }
    if (missingEn.length > 0) {
      p.push(`这些键**被引用但 EN 词典里没有** ⇒ 英文界面会直接显示键名：${missingEn.join(' · ')}`)
    }
    if (unused.length > 0) {
      /**
       * ⚠⚠ **本轮改成全量点名**（2026-11-11 · §107 的教训）：
       *   改前只列前 5 个 + 省略号 ⇒ 第 6 个之后的**没人知道是哪个** ⇒
       *   「加了词条忘了迁代码」这种状态**实际不可操作**。
       *   ⚠ 实测：§106 我留了 8 个未引用，其中 3 个（currentStage / riskAndClosure / acceptorNote）
       *     **藏在省略号后面**，下一轮我自己都找不到。
       *   ⇒ 现在**逐个点名**（数量通常很少，不会刷屏）。
       */
      note.push(`J-21 附注：${unused.length} 个词条键**已定义但未被引用**：${unused.join(' · ')}`
        + '（⚠ 这不是错误 —— 可能是「刚加待用」；但**必须能看见是哪些**，否则清不掉）')
    }
    /**
     * ⚠⚠ **占位符必须两边一致**（2026-11-11 新增 · §110 的教训）。
     *
     *   查「键存在」只保证**有那条词条**，⛔ 不保证**它的占位符对得上**。
     *   实测漏掉的形态：ZH 写 `{req}`、EN 写成 `{id}` ⇒ `stageFmt` 填不上 ⇒
     *   **英文界面直接把 `{id}` 显示给用户**，而所有检查都是绿的。
     *
     *   ⇒ 判据：同一个键在两份词典里的 `{xxx}` 集合**必须完全相同**（顺序不论）。
     */
    const phOf = (t) => [...t.matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort().join(',')
    /** 从块里建 `键 → 值` 映射（⚠ 值必须**去掉引号**再比）。 */
    const entryMap = (blk) => {
      const m = new Map()
      for (const x of blk.matchAll(/'(stages\.[A-Za-z.0-9]+)':\s*'([^']*)'/g)) m.set(x[1], x[2])
      return m
    }
    const zhEntries = entryMap(zhBlock)
    const enEntries = entryMap(enBlock)
    const phMismatch = []
    for (const [k, v] of zhEntries) {
      const e = enEntries.get(k)
      if (typeof e !== 'string') continue   // 缺失已由 missingEn 报过
      if (phOf(v) !== phOf(e)) phMismatch.push(`${k}: ZH(${phOf(v) || '无'}) ≠ EN(${phOf(e) || '无'})`)
    }
    /**
     * ⚠⚠ **两份词典的键集必须相等**（2026-11-11 新增 · §111 的教训）。
     *
     *   前两条只查「**被引用**的键在两边都有」，⛔ 漏掉两种形态：
     *     · ZH 有、EN 没有、**但没人引用** ⇒ 死词条（不致命，但会误导）
     *     · **EN 有、ZH 没有** ⇒ 中文界面取不到（退回键名）
     *   ⚠ 实测：`stages.gate5` 只在 EN 里（ZH 用的是 `gate5WaitAccept`），
     *     而 J-21 **报全过** —— 那是我误加的冗余键，靠人工比对才发现。
     *
     *   ⇒ 判据：**两侧键集逐键相等**。
     */
    const onlyZh = [...keysZh].filter((k) => !keysEn.has(k))
    const onlyEn = [...keysEn].filter((k) => !keysZh.has(k))
    if (onlyZh.length > 0) {
      p.push(`这些键**只在 ZH 词典里**（EN 会退回键名或中文）：${onlyZh.join(' · ')}`)
    }
    if (onlyEn.length > 0) {
      p.push(`这些键**只在 EN 词典里**（ZH 会退回键名）：${onlyEn.join(' · ')}`)
    }
    if (phMismatch.length > 0) {
      p.push('这些键的**占位符两份不一致** ⇒ `stageFmt` 会填不上，界面漏出 `{xxx}`：'
        + phMismatch.join(' · '))
    }
    if (missingZh.length === 0 && missingEn.length === 0) {
      note.push(`J-21 ✓ 词条完整性：源码引用的 **${used.size}** 个 \`stages.*\` 键在 **ZH 与 EN 两份**词典里都存在`)
    }
  }

  if (p.length === 0) {
    note.push('J-21 ✓ i18n 契约与面板现状**一致**：契约声明了接入状态，'
      + `且实测 \`t()\` = ${tCalls} 处（O-21：⛔ 不许写「所有文案都经 t()」的假承诺；`
      + '⚠ 迁移进度看**词条键数**，不看 t() 出现次数')
  } else for (const x of p) fail.push(`J-21 · ${x}`)
}
// ══════════════════════════════════════════════════════════════════════════
// 输出
// ══════════════════════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════════════════════
// L. 路由单源（FIX-E2）：8 条常量集中在 src/shared/routes.ts，client/server 双向等值
// ══════════════════════════════════════════════════════════════════════════
/**
 * 8 条路由的「共享常量名 ↔ 服务端模块 ↔ 服务端常量名」映射。
 * ⚠ 这张表是**判据的对照表**，不是第二份路由值：值只在 `src/shared/routes.ts` 写一次。
 */
const ROUTE_SERVER_MODULES = [
  ['SESSION_CREATE_PATH', 'src/modules/session-create-channel.ts', 'CREATE_CHANNEL_PATH'],
  ['SESSION_POLICY_PATH', 'src/modules/session-policy-route.ts', 'POLICY_ROUTE_PATH'],
  ['STAGES_PATH', 'src/modules/stages-route.ts', 'STAGES_ROUTE_PATH'],
  ['TASKS_PROGRESS_PATH', 'src/modules/tasks-progress-route.ts', 'TASKS_PROGRESS_ROUTE_PATH'],
  ['REQUIREMENT_CHAINS_PATH', 'src/modules/requirement-chains-route.ts', 'REQUIREMENT_CHAINS_ROUTE_PATH'],
  ['LEDGERS_PATH', 'src/modules/ledgers-route.ts', 'LEDGERS_ROUTE_PATH'],
  ['LEDGER_RESOURCE_PATH', 'src/modules/ledger-resource-route.ts', 'LEDGER_RESOURCE_ROUTE_PATH'],
  ['WORK_PLANS_PATH', 'src/modules/work-plans-route.ts', 'WORK_PLANS_ROUTE_PATH'],
]

/** 只剥注释（⚠ 保留字符串：路由值就在字符串里）。 */
function stripCommentsOnly(src) {
  return String(src)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n')
}

/** 抽 `export const NAME = '/api/dsh-hob/...'` 声明。 */
export function routeDeclsOf(src) {
  const out = new Map()
  for (const m of String(src).matchAll(/export const ([A-Z][A-Z0-9_]*) = '([^']+)'/g)) out.set(m[1], m[2])
  return out
}

/**
 * **L 的判定核心**（纯函数；负向对拍直接喂坏夹具，⛔ 不另写一套口径）。
 *
 * ① `src/shared/routes.ts` 必须恰好 8 条、值唯一且都是 `/api/dsh-hob/`；
 * ② `src/client/routes.ts` 零 `/api/dsh-hob/` 字面量，且 8 个名字全部 re-export；
 * ③ 8 个服务端模块都从 shared 引入、声明 `SERVER = SHARED`、且自身零字面量；
 * ④ 双向集合：shared 名集 == 服务端映射名集（多/少都红）。
 *
 * @param {{sharedSrc:string, clientSrc:string, servers:{file:string, src:string, sharedName:string, serverName:string}[]}} input
 * @returns {string[]}
 */
export function routeSingleSourceProblems(input) {
  const problems = []
  const shared = routeDeclsOf(input.sharedSrc)
  const expected = new Set(ROUTE_SERVER_MODULES.map(([name]) => name))
  if (shared.size !== expected.size) {
    problems.push(`src/shared/routes.ts 抽到 ${shared.size} 条路由常量（应恰好 ${expected.size} 条）`)
  }
  for (const name of expected) {
    if (!shared.has(name)) problems.push(`src/shared/routes.ts 缺常量 ${name}`)
  }
  const values = [...shared.values()]
  if (new Set(values).size !== values.length) problems.push('src/shared/routes.ts 出现重复路径值')
  for (const [name, value] of shared) {
    if (!value.startsWith('/api/dsh-hob/')) problems.push(`src/shared/routes.ts 的 ${name} 不是 /api/dsh-hob/ 路径：${JSON.stringify(value)}`)
  }
  /** ② client 只能 re-export，⛔ 不许再写字面量。 */
  const clientCode = stripCommentsOnly(input.clientSrc)
  if (/export const [A-Z][A-Z0-9_]* = '\/api\/dsh-hob\//.test(clientCode)) problems.push('src/client/routes.ts 仍有 `/api/dsh-hob/` 路由声明（应改为从 shared/routes.ts re-export）')
  if (!clientCode.includes("from '../shared/routes.ts'")) problems.push('src/client/routes.ts 没有从 shared/routes.ts re-export')
  for (const name of expected) {
    if (!new RegExp('\\b' + name + '\\b').test(clientCode)) problems.push(`src/client/routes.ts 没有导出 ${name}`)
  }
  /** ③ server 8 个模块都必须引用同一个 shared 常量。 */
  const serverSharedNames = new Set()
  for (const s of input.servers) {
    const code = stripCommentsOnly(s.src)
    serverSharedNames.add(s.sharedName)
    if (!code.includes("from '../shared/routes.ts'")) problems.push(`${s.file} 没有从 shared/routes.ts 取路由常量（仍有第二份定义）`)
    if (/export const [A-Z][A-Z0-9_]* = '\/api\/dsh-hob\//.test(code)) problems.push(`${s.file} 仍有 /api/dsh-hob/ 路由声明（应改用 shared 常量）`)
    const decl = new RegExp('export const ' + s.serverName + ' = ' + s.sharedName + '\\b')
    if (!decl.test(code)) problems.push(`${s.file} 的 ${s.serverName} 不是从 ${s.sharedName} 派生`)
  }
  /** ④ 双向：shared 与 server 映射集合必须相等（少一条 = 有路由没人登记；多一条 = 幽灵映射）。 */
  const missingInServer = [...expected].filter((n) => !serverSharedNames.has(n))
  const extraInServer = [...serverSharedNames].filter((n) => !expected.has(n))
  if (missingInServer.length > 0) problems.push(`服务端映射缺：${missingInServer.join(' / ')}`)
  if (extraInServer.length > 0) problems.push(`服务端映射多：${extraInServer.join(' / ')}`)
  return problems
}
{
  const sharedSrc = readOr(join(root, 'src', 'shared', 'routes.ts'), '共享路由常量（src/shared/routes.ts）')
  const clientRoutesSrc = readOr(join(CLIENT_DIR, 'routes.ts'), '客户端路由入口（src/client/routes.ts）')
  const servers = ROUTE_SERVER_MODULES.map(([sharedName, rel, serverName]) => ({
    file: rel, sharedName, serverName, src: readOr(join(root, rel), rel),
  }))
  const problems = routeSingleSourceProblems({ sharedSrc, clientSrc: clientRoutesSrc, servers })
  if (problems.length === 0) {
    ok('L-1 ✓ **路由单源**：8 条路由常量只在 `src/shared/routes.ts` 定义；client 全部 re-export、server 8 模块全部引用 —— **client/server 双向集合相等**')
  } else for (const x of problems) bad('L · ' + x)
  /** 负向对拍：把服务端改成第二份字面量、把 client 塞回一条内联路径 ⇒ 必须红。 */
  const brokenServers = servers.map((s, i) => i === 2
    ? { ...s, src: s.src.replace(/export const STAGES_ROUTE_PATH = STAGES_PATH/, "export const STAGES_ROUTE_PATH = '/api/dsh-hob/stages-old'") }
    : s)
  const brokenClient = clientRoutesSrc + "\nexport const INLINE = '/api/dsh-hob/stages'\n"
  const neg1 = routeSingleSourceProblems({ sharedSrc, clientSrc: brokenClient, servers })
  const neg2 = routeSingleSourceProblems({ sharedSrc, clientSrc: clientRoutesSrc, servers: brokenServers })
  const bites = neg1.some((x) => x.includes('路由声明')) && neg2.some((x) => x.includes('路由声明') || x.includes('派生'))
  if (!bites) bad('N-L · 负向对拍**没咬住**：client 塞回内联路径 / server 改成第二份字面量，判据仍不红')
  else ok('N-L ✓ 负向对拍（client 塞回一条内联 `/api/dsh-hob/` / server 改成第二份字面量）⇒ 两条都必须红')
}

// ══════════════════════════════════════════════════════════════════════════
// 输出
// ══════════════════════════════════════════════════════════════════════════
console.log('client 半边「宿主服务取用」核对 · dsh-hob')
console.log(`扫描范围：src/client/**（${clientFiles.length} 个文件：${clientFiles.join(' · ')}）`)
console.log('断言：A 零裸属性访问 · B 免 inject 读法在位 · C 逐字名锚定 · D 模块级 inject 不含命名空间 ·')
console.log('      E Fiber 用 dispose · F 失败不静默 · G inflight 复位挂 promise · H configForms 正例 ·')
console.log('      I 渲染值来自外部存储且该存储订阅了 form 自身（写入后回落显） ·')
console.log('      J 零原生 select + 预设名本地化（键名有兜底）+ locale 零裸访问/不进 inject + 中英键集一致 ·')
console.log('      L 8 条路由常量集中 shared + client/server 双向等值')
console.log('')
for (const n of note) console.log('  ✓', n)
for (const k of skip) console.log('  ·', k)
console.log('')
/**
 * ⚠ **处级口径**（第 350 轮）：`查了 = 过了 + 跳过`。
 *   ⚠ 「查了」= **本族真的看过的处数**（`note` 的通过数 + `skip` 的跳过数）；
 *     `fail` 那几条**不计入**它 —— 它们不是"查过且过"，也**不是"没查"**，
 *     它们单独就是"查了且不过"，在判定行里。
 */
console.log(`  处级口径：查了 ${note.length + fail.length + skip.length} 处 · 过了 ${note.length} 处`
    + (fail.length > 0 ? ` · 没过 ${fail.length} 处` : '')
  + ` · **跳过 ${skip.length} 处**（⚠ 跳过**不计入通过**）`)
if (fail.length === 0) {
  console.log('判定：PASS —— 两个 Remote 命名空间只经免 inject 读法取用，且失败仍如实显示、可重试。')
  process.exit(0)
} else {
  console.log('判定：FAIL')
  for (const f of fail) console.log('  ✗', f)
  process.exit(1)
}
