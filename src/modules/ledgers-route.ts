/**
 * **账本目录 · 只读路由**（2026-11-07 · `R-020`）。
 *
 * 用途：把 `ledgerHome` 下所有账本（= 面板里的"项目"）交给右侧栏，
 * 供项目切换使用。⛔ 不读账本内容，只数单元行数。
 *
 * ── 边界 ────────────────────────────────────────────────────────────────
 *   ① **零写**：只 `readdirSync` + 读 `ledger/units/*.toml` 数 `[[unit]]`；
 *   ② **不建索引**：⛔ 不解析 TOML，只按行计数（9 个账本也只要毫秒级）；
 *   ③ **不聚合**：⛔ 不返回"全部项目合计"；
 *   ④ **读不了就说读不了**：`readable: false`，⛔ 不当 0。
 *
 * ⚠ 与 `stages-route` 同一套会话 → 工作区解析（`declaredLedgerHome` +
 *   `session.header.cwd`），保证"当前是哪个账本"与"面板读哪个账本"同源。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { resolveLedgerRoot } from '../server/doc-read.ts'
import { declaredLedgerHome } from './orchestrator.ts'
import { buildLedgerCatalog, isSafeLedgerName, type LedgerEntry } from '../shared/ledger-catalog.ts'
/**
 * **R-20**：单元数与 v3 判定必须**逐单元**，⛔ 不能按行数。
 * `parseUnitsToml` 是读侧唯一解析器；在这里另写行计数 = 造第二份口径。
 */
import { parseUnitsToml } from '../shared/stages-index.ts'
import { isPipelineV3 } from '../shared/pipeline.ts'
import { assessLedgerReadiness, probeFromDirListing } from '../shared/ledger-readiness.ts'
import { LEDGERS_PATH } from '../shared/routes.ts'

export const name = 'dsh-hob-ledgers-route'
export const LEDGERS_ROUTE_PATH = LEDGERS_PATH

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

/**
 * 数一个账本的单元行数。
 *
 * ⚠ 只数 `[[unit]]` 行 —— ⛔ 不解析 TOML、⛔ 不建索引。
 * ⚠ 读不到 `ledger/units/` ⇒ `readable: false`（⛔ 不是 0 单元）。
 */
export function countUnitsOf(ledgerDir: string): {
  units: number
  state: 'data' | 'empty' | 'unreadable'
  health?: 'current' | 'outdated' | 'unreadable' | 'empty'
  v3Units?: number
  legacyUnits?: number
  reason?: string
} {
  const unitsDir = join(ledgerDir, 'ledger', 'units')
  let names: string[]
  try {
    names = readdirSync(unitsDir)
  } catch {
    /**
     * ⚠ 目录存在但没有 `ledger/units/` 是**空骨架**，不是"读不了"。
     *   只有目录本身都拿不到（statSync 失败）才由调用方判 unreadable。
     *
     * ⚠⚠ **2026-11-08 补一条**：`ledger/units/` 在、但 `index.toml` 是**旧格式**
     *   （`[meta]` / `[units."ID"]`）时，本函数数出的 `[[unit]]` 行数是 0
     *   ⇒ 会显示成「空账本」。实测：`prompt-enhancer-release` 有 `CHG-344` 一条真实单元，
     *   下拉却写「空账本 0 单元」—— 这是**把有内容的账说成空的**（`R-4` 的镜像错误）。
     *   ⇒ 这里先看入口有没有旧格式表头；有 ⇒ 如实标 `unreadable`（读不进来 ≠ 没有内容）。
     */
    try {
      const idx = readFileSync(join(ledgerDir, 'ledger', 'units', 'index.toml'), 'utf8')
      if (/^\s*\[(?:meta|units[."])/m.test(idx)) return { units: 0, state: 'unreadable', health: 'unreadable', reason: 'legacy-index-format' }
    } catch { /* 入口也没有 ⇒ 真的是空骨架 */ }
    return { units: 0, state: 'empty', health: 'empty' }
  }
  /**
   * ⚠ 目录在时同样要辨旧格式（⚠ 别只靠"数到 0 就当空"）。
   */
  try {
    const idx = readFileSync(join(unitsDir, 'index.toml'), 'utf8')
    if (/^\s*\[(?:meta|units[."])/m.test(idx)) return { units: 0, state: 'unreadable', health: 'unreadable', reason: 'legacy-index-format' }
  } catch { /* 没有 index.toml ⇒ 继续按分片数 */ }
  let units = 0
  /**
   * The running ledger format keeps units either in the entry index or in
   * `unit-*.toml` shards. Counting only the shards made a real 16-unit ledger
   * look empty; count both, deterministically.
   */
  const unitFiles = [
    ...(names.includes('index.toml') ? ['index.toml'] : []),
    ...names.filter((n) => /^unit-[^/]+\.toml$/.test(n)).sort(),
  ]
  /**
   * ⚠⚠ **R-20：单元数与 v3 数必须来自**同一次逐单元解析**。**
   *
   *   改前是两个不同层级的东西：
   *     · `units`    = 数 `[[unit]]` **行**；
   *     · `v3Units` = 数**任意位置**的 `pipeline_version = "v3"` **行**（可多于单元头）；
   *     · `legacyUnits = Math.max(0, units - v3Units)` 再把它**夹到 0**。
   *   ⇒ 100 条 v2 单元里只要有 1 行 `pipeline_version`（哪怕它属于第 3 个单元），
   *     `legacyUnits` 就会被夹到 0，`health` 报 `current` —— **把整本 v2 报成 v3**。
   *
   *   ⚠ 这条只在「账本健康」这个用户可见面上，但它的读数会被拿来决定
   *     「这本账要不要迁移」⇒ 报错方向正好是**最危险的那一侧**（该迁移的说不用迁移）。
   */
  const parsedUnits: Array<Record<string, string | string[]>> = []
  for (const n of unitFiles) {
    try {
      const text = readFileSync(join(unitsDir, n), 'utf8')
      parsedUnits.push(...parseUnitsToml(text))
    } catch {
      // ⚠ 单个分片读失败 ⇒ 该账本整体标不可读（⛔ 静默少算）
      return { units: 0, state: 'unreadable', health: 'unreadable' }
    }
  }
  units = parsedUnits.length
  const state: 'data' | 'empty' = units > 0 ? 'data' : 'empty'
  /**
   * Count pipeline enrollment separately from raw unit count. A structurally
   * complete ledger can still be entirely v2; that is not "current".
   */
  const v3Units = parsedUnits.filter((u) => isPipelineV3(u)).length
  const legacyUnits = units - v3Units
  return {
    units,
    state,
    ...(state === 'empty' ? { health: 'empty' as const } : v3Units > 0 ? { health: 'current' as const } : { health: 'outdated' as const }),
    v3Units,
    legacyUnits,
  }
}

/**
 * 列举 `ledgerHome` 下的账本。
 *
 * @param home - 账本父目录
 * @param currentName - 本会话对应的账本名（判不出则 `undefined`）
 */
export function listLedgers(home: string, currentName: string | undefined): ReturnType<typeof buildLedgerCatalog> {
  let names: string[] = []
  try {
    names = readdirSync(home).filter((n) => isSafeLedgerName(n))
  } catch {
    names = []
  }
  const raw: Array<{
    name: string
    units: number
    state: 'data' | 'empty' | 'unreadable'
    health?: 'current' | 'outdated' | 'unreadable' | 'empty'
    v3Units?: number
    legacyUnits?: number
    reason?: string
  }> = []
  for (const n of names) {
    const dir = join(home, n)
    try {
      if (!statSync(dir).isDirectory()) continue
    } catch {
      continue
    }
    /**
     * 目录能 stat，但它的 `ledger/` 或分片读不了 ⇒ unreadable；
     * 目录能 stat 且没有 `ledger/units/` ⇒ empty（由 countUnitsOf 区分）。
     */
    raw.push({ name: n, ...countUnitsOf(dir) })
  }
  return buildLedgerCatalog(home, raw, currentName)
}

/**
 * 注册只读账本目录路由。
 *
 * @param ctx - 宿主上下文
 */
export function installLedgersRoute(ctx: Context): void {
  const hostCtx = ctx as any
  ctx.inject(['connection'], (svcCtx: any) => {
    try {
      const conn = svcCtx.get?.('connection') ?? svcCtx.connection
      const fetch = conn?.fetch
      if (fetch === undefined || typeof fetch.register !== 'function') {
        hostCtx.logger?.warn?.('[dsh-hob] 宿主 `connection.fetch` 不可用 ⇒ 账本目录只读路由未登记')
        return
      }
      /** 本会话对应的账本名（⚠ 与 `stages-route` 同一条解析）。 */
      const currentNameOf = (sessionId: string): string | undefined => {
        try {
          const session = hostCtx.get?.('sessions')?.get?.(sessionId)
          const cwd = session?.header?.cwd
          const root = resolveLedgerRoot('', declaredLedgerHome(hostCtx), typeof cwd === 'string' ? cwd : undefined)
          if (root === undefined) return undefined
          const parts = root.split(/[\\/]/).filter((x: string) => x !== '')
          return parts[parts.length - 1]
        } catch { return undefined }
      }
      const disposer = fetch.register({
        path: LEDGERS_ROUTE_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request: any) => {
          let body: any
          try {
            const text = typeof request.text === 'function' ? await request.text() : ''
            body = JSON.parse(text === '' ? '{}' : text)
          } catch {
            return json(400, { ok: false, reason: 'bad-request', message: '请求体不是 JSON' })
          }
          const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
          const home = declaredLedgerHome(hostCtx)
          if (home === '') {
            return json(400, {
              ok: false,
              reason: 'ledger-home-unreadable',
              message: '账本父目录判不出（`ledgerHome` 未配置）⇒ 不知道该列举哪里（⛔ 不猜）',
            })
          }
          const catalog = listLedgers(home, sessionId === '' ? undefined : currentNameOf(sessionId))
          return json(200, { ok: true, ...catalog })
        },
      })
      ctx.effect(() => () => { try { disposer?.() } catch { /* 忽略 */ } }, 'dsh-hob: ledgers read route')
      hostCtx.logger?.info?.(`[dsh-hob] 账本目录只读路由已登记：POST ${LEDGERS_ROUTE_PATH}`)
    } catch (e) {
      hostCtx.logger?.warn?.(`[dsh-hob] 账本目录只读路由登记失败：${String((e as Error)?.message ?? e)}`)
    }
  })
}
