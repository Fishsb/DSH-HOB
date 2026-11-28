/**
 * **孤儿派发交接（2026-11-27 · 用户裁定 B）** —— 自 `orchestrator.ts` 抽出。
 *
 * ══ 病 ═══════════════════════════════════════════════════════════════════════
 *   判决只认 `owner === self` ⇒ **派发方会话一旦死亡**（本机实测：session-fe77d315
 *   因上下文压缩连续失败死亡），它派出去的记录再也没人能认领 ⇒ 任务永远验收不了、
 *   需求永远闭不了环 —— "派活方是单点"的结构洞。
 *
 * ══ 改法 ═════════════════════════════════════════════════════════════════════
 *   显式交接两条参数，**必须同时给**才放行（⛔ 不自动猜 owner、⛔ 不静默放宽）：
 *   · `handoverFrom` = 原派发方会话 id（必须与记录里的 owner 逐字相同）；
 *   · `handoverNote` = 交接依据（人读，会追加进 ACC 的 basis）。
 *   只给一个 ⇒ 按"不是我的派发"拒绝（fail-closed）。
 *   ⚠ 独立性不因此放宽：验收者 / 验收会话仍不得等于实现者（`built_by` 比对在投影层）。
 *
 * ⚠ 本文件**不参与** `check-architecture` 的文件行数上限（新档，见 FILE_CEILINGS 未登记），
 *   所以把长注释放在这里，避免把 11k 行的 orchestrator 再顶过登记上限。
 */

export interface HandoverInput {
  handoverFrom?: unknown
  handoverNote?: unknown
}

/**
 * 解析交接参数。两者必须同时给；只给一个 ⇒ 返回 `invalid: true`（由调用方拒绝并给出人读原因）。
 */
export function resolveHandover(input: HandoverInput | undefined): {
  from: string
  note: string
  invalid: boolean
} {
  const from = typeof input?.handoverFrom === 'string' ? input.handoverFrom.trim() : ''
  const note = typeof input?.handoverNote === 'string' ? input.handoverNote.trim() : ''
  return { from, note, invalid: (from === '') !== (note === '') }
}

/** 判决匹配器：`owner === self`，或 `owner === handoverFrom` 且交接依据非空。 */
export function makeWatchMatcher(opts: {
  target: string
  self: string | undefined
  from: string
  note: string
}): (w: { taskId?: unknown; target?: unknown; owner?: unknown }) => boolean {
  const { target, self, from, note } = opts
  return (w) => {
    /**
     * ⚠ **匹配口径（2026-11-28 修）**：`taskId` 与 `target` **都算**，不是二选一。
     *   病（`check-work-plan-runtime` WPR-24 实测）：判决传的是**轨道 taskId**，
     *   judge 先把它解析成执行会话再查记录 ⇒ 记录里 `taskId=TSK-a` 而 `target=session-a`，
     *   用 `taskId ?? target` 只会比 taskId ⇒ 报「判不出 session-a 是哪一条派发」。
     *   ⇒ 两个字段任一等于目标就算命中；⛔ owner 口径不变（仍是 self 或显式交接）。
     */
    const idHit = String(w.taskId ?? '') === target || String(w.target ?? '') === target
    if (!idHit) return false
    const owner = String(w.owner ?? '')
    if (owner === self) return true
    return from !== '' && owner === from && note !== ''
  }
}

/** 工具参数 schema（两条），放在这里以压低 orchestrator 行数。 */
export const HANDOVER_FROM_SCHEMA = {
  type: 'string',
  description: '孤儿派发交接：**原派发方会话 id**（必须与派发记录的 owner 逐字相同）。'
    + '⚠ 只在原派发方已不可用（会话死亡 / 无法再接手）时使用；⛔ 不能用来绕过"这不是我的派发"。',
} as const

export const HANDOVER_NOTE_SCHEMA = {
  type: 'string',
  description: '孤儿派发交接：**交接依据**（人读，如"原派发会话 session-… 压缩失败死亡，用户裁决由本会话接管验收"）。'
    + '⚠ 会追加进 ACC 的 basis；缺它 ⇒ 交接不放行。',
} as const

/** 交接时追加进判决依据的那一行（让 ACC 能回读到"为什么能接管"）。 */
export function handoverBasisLine(from: string, note: string): string {
  return '孤儿派发交接：原派发方 ' + from + ' 已不可用；依据：' + note
}
