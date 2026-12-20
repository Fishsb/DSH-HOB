/**
 * **技术验证动作（control verify）**（2026-11-25 · 自 orchestrator 搬出）。
 *
 * ⚠ 只做**参数校验 + 事实组装 + 调投影**；判据（能不能落、落什么）在 `ledger-projection`，
 *   ⛔ 本模块不复制任何判据。
 *
 * @module verify-action
 */

export interface VerifyArgs {
  taskId?: unknown
  verdict?: unknown
  verifiedAt?: unknown
  verifier?: unknown
  verificationSession?: unknown
  basis?: unknown
  criteriaRefs?: unknown
  verificationRefs?: unknown
  nonconformanceRefs?: unknown
  riskReviewRefs?: unknown
  returnTo?: unknown
  evidence?: unknown
  /** V-01：waived 三件套 —— 与 C-26 / verificationReady 同口径（缺一不落账）。 */
  waiverSource?: unknown
  waivedBy?: unknown
  waiverReason?: unknown
}

export interface VerifyDeps {
  sessionId: string
  projector: { apply: (fact: Record<string, unknown>) => Promise<{ ok: boolean; reason?: string }> } | undefined
}

const list = (v: unknown): string[] => Array.isArray(v)
  ? v.map(String).map((x) => x.trim()).filter((x) => x !== '')
  : []

export async function runVerify(args: VerifyArgs, deps: VerifyDeps): Promise<string> {
  if (typeof args.taskId !== 'string' || args.taskId.trim() === '') {
    return JSON.stringify({ ok: false, reason: 'verify 需要 taskId' })
  }
  const verdict = args.verdict
  if (verdict !== 'pass' && verdict !== 'send-back' && verdict !== 'waived') {
    return JSON.stringify({ ok: false, reason: 'verify 需要 verdict: pass / send-back / waived' })
  }
  const at = typeof args.verifiedAt === 'string' ? args.verifiedAt.trim() : new Date().toISOString()
  if (!Number.isFinite(Date.parse(at))) {
    return JSON.stringify({ ok: false, reason: 'verifiedAt 不是可解析时刻：' + JSON.stringify(at) })
  }
  const verifier = String(args.verifier ?? '').trim() || deps.sessionId || ''
  if (verifier === '') return JSON.stringify({ ok: false, reason: 'verify 判不出 verifier' })
  /**
   * ── **V-01（2026-12-20）：waived 三件套必须在**工具入口**就校验** ──
   *   改前 VerifyArgs 根本没有 waiver 参数 ⇒ 生产写入链永远落不出合法 waived。
   *   这里提前拒（⛔ 不等投影写盘才红），并原样透传给投影（C-26 同口径）。
   */
  const waiver = {
    waiverSource: typeof args.waiverSource === 'string' ? args.waiverSource.trim() : '',
    waivedBy: typeof args.waivedBy === 'string' ? args.waivedBy.trim() : '',
    waiverReason: typeof args.waiverReason === 'string' ? args.waiverReason.trim() : '',
  }
  if (verdict === 'waived') {
    const missing = [
      ['waiverSource', waiver.waiverSource],
      ['waivedBy', waiver.waivedBy],
      ['waiverReason', waiver.waiverReason],
    ].filter(([, v]) => v === '').map(([k]) => k)
    if (missing.length > 0) {
      return JSON.stringify({ ok: false, reason: '技术验证豁免必须记录 ' + missing.join(' / ') })
    }
  }
  if (deps.projector === undefined) return JSON.stringify({ ok: false, reason: '账本投影器未接入 ⇒ 技术验证不落账' })
  const projection = await deps.projector.apply({
    kind: 'verify', taskId: args.taskId, verdict, verifiedAt: at,
    basis: list(args.basis), verifier,
    ...(typeof args.verificationSession === 'string' ? { verificationSession: args.verificationSession } : {}),
    criteriaRefs: list(args.criteriaRefs), evidenceRefs: list(args.verificationRefs),
    evidenceItems: Array.isArray(args.evidence) ? args.evidence as unknown as ReadonlyArray<Record<string, unknown>> : [],
    nonconformanceRefs: list(args.nonconformanceRefs),
    riskReviewRefs: list(args.riskReviewRefs),
    ...(args.returnTo === undefined ? {} : { sendBackTo: args.returnTo }),
    ...(verdict === 'waived' ? waiver : {}),
  })
  const evdMade = Array.isArray(args.evidence) ? args.evidence.length : 0
  /** ⚠ V-01：waived 本来就不带证据 ⇒ 不告警「不会被计数」（那是 pass 的判据）。 */
  const noEvidence = projection.ok === true && verdict !== 'waived' && evdMade === 0 && list(args.verificationRefs).length === 0
  return JSON.stringify({
    ok: projection.ok, target: args.taskId, verdict,
    ...(evdMade > 0 ? { evidenceCreated: evdMade } : {}),
    ...(noEvidence ? { warn: '没有证据条目也没有 verificationRefs ⇒ VER 不会被计数。' } : {}),
    ...(projection.reason === undefined ? {} : { reason: projection.reason }),
    ledgerProjection: projection,
  })
}
