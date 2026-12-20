/**
 * 账本待投递记录 → 持久效果队列的桥。
 *
 * 目的：保留现有 `orch-watches.json.handoffs` 作为可见事实，同时让“投递”
 * 成为可恢复、可重试的 effect。⛔ 不把派发 watch 状态机搬进队列。
 *
 * ⚠ **FIX-E1（2026-12-19）**：投递成功 ≠ 账清成功。`clearHandoffs` 的
 *   `wrote` / `refusal` 必须被检查 —— 清账失败要让这一行**留在队列里重试**，
 *   ⛔ 不许被“投递成功”的成功回调无条件删行。
 */
import { join } from 'node:path'
import { EffectsQueue, openEffectsQueue, type EffectEnqueueResult } from './effects-queue.ts'
import { clearHandoffs, type PersistedHandoff } from './orch-state.ts'

export const HANDOFF_EFFECT = 'handoff-deliver'

export function handoffEffectKey(h: Pick<PersistedHandoff, 'kind' | 'ref'>): string {
  return `${h.kind}:${h.ref}`
}

export function handoffQueuePath(ledgerRoot: string): string {
  return join(ledgerRoot, 'runtime', 'effects.json')
}

/** 给补投使用的最小指针正文；与 `write-delivery` 的旧话术保持同一语义。 */
export function pointerMessageForRef(ref: string): string {
  return `请读并执行本文件：${ref}（账本区根下的相对路径）。先读它，再动手；`
    + '需要拍板的地方不要问我，把问题写进回报的「待决问题」段。'
}

/**
 * 创建或装载账本 handoff 效果队列。
 *
 * @param ledgerRoot - 账本区根
 * @param deliver - 实际投递函数；失败会抛错触发退避
 * @param stateFile - `orch-watches.json` 路径，用于成功后精确清除同一条 handoff
 * @returns 已启动的队列
 */
export function startHandoffEffects(
  ledgerRoot: string,
  deliver: (target: string, message: string, h: PersistedHandoff) => Promise<void>,
  stateFile: string,
  /**
   * **失败告警**（T-10 · 2026-11-10）。
   *
   * ⚠ 改前 `startHandoffEffects` **不传 `onError`** ⇒ 队列用缺省 noop
   *   ⇒ **补投失败零日志**。配合「无最大尝试次数」，永久失败就是**彻底静默的空转**。
   * ⚠ 缺省仍是 noop（向后兼容），但**生产路径必须传**（见 `preset/tools.ts`）。
   */
  onError?: (kind: string, error: unknown) => void,
): EffectsQueue {
  /**
   * ⚠ 同一账本根**只能有一个 writer**：两个 Hob 会话若各自 new 一个队列，
   *   会在同一份 `runtime/effects.json` 上做两套 read-modify-write ⇒ 丢更新。
   *   同进程按路径复用；跨进程由 EffectsQueue 的独占锁拒绝第二实例。
   */
  const q = openEffectsQueue(handoffQueuePath(ledgerRoot), () => new EffectsQueue(handoffQueuePath(ledgerRoot), { ...(onError === undefined ? {} : { onError }) }))
  q.handle(HANDOFF_EFFECT, {
    retry: [2_000, 60_000],
    /**
     * ⚠ **T-10：补投必须有放弃上限**（2026-11-10）。
     *   改前无上限 ⇒ 退避封顶 60s 后**一直重试**；对「目标已归档」这类永久失败就是
     *   **永久空转**，而状态面只看到 attempts 在涨。
     *   ⚠ 20 次 ≈ 2s+4s+…+60s 封顶后约 15 分钟 ⇒ 足够覆盖「临时不可达」，
     *     又不至于让永久失败永远占着队列。到顶后落 `abandonedAt`（可读，⛔ 不是静默删行）。
     */
    maxAttempts: 20,
    ordered: false,
    limit: 2,
    run: async (payload, key) => {
      const p = payload as { target: string; message: string; handoff: PersistedHandoff }
      await deliver(p.target, p.message, p.handoff)
      /**
       * ⚠⚠ **FIX-E1：清账失败不许被“投递成功”吞掉**（2026-12-19）────────────
       * 改前：`clearHandoffs(...)` 的返回值整条丢掉 ⇒ 两种情形长得一样：
       *   · 清掉了（`wrote: true`）；
       *   · **该清却没清**（`wrote: false` / `refusal`）—— 盘上还留着“已经投过”的记录，
       *     而 effect 行被成功回调删掉 ⇒ 重启后又投一遍（同一份报告反复送达）。
       * ⚠ `wrote === false` 本身**不是**失败：没有匹配项时 `clearHandoffs` 本来就不写盘
       *   （见 `orch-state.ts` 的注释 / `bus.ts` 的同一判据）。
       *   ⇒ 失败判据 = ① `refusal`（盘读不了，根本判不出匹配）
       *     或 ② `cleared.length > 0 && wrote !== true`（有匹配但没落盘）。
       */
      const cleared = clearHandoffs(stateFile, (h) => handoffEffectKey(h) === key)
      if (cleared.refusal !== undefined) {
        throw new Error('handoff-clear-refused: ' + cleared.refusal.reason + ': ' + cleared.refusal.message)
      }
      if (cleared.cleared.length > 0 && cleared.wrote !== true) {
        throw new Error(`handoff-clear-failed: ${cleared.cleared.length} 条匹配但没落盘（${key}）`)
      }
    },
  })
  q.start()
  return q
}

/**
 * 登记一条待投递的**同时**入队。
 * ⚠ 先调用方落 handoff，再调用本函数；顺序反过来会产生“投出去了但账面没有”的窗口。
 */
export function enqueueHandoff(
  q: EffectsQueue,
  h: PersistedHandoff,
  target: string,
  message: string,
): EffectEnqueueResult {
  /** ⚠ FIX-E1：入队结果原样带回（persist 失败 ⇒ `ok:false` + pending 条数），⛔ 不许丢。 */
  return q.enqueue(HANDOFF_EFFECT, handoffEffectKey(h), { target, message, handoff: h })
}
