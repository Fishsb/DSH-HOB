/**
 * **dsh-hob 全部 8 条 HTTP 路由路径的唯一来源**（FIX-E2 · R-19 同族：同一事实只许一处实现）。
 *
 * ⚠ 为什么集中在这里：
 *   · 客户端面板要拿这些路径发 `POST`，服务端模块要拿同一批路径登记处理体；
 *   · 改前两端各写一份字面量 —— 服务端改一次路径，客户端漏改一处就是
 *     「这个路径没有处理体」（HTTP 404），而失败看起来像数据问题，不像接线问题；
 *   · 现在两端都**只从本文件取**：客户端 `src/client/routes.ts` 做兼容 re-export，
 *     服务端各路由模块 `import` 后原样使用/再导出。
 *
 * ⚠ 这里**只放路径字符串**：⛔ 不放取数函数。取数要带 `credentials` / 错误分支 /
 *   `StaleRouteError`，各面板的语义不同，强行合并会把三种失败翻译成同一种。
 */

export const SESSION_CREATE_PATH = '/api/dsh-hob/session-create'

/** 会话策略读写（`action: read | write | blocked`）。 */
export const SESSION_POLICY_PATH = '/api/dsh-hob/session-policy'

export const STAGES_PATH = '/api/dsh-hob/stages'
export const TASKS_PROGRESS_PATH = '/api/dsh-hob/tasks-progress'
export const REQUIREMENT_CHAINS_PATH = '/api/dsh-hob/requirement-chains'
export const LEDGERS_PATH = '/api/dsh-hob/ledgers'
export const LEDGER_RESOURCE_PATH = '/api/dsh-hob/ledger-resource'
export const WORK_PLANS_PATH = '/api/dsh-hob/work-plans'
