/**
 * **客户端路由路径的兼容入口**。
 *
 * ⚠ 唯一来源已经上移到 `src/shared/routes.ts`（FIX-E2：8 条路由常量集中到 shared，
 *   客户端与服务端都从那一份取；`check:client` 的 L 组做**双向等值断言**）。
 *   本文件只做 re-export，⛔ 不再保留任何 `/api/dsh-hob/...` 字面量 ——
 *   否则就是第二份定义，改一处忘一处。
 *
 * ⚠ 这里**只放路径字符串**，⛔ 不放取数函数：
 *   取数要带 `credentials` / 错误分支 / `StaleRouteError`，各面板的语义不同，
 *   强行合并会把三种失败翻译成同一种（本仓反复记过的病）。
 */

export {
  SESSION_CREATE_PATH,
  SESSION_POLICY_PATH,
  STAGES_PATH,
  TASKS_PROGRESS_PATH,
  REQUIREMENT_CHAINS_PATH,
  LEDGERS_PATH,
  LEDGER_RESOURCE_PATH,
  WORK_PLANS_PATH,
} from '../shared/routes.ts'
