#!/usr/bin/env node
/**
 * Pipeline v3 self-check.
 *
 * This family protects the user gates rather than restating them:
 *   G1/G2 are audit facts; content completion never implies approval.
 *   Approval binds one artifact revision and digest.
 *   A changed artifact invalidates the old approval.
 *   Legacy artifacts stay readable and never become dispatchable.
 *   A task can only dispatch through approved v3 upstream requirements and plan.
 *
 * Pure functions only; no real ledger is written.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
let pass = 0
let fail = 0
const ok = (m) => { pass += 1; console.log(`  ✓ ${m}`) }
const bad = (m) => { fail += 1; console.log(`  ✗ ${m}`) }

const pipeline = await import(pathToFileURL(join(root, 'src', 'shared', 'pipeline.ts')).href)
const view = await import(pathToFileURL(join(root, 'src', 'shared', 'pipeline-view.ts')).href)

const req = {
  id: 'R-PIPE',
  kind: 'req',
  status: 'agreed',
  title: '保存成功提示',
  pipeline_version: 'v3',
  revision: '3',
  clarify_examples: ['点击保存出现成功提示'],
  acceptance_criteria: ['AC-1 | 点击保存出现成功提示'],
  clarify_questions: [],
  clarify_assumptions: ['confirmed: 使用现有提示组件'],
}
const plan = {
  id: 'CHG-PIPE',
  kind: 'change',
  status: 'settled',
  title: '复用现有提示组件',
  pipeline_version: 'v3',
  revision: '2',
  parent: 'R-PIPE',
  req_ids: ['R-PIPE'],
  addresses: ['R-PIPE'],
  proposal: '复用现有提示组件',
  path_options: ['A', 'B'],
  path_tradeoffs: ['A 快', 'B 稳'],
  path_decision: '选 A',
  requirement_coverage: ['R-PIPE → 提示组件'],
  risk_tier: 'low',
  risk_rule_version: 'v1',
  risk_hard_triggers: [],
  risk_dimensions: [
    'scope=local', 'severity=minor', 'reversibility=easy', 'detectability=automatic',
    'uncertainty=known', 'changeSurface=few-files', 'dependencies=internal-deps',
    'verificationMaturity=proven', 'recoveryTime=minutes', 'exposure=internal',
  ],
  risk_assessed_at: '2026-11-08T00:00:00.000Z',
  risk_assessed_by: 'Hob',
  delivery_scope: 'none',
  risk_assessment_ref: 'CHG-PIPE#1',
  risk_binding_version: 'v1',
}
const task = {
  id: 'TSK-PIPE',
  kind: 'task',
  status: 'todo',
  title: '实现保存成功提示',
  pipeline_version: 'v3',
  revision: '1',
  parent: 'CHG-PIPE',
  task_brief: 'archive/pipeline/TASK.md',
  counterexamples: ['重复点击不叠加提示'],
  stop_conditions: ['现有组件无法承载时停手'],
  return_to: 'back-to-plan',
  criteria_refs: ['AC-1'],
  task_risk: 'low',
  risk_reasons: [],
  requires_isolation: 'false',
  requires_review: 'false',
  requires_serial_execution: 'false',
  touched_surfaces: [],
  irreversible_actions: [],
}
const approval = (artifact, revision, digest, decision = 'approve', extra = {}) => ({
  id: `DEC-${artifact.id.replace(/\W+/g, '-')}-${revision}-${decision}`,
  kind: 'decision',
  status: 'active',
  title: `用户决定 ${artifact.id}`,
  decision_kind: 'stage-approval',
  approval_stage: artifact.kind === 'req' ? 'requirements' : 'plan',
  artifact_id: artifact.id,
  artifact_revision: String(revision),
  artifact_digest: digest,
  decision,
  selected_option: artifact.kind === 'change' ? 'A' : '',
  decided_by: 'user',
  decided_at: `2026-11-08T00:00:0${revision}.000Z`,
  source: `确认${artifact.kind === 'req' ? '需求' : '方案'} ${artifact.id} 第 ${revision} 版${artifact.kind === 'change' ? '，选 A' : ''}`,
  ...extra,
})

console.log('')
const riskPolicy = await import(pathToFileURL(join(root, 'src', 'shared', 'risk-policy.ts')).href)
const planRisk = riskPolicy.riskAssessmentOf(riskPolicy.riskFactsOf(plan))
plan.risk_inputs_digest = planRisk.inputsDigest
plan.risk_binding_digest = pipeline.riskBindingDigestOf(plan, [req])
console.log('PIPE 组：Pipeline v3（六阶段 / 用户闸门 / 修订绑定 / 风险门 / 派发锁）')
console.log('')

// PIPE-1: content-complete v2 requirement still waits at G1.
{
  const v = view.pipelineViewOf(req, [req])
  const gate = view.pipelineDispatchProblems([req, plan], task)
  const p = []
  if (v.activeStage !== 1 || v.gate !== 'G1-requirement') p.push(`当前=${v.activeStage}/${v.gate}（期望 1/G1）`)
  if (v.requirementApproval.state !== 'missing') p.push(`审批状态=${v.requirementApproval.state}（期望 missing）`)
  if (!gate.some((x) => x.rule === 'G1')) p.push(`任务未被 G1 拦住：${JSON.stringify(gate)}`)
  if (p.length === 0) ok('PIPE-1 ✓ 负向对拍基线：内容齐全但无用户批准 ⇒ 停在 G1，任务不可派发')
  else for (const x of p) bad(`PIPE-1 · ${x}`)
}

// PIPE-2: only explicit, current-revision approval opens G1.
{
  const good = approval(req, 3, pipeline.artifactDigestOf(req))
  const v = view.pipelineViewOf(req, [req, good])
  const p = []
  if (v.requirementApproval.state !== 'approved') p.push(`审批状态=${v.requirementApproval.state}`)
  if (v.gate === 'G1-requirement') p.push('已批准仍停在 G1')
  if (!(v.activeStage === 2 && v.gate === null)) p.push(`下一步=${v.activeStage}/${v.gate}（期望进入方案起草）`)
  if (p.length === 0) ok('PIPE-2 ✓ 负向对拍：点名 R-PIPE 第 3 版的用户批准 ⇒ 放开 G1，进入方案阶段')
  else for (const x of p) bad(`PIPE-2 · ${x}`)
}

// PIPE-3: G2 needs approval of the exact plan revision and a valid selected path.
{
  const r1 = approval(req, 3, pipeline.artifactDigestOf(req))
  const vMissing = view.pipelineViewOf(req, [req, plan, r1])
  const p = []
  if (!(vMissing.activeStage === 2 && vMissing.gate === 'G2-plan')) p.push(`无 G2 时=${vMissing.activeStage}/${vMissing.gate}`)
  if (!view.pipelineDispatchProblems([req, plan, r1], task).some((x) => x.rule === 'G2')) p.push('无 G2 仍可派发')
  const badOpt = approval(plan, 2, pipeline.artifactDigestOf(plan), 'approve', { selected_option: 'Z' })
  const vBadOpt = view.pipelineViewOf(req, [req, plan, r1, badOpt])
  if (vBadOpt.planApproval.state !== 'invalid') p.push(`非法选路=${vBadOpt.planApproval.state}（期望 invalid）`)
  const good = approval(plan, 2, pipeline.artifactDigestOf(plan))
  const vGood = view.pipelineViewOf(req, [req, plan, r1, good])
  if (!(vGood.activeStage === 3 && vGood.gate === 'G3-tasks' && vGood.nextActor === 'hob') || vGood.planApproval.state !== 'approved') p.push(`合法 G2 后未进入任务图门：${vGood.activeStage}/${vGood.gate}/${vGood.nextActor}/${vGood.planApproval.state}`)
  if (p.length === 0) ok('PIPE-3 ✓ 负向对拍：G2 必须批准当前方案修订并选中合法路径；缺批准或选路非法都不能派发')
  else for (const x of p) bad(`PIPE-3 · ${x}`)
}

// PIPE-4: an approval for another revision or after a content change is stale.
{
  const stale = approval(req, 2, pipeline.artifactDigestOf(req))
  const state = pipeline.approvalStateOf(req, [req, stale])
  const changed = { ...req, title: '保存成功后显示可撤销提示' }
  /** Approve the OLD content at the same revision; changing content invalidates it. */
  const digestStale = approval(req, 3, pipeline.artifactDigestOf(req))
  const state2 = pipeline.approvalStateOf(changed, [changed, digestStale])
  const p = []
  if (state.state !== 'stale') p.push(`修订不同没判 stale：${state.state}`)
  if (state2.state !== 'stale') p.push(`内容不同没判 stale：${state2.state}`)
  if (p.length === 0) ok('PIPE-4 ✓ 负向对拍：其他修订或批准后内容变化 ⇒ 旧批准 stale，不能复用')
  else for (const x of p) bad(`PIPE-4 · ${x}`)
}

// PIPE-5: bare "continue / OK" cannot be accepted as a user receipt.
{
  const source = '继续'
  const receipt = pipeline.approvalReceiptPattern(req)
  const p = []
  if (receipt.test(source)) p.push('空泛回执被批准回执正则接受')
  if (!receipt.test('确认需求 R-PIPE 第 3 版')) p.push('完整回执没有被批准回执正则接受')
  if (p.length === 0) ok('PIPE-5 ✓ 负向对拍：只写「继续 / 可以」不构成可审计回执')
  else for (const x of p) bad(`PIPE-5 · ${x}`)
}

// PIPE-32（2026-11-24 实测）：需求→方案的关系口径必须三源统一（req_ids / addresses / requirement_coverage）
{
  const p = []
  const units = [
    { id: 'R-P32', kind: 'req', status: 'agreed', pipeline_version: 'v3', revision: '1', title: 'r' },
    { id: 'CHG-P32', kind: 'change', status: 'settled', pipeline_version: 'v3', revision: '2', title: 'c', requirement_coverage: ['R-P32 覆盖一行'] },
  ]
  const plan = pipeline.currentPlanOfStrict('R-P32', units)
  if (plan === undefined || String(plan.id) !== 'CHG-P32') p.push('只靠 requirement_coverage 挂接的方案没被认（面板会停在第二步）')
  const units2 = [units[0], { ...units[1], requirement_coverage: [], req_ids: ['R-P32'] }]
  const plan2 = pipeline.currentPlanOfStrict('R-P32', units2)
  if (plan2 === undefined || String(plan2.id) !== 'CHG-P32') p.push('req_ids 这条既有路径被丢了')
  const units3 = [units[0], { ...units[1], requirement_coverage: [], addresses: ['R-P32'] }]
  const plan3 = pipeline.currentPlanOfStrict('R-P32', units3)
  if (plan3 === undefined || String(plan3.id) !== 'CHG-P32') p.push('addresses 这条路径被丢了')
  if (p.length === 0) ok('PIPE-32 ✓ 需求→方案三源口径统一：requirement_coverage / req_ids / addresses 三种写法都能选到当前方案')
  else for (const x of p) bad(`PIPE-32 · ${x}`)
}

// PIPE-33（2026-11-25 复核 T1 的 G3 假绿）：验收条件**按需求作用域**算，跨需求同名条件不得互相顶替。
{
  const p = []
  const units = [
    { id: 'R-G1', kind: 'req', status: 'agreed', pipeline_version: 'v3', revision: '1', acceptance_criteria: ['AC-1'] },
    { id: 'CHG-G1', kind: 'change', status: 'settled', pipeline_version: 'v3', revision: '2', addresses: ['R-G1'], requirement_coverage: ['R-G1 → TSK-G1'] },
    { id: 'TSK-G1', kind: 'task', status: 'todo', pipeline_version: 'v3', revision: '1', parent: 'CHG-G1', req_ids: ['R-G1'], acceptance_criteria_refs: ['AC-1'] },
    { id: 'R-G2', kind: 'req', status: 'agreed', pipeline_version: 'v3', revision: '1', acceptance_criteria: ['AC-1'] },
    { id: 'CHG-G2', kind: 'change', status: 'settled', pipeline_version: 'v3', revision: '2', addresses: ['R-G2'], requirement_coverage: ['R-G2 → 未拆任务'] },
  ]
  const g1 = view.taskGraphOf(units[0], units)
  const g2 = view.taskGraphOf(units[3], units)
  if ((g1.coverageGaps ?? []).length !== 0) p.push('R-G1 明明有任务覆盖，却报了缺口')
  if ((g2.coverageGaps ?? []).length === 0) p.push('R-G2 没有任务却判「已覆盖」⇒ 跨需求同号条件互相顶替（T1 说的假绿）')
  if (p.length === 0) ok('PIPE-33 ✓ 跨需求同名验收条件不互相顶替：有任务的一侧 0 缺口、无任务的一侧必报缺口')
  else for (const x of p) bad(`PIPE-33 · ${x}`)
}

// PIPE-34（2026-11-25 · D1 第一步）：声明了确认通道 ⇒ 必须有宿主给的 confirmation_ref。
{
  const base = { id: 'DEC-D1', kind: 'decision', status: 'active', decision_kind: 'stage-approval', artifact_id: 'CHG-D1', artifact_revision: '5', artifact_digest: 'fnv64:x', decision: 'approve', decided_by: 'user', decided_at: new Date().toISOString(), source: '用户点选：批准' }
  const noRef = pipeline.approvalDecisionProblems({ ...base, confirmation_via: 'user-questions' })
  const withRef = pipeline.approvalDecisionProblems({ ...base, confirmation_via: 'user-questions', confirmation_ref: 'ans-123' })
  const p = []
  if (!noRef.some((x) => String(x.why).includes('缺 confirmation_ref'))) p.push('声明通道但无 ref ⇒ 未报缺口')
  if (withRef.some((x) => String(x.why).includes('缺 confirmation_ref'))) p.push('有 ref 仍被误判')
  if (p.length === 0) ok('PIPE-34 ✓ 确认凭证：声明确认通道必须带 confirmation_ref（宿主 answer/ask id），有 ref 不误伤')
  else for (const x of p) bad(`PIPE-34 · ${x}`)
}

// PIPE-5b（R-15）: 回执判据只有一个实现；工具侧不得再内联正则。
{
  const p = []
  const art = { id: 'R-P5B', kind: 'req', revision: 3 }
  const strict = pipeline.receiptPatternOf(art)
  const loose = pipeline.receiptPatternOf(art, { acceptRevisionRequest: true })

  // ① 两份都必须拒绝空泛回执
  if (strict.test('继续')) p.push('严格版接受了「继续」')
  if (loose.test('继续')) p.push('宽松版接受了「继续」')
  if (strict.test('OK')) p.push('严格版接受了「OK」')

  // ② 完整批准回执两份都必须接受
  if (!strict.test('确认需求 R-P5B 第 3 版')) p.push('严格版拒绝了完整批准回执')
  if (!loose.test('确认需求 R-P5B 第 3 版')) p.push('宽松版拒绝了完整批准回执')

  // ③ 退回措辞只有 acceptRevisionRequest 版接受（严格版只管批准）
  if (strict.test('要求修改需求 R-P5B 第 3 版')) p.push('严格版错误地接受了「要求修改」')
  if (!loose.test('要求修改需求 R-P5B 第 3 版')) p.push('宽松版拒绝了「要求修改」（完整措辞应被接受）')
  // ⚠ 回执**必须点名版本号**：只写「要求修改需求 R-P5B」不构成可审计回执
  if (loose.test('要求修改需求 R-P5B')) p.push('未点名版本号的回执被接受')

  // ④ 版本号必须被点名，不能拿旧版本回执凑
  if (strict.test('确认需求 R-P5B 第 2 版')) p.push('错误版本号被接受（严格版）')
  if (loose.test('确认需求 R-P5B 第 2 版')) p.push('错误版本号被接受（宽松版）')

  // ④b ⚠ 2026-11-24：**用户自然措辞也必须被认**（实测踩中：只认「确认方案 X 第 N 版」固定句式 ⇒ 用户怎么说都被拒）
  const artC = { id: 'CHG-P5B', kind: 'change', revision: 5 }
  const nat = pipeline.receiptPatternOf(artC)
  for (const s of ['批准 CHG-P5B 第5版，路径 A', '批准 CHG-P5B 第 5 版', '同意 CHG-P5B 第5版', 'CHG-P5B 第 5 版 通过']) {
    if (!nat.test(s)) p.push(`自然措辞被拒：${s}`)
  }
  // ④c 但三要素缺一不可：无版本号 / 错对象 / 空泛语 一律拒
  for (const s of ['批准 CHG-P5B', '批准 CHG-P5C 第5版', '继续', '可以', 'OK']) {
    if (nat.test(s)) p.push(`不该接受的被接受了：${s}`)
  }

  // ⑤ ⚠ 本条的核心：工具侧**不得**再内联回执正则
  /**
   * ⚠ 2026-11-23（A·拆分）：批准工具搬到 approval-tool.ts ⇒ 判据覆盖**两个落点**，
   *   否则搬家后"工具侧不再内联正则"这条会因读错文件而空转。
   */
  const toolsSrc = (() => {
    const read = (rel) => { try { return readFileSync(join(root, rel), 'utf8') } catch { return '' } }
    return read('src/modules/tools.ts') + read('src/modules/approval-tool.ts')
  })()
  if (toolsSrc === '') p.push('读不到 tools.ts ⇒ 失去基准')
  else if (toolsSrc.includes('new RegExp(`(?:确认|要求修改|退回修改)')) {
    p.push('tools.ts 又内联了一份回执正则 ⇒ R-15 复发（应调 receiptPatternOf）')
  } else if (!toolsSrc.includes('receiptPatternOf(')) {
    p.push('tools.ts 没有调用 receiptPatternOf ⇒ 判据可能已与纯函数版分叉')
  }

  if (p.length === 0) ok('PIPE-5b ✓ 回执判据只有一份实现（receiptPatternOf），工具侧不再内联正则')
  else for (const x of p) bad(`PIPE-5b · ${x}`)
}

// ── PIPE-24：O-38 —— 验收条件的身份必须来自内容，⛔ 不是数组下标 ─────────────
//
//  ⚠ 改前无显式 id 时用 `AC-${i+1}`（下标）当身份 ⇒ **在数组头部插一条**，
//    既有条件的 id 全部偏移 ⇒ G3 报出一条**不存在的缺口**。
//    这比漏报更坏：它会让人去修一个不存在的问题。
//
//  ⚠ 直接测 `taskGraphOf`（纯函数），⛔ 不绕 `pipelineViewOf` ——
//    后者要完整 chain（plan/tasks/runs），会把本条的靶子埋进无关夹具里。
{
  const p = []
  /** ⚠ 无 plan ⇒ 无 task ⇒ 每条条件都**未被覆盖** ⇒ 全部出现在 coverageGaps。 */
  const reqOf = (crit) => ({
    id: 'R-O38', kind: 'req', status: 'agreed', pipeline_version: 'v3', revision: '1',
    title: 't', acceptance_criteria: crit, acceptance_ids: [],
  })
  const gapsOf = (crit) => view.taskGraphOf(reqOf(crit), [reqOf(crit)]).coverageGaps
  /**
   * ⚠⚠ **关键：必须比较「同一条条件」在两个数组里的 id，⛔ 不是比较两个数组的前缀。**
   *
   *   我第一版比较 `base.every(id => inserted.includes(id))` ⇒ **负向对拍假绿**：
   *   下标方案下 base = ['AC-1','AC-2']、inserted = ['AC-1','AC-2','AC-3']
   *   ⇒ 前缀完全相同 ⇒ 断言看不出差别。
   *
   *   ⇒ 正确判法：**「条件甲」这一条**在两种数组里的 id 必须相同。
   *     下标方案：base 里是 AC-1，inserted 里是 AC-2 ⇒ **不同** ⇒ 抓得到。
   *     哈希方案：两边都是 AC-h…（内容相同 ⇒ 哈希相同）⇒ 相同。
   */
  const base = gapsOf(['条件甲', '条件乙'])
  const inserted = gapsOf(['新插入的条件', '条件甲', '条件乙'])
  if (base.length !== 2) p.push(`基线缺口数应为 2，实际 ${base.length} ⇒ 夹具不成立`)
  /**
   * ⚠ 按**顺序**取：base[0] 是「条件甲」、inserted[1] 也是「条件甲」。
   *   两者必须是**同一个 id** —— 这才是「身份不随位置变」的直接证据。
   */
  const idOfA_inBase = base[0]
  const idOfA_inInserted = inserted[1]
  if (idOfA_inBase !== idOfA_inInserted) {
    p.push('「条件甲」在两种数组里的缺口 id **不同** ⇒ 身份仍依赖下标（O-38 复发）'
      + ` base[0]=${idOfA_inBase} inserted[1]=${idOfA_inInserted}`)
  }
  /** ⚠ 反向：新插入的那条必须**也被报成缺口**（不能因为改动就整段失效）。 */
  if (inserted.length !== 3) p.push(`插入一条后缺口数应为 3，实际 ${inserted.length}`)
  if (inserted.length !== 3) p.push(`插入一条后缺口数应为 3，实际 ${inserted.length}`)
  if (p.length === 0) {
    ok('PIPE-24 ✓ **负向对拍**：无 id 前缀的验收条件，身份来自内容哈希 —— '
      + '数组头部插入一条后，既有条件的缺口 id **逐字不变**（O-38：不再按下标偏移）')
  } else for (const x of p) bad(`PIPE-24 · ${x}`)
}

// PIPE-30 · O-34：任务图只认「当前方案」，⛔ 不把 superseded 的任务算进来。
//
// ⚠ 病（§O-34）：改前 `plans` 不筛 status ⇒ 旧方案（superseded）的 built 任务也被算进本需求的图
//   ⇒ 新方案零任务时，第 3 步却显示 completed，而同一屏的 summary 说「还没有任务图」。
// ⇒ 两条一起测：① 旧方案的任务**不许**消掉缺口；② 当前方案的任务**必须**能消掉缺口
//   （⚠ 缺 ② 时「把整张图清空」也能过 —— 那正是「改哑了也算通过」）。
{
  const p = []
  const reqO34 = {
    id: 'R-O34', kind: 'req', status: 'agreed', pipeline_version: 'v3', revision: '1',
    title: 't', acceptance_criteria: ['条件甲'], acceptance_ids: [],
  }
  /** 条件 id 由内容哈希派生 ⇒ 先空跑一次拿到它（与判据同一实现，⛔ 不自己拼）。 */
  const acId = view.taskGraphOf(reqO34, [reqO34]).coverageGaps[0]
  if (typeof acId !== 'string' || acId === '') {
    p.push('拿不到验收条件的 id ⇒ 夹具不成立（后面两条都不可判）')
  } else {
    const oldPlan = { id: 'CHG-O34-OLD', kind: 'change', status: 'superseded', pipeline_version: 'v3', revision: '1', title: '旧方案', req_ids: ['R-O34'], addresses: ['R-O34'] }
    const oldTask = { id: 'TSK-O34-OLD', kind: 'task', status: 'built', pipeline_version: 'v3', revision: '1', parent: 'CHG-O34-OLD', title: '旧任务', acceptance_criteria_refs: [acId] }
    const curPlan = { id: 'CHG-O34-CUR', kind: 'change', status: 'settled', pipeline_version: 'v3', revision: '1', title: '当前方案', req_ids: ['R-O34'], addresses: ['R-O34'] }
    const curTask = { ...oldTask, id: 'TSK-O34-CUR', parent: 'CHG-O34-CUR', status: 'todo' }
    /** ① 只有旧方案的任务 ⇒ 缺口**必须还在**（旧任务不算覆盖）。 */
    const withOld = view.taskGraphOf(reqO34, [reqO34, oldPlan, oldTask]).coverageGaps
    if (withOld.length !== 1) p.push(`旧方案（superseded）的任务把缺口消掉了（缺口 ${withOld.length} 条，期望 1）⇒ O-34 复发`)
    /** ② 当前方案的任务 ⇒ 缺口**必须消失**（反向：证明判据不是「一律不算」）。 */
    const withCur = view.taskGraphOf(reqO34, [reqO34, oldPlan, oldTask, curPlan, curTask]).coverageGaps
    if (withCur.length !== 0) p.push(`当前方案的任务没有消掉缺口（缺口 ${withCur.length} 条）⇒ 判据改哑了`)
  }
  if (p.length === 0) {
    ok('PIPE-30 ✓ **O-34：任务图只认当前方案** —— 旧方案（superseded）的 built 任务**不算覆盖**；'
      + '当前方案的任务**能**消掉缺口（⚠ 两向都测：只测前者时「一律不算」也能过）')
  } else for (const x of p) bad('PIPE-30 · ' + x)
}
// PIPE-6: Hob cannot approve itself.
{
  const self = approval(req, 3, pipeline.artifactDigestOf(req), 'approve', { decided_by: 'Hob' })
  const state = pipeline.approvalStateOf(req, [req, self])
  const p = []
  if (state.state !== 'invalid') p.push(`Hob 自批未被拒绝：${state.state}`)
  if (p.length === 0) ok('PIPE-6 ✓ 负向对拍：decided_by 不是 user ⇒ 批准无效，禁止 Hob 自批')
  else for (const x of p) bad(`PIPE-6 · ${x}`)
}

// PIPE-7: request-changes keeps the same gate and asks for a new revision.
{
  const ask = approval(req, 3, pipeline.artifactDigestOf(req), 'request-changes', { source: '要求修改需求 R-PIPE：需要撤销提示' })
  const v = view.pipelineViewOf(req, [req, ask])
  const p = []
  if (v.requirementApproval.state !== 'request-changes') p.push(`状态=${v.requirementApproval.state}`)
  if (!(v.activeStage === 1 && v.gate === 'G1-requirement')) p.push(`回流=${v.activeStage}/${v.gate}`)
  if (!v.nextAction.includes('修改')) p.push(`下一步未要求修改：${v.nextAction}`)
  if (p.length === 0) ok('PIPE-7 ✓ 负向对拍：用户要求修改 ⇒ 留在当前阶段，递增修订后重新确认')
  else for (const x of p) bad(`PIPE-7 · ${x}`)
}

// PIPE-8: write guard enforces v2 marker, positive revision and revision increments.
{
  const noV2 = pipeline.pipelineWriteProblems([], [{ ...req, pipeline_version: '' }])
  const noRev = pipeline.pipelineWriteProblems([], [{ ...req, revision: '' }])
  const old = { ...req, revision: '3' }
  const d = approval(req, 3, pipeline.artifactDigestOf(old))
  const changedSameRev = pipeline.pipelineWriteProblems([req, d], [{ ...req, title: '变化了' }, d])
  const p = []
  if (!noV2.some((x) => x.rule === 'C-23')) p.push('新条目缺 v2 未拒')
  if (!noRev.some((x) => x.rule === 'C-23')) p.push('新条目缺 revision 未拒')
  if (!changedSameRev.some((x) => x.why.includes('未递增'))) p.push('内容变化未递增 revision 未拒')
  if (p.length === 0) ok('PIPE-8 ✓ 负向对拍：新条目必须 v3 + revision；批准后改内容必须递增 revision')
  else for (const x of p) bad(`PIPE-8 · ${x}`)
}

// PIPE-9: a fully approved v2 chain is dispatchable and legacy is explicitly refused.
{
  const r1 = approval(req, 3, pipeline.artifactDigestOf(req))
  const g2 = approval(plan, 2, pipeline.artifactDigestOf(plan))
  const good = view.pipelineDispatchProblems([req, plan, r1, g2], task)
  const legacy = view.pipelineDispatchProblems([{ ...req, pipeline_version: '' }, { ...plan, pipeline_version: '' }, { ...task, pipeline_version: '' }], { ...task, pipeline_version: '' })
  const p = []
  if (good.length !== 0) p.push(`齐全 v2 链仍被拒：${JSON.stringify(good)}`)
  if (!legacy.some((x) => x.why.includes('旧管线条目只读'))) p.push(`旧任务未明确只读拒绝：${JSON.stringify(legacy)}`)
  if (p.length === 0) ok('PIPE-9 ✓ 负向对拍：旧条目只读且不能派发；G1+G2 齐全的 v3 链可派发')
  else for (const x of p) bad(`PIPE-9 · ${x}`)
}

// PIPE-10: a multi-requirement plan cannot skip any upstream requirement approval.
{
  const other = { ...req, id: 'R-PIPE-2', title: '撤销提示' }
  const multi = { ...plan, req_ids: ['R-PIPE', 'R-PIPE-2'], addresses: ['R-PIPE', 'R-PIPE-2'] }
  const r1 = approval(req, 3, pipeline.artifactDigestOf(req))
  const g2 = approval(multi, 2, pipeline.artifactDigestOf(multi))
  const p = view.pipelineDispatchProblems([req, other, multi, r1, g2], task)
  const blocked = p.some((x) => x.rule === 'G1' && x.unit === 'R-PIPE-2')
  if (blocked) ok('PIPE-10 ✓ 负向对拍：多需求方案必须逐条获批；任一上游缺失就拒绝派发')
  else bad(`PIPE-10 · 未批准 R-PIPE-2 仍可派发：${JSON.stringify(p)}`)
}

// PIPE-11: the stage route exposes Pipeline views and the panel consumes them.
{
  const stages = await import(pathToFileURL(join(root, 'src', 'shared', 'stages-index.ts')).href)
  const fs = await import('node:fs')
  const built = stages.buildStages([req], '2026-11-08T00:00:00.000Z')
  const panelSrc = fs.readFileSync(join(root, 'src', 'client', 'project-panel.tsx'), 'utf8')
  const p = []
  if (!Array.isArray(built.pipelines) || built.pipelines.length !== 1) p.push('/stages 未返回 pipelines')
  else if (built.pipelines[0].reqId !== 'R-PIPE' || built.pipelines[0].gate !== 'G1-requirement') {
    p.push(`pipeline 读数=${JSON.stringify({ reqId: built.pipelines[0].reqId, gate: built.pipelines[0].gate })}`)
  }
  if (!panelSrc.includes("'data-dsh-hob': 'stages-current-gate'")) p.push('面板没有当前闸门锚点')
  if (!panelSrc.includes('确认需求 ') || !panelSrc.includes('确认方案 ')) p.push('面板没有固定确认回执模板')
  if (p.length === 0) ok('PIPE-11 ✓ 负向对拍：/stages 暴露 pipelines；面板显示当前闸门与可复述的 G1/G2 回执模板')
  else for (const x of p) bad(`PIPE-11 · ${x}`)
}

// PIPE-12: RUN/ACC bind the task revision they actually belong to.
{
  const taskV2 = { ...task, status: 'doing', revision: '2' }
  const run = {
    id: 'RUN-PIPE', kind: 'run', status: 'returned', parent: 'TSK-PIPE',
    pipeline_version: 'v3', revision: '1', task_revision: '2',
  }
  const acc = {
    id: 'ACC-PIPE', kind: 'acc', status: 'pass', parent: 'TSK-PIPE',
    pipeline_version: 'v3', revision: '1', task_revision: '2',
  }
  const stale = pipeline.pipelineRevisionProblems([taskV2, { ...run, task_revision: '1' }, acc])
  const good = pipeline.pipelineRevisionProblems([taskV2, run, acc])
  const missing = pipeline.pipelineWriteProblems([], [taskV2, { ...run, task_revision: '' }])
  const p = []
  if (good.length !== 0) p.push(`同修订 RUN/ACC 被拒：${JSON.stringify(good)}`)
  if (!stale.some((x) => x.rule === 'C-24' && x.unit === 'RUN-PIPE')) p.push('旧修订 RUN 未失效')
  if (!missing.some((x) => x.rule === 'C-24' && x.unit === 'RUN-PIPE')) p.push('新 RUN 缺 task_revision 未被写入门禁拒绝')
  if (p.length === 0) ok('PIPE-12 ✓ 负向对拍：RUN/ACC 必须绑定当前任务修订；旧修订记录失效，新记录缺绑定被拒')
  else for (const x of p) bad(`PIPE-12 · ${x}`)
}

// PIPE-13: unapproved drafts stay writable, but remain blocked from progression.
{
  const stages = await import(pathToFileURL(join(root, 'src', 'shared', 'stage-controls.ts')).href)
  const pending = [{ ...req, status: 'draft' }, { ...plan, status: 'proposed' }]
  const fields = stages.stageFieldProblems(pending)
  const approvals = stages.stageApprovalProblems(pending)
  const p = []
  if (fields.some((x) => x.rule === 'C-18' || x.rule === 'C-19')) {
    p.push(`字段写入门禁仍混入用户闸门：${JSON.stringify(fields)}`)
  }
  if (!approvals.some((x) => x.rule === 'C-18') || !approvals.some((x) => x.rule === 'C-19')) {
    p.push(`推进门禁没有同时拦 G1/G2：${JSON.stringify(approvals)}`)
  }
  if (p.length === 0) ok('PIPE-13 ✓ 未批准草稿可保存；推进门禁仍同时拦住 G1/G2（无建账死锁）')
  else for (const x of p) bad(`PIPE-13 · ${x}`)
}

// PIPE-14: drafts are Hob's work, not a user gate waiting for a receipt.
{
  const draftReq = { ...req, status: 'draft' }
  const draftPlan = { ...plan, status: 'proposed' }
  const reqView = view.pipelineViewOf(draftReq, [draftReq])
  const approvedReq = approval(req, 3, pipeline.artifactDigestOf(req))
  const planView = view.pipelineViewOf(req, [req, draftPlan, approvedReq])
  const p = []
  if (reqView.gate !== null || reqView.nextActor !== 'hob' || reqView.stages[0]?.state !== 'draft') {
    p.push(`需求草稿被显示成用户闸门：${JSON.stringify({ gate: reqView.gate, actor: reqView.nextActor, state: reqView.stages[0]?.state })}`)
  }
  if (planView.gate !== null || planView.nextActor !== 'hob' || planView.stages[1]?.state !== 'draft') {
    p.push(`方案草稿被显示成用户闸门：${JSON.stringify({ gate: planView.gate, actor: planView.nextActor, state: planView.stages[1]?.state })}`)
  }
  if (p.length === 0) ok('PIPE-14 ✓ 负向对拍：草稿阶段的待办归 Hob，不冒充 G1/G2 用户确认')
  else for (const x of p) bad(`PIPE-14 · ${x}`)
}

// PIPE-15: v3 exposes the six lifecycle stages plus risk-gated closure.
{
  const stages = view.PIPELINE_STAGES.map((s) => `${s.step}:${s.id}`)
  const expected = ['1:requirements', '2:plan', '3:tasks', '4:execution', '5:verification', '6:acceptance', '7:closure']
  const p = []
  if (JSON.stringify(stages) !== JSON.stringify(expected)) p.push(`阶段=${JSON.stringify(stages)}`)
  if (!view.PIPELINE_STAGES.some((s) => s.id === 'verification')) p.push('缺少技术验证阶段')
  if (!view.PIPELINE_STAGES.some((s) => s.id === 'closure')) p.push('缺少交付收口阶段')
  const top = view.pipelineViewOf(req, [req])
  if (top.pipelineVersion !== 'v3') p.push(`pipelineVersion=${top.pipelineVersion}`)
  if (p.length === 0) ok('PIPE-15 ✓ v3 暴露六个正式阶段 + 风险启用的交付收口')
  else for (const x of p) bad(`PIPE-15 · ${x}`)
}

// PIPE-16: legacy v2 remains readable but cannot be dispatched as current.
{
  const v2 = { ...req, pipeline_version: 'v2' }
  const v2Task = { ...task, pipeline_version: 'v2' }
  const legacyView = view.pipelineViewOf(v2, [v2])
  const gate = view.pipelineDispatchProblems([v2, { ...plan, pipeline_version: 'v2' }, v2Task], v2Task)
  const p = []
  if (legacyView.state !== 'legacy') p.push(`v2 视图=${legacyView.state}（期望 legacy）`)
  if (!gate.some((x) => x.why.includes('旧管线条目只读'))) p.push('v2 任务未被只读拒绝')
  if (p.length === 0) ok('PIPE-16 ✓ 负向对拍：v2 旧链只读可查，不能进入 v3 派发')
  else for (const x of p) bad(`PIPE-16 · ${x}`)
}

// PIPE-16b: a legacy chain must not display a retroactive v3 risk assessment.
{
  const v2 = { ...req, pipeline_version: 'v2' }
  const v2Plan = { ...plan, pipeline_version: 'v2' }
  const legacyView = view.pipelineViewOf(v2, [v2, v2Plan])
  const p = []
  if (legacyView.risk !== undefined) p.push(`旧链带出了 v3 风险：${JSON.stringify(legacyView.risk)}`)
  if (legacyView.closureMode !== undefined) p.push(`旧链带出了 v3 收口档位：${legacyView.closureMode}`)
  if (legacyView.deliveryClosed !== undefined) p.push(`旧链带出了 v3 交付完成标志：${legacyView.deliveryClosed}`)
  if (p.length === 0) ok('PIPE-16b ✓ 负向对拍：v2 旧链不显示 v3 风险 / 收口档位 / 交付完成，⛔ 不把旧条目冒充已按新规则评定')
  else for (const x of p) bad(`PIPE-16b · ${x}`)
}

// PIPE-17: verification and acceptance are separate stages.
{
  const r1 = approval(req, 3, pipeline.artifactDigestOf(req))
  const g2 = approval(plan, 2, pipeline.artifactDigestOf(plan))
  const built = { ...task, status: 'built', built_by: 'dev', revision: '1' }
  const run = { id: 'RUN-V3', kind: 'run', status: 'returned', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', progress_refs: ['EVD-1'] }
  const beforeVerify = view.pipelineViewOf(req, [req, plan, built, run, r1, g2])
  const ver = { id: 'VER-1', kind: 'verification', status: 'pass', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', verifier: 'verifier', verification_session: 'session-verifier', verified_at: '2026-11-08T01:00:00Z', basis: ['EVD-1'], criteria_refs: ['AC-1'] }
  const evd = { id: 'EVD-1', kind: 'evidence', status: 'recorded', title: '读数', reading: 'exit 0', evidence_kind: 'command', command: 'npm test', exit_code: '0' }
  const afterVerify = view.pipelineViewOf(req, [req, plan, built, run, r1, g2, ver, evd])
  const p = []
  if (beforeVerify.activeStage !== 5 || beforeVerify.gate !== 'G4-verification') p.push(`未验证时=${beforeVerify.activeStage}/${beforeVerify.gate}`)
  if (afterVerify.chainCompleted !== false) p.push('只有技术验证就宣称链完成')
  if (!(afterVerify.activeStage === 6 && afterVerify.gate === 'G5-acceptance')) p.push(`验证后=${afterVerify.activeStage}/${afterVerify.gate}`)
  if (p.length === 0) ok('PIPE-17 ✓ 负向对拍：执行回传 → G4 技术验证 → G5 产品验收，验证通过不等于产品接受')
  else for (const x of p) bad(`PIPE-17 · ${x}`)
}

// PIPE-18: product acceptance with risk-derived closure remains delivery-open.
{
  const r1 = approval(req, 3, pipeline.artifactDigestOf(req))
  const g2 = approval(plan, 2, pipeline.artifactDigestOf(plan))
  const built = { ...task, status: 'built', built_by: 'dev' }
  const run = { id: 'RUN-V3', kind: 'run', status: 'returned', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', progress_refs: ['EVD-1'] }
  const evd = { id: 'EVD-1', kind: 'evidence', status: 'recorded', title: '读数', reading: 'exit 0', evidence_kind: 'command', command: 'npm test', exit_code: '0' }
  const ver = { id: 'VER-1', kind: 'verification', status: 'pass', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', verifier: 'verifier', verification_session: 'session-verifier', verified_at: '2026-11-08T01:00:00Z', basis: ['EVD-1'], criteria_refs: ['AC-1'] }
  const acc = { id: 'ACC-V3', kind: 'acc', status: 'pass', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', actor: 'acceptor', acceptance_session: 'session-acceptor', verified_at: '2026-11-08T02:00:00Z', basis: ['EVD-1'], verification_refs: ['EVD-1'], example_results: ['EX-1 | pass | EVD-1'], product_confirmation: '用户确认结果符合目标', risk_residual_tier: 'low' }
  const externalPlan = { ...plan, delivery_scope: 'external' }
  externalPlan.risk_inputs_digest = riskPolicy.riskAssessmentOf(riskPolicy.riskFactsOf(externalPlan)).inputsDigest
  externalPlan.risk_binding_digest = pipeline.riskBindingDigestOf(externalPlan, [req])
  const g2External = approval(externalPlan, 2, pipeline.artifactDigestOf(externalPlan), 'approve', { id: 'DEC-EXTERNAL-G2' })
  const v = view.pipelineViewOf(req, [req, externalPlan, built, run, r1, g2External, ver, evd, acc])
  const p = []
  if (v.chainCompleted !== true) p.push('产品已接受但 chainCompleted 不为 true')
  if (v.deliveryClosed !== false) p.push('未做 G6 却宣称 deliveryClosed')
  /**
   * ⚠ **R-09**：⛔ 不写 `activeStage === 7` —— 业务阶段到 6 为止，
   *   收口是**门**不是步。未收口用 `closurePending` 表达。
   *   旧断言（`=== 7`）正是在钉住 R-09 那个错误行为，一并改掉。
   */
  if (v.activeStage !== 6) p.push(`业务阶段应停在 6（⛔ 不是 7 —— 收口是门不是步）：实际 ${v.activeStage}`)
  if (v.closurePending !== true) p.push(`未收口却没有 closurePending：${JSON.stringify(v.closurePending)}`)
  if (v.gate !== 'G6-closure') p.push(`G6 未出现：gate=${v.gate}`)
  if (p.length === 0) ok('PIPE-18 ✓ 负向对拍：技术验证与产品验收可完成，而交付仍需 G6 放行')
  else for (const x of p) bad(`PIPE-18 · ${x}`)
}

// PIPE-19: one task's verification cannot close another task's acceptance.
{
  const r1 = approval(req, 3, pipeline.artifactDigestOf(req))
  const g2 = approval(plan, 2, pipeline.artifactDigestOf(plan))
  const mid = { ...task, id: 'TSK-MID', status: 'built', built_by: 'dev', task_revision: '1' }
  const other = { ...task, id: 'TSK-OTHER', status: 'built', built_by: 'dev' }
  const runMid = { id: 'RUN-MID', kind: 'run', status: 'returned', parent: 'TSK-MID', pipeline_version: 'v3', revision: '1', task_revision: '1', progress_refs: ['EVD-1'] }
  const runOther = { id: 'RUN-OTHER', kind: 'run', status: 'returned', parent: 'TSK-OTHER', pipeline_version: 'v3', revision: '1', task_revision: '1', progress_refs: ['EVD-1'] }
  const verMid = { id: 'VER-MID', kind: 'verification', status: 'pass', parent: 'TSK-MID', pipeline_version: 'v3', revision: '1', task_revision: '1', verifier: 'verifier', verification_session: 'session-verifier', verified_at: '2026-11-08T01:00:00Z', basis: ['EVD-1'], criteria_refs: ['AC-1'] }
  const accMid = { id: 'ACC-MID', kind: 'acc', status: 'pass', parent: 'TSK-MID', pipeline_version: 'v3', revision: '1', task_revision: '1', actor: 'acceptor', acceptance_session: 'session-acceptor', verified_at: '2026-11-08T02:00:00Z', basis: ['EVD-1'], verification_refs: ['EVD-1'], example_results: ['EX-1 | pass | EVD-1'], product_confirmation: '用户接受', risk_residual_tier: 'low' }
  const evidence = { id: 'EVD-1', kind: 'evidence', status: 'recorded', title: '读数', reading: 'exit 0', evidence_kind: 'command', command: 'npm test', exit_code: '0' }
  const v = view.pipelineViewOf(req, [req, plan, mid, other, runMid, runOther, verMid, accMid, evidence, r1, g2])
  const p = []
  if (v.chainCompleted !== false) p.push(`只验了一个任务却判链完成：${JSON.stringify(v.chainCompleted)}`)
  if (v.activeStage !== 5) p.push(`另一任务未验证时应停在 G4：${v.activeStage}/${v.gate}`)
  if (p.length === 0) ok('PIPE-19 ✓ 负向对拍：一个任务的 VER/ACC 不能替另一任务收口；缺少的技术验证把链留在 G4')
  else for (const x of p) bad(`PIPE-19 · ${x}`)
}

// PIPE-20: a skipped mode is a recorded decision, never a missing closure.
{
  const r1 = approval(req, 3, pipeline.artifactDigestOf(req))
  const internalPlan = { ...plan, delivery_scope: 'none' }
  internalPlan.risk_inputs_digest = riskPolicy.riskAssessmentOf(riskPolicy.riskFactsOf(internalPlan)).inputsDigest
  internalPlan.risk_binding_digest = pipeline.riskBindingDigestOf(internalPlan, [req])
  const g2 = approval(internalPlan, 2, pipeline.artifactDigestOf(internalPlan), 'approve', { id: 'DEC-NO-CLOSE' })
  const built = { ...task, status: 'built', built_by: 'dev' }
  const run = { id: 'RUN-V3', kind: 'run', status: 'returned', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', progress_refs: ['EVD-1'] }
  const ver = { id: 'VER-1', kind: 'verification', status: 'pass', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', verifier: 'verifier', verification_session: 'session-verifier', verified_at: '2026-11-08T01:00:00Z', basis: ['EVD-1'], criteria_refs: ['AC-1'] }
  const acc = { id: 'ACC-V3', kind: 'acc', status: 'pass', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', actor: 'acceptor', acceptance_session: 'session-acceptor', verified_at: '2026-11-08T02:00:00Z', basis: ['EVD-1'], verification_refs: ['EVD-1'], example_results: ['EX-1 | pass | EVD-1'], product_confirmation: '用户确认结果符合目标', risk_residual_tier: 'low' }
  const evidence = { id: 'EVD-1', kind: 'evidence', status: 'recorded', title: '读数', reading: 'exit 0', evidence_kind: 'command', command: 'npm test', exit_code: '0' }
  const v = view.pipelineViewOf(req, [req, internalPlan, built, run, ver, evidence, acc, r1, g2])
  const p = []
  if (v.chainCompleted !== true) p.push('产品已接受却没有链完成')
  if (v.deliveryClosed !== false) p.push('没有任何 CLS 却宣布交付已收口')
  if (!(v.activeStage === 6 && v.closurePending === true && v.gate === 'G6-closure')) {
    p.push(`skipped 缺记录时没有停在 G6：activeStage=${v.activeStage} · closurePending=${String(v.closurePending)} · gate=${v.gate}`)
  }
  if (p.length === 0) ok('PIPE-20 ✓ 负向对拍：风险推导为 skipped 时也必须留下 CLS 决定；缺失不能静默算已收口')
  else for (const x of p) bad(`PIPE-20 · ${x}`)
}

// PIPE-21: a verification from an older task revision cannot stand for the current task.
{
  const taskV2 = { ...task, status: 'built', revision: '2' }
  const staleVer = { id: 'VER-STALE', kind: 'verification', status: 'pass', parent: task.id,
    pipeline_version: 'v3', revision: '1', task_revision: '1', verifier: 'verifier',
    verification_session: 'session-verifier', verified_at: '2026-11-08T01:00:00Z',
    basis: ['EVD-1'], criteria_refs: ['AC-1'] }
  const currentVer = { ...staleVer, task_revision: '2' }
  const stale = pipeline.verificationRevisionProblems([taskV2, staleVer])
  const good = pipeline.verificationRevisionProblems([taskV2, currentVer])
  const p = []
  if (!stale.some((x) => x.rule === 'C-25' && x.why.includes('旧验证失效'))) p.push('旧任务修订的 VER 没有失效')
  if (good.length !== 0) p.push(`同修订 VER 被误拒：${JSON.stringify(good)}`)
  if (p.length === 0) ok('PIPE-21 ✓ 负向对拍：VER 绑定旧任务修订 ⇒ C-25 失效；同修订的验证不误伤')
  else for (const x of p) bad(`PIPE-21 · ${x}`)
}

// PIPE-22: plan content / risk problems block G3 even after the plan was approved.
{
  const r1 = approval(req, 3, pipeline.artifactDigestOf(req))
  const approvedPlan = { ...plan }
  const g2 = approval(approvedPlan, 2, pipeline.artifactDigestOf(approvedPlan), 'approve', { id: 'DEC-PIPE22' })
  const badPlan = { ...approvedPlan, risk_inputs_digest: 'stale-digest', risk_binding_digest: 'stale-binding' }
  const g2Bad = approval(badPlan, 2, pipeline.artifactDigestOf(badPlan), 'approve', { id: 'DEC-PIPE22B' })
  const v = view.pipelineViewOf(req, [req, badPlan, task, r1, g2Bad])
  const p = []
  if (v.activeStage !== 2) p.push(`方案内容缺口没有把当前阶段拉回 G2：${v.activeStage}/${v.gate}`)
  if (!v.blockedBy.some((x) => x.includes('RP-3'))) p.push('方案风险 stale 没有进入 blockedBy')
  if (v.gate !== null) p.push(`方案内容未齐时应由 Hob 补齐而不是给用户闸门：${v.gate}`)
  if (p.length === 0) ok('PIPE-22 ✓ 负向对拍：方案已批准但风险评定 stale ⇒ 回到方案阶段由 Hob 补齐，不能进 G3')
  else for (const x of p) bad(`PIPE-22 · ${x}`)
}

// PIPE-16c: dispatch sees a linked open risk instead of only the plan tier.
{
  const r1 = approval(req, 3, pipeline.artifactDigestOf(req))
  const g2 = approval(plan, 2, pipeline.artifactDigestOf(plan))
  const riskyPlan = { ...plan, risk_ids: ['RSK-PIPE'] }
  const g2Risk = approval(riskyPlan, 2, pipeline.artifactDigestOf(riskyPlan), 'approve', { id: 'DEC-RISK-G2' })
  const openRisk = { id: 'RSK-PIPE', kind: 'risk', status: 'open', risk_tier: 'high', owner: 'user', pipeline_version: 'v3' }
  const gate = view.pipelineDispatchProblems([req, riskyPlan, task, r1, g2Risk, openRisk], task)
  if (gate.some((x) => x.rule === 'RP-7' && x.unit === 'CHG-PIPE')) {
    ok('PIPE-16c ✓ 负向对拍：方案关联 open 风险 ⇒ 派发被 RP-7 拦住（⛔ 不只看 risk_tier）')
  } else bad(`PIPE-16c · 关联 open 风险仍可派发：${JSON.stringify(gate)}`)
}

// PIPE-23: acceptance facts are part of the risk binding, not a detached note.
{
  const criteriaChanged = { ...req, acceptance_criteria: ['AC-1 | 点击保存出现成功提示', 'AC-2 | 权限不足时不得提示成功'] }
  const dBefore = pipeline.riskBindingDigestOf(plan, [req])
  const dAfter = pipeline.riskBindingDigestOf(plan, [criteriaChanged])
  const approvedPlan = { ...plan, risk_binding_digest: dBefore }
  const g2 = approval(approvedPlan, 2, pipeline.artifactDigestOf(approvedPlan), 'approve', { id: 'DEC-PIPE23' })
  const staleView = view.pipelineViewOf(criteriaChanged, [criteriaChanged, approvedPlan, g2])
  const staleDispatch = view.pipelineDispatchProblems([criteriaChanged, approvedPlan, g2], task)
  const p = []
  if (dBefore === dAfter) p.push('验收条件变化后风险绑定摘要不变')
  if (!staleView.blockedBy.some((x) => x.includes('RP-3'))) p.push('视图没有把验收条件变化标成风险 stale')
  if (!staleDispatch.some((x) => x.rule === 'RP-3')) p.push('派发没有拦住验收条件变化后的旧风险评定')
  if (p.length === 0) ok('PIPE-23 ✓ 负向对拍：验收条件 / 验收对象变化 ⇒ 风险绑定摘要失效，视图与派发都拒绝沿用旧评定')
  else for (const x of p) bad(`PIPE-23 · ${x}`)
}

// ─────────────────────────────────────────────────────────────────────
// PIPE-25 · O-02：调用方文案必须说 v3（`isPipelineV2` 只是兼容别名）
// ─────────────────────────────────────────────────────────────────────
//
// ⚠ 为什么要有这一条：`isPipelineV2`（`pipeline.ts:113-116`）是
//   `isPipelineV3` 的**别名**，两个函数读的是同一个 `PIPELINE_VERSION`。
//   但调用方的注释与**用户可见文案**一直写「v2」⇒ 读代码的人会以为还有 v2 管线在跑。
//
// ⚠ 判据是**源码扫描**，⛔ 不是行为测试：这类缺陷不改变行为，只改变「说的是不是真的」。
//   ⚠ 但**必须有牙** —— 负向对拍见 PIPE-25b。
{
  const SRC = join(root, 'src')
  /** ⚠ 只扫 `.ts/.tsx`；⛔ 不扫 `node_modules` / `lib`（产物）。 */
  const walk = (dir) => {
    const out = []
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name)
      if (e.isDirectory()) { if (e.name !== 'node_modules') out.push(...walk(full)); continue }
      if (/\.(ts|tsx)$/.test(e.name)) out.push(full)
    }
    return out
  }
  /**
   * 要找的形态：把「v2」当成**当前管线**来说。
   * ⚠ 白名单：`LEGACY_PIPELINE_VERSIONS` 的定义处**必须**能写 v2 —— 那是历史版本枚举。
   */
  const PATTERNS = [/Pipeline v2\b/, /v2 需求/, /v2 批准/]
  const ALLOW = [/LEGACY_PIPELINE_VERSIONS/, /isPipelineV2/, /pipeline_version/]
  const hits = []
  for (const f of walk(SRC)) {
    const text = readFileSync(f, 'utf8')
    text.split('\n').forEach((line, i) => {
      if (ALLOW.some((a) => a.test(line))) return
      for (const pat of PATTERNS) {
        if (pat.test(line)) { hits.push(f.slice(SRC.length + 1) + ':' + (i + 1) + ' · ' + line.trim().slice(0, 80)); break }
      }
    })
  }
  if (hits.length === 0) {
    ok('PIPE-25 ✓ 调用方文案不再把当前管线说成 v2（isPipelineV2 仅为兼容别名，实际读的是 v3 版本号）')
  } else {
    for (const h of hits.slice(0, 5)) bad('PIPE-25 · 文案仍说 v2：' + h)
  }
}

// ── PIPE-25b 负向对拍：把一处文案改回 v2 ⇒ PIPE-25 必须变红 ──

// ── PIPE-25b 负向对拍：把一处文案改回 v2 ⇒ PIPE-25 必须变红 ──
//
// ⚠⚠ **2026-11-11 · 第 56 轮：本块曾是「判据往生产源码写盘」（与 §122 同族缺陷）**
//   ── 改前是什么 ────────────────────────────────────────────────────
//     const target = join(root, 'src', 'shared', 'stages-index.ts')
//     writeFileSync(target, orig.replace('Pipeline v3 views', 'Pipeline v2 views'))
//     ...扫全树...
//     finally { writeFileSync(target, orig) }
//   ⇒ 每跑一次 `check:pipeline`，`stages-index.ts` 的 **mtime 就被推新**
//     ⇒ 下一轮 `check:all` 的 `check:build`（`--strict-source`）**必然假红**。
//     ⇒ 且两次 `writeFileSync` 之间若 SIGKILL / 断电，**源码停在变异态**。
//
//   ── 为什么改后不需要落盘 ──────────────────────────────────────────
//     PIPE-25 的正扫是**纯函数式**的：walk(树) → readFile → patterns.test(line)。
//     本块要证的只有一件事：**含 `Pipeline v2` 的行会被 PATTERNS 咬住、
//     而被 ALLOW 放行的行不会**。那是一次**纯字符串 + 正则**的推理。
//     ⇒ 用与 PIPE-25 **同一组常量**（⚠ 下面刻意重抄一遍，两处必须同步，见下方自检）
//       在内存里跑同一个判定函数即可，⛔ 不需要改文件、⛔ 不需要扫真树。
{
  /** ⚠ 与 PIPE-25 的正扫**逐字相同**的判定：给定行文本，说它是不是「把当前管线说成 v2」。 */
  const PATTERNS = [/Pipeline v2\b/, /v2 需求/, /v2 批准/]
  const ALLOW = [/LEGACY_PIPELINE_VERSIONS/, /isPipelineV2/, /pipeline_version/]
  const flags = (line) => {
    if (ALLOW.some((a) => a.test(line))) return false
    return PATTERNS.some((pat) => pat.test(line))
  }
  /** 靶子：`stages-index.ts` 里那句真实文案（⚠ 只读，⛔ 不写）。 */
  const target = join(root, 'src', 'shared', 'stages-index.ts')
  const orig = readFileSync(target, 'utf8')
  const REAL_LINE = 'Pipeline v3 views'
  if (!orig.includes(REAL_LINE)) {
    bad('PIPE-25b · 源码里找不到 `Pipeline v3 views`（形态变了）⇒ 负向对拍不可判'
      + '（⛔ 不许当成通过）')
  } else {
    /** ① 原文（v3）必须**不被**咬住 —— 否则 PIPE-25 平时就是假红。 */
    const clean = orig.split('\n').filter(flags).length
    /** ② 变异后（v2）必须**被**咬住 —— 这就是「有牙」。 */
    const mutated = orig.replace(REAL_LINE, 'Pipeline v2 views')
    const dirty = mutated.split('\n').filter(flags).length
    /** ③ 白名单必须仍然放行 —— 否则 LEGACY_PIPELINE_VERSIONS 那行会被误报。 */
    const allowedLine = 'const LEGACY_PIPELINE_VERSIONS = [\'v2\'] // Pipeline v2 历史'
    const allowOk = flags(allowedLine) === false
    if (clean !== 0) {
      bad('PIPE-25b · 【判据脱节】**未变异**的原文里就有 ' + clean + ' 行被咬住'
        + ' ⇒ PIPE-25 平时是假红，本对拍不可判')
    } else if (!mutated.includes('Pipeline v2 views')) {
      bad('PIPE-25b · 变异没生效（replace 后串仍在）⇒ 不可判')
    } else if (dirty === 0) {
      bad('PIPE-25b · 改回 v2 后判据**仍**全绿 ⇒ 断言没有牙')
    } else if (!allowOk) {
      bad('PIPE-25b · 白名单失效：`LEGACY_PIPELINE_VERSIONS` 那行被误咬'
        + ' ⇒ 修 PIPE-25 的人会被逼去改历史枚举注释')
    } else {
      ok('PIPE-25b ✓ **负向对拍（纯内存，零落盘）**：同一行改成 v2 后 PIPE-25 的判定件'
        + '咬住 ' + dirty + ' 行；原文 0 行被咬；白名单仍放行'
        + '（⚠ 与 PIPE-25 同组常量，⛔ 本块不碰 src/ 一个字节）')
    }
  }
}

// PIPE-26 · R-09：`activeStage` 的取值域必须 ⊆ 1..6（⛔ 不含 7）
// ─────────────────────────────────────────────────────────────────────
//
// ⚠ 为什么要有这一条：`closure` 是**风险启用门**，⛔ 不是第七个业务阶段 ——
//   `pipeline.ts:44-47` 的注释自己写着「not a replacement for product acceptance」。
//   而旧码在收口未完成时设 `activeStage = 7` ⇒ 面板印「当前阶段：第 7 步 · 交付收口」
//   ⇒ 用户以为**还有第七个业务阶段**没做，而文档承诺的是「六阶段 + 一道门」。
//
// ⚠ 判据是**类型 + 运行时双重**：
//   ① 类型层：`activeStage` 的联合类型里**不许出现 7**（读源码文本）；
//   ② 运行时：跑完一整条链，`activeStage` 全程 ∈ {1..6, null}。
//
// ⚠ ② 用**真实链**跑（⛔ 不靠 mock）：`pipelineViewOf` 是纯函数，喂不同阶段的账本即可。
{
  const { readFileSync: rf } = await import('node:fs')
  const { join: pj } = await import('node:path')
  const p = []
  /** ① 类型层：源码里那行联合类型不许含 7。 */
  const srcText = rf(pj(root, 'src', 'shared', 'pipeline-view.ts'), 'utf8')
  const typeLine = srcText.split('\n').find((l) => /activeStage:\s*1\s*\|/.test(l))
  if (typeLine === undefined) p.push('读不到 activeStage 的联合类型声明（源码形态变了）')
  else if (/\|\s*7\b/.test(typeLine)) p.push(`activeStage 的类型里仍有 7：${typeLine.trim()}`)
  /** ② 运行时：走一遍各阶段，收集所有出现过的 activeStage。 */
  const seen = new Set()
  const record = (v) => { seen.add(v.activeStage) }
  /**
   * ⚠ 夹具必须**真的能走到 6** —— 我第一版只喂 `[req]` / `[req, plan]` / `[req, plan, task]`，
   *   三个都停在 1（缺审批）⇒ 运行时只收到 `[1]` ⇒ **判据空转**（实测踩过）。
   *   ⇒ 用 PIPE-18 那套「产品已接受、只差交付收口」的完整链，它必然走到 6。
   */
  record(view.pipelineViewOf(req, [req]))
  {
    const r1 = approval(req, 3, pipeline.artifactDigestOf(req))
    const built = { ...task, status: 'built', built_by: 'dev' }
    const run = { id: 'RUN-V3', kind: 'run', status: 'returned', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', progress_refs: ['EVD-1'] }
    const evd = { id: 'EVD-1', kind: 'evidence', status: 'recorded', title: '读数', reading: 'exit 0', evidence_kind: 'command', command: 'npm test', exit_code: '0' }
    const ver = { id: 'VER-1', kind: 'verification', status: 'pass', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', verifier: 'verifier', verification_session: 'session-verifier', verified_at: '2026-11-08T01:00:00Z', basis: ['EVD-1'], criteria_refs: ['AC-1'] }
    const acc = { id: 'ACC-V3', kind: 'acc', status: 'pass', parent: task.id, pipeline_version: 'v3', revision: '1', task_revision: '1', actor: 'acceptor', acceptance_session: 'session-acceptor', verified_at: '2026-11-08T02:00:00Z', basis: ['EVD-1'], verification_refs: ['EVD-1'], example_results: ['EX-1 | pass | EVD-1'], product_confirmation: '用户确认结果符合目标', risk_residual_tier: 'low' }
    const externalPlan = { ...plan, delivery_scope: 'external' }
    externalPlan.risk_inputs_digest = riskPolicy.riskAssessmentOf(riskPolicy.riskFactsOf(externalPlan)).inputsDigest
    externalPlan.risk_binding_digest = pipeline.riskBindingDigestOf(externalPlan, [req])
    const g2External = approval(externalPlan, 2, pipeline.artifactDigestOf(externalPlan), 'approve', { id: 'DEC-EXTERNAL-G2' })
    record(view.pipelineViewOf(req, [req, externalPlan, built, run, r1, g2External, ver, evd, acc]))
  }
  const bad2 = [...seen].filter((x) => x !== null && (typeof x !== 'number' || x < 1 || x > 6))
  if (bad2.length > 0) p.push(`运行时出现过域外的 activeStage：${JSON.stringify(bad2)}（⛔ 不许有 7）`)
  if (seen.size === 0) p.push('一个 activeStage 都没取到 ⇒ 判据空转')
  if (p.length === 0) {
    ok(`PIPE-26 ✓ \`activeStage\` 取值域 ⊆ 1..6：类型层无 7，运行时实测 ${JSON.stringify([...seen].sort())}`
      + '（R-09：收口是门不是步，未收口用 `closurePending` 表达）')
  } else for (const x of p) bad(`PIPE-26 · ${x}`)
}
console.log('')
console.log(`PIPE 组：通过 ${pass} · 失败 ${fail}`)

// PIPE-31: R-12 —— 首次批准前改内容也必须递增 revision（⛔ 与是否有 decision 解耦）
{
  /** ⚠ kind 必须是 PIPELINE_ARTIFACT_KINDS 之一（req/change/task/run/acc），⛔ 不是 'plan' */
  const base = { id: 'CHG-1', kind: 'change', req_ids: ['R-1'], pipeline_version: pipeline.PIPELINE_VERSION, revision: '1', title: 'v1' }
  const changedSameRev = { ...base, title: 'v2' }                 // 内容变、revision 不动
  const changedBumped = { ...base, title: 'v2', revision: '2' }   // 内容变、revision 递增
  /** ⚠ 注意：before 与 after 里**都没有 decision** —— 这正是 R-12 的靶子。 */
  const noDecUnbumped = pipeline.pipelineWriteProblems([base], [changedSameRev])
  const noDecBumped = pipeline.pipelineWriteProblems([base], [changedBumped])
  const p = []
  if (!noDecUnbumped.some((x) => x.rule === 'C-23')) {
    p.push('首次批准前改内容但 revision 未递增 ⇒ 未报 C-23（R-12 复发：decisions.length > 0 又挡住了）')
  }
  if (noDecBumped.some((x) => x.rule === 'C-23')) p.push('递增了 revision 却被拒 ⇒ 误报')
  /** 负向对照：未改动的内容不该报 */
  const untouched = pipeline.pipelineWriteProblems([base], [{ ...base }])
  if (untouched.some((x) => x.rule === 'C-23')) p.push('内容没变却报 C-23 ⇒ 误报')
  /**
   * ⚠⚠ **R-12 只约束「需要用户批准的产物」（req/change）**（2026-11-11 实测踩过）。
   *
   *   第一版把判据套到**全部** artifact kind 上 ⇒ 投影层给 RUN 写 `progress_refs`
   *   （正常运行时进度）也被判 C-23 ⇒ `check:ledger-projection` 的 LP-8 当场红，
   *   `check:live-route` 也跟着红。
   *
   *   ⇒ 本条钉住「运行时投影不参与 R-12」，⛔ 防止后人再把范围放大。
   */
  const runBase = { id: 'RUN-1', kind: 'run', parent: 'T-1', pipeline_version: pipeline.PIPELINE_VERSION, revision: '1', title: 'r1', progress_refs: 'a' }
  const runProgress = { ...runBase, progress_refs: 'a,b' }   // 投影层正常写进度
  const runProblems = pipeline.pipelineWriteProblems([runBase], [runProgress])
  if (runProblems.some((x) => x.rule === 'C-23')) {
    p.push('运行时投影改 progress_refs 被判 C-23 ⇒ R-12 范围放大到 run（⛔ 那是投影层正常写入）')
  }
  if (p.length === 0) {
    ok('PIPE-31 ✓ **R-12**：无 decision（首次批准前）改内容却不递增 revision ⇒ C-23 必报；'
      + '递增后放行；内容未变不误报（⚠ 与 decisions.length 解耦）')
  } else for (const x of p) bad(`PIPE-31 · ${x}`)
}

// ═══════════════════════════════════════════════════════════════════════════
// R-07（2026-12-19）：G3 派活与视图口径 —— 4 组纯函数探针 + 1 组旧修订 ACC
// ═══════════════════════════════════════════════════════════════════════════
//
// 审计实测（/tmp/hob-probe-pipeline2 / sibling / dep / draft-plan / oldacc）：
//   · 多需求方案只算第一条需求 ⇒ R-2 的 AC 无覆盖时 dispatchProblems=[]；
//   · 同方案兄弟任务缺 task_brief ⇒ 视图 G3 卡住、派发照样放行；
//   · depends_on 指向真实 req（非 task）⇒ 悬空集为空、派发放行；
//   · draft/proposed 方案的 built 任务被算进任务图 ⇒ 第 3 步假完成；
//   · 任务 rev2 有 ACC rev1 + ACC rev2 ⇒ 旧 ACC 永久毒化 G5 且 blockedBy=[]。
// ⇒ 每组都做「红 + 绿」两向，⛔ 只测红不测绿时"一律拒绝"也能过。

/** R-07 组共用夹具：低风险 / 内部交付的合法 v3 需求 + 方案 + 任务。 */
const P35_DIMS = ['scope=local', 'severity=negligible', 'reversibility=easy', 'detectability=automatic', 'uncertainty=known', 'changeSurface=one-point', 'dependencies=independent', 'verificationMaturity=proven', 'recoveryTime=minutes', 'exposure=internal']
const P35_RISK = riskPolicy.riskAssessmentOf({ hardTriggers: [], dimensions: Object.fromEntries(P35_DIMS.map((d) => d.split('='))), delivery: 'internal' })
const p35Req = (id, ac) => ({ id, kind: 'req', status: 'agreed', title: '需求 ' + id, pipeline_version: 'v3', revision: '1', spec: '规格', acceptance_criteria: [ac], clarify_examples: ['例子：' + ac] })
const p35Plan = (id, reqs, status = 'settled') => ({ id, kind: 'change', status, title: '方案 ' + id, pipeline_version: 'v3', revision: '1', path_options: ['A', 'B'], path_tradeoffs: ['A 快', 'B 稳'], path_decision: '选 A', requirement_coverage: reqs.map((r) => r.id + ': 覆盖'), req_ids: reqs.map((r) => r.id), delivery_scope: 'internal', risk_tier: 'low', risk_rule_version: 'v1', risk_dimensions: P35_DIMS, risk_inputs_digest: P35_RISK.inputsDigest, risk_assessed_at: '2026-01-01T00:00:00Z', risk_assessed_by: 'Hob', risk_binding_version: '1', risk_assessment_ref: 'RSK-P35', reviewer: '' })
const p35Task = (id, parent, refs, extra = {}) => ({ id, kind: 'task', status: 'todo', title: '任务 ' + id, parent, pipeline_version: 'v3', revision: '1', task_brief: 'archive/2026-01-01-x/TASK.md', counterexamples: ['空输入'], stop_conditions: ['遇阻即停'], return_to: 'back-to-plan', acceptance_criteria_refs: refs, task_risk: 'low', risk_reasons: [], requires_isolation: 'false', requires_review: 'false', requires_serial_execution: 'false', touched_surfaces: [], irreversible_actions: [], ...extra })

// PIPE-35 · R-07 (1/4)：多需求方案的 G3 覆盖必须逐条需求算
{
  const p = []
  const r1 = p35Req('R-P35-1', 'AC-1 | 导出可打开')
  const r2 = p35Req('R-P35-2', 'AC-2 | 导入可打开')
  const plan35 = p35Plan('CHG-P35', [r1, r2])
  const t1 = p35Task('TSK-P35-1', plan35.id, ['AC-1'])
  plan35.risk_binding_digest = pipeline.riskBindingDigestOf(plan35, [r1, r2, plan35])
  const units = [r1, r2, plan35, t1, approval(r1, 1, pipeline.artifactDigestOf(r1)), approval(r2, 1, pipeline.artifactDigestOf(r2)), approval(plan35, 1, pipeline.artifactDigestOf(plan35))]
  const gate = view.pipelineDispatchProblems(units, t1)
  if (!gate.some((x) => x.rule === 'G3' && x.why.includes('AC-2') && x.why.includes('R-P35-2'))) {
    p.push('R-P35-2 的 AC-2 无任务覆盖，派发却没有 G3 缺口：' + JSON.stringify(gate))
  }
  /** 正向：补一条覆盖 AC-2 的任务 ⇒ G3 缺口必须消失（证明判据不是"一律报缺口"）。 */
  const t2 = p35Task('TSK-P35-2', plan35.id, ['AC-2'])
  const gateCovered = view.pipelineDispatchProblems([...units, t2], t1)
  if (gateCovered.some((x) => x.rule === 'G3' && x.why.includes('AC-2'))) {
    p.push('补上覆盖 AC-2 的任务后仍报缺口 ⇒ 判据恒红')
  }
  if (p.length === 0) {
    ok('PIPE-35 ✓ **R-07 (1/4)**：多需求方案的 G3 覆盖逐条需求算 —— 只覆盖第一条时派发被 G3 拦住；补上第二条的任务后放行（两向）')
  } else for (const x of p) bad('PIPE-35 · ' + x)
}

// PIPE-36 · R-07 (2/4)：draft / proposed 方案的任务不许计入任务图
{
  const p = []
  const r = p35Req('R-P36', 'AC-1 | 可打开')
  const settled = p35Plan('CHG-P36-1', [r], 'settled')
  const draft = p35Plan('CHG-P36-2', [r], 'proposed')
  draft.revision = '2'
  const draftTask = p35Task('TSK-P36-DRAFT', draft.id, ['AC-1'], { status: 'built' })
  /** ⚠ 先算 risk_binding_digest 再算批准摘要：artifactDigestOf 覆盖该字段，顺序反了会造出 stale 批准。 */
  settled.risk_binding_digest = pipeline.riskBindingDigestOf(settled, [r, settled])
  const units = [r, settled, draft, draftTask, approval(r, 1, pipeline.artifactDigestOf(r)), approval(settled, 1, pipeline.artifactDigestOf(settled))]
  const v = view.pipelineViewOf(r, units)
  const g = view.taskGraphOf(r, units)
  if (v.activeStage !== 3 || v.gate !== 'G3-tasks') {
    p.push('当前已定方案零任务，视图却没有停在 G3：' + v.activeStage + '/' + v.gate)
  }
  if (g.nodes.length !== 0) p.push('draft/proposed 方案的任务被算进任务图：' + JSON.stringify(g.nodes.map((n) => n.id)))
  /** 正向：把 draft 改成 settled（revision 更高 ⇒ 成为当前方案）⇒ 任务图必须认它。 */
  const nowSettled = { ...draft, status: 'settled' }
  const g2 = view.taskGraphOf(r, [r, settled, nowSettled, draftTask, approval(r, 1, pipeline.artifactDigestOf(r)), approval(nowSettled, 2, pipeline.artifactDigestOf(nowSettled))])
  if (!g2.nodes.some((n) => n.id === 'TSK-P36-DRAFT')) {
    p.push('当前已定方案的任务没被任务图认：' + JSON.stringify(g2.nodes.map((n) => n.id)))
  }
  if (p.length === 0) {
    ok('PIPE-36 ✓ **R-07 (2/4)**：任务图只认 currentPlanOfStrict 的**已定**方案 —— draft/proposed 方案的 built 任务不再让第 3 步假完成；改成 settled 后必须认它（两向）')
  } else for (const x of p) bad('PIPE-36 · ' + x)
}

// PIPE-37 · R-07 (3/4)：depends_on 只认真实 task（指向需求 / 方案也算悬空）
{
  const p = []
  const r = p35Req('R-P37', 'AC-1 | 可打开')
  const plan37 = p35Plan('CHG-P37', [r])
  const t = p35Task('TSK-P37', plan37.id, ['AC-1'], { depends_on: ['R-P37'] })
  plan37.risk_binding_digest = pipeline.riskBindingDigestOf(plan37, [r, plan37])
  const units = [r, plan37, t, approval(r, 1, pipeline.artifactDigestOf(r)), approval(plan37, 1, pipeline.artifactDigestOf(plan37))]
  const g = view.taskGraphOf(r, units)
  if (!g.dangling.some((d) => d === 'TSK-P37 → R-P37')) {
    p.push('depends_on 指向真实 req 没有被判悬空：' + JSON.stringify(g.dangling))
  }
  const node = g.nodes.find((n) => n.id === 'TSK-P37')
  if (node === undefined || !node.blockedBy.some((x) => x.includes('不是任务'))) {
    p.push('节点 blockedBy 没有说清「不是任务」：' + JSON.stringify(node))
  }
  const gate = view.pipelineDispatchProblems(units, t)
  if (!gate.some((x) => x.rule === 'G3' && x.why.includes('任务依赖悬空'))) {
    p.push('派发没有拦住非任务的 depends_on：' + JSON.stringify(gate))
  }
  /** 正向：依赖真实 task ⇒ 不得再报悬空（证明判据不是"有 depends_on 就报"）。 */
  const t2 = p35Task('TSK-P37-2', plan37.id, [])
  const tGood = p35Task('TSK-P37-3', plan37.id, ['AC-1'], { depends_on: ['TSK-P37-2'] })
  const gGood = view.taskGraphOf(r, [r, plan37, t2, tGood, approval(r, 1, pipeline.artifactDigestOf(r)), approval(plan37, 1, pipeline.artifactDigestOf(plan37))])
  if (gGood.dangling.length !== 0) p.push('依赖真实 task 仍被判悬空：' + JSON.stringify(gGood.dangling))
  if (p.length === 0) {
    ok('PIPE-37 ✓ **R-07 (3/4)**：depends_on 只认真实 task —— 指向 req 时 graph.dangling / 节点 blockedBy / 派发 G3 三处都点名；依赖真实 task 时不误报（两向）')
  } else for (const x of p) bad('PIPE-37 · ' + x)
}

// PIPE-38 · R-07 (4/4)：派活前必须对同方案全部任务跑 taskFullProblems
{
  const p = []
  const r = p35Req('R-P38', 'AC-1 | 可打开')
  const plan38 = p35Plan('CHG-P38', [r])
  const t1 = p35Task('TSK-P38-1', plan38.id, ['AC-1'])
  const t2 = { id: 'TSK-P38-2', kind: 'task', status: 'todo', title: '任务2', parent: plan38.id, pipeline_version: 'v3', revision: '1', return_to: 'back-to-plan', acceptance_criteria_refs: [], task_brief: '', counterexamples: [], stop_conditions: [], task_risk: '' }
  plan38.risk_binding_digest = pipeline.riskBindingDigestOf(plan38, [r, plan38])
  const units = [r, plan38, t1, t2, approval(r, 1, pipeline.artifactDigestOf(r)), approval(plan38, 1, pipeline.artifactDigestOf(plan38))]
  const gate = view.pipelineDispatchProblems(units, t1)
  if (!gate.some((x) => x.rule === 'C-5' && x.unit === 'TSK-P38-2')) {
    p.push('兄弟任务缺 task_brief，派发 TSK-P38-1 却没被 C-5 拦住：' + JSON.stringify(gate))
  }
  if (!gate.some((x) => x.rule === 'RP-4' && x.unit === 'TSK-P38-2')) {
    p.push('兄弟任务缺 task_risk，派发却没被 RP-4 拦住')
  }
  const v = view.pipelineViewOf(r, units)
  if (!v.blockedBy.some((x) => x.includes('TSK-P38-2') && x.includes('C-5'))) {
    p.push('视图 blockedBy 没有点名兄弟任务 C-5 ⇒ 两边口径仍然分叉')
  }
  /** 正向：补齐兄弟任务 ⇒ 派发不得再报它的 C-5 / RP-4。 */
  const fixed = { ...t2, task_brief: 'archive/x.md', counterexamples: ['e'], stop_conditions: ['s'], task_risk: 'low' }
  const gateOk = view.pipelineDispatchProblems([r, plan38, t1, fixed, approval(r, 1, pipeline.artifactDigestOf(r)), approval(plan38, 1, pipeline.artifactDigestOf(plan38))], t1)
  if (gateOk.some((x) => x.unit === 'TSK-P38-2' && (x.rule === 'C-5' || x.rule === 'RP-4'))) {
    p.push('补齐兄弟任务后仍被拦 ⇒ 判据恒红')
  }
  if (p.length === 0) {
    ok('PIPE-38 ✓ **R-07 (4/4)**：派活前对同方案全部任务跑 taskFullProblems —— 兄弟任务缺 task_brief / task_risk 时派发 TSK-P38-1 被拦，且与视图 blockedBy 同源；补齐后放行（两向）')
  } else for (const x of p) bad('PIPE-38 · ' + x)
}

// PIPE-39 · R-08：旧修订 ACC 不再永久毒化 G5（且不许静默）
{
  const p = []
  const r = p35Req('R-P39', 'AC-1 | 可打开')
  const plan39 = p35Plan('CHG-P39', [r])
  const task39 = p35Task('TSK-P39', plan39.id, ['AC-1'], { status: 'built', built_by: 'dev', revision: '2' })
  const run39 = { id: 'RUN-P39', kind: 'run', status: 'returned', parent: task39.id, pipeline_version: 'v3', revision: '1', task_revision: '2', progress_refs: ['EVD-P39'], built_by: 'dev' }
  const evd39 = { id: 'EVD-P39', kind: 'evidence', status: 'recorded', reading: '命令通过', evidence_kind: 'command', command: 'npm test', exit_code: '0' }
  const ver39 = { id: 'VER-P39', kind: 'verification', status: 'pass', parent: task39.id, pipeline_version: 'v3', revision: '1', task_revision: '2', verifier: 'qa', verification_session: 'sess-qa', verified_at: '2026-01-02T00:00:00Z', basis: ['EVD-P39'], criteria_refs: ['AC-1'] }
  const mkAcc39 = (id, taskRevision, at) => ({ id, kind: 'acc', status: 'pass', parent: task39.id, pipeline_version: 'v3', revision: '1', task_revision: taskRevision, actor: 'user-' + id, acceptance_session: 'sess-' + id, product_confirmation: '接受', verification_refs: ['EVD-P39'], example_results: ['EX-1 | pass | EVD-P39 | 结果'], verified_at: at, risk_residual_tier: 'low' })
  const accOld = mkAcc39('ACC-P39-OLD', '1', '2026-01-02T01:00:00Z')
  const accNew = mkAcc39('ACC-P39-NEW', '2', '2026-01-03T01:00:00Z')
  plan39.risk_binding_digest = pipeline.riskBindingDigestOf(plan39, [r, plan39])
  const base39 = [r, plan39, task39, run39, evd39, ver39, approval(r, 1, pipeline.artifactDigestOf(r)), approval(plan39, 1, pipeline.artifactDigestOf(plan39))]
  /** ① 只有旧修订 ACC ⇒ 不算通过，但 blockedBy 必须点名它（⛔ 不是"永久毒化且一声不吭"）。 */
  const onlyOld = view.pipelineViewOf(r, [...base39, accOld])
  if (onlyOld.gate !== 'G5-acceptance') p.push('只有旧修订 ACC 时没有停在 G5：' + onlyOld.activeStage + '/' + onlyOld.gate)
  if (!onlyOld.blockedBy.some((x) => x.includes('ACC-P39-OLD') && x.includes('旧修订'))) {
    p.push('旧修订 ACC 没有被 blockedBy 点名：' + JSON.stringify(onlyOld.blockedBy))
  }
  /** ② 旧修订 ACC + 当前修订 ACC ⇒ 验收必须按当前修订通过，旧 ACC 不再毒化，blockedBy=[]。 */
  const both = view.pipelineViewOf(r, [...base39, accOld, accNew])
  if (both.chainCompleted !== true) p.push('有当前修订 ACC 仍被判未接受 ⇒ 旧 ACC 仍在永久毒化')
  if (both.blockedBy.length !== 0) p.push('当前修订 ACC 已可验收，blockedBy 仍非空：' + JSON.stringify(both.blockedBy))
  if (!(both.activeStage === 6 && both.gate === 'G6-closure')) p.push('验收通过后没有进入 G6：' + both.activeStage + '/' + both.gate)
  if (p.length === 0) {
    ok('PIPE-39 ✓ **R-08**：旧修订 ACC 只在它是唯一 ACC 时被 blockedBy 点名；有当前修订 ACC 时按当前修订通过（chainCompleted=true、blockedBy=[]），⛔ 不再永久毒化 G5（两向）')
  } else for (const x of p) bad('PIPE-39 · ' + x)
}


// PIPE-40: R-12 —— 需求的内容身份必须覆盖 acceptance_ids（改验收对象 ⇒ 旧批准 stale）
{
  const reqA = { ...req, acceptance_ids: ['ACC-P40-A'] }
  const reqB = { ...req, acceptance_ids: ['ACC-P40-B'] }
  const p = []
  /** ① 内容身份：只改验收对象，digest 必须变（改前 ARTIFACT_FIELDS.req 没有 acceptance_ids）。 */
  if (pipeline.artifactDigestOf(reqA) === pipeline.artifactDigestOf(reqB)) {
    p.push('只改 acceptance_ids 时 artifactDigestOf(req) 不变 ⇒ 内容身份没有覆盖验收对象')
  }
  /** ② 全量摘要绑定的旧批准：改验收对象 ⇒ stale（历史批准没有 approval_scope_digest）。 */
  const fullBound = approval(reqA, 3, pipeline.artifactDigestOf(reqA))
  const approvedA = pipeline.approvalStateOf(reqA, [reqA, fullBound])
  const staleB = pipeline.approvalStateOf(reqB, [reqB, fullBound])
  if (approvedA.state !== 'approved') p.push(`未改验收对象时旧批准被误判 ${approvedA.state}`)
  if (staleB.state !== 'stale') p.push(`改验收对象后旧批准仍判 ${staleB.state}（应为 stale）⇒ C-22 被绕过`)
  /** ③ 作用域摘要绑定的新批准：approval_scope_digest 也必须咬住 acceptance_ids。 */
  const scopeBound = approval(reqA, 3, 'fnv64:old', 'approve', { approval_scope_digest: pipeline.approvalScopeDigestOf(reqA) })
  const scopeSame = pipeline.approvalStateOf({ ...reqA, revision: '4' }, [scopeBound])
  const scopeChanged = pipeline.approvalStateOf(reqB, [reqB, scopeBound])
  if (!(scopeSame.state === 'approved' && scopeSame.scopeBound === true)) p.push('产品事实未变时作用域批准没有继续有效（审批疲劳回归）')
  if (scopeChanged.state !== 'stale') p.push(`改验收对象后作用域批准仍判 ${scopeChanged.state}（应为 stale）`)
  /** ④ 反向：验收对象不变 ⇒ 旧批准仍有效（⛔ 不是一律 stale）。 */
  const same = pipeline.approvalStateOf(reqA, [reqA, approval(reqA, 3, pipeline.artifactDigestOf(reqA))])
  if (same.state !== 'approved') p.push('验收对象未变却判 stale（判据恒红）')
  /**
   * ⑤ FIX-V05：hob_orch_control verify 必须暴露并透传 waiver 三件套。
   *   ⚠ 与 ①~④ 同一断言计数（不新增 PIPE id / 不抬全局 floor）。
   */
  const schemaMod = await import(pathToFileURL(join(root, 'src', 'modules', 'orch-control-schema.ts')).href)
  const params = schemaMod.ORCH_CONTROL_PARAMETERS ?? {}
  const fields = ['waiverSource', 'waivedBy', 'waiverReason']
  for (const f of fields) {
    if (params[f]?.type !== 'string') p.push(`V-05 · schema 缺 ${f} 的 string 字段（实测 ${JSON.stringify(params[f] ?? null)}）`)
    else if (!String(params[f]?.description ?? '').includes('仅 verdict=waived')) {
      p.push(`V-05 · schema 的 ${f} description 没写「仅 verdict=waived 时必需」`)
    }
  }
  if (!String(params.action?.description ?? '').includes('waiverReason')) p.push('V-05 · action description 没说明 waived 三件套')
  /** verify-action 的入口参数类型也必须有三字段（V-01 已经实现；这里钉住不被删）。 */
  const verifyActionSrc = readFileSync(join(root, 'src', 'modules', 'verify-action.ts'), 'utf8')
  for (const f of fields) {
    if (!verifyActionSrc.includes(f + '?: unknown')) p.push(`V-05 · verify-action VerifyArgs 缺 ${f}?: unknown`)
  }
  /** orchestrator 的类型面：fact union 与 control execute 参数各一处，共 ≥2 次才算透传类型完整。 */
  const orchSrc = readFileSync(join(root, 'src', 'modules', 'orchestrator.ts'), 'utf8')
  for (const f of fields) {
    const n = (orchSrc.match(new RegExp(f + '\\?: string', 'g')) ?? []).length
    if (n < 2) p.push(`V-05 · orchestrator 的 ${f}?: string 只出现 ${n} 次（应同时出现在投影事实与 control 参数类型）`)
  }
  /** 独立探针：真调 control.execute verify ⇒ 断言投影事实拿到三件套；缺 waiverReason ⇒ 拒绝并点名。 */
  const { createHobOrchTools } = await import(pathToFileURL(join(root, 'src', 'modules', 'orchestrator.ts')).href)
  const captured = []
  const tools = createHobOrchTools({}, undefined, undefined, undefined, undefined, () => ({
    apply: async (fact) => { captured.push(fact); return { ok: true, applied: 1 } },
  }))
  const exec = { agent: { id: 'session-p41' } }
  const base = {
    action: 'verify', taskId: 'TSK-P41', verdict: 'waived', basis: ['EVD-P41'],
    waiverSource: '用户批准豁免', waivedBy: 'user', waiverReason: '环境无可用真机',
  }
  const okRaw = await tools.control.execute(base, exec)
  const okOut = JSON.parse(okRaw)
  if (okOut.ok !== true) p.push('V-05 · waiver 三件套齐全的 verify 被拒：' + String(okRaw).slice(0, 160))
  const fact = captured[0] ?? {}
  if (fact.kind !== 'verify' || fact.waiverSource !== '用户批准豁免' || fact.waivedBy !== 'user' || fact.waiverReason !== '环境无可用真机') {
    p.push('V-05 · schema→runVerify 三件套没有原样到投影：' + JSON.stringify(fact))
  }
  const missing = { ...base }
  delete missing.waiverReason
  const missRaw = await tools.control.execute(missing, exec)
  const miss = JSON.parse(missRaw)
  if (miss.ok !== false || !String(miss.reason ?? '').includes('waiverReason')) {
    p.push('V-05 · 缺 waiverReason 的 waived 调用没有被拒且点名：' + String(missRaw).slice(0, 160))
  }
  if (p.length === 0) {
    ok('PIPE-40 ✓ **R-12：验收对象在需求内容身份里**：只改 acceptance_ids ⇒ artifactDigestOf 变、'
      + '全量摘要与作用域摘要两种旧批准都 stale；不改则继续有效（⚠ 两向都测）；'
      + '**同组 FIX-V05**：hob_orch_control verify schema 三字段 / orchestrator 透传 / 缺 waiverReason 拒绝并点名（真调 control.execute 探针）')
  } else for (const x of p) bad(`PIPE-40 · ${x}`)
}

console.log(`处级口径：查了 ${pass + fail} 处 · 过了 ${pass} 处${fail > 0 ? ` · 没过 ${fail} 处` : ''} · **跳过 0 处**`)
console.log('')
if (fail > 0) process.exit(1)
console.log('  ✅ PIPE 组全绿')
