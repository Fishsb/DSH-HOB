/**
 * 持久副作用队列（Effects/Outbox 的最小可用核心）。
 *
 * 目标：把“业务记录已落盘”和“外部动作已执行”分开，并让后者可重试、可恢复。
 * ⚠ 本文件只负责队列状态与执行；具体派发、投递、唤醒由调用方注册 handler。
 * ⚠ 生产落点仍在账本区 `runtime/`（不进 git）；本模块不自行选择账本根。
 */
import { quarantineCorrupt } from './corrupt-quarantine.ts'
import {
  closeSync,
  mkdirSync,
  openSync,
  existsSync, readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'

export type EffectKind = string

export interface EffectRow {
  kind: EffectKind
  key: string
  payload: unknown
  seq: number
  generation: number
  attempts: number
  dueAt: number
  lastError?: string
  /**
   * **已放弃重试的时刻**（T-10 · 2026-11-10）。
   *
   * ⚠ 有值 = 「这条不再重试了」；`dueAt` 同时被推到 `Infinity`。
   * ⚠ 它与 `delivered` 是**两件事**：放弃 ≠ 投递成功。
   * ⚠ 本字段**只增不改**：一旦放弃，重试循环不会再碰它（`dueAt` 永假）。
   *   要重新投递必须**人工**清掉本字段（或删行后重建）—— 这是有意的。
   *   ⚠ 2026-11-21（批4 · 用户拍板「框架自身卡点自解」）：人工清改为**受限自愈**
   *     `retryAbandoned(reason)` —— 「只增不改」的精神保留为行内审计字段 retryAudit。
   */
  abandonedAt?: number
  /** **重试审计**（批4 · 追加字段）：谁 / 何时 / 为什么把本行从 abandoned 拉回来。 */
  retryAudit?: { at: number; reason: string; by?: string }
}

export interface EffectState {
  version: 1
  nextSeq: number
  rows: EffectRow[]
}

/**
 * `enqueue` 的**可判读结果**（FIX-E1 · 2026-12-19）。
 *
 * ⚠ 改前 `enqueue(): void`：`persist()` 把错误交给 `onError` 后照常返回，而缺省
 *   `onError` 是 noop ⇒ 调用方拿不到任何信号，“入队成功”与“只在内存里”逐字相同。
 * ⚠ `ok: false` **不等于**这条没进内存：行仍在 `pending()` 里（会继续尝试执行），
 *   只是**没落盘** ⇒ 重启会丢。`pending` 就是暴露这个差距的读数。
 */
export type EffectEnqueueResult =
  | { ok: true }
  | { ok: false; error: unknown; pending: number }

export interface EffectHandler {
  run: (payload: unknown, key: string) => Promise<void>
  /** 初始与最大退避毫秒。 */
  retry: readonly [number, number]
  /**
   * **放弃重试的最大尝试次数**（T-10 · 2026-11-10）。
   *
   * ⚠ 缺省**不放弃**（保持既有语义：某些 handler 依赖「一直重试」）。
   * 但对**永久失败**（例如「目标会话已归档」）无限重试就是**永久空转** ——
   * 那种 handler 必须显式给出上限，到顶后落一档「已放弃，需人工」而不是无限重试。
   */
  maxAttempts?: number
  /** 同 kind 一次执行多少条。 */
  limit?: number
  /** 是否严格按 seq 顺序执行。 */
  ordered?: boolean
}

export interface EffectQueueOptions {
  now?: () => number
  onError?: (kind: string, error: unknown) => void
  /** 锁文件路径；仅测试需要，生产固定为 `<queue>.lock`。 */
  lockPath?: string
  /**
   * 是否持有本队列文件的**独占 writer 锁**。
   *
   * ⚠ 默认开启。同一个 Node 进程里应通过 {@link openEffectsQueue} 共享实例；
   * 独立构造第二个实例会因拿不到锁而拒绝启动，⛔ 不许两个 read-modify-write
   * 循环同时写同一文件（那会静默丢更新）。
   */
  exclusive?: boolean
  /**
   * 判断锁里记的 pid 是否**仍活着**。
   *
   * ⚠ 只用于处理"进程异常退出留下的陈旧锁"：返回 `false` 才允许原子接管；
   *   返回 `undefined`（宿主不支持 / 判不出）时**保持 fail-closed**。
   *   默认用 `process.kill(pid, 0)` 判活（Linux/WSL）；测试可注入。
   */
  isProcessAlive?: (pid: number) => boolean | undefined
}

const EMPTY: EffectState = { version: 1, nextSeq: 1, rows: [] }
const LIVE = new Map<string, EffectsQueue>()

interface LockRecord {
  pid?: unknown
  identity?: unknown
  at?: unknown
}

/** 本机判活；无权限发信号仍说明进程存在，异常则判不出。 */
export function procProcessAlive(pid: number): boolean | undefined {
  try {
    process.kill(pid, 0)
    return true
  } catch (e: any) {
    /** `EPERM` = 进程在，只是当前用户无权发信号。 */
    if (e?.code === 'EPERM') return true
    if (e?.code === 'ESRCH') return false
    return undefined
  }
}

/**
 * 读效果队列。⚠ 2026-11-25（P0）：**坏档不许读成空再被原子覆盖**（那会让 pending 永久消失）。
 *   坏 JSON / 结构不符 ⇒ 先隔离（原字节保留到 `<file>.corrupt-<ts>`）再以空队继续；
 *   隔离事实带回 `recovered`，由上层暴露。隔离失败 ⇒ 抛出（fail-closed，⛔ 不静默覆盖）。
 */
function load(path: string): { state: EffectState; recovered?: string } {
  if (!existsSync(path)) return { state: { ...EMPTY, rows: [] } }
  let reason = ''
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<EffectState>
    if (parsed.version !== 1 || !Array.isArray(parsed.rows) || typeof parsed.nextSeq !== 'number') {
      reason = '效果队列结构不符（version/rows/nextSeq 缺失或不合法）'
    } else {
      return { state: { version: 1, nextSeq: parsed.nextSeq, rows: parsed.rows as EffectRow[] } }
    }
  } catch (e) {
    reason = '效果队列不是合法 JSON：' + String((e as Error)?.message ?? e)
  }
  try {
    const q = quarantineCorrupt(path, reason)
    return { state: { ...EMPTY, rows: [] }, recovered: '已隔离坏档 → ' + q.path + '（' + reason + '）' }
  } catch (e) {
    throw new Error('effects-state-corrupt-and-quarantine-failed: ' + reason + ' / ' + String((e as Error)?.message ?? e))
  }
}

/**
 * 持久效果队列。
 *
 * ⚠ `enqueue` 同 `(kind,key)` 会原地更新 payload 并递增 generation；
 *   一次正在跑的旧 generation 成功时不得删除新 generation 的行。
 */
export class EffectsQueue {
  private state: EffectState
  private readonly handlers = new Map<string, EffectHandler>()
  private readonly tasks = new Map<string, Promise<void>>()
  private readonly path: string
  private readonly now: () => number
  private readonly onError: (kind: string, error: unknown) => void
  private readonly isProcessAlive: (pid: number) => boolean | undefined
  private readonly replaced = new Set<string>()
  /** ⚠ 构造时隔离过坏档 ⇒ 这里保留可读事实（供状态/诊断读数）。 */
  readonly recovered: string | undefined
  /** 缺省 `onError` 最近一次记录的错误（诊断读数；成功不清零）。 */
  private errorNote: string | undefined
  private started = false
  private stopped = false
  private readonly lockPath: string | undefined
  private readonly lockIdentity: string
  private lockHeld = false

  constructor(path: string, opts: EffectQueueOptions = {}) {
    this.path = path
    this.lockIdentity = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`
    this.lockPath = opts.exclusive === false ? undefined : (opts.lockPath ?? `${path}.lock`)
    this.isProcessAlive = opts.isProcessAlive ?? procProcessAlive
    if (this.lockPath !== undefined) this.acquireLock()
    const loaded = load(path)
    this.state = loaded.state
    this.recovered = loaded.recovered
    this.now = opts.now ?? (() => Date.now())
    /**
     * ── **FIX-E1：缺省 `onError` ⛔ 不再是 noop**（2026-12-19）────────────
     * 病：persist 失败只进 `onError`，而缺省是 `() => {}` ⇒ 调用方与日志都看不到；
     *   “入队成功”与“只在内存里、重启即丢”两种情形**逐字相同**。
     * 现在缺省至少做两件事：① 记进 {@link lastErrorNote}（实例读数）；
     * ② 打 stderr（宿主无 console 时 try/catch 兜底，不影响队列）；
     * ③ 错误文本带 `pending N` —— 明确多少条**尚未落盘 / 未完成**。
     */
    this.onError = opts.onError ?? ((kind, error) => {
      this.errorNote = `${kind} 失败：${String((error as Error)?.message ?? error)}（pending ${this.state.rows.length} 条未完成；若这是 persist 失败，它们只在内存里，重启会丢）`
      try { console.error('[effects-queue] ' + this.errorNote) } catch { /* 无控制台不影响队列 */ }
    })
  }

  /** 缺省 `onError` 最近一次记录的错误（自定义 `onError` ⇒ 恒 `undefined`，由调用方自己记）。 */
  get lastErrorNote(): string | undefined {
    return this.errorNote
  }

  /**
   * 跨进程的**单写者锁**：`open(..., 'wx')` 原子占位。
   *
   * ⚠ 不等待、不抢锁：拿不到就抛 `effect-queue-locked`。调用方必须把
   * 「判不出 / 已有 writer」如实报出去，⛔ 不许退回共享写。
   * 锁文件记录 pid 与 identity，便于诊断；进程正常关闭时由 {@link drain} 清理。
   *
   * ⚠⚠ **异常退出恢复**：`open(...,'wx')` 只提供原子占位，进程崩溃时内核不会
   *   替我们删这个文件。若永远只看 `EEXIST`，一条陈旧锁会让队列**永久拒绝投递**。
   *   ⇒ 读锁里的 pid，并由调用方可注入的判活器确认：
   *     · **确认已死** ⇒ 把旧锁原子改名到唯一 quarantine 路径，再重试 `wx`；
   *     · **仍活着 / 判不出 / 锁内容坏** ⇒ 原样 fail-closed（⛔ 不按年龄猜）。
   */
  private acquireLock(): void {
    mkdirSync(dirname(this.lockPath!), { recursive: true })
    let fd: number
    try {
      fd = openSync(this.lockPath!, 'wx')
    } catch (e: any) {
      if (e?.code === 'EEXIST') {
        const recovered = this.recoverAbandonedLock()
        if (!recovered) {
          throw new Error(`effect-queue-locked: ${this.path} 已有独占 writer（锁：${this.lockPath}）`)
        }
        try {
          fd = openSync(this.lockPath!, 'wx')
        } catch (retry: any) {
          if (retry?.code === 'EEXIST') {
            throw new Error(`effect-queue-locked: ${this.path} 锁接管竞争失败，另一 writer 已占位（锁：${this.lockPath}）`)
          }
          throw retry
        }
      } else {
        throw e
      }
    }
    try {
      writeFileSync(fd, JSON.stringify({ pid: process.pid, identity: this.lockIdentity, at: Date.now() }))
    } finally {
      closeSync(fd)
    }
    this.lockHeld = true
  }

  /**
   * 只在**确认锁主已死**时隔离陈旧锁。
   *
   * ⚠ 用 `rename` 而不是直接 `unlink`：即便判活与死亡之间存在极小竞争窗口，
   *   也只会把别人刚写的新锁挪到 quarantine，不会让两个 writer 同时持有原路径。
   * ⚠ quarantine 文件名唯一；若同目录残留，`readdirSync` 不参与判断，不会误接管。
   */
  private recoverAbandonedLock(): boolean {
    let rec: LockRecord
    try {
      rec = JSON.parse(readFileSync(this.lockPath!, 'utf8')) as LockRecord
    } catch {
      return false
    }
    const pid = typeof rec.pid === 'number' && Number.isSafeInteger(rec.pid) && rec.pid > 0 ? rec.pid : undefined
    if (pid === undefined) return false
    /** ⚠ 本进程内已有同路径实例时，那一定是活锁；判活器不参与这种特例。 */
    if (pid === process.pid) return false
    let alive: boolean | undefined
    try { alive = this.isProcessAlive(pid) } catch { alive = undefined }
    if (alive !== false) return false
    const quarantine = `${this.lockPath}.stale-${pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
    try {
      renameSync(this.lockPath!, quarantine)
      return true
    } catch {
      return false
    }
  }

  private releaseLock(): void {
    if (!this.lockHeld || this.lockPath === undefined) return
    this.lockHeld = false
    try {
      const raw = JSON.parse(readFileSync(this.lockPath, 'utf8')) as { identity?: string }
      if (raw.identity === this.lockIdentity) rmSync(this.lockPath, { force: true })
    } catch {
      /** 锁文件读不了不冒险删别人的锁；保留给人工/下一进程判断。 */
    }
  }

  /** 注册一种效果；同 kind 重复注册直接报错（避免两个执行者抢同一条队列）。 */
  handle(kind: string, handler: EffectHandler): void {
    if (this.handlers.has(kind)) throw new Error(`effect handler already registered: ${kind}`)
    this.handlers.set(kind, handler)
  }

  /**
   * 事务/记录后的入队入口；同键合并但不改变原队列位置。
   *
   * @returns `ok:true` = 已落盘；`ok:false` = **persist 失败**，错误原样带回，
   *   并给出仍在内存里的 `pending` 条数（⚠ 这些行没落盘，重启会丢）。
   */
  enqueue(kind: string, key: string, payload: unknown): EffectEnqueueResult {
    const current = this.state.rows.find((r) => r.kind === kind && r.key === key)
    if (current !== undefined) {
      current.payload = payload
      current.generation += 1
      current.attempts = 0
      current.dueAt = this.now()
      delete current.lastError
      if (this.tasks.has(`${kind}:${key}`)) this.replaced.add(`${kind}:${key}`)
    } else {
      this.state.rows.push({
        kind, key, payload, seq: this.state.nextSeq++, generation: 1,
        attempts: 0, dueAt: this.now(),
      })
    }
    const persisted = this.persist()
    this.kick()
    if (persisted.ok) return { ok: true }
    return { ok: false, error: persisted.error, pending: this.state.rows.length }
  }

  pending(kind?: string, key?: string): EffectRow[] {
    return this.state.rows.filter((r) => (kind === undefined || r.kind === kind)
      && (key === undefined || r.key === key))
  }

  /** 撤掉尚未开始的同键效果；已在运行的 attempt 会自行按代际结束。 */
  cancel(kind: string, key: string): boolean {
    const before = this.state.rows.length
    this.state.rows = this.state.rows.filter((r) => !(r.kind === kind && r.key === key))
    if (this.state.rows.length === before) return false
    this.persist()
    this.kick()
    return true
  }

  /** **放弃行的只读读数**（批4 · 控制面用）。 */
  abandoned(): EffectRow[] {
    return this.state.rows.filter((r) => r.abandonedAt !== undefined)
  }

  /**
   * **受限自愈**（2026-11-21 · 批4 · 方案2 · 用户拍板）：清放弃标记并重新入队。
   * ⚠ 护栏：① reason 必填（审计行随行落盘，⛔ 不许静默清）；
   *   ② 只动 abandonedAt / dueAt / attempts 三个字段，payload 与历史原样；
   *   ③ 每行落 retryAudit（谁/何时/为什么）—— 证据与历史只增不改；
   *   ④ ⛔ 这不是自动重试：只有控制面显式触发才走这里。
   */
  retryAbandoned(reason: string, actor?: string): { retried: number; seqs: number[] } {
    const trimmed = String(reason ?? '').trim()
    if (trimmed === '') throw new Error('retryAbandoned 必须给 reason（审计要求）')
    const now = this.now()
    const seqs: number[] = []
    for (const r of this.state.rows) {
      if (r.abandonedAt === undefined) continue
      r.abandonedAt = undefined
      r.dueAt = now + (this.handlers.get(r.kind)?.retry[0] ?? 1_000)
      r.attempts = 0
      r.retryAudit = { at: now, reason: trimmed, ...(actor === undefined ? {} : { by: actor }) }
      seqs.push(r.seq)
    }
    if (seqs.length > 0) this.persist()
    return { retried: seqs.length, seqs }
  }

  start(): void {
    this.started = true
    this.kick()
  }

  /** 等当前队列空闲；用于测试和关闭前收口。 */
  async idle(kind?: string): Promise<void> {
    for (;;) {
      this.kick()
      const running = [...this.tasks.entries()]
        .filter(([k]) => kind === undefined || k.startsWith(`${kind}:`))
        .map(([, p]) => p)
      const now = this.now()
      const ready = this.state.rows.some((r) => (kind === undefined || r.kind === kind) && r.dueAt <= now)
      if (running.length === 0 && !ready) return
      if (running.length === 0) {
        await this.dispatch()
        await new Promise((r) => setTimeout(r, 0))
        continue
      }
      await Promise.allSettled(running)
    }
  }

  /** 停止新执行，保留未完成行供下次启动恢复。 */
  async drain(): Promise<void> {
    this.stopped = true
    await Promise.allSettled([...this.tasks.values()])
    this.releaseLock()
    if (LIVE.get(this.path) === this) LIVE.delete(this.path)
  }

  private kick(): void {
    if (!this.started || this.stopped) return
    queueMicrotask(() => { void this.dispatch() })
  }

  private async dispatch(): Promise<void> {
    if (!this.started || this.stopped) return
    let launched = false
    for (const [kind, handler] of this.handlers) {
      const running = [...this.tasks.entries()]
        .filter(([k]) => k.startsWith(`${kind}:`))
        .map(([k]) => k.slice(kind.length + 1))
      /**
       * ordered 队列必须看**整个 kind 的最早一行**：它退避时，后续行也不得越队。
       * 非 ordered 才只挑已到期行。
       */
      const allOfKind = this.state.rows
        .filter((r) => r.kind === kind)
        .sort((a, b) => a.seq - b.seq)
      let ready = handler.ordered === true
        ? (running.length > 0 || allOfKind.length === 0 || allOfKind[0]!.dueAt > this.now()
            ? []
            : [allOfKind[0]!])
        : allOfKind.filter((r) => r.dueAt <= this.now() && !running.includes(r.key))
      const limit = Math.max(1, handler.limit ?? 1) - running.length
      for (const row of ready.slice(0, Math.max(0, limit))) {
        this.run(kind, handler, row)
        launched = true
      }
    }
    if (launched) await new Promise((r) => setTimeout(r, 0))
  }

  private run(kind: string, handler: EffectHandler, row: EffectRow): void {
    const mapKey = `${kind}:${row.key}`
    const gen = row.generation
    let resolveTask!: () => void
    const done = new Promise<void>((r) => { resolveTask = r })
    this.tasks.set(mapKey, done)
    void (async () => {
      try {
        await handler.run(row.payload, row.key)
        const i = this.state.rows.findIndex((r) => r.kind === kind && r.key === row.key)
        const wasReplaced = this.replaced.delete(`${kind}:${row.key}`)
        if (!wasReplaced && i >= 0 && this.state.rows[i]!.generation === gen) this.state.rows.splice(i, 1)
        this.persist()
      } catch (error) {
        if (this.stopped) return
        const current = this.state.rows.find((r) => r.kind === kind && r.key === row.key)
        if (current === undefined || current.generation !== gen) return
        current.attempts += 1
        current.lastError = String(error)
        /**
         * ⚠ **T-10：到最大尝试次数 ⇒ 落一档「已放弃」，⛔ 不再无限重试**（2026-11-10）。
         *
         * ── 病（实测）──────────────────────────────────────────────────────────
         *   改前只增 `attempts` 且**从不判上限** ⇒ 退避封顶 60s 后**一直重试**。
         *   对「目标已归档」这类**永久失败** ⇒ **永久空转**，而状态面只看到 `attempts` 在涨。
         *
         * ── 修法：把「放弃」做成一条**可读状态**，不是静默消失 ──────────────────
         *   · 行**保留**（⛔ 不删）⇒ 状态面仍看得到它，`lastError` 与 `attempts` 都在；
         *   · `dueAt` 推到 `Infinity` ⇒ 调度器不会再选中它（`dueAt <= now` 永假）；
         *   · 记 `abandonedAt` ⇒ 读的人能区分「还在退避」与「已放弃」。
         *   ⚠ 它**不是**「投递成功」：`delivered` 从未置位，回执也不会回来。
         */
        const maxAttempts = handler.maxAttempts
        if (maxAttempts !== undefined && current.attempts >= maxAttempts) {
          current.abandonedAt = this.now()
          current.dueAt = Number.POSITIVE_INFINITY
          this.persist()
          this.onError(kind, new Error('已放弃重试（' + current.attempts + '/' + maxAttempts + ' 次）：' + String(error)))
          return
        }
        const [initial, max] = handler.retry
        current.dueAt = this.now() + Math.min(max, initial * 2 ** Math.min(current.attempts - 1, 16))
        this.persist()
        this.onError(kind, error)
      } finally {
        this.tasks.delete(mapKey)
        resolveTask()
        this.kick()
      }
    })()
  }

  /** @returns `ok:false` ⇒ 这次状态**没落盘**（行仍在内存，重启会丢）；错误同时交给 `onError`。 */
  private persist(): { ok: true } | { ok: false; error: unknown } {
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      /** 同进程只有一个 writer，但不同账本可能落在同名临时文件名上，故带进程号。 */
      const tmp = `${this.path}.tmp-${process.pid}`
      writeFileSync(tmp, JSON.stringify(this.state, null, 2))
      renameSync(tmp, this.path)
      return { ok: true }
    } catch (error) {
      this.onError('persist', error)
      return { ok: false, error }
    }
  }
}

/**
 * 同进程内按队列文件复用唯一实例。
 *
 * ⚠ 多个 Hob 会话共享同一个账本根时必须走这里；直接 `new EffectsQueue`
 * 会尝试再次获取独占锁并按失败处理。`factory` 只在首次打开时执行，
 * 后一次调用复用同一实例 —— 这与「一个账本根一个 writer」是同一件事。
 */
export function openEffectsQueue(
  path: string,
  factory: () => EffectsQueue = () => new EffectsQueue(path),
): EffectsQueue {
  const found = LIVE.get(path)
  if (found !== undefined) return found
  const q = factory()
  LIVE.set(path, q)
  return q
}
