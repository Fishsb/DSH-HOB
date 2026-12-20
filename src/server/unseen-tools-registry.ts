/**
 * **「待确认工具」的进程级登记表**（R-03 · 2026-12-19）。
 *
 * ⚠ 为什么单独放在 `server/`：`preset/tools.ts` 装配期写入、
 *   `modules/unseen-tools-route.ts` 只读 —— 而 `modules` **不许反向依赖 preset**。
 *   下沉到 server 后，两侧都只依赖 server（分层允许），读写仍是同一份状态。
 */

/** 已报过的“没见过”名字（每名只报一次，⛔ 不刷屏）。 */
const UNSEEN_SEEN = new Set<string>()

/**
 * 登记一批名字，返回**本次新增**的那些。
 * ⚠ 调用方只拿 fresh 去 push `DEGRADED_CAPABILITIES`，重复名字不再产生日志。
 */
export function recordUnseenTools(names: readonly string[]): readonly string[] {
  const fresh = names.filter((n) => !UNSEEN_SEEN.has(n))
  if (fresh.length === 0) return []
  for (const n of fresh) UNSEEN_SEEN.add(n)
  return fresh
}

/** 去重前的按发现顺序快照（⛔ 返回 Set 本身；调用方不能 clear）。 */
export function unseenToolsOf(): readonly string[] {
  return [...UNSEEN_SEEN]
}
