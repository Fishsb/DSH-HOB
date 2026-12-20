import { HANDOVER_FROM_SCHEMA, HANDOVER_NOTE_SCHEMA } from './dispatch-handover.ts'

/**
 * **hob_orch_control 的参数 schema** —— 自 orchestrator.ts 抽出（2026-11-28）。
 *
 * ⚠ 抽出理由：orchestrator.ts 有 check-architecture 的登记行数上限（只准降不准升），
 *   而 schema 是纯数据、没有编排逻辑，放在 11k 行文件里只会把上限顶穿。
 *   ⛔ 语义一个字未改：照原样搬运，仅减少一层缩进。
 */
export const ORCH_CONTROL_PARAMETERS = {
  action: {
    type: 'string',
    required: true,
    enum: ['stop', 'resume', 'redeliver', 'retry-abandoned', 'focus', 'verify', 'accept', 'send-back', 'close-delivery', 'watch-wait', 'plan-complete', 'archive-stale-plan', 'pending'],
    description: 'stop=停；resume=恢复；redeliver=**显式补投**一条投错人的回执（需 executionId + taskId）；'
      + 'accept=**验收**（需 taskId + basis + productConfirmation + verificationRefs + exampleResults）；'
      + 'verify=**独立技术验证**（需 taskId + verdict + basis + verifier + criteriaRefs；'
      + 'verdict=waived 还须 waiverSource + waivedBy + waiverReason 三件套）；'
      + 'close-delivery=**交付收口**（需 reqId + closureMode + basis；strict 还须回滚与监控证据）；'
      + 'send-back=**退回重做**（需 taskId + basis + returnTo）；'
      + 'plan-complete=**汇合责任人收口计划**（需 planId；计划须先到 joining）；'
      + 'archive-stale-plan=**把超时未收口的计划移出活动区**（需 planId + note；不改业务状态、不删除原件）；'
      + 'watch-wait=**看护切回「等待」**（做完了 / 需要用户决策 / 出了异常都走这一个动作；'
      + '可用 `note` 顺手写一句为什么 —— ⚠ 那句话是给人读的，⛔ 不是必填、⛔ 不是原因码）。'
      + '⚠ accept / send-back 的 `basis` **必须非空**（D10/§10：判决要带"依据哪几条读数"）'
      + '—— 空数组一律被拒，⛔ 不许标一个词就算验收过。',
  },
  basis: {
    type: 'json',
    description: 'accept / send-back 专用：**依据哪几条读数**（字符串数组，⛔ 不许为空）。'
      + '例：["check:orch 239/239 通过", "git status 与基线逐字一致"]。',
  },
  handoverFrom: HANDOVER_FROM_SCHEMA,
  handoverNote: HANDOVER_NOTE_SCHEMA,
  verifiedAt: {
    type: 'string',
    description: 'accept / send-back 专用：**判决发生时刻**（ISO8601，可写时区）。'
      + '⚠ 省略时由工具在真正落账前取当前时刻；⛔ 不接受日期猜值，也⛔ 不补历史缺口。'
      + '⚠ 这个时刻会写入运行态记录与判决回读；没有它不落账。',
  },
  executionId: {
    type: 'string',
    description: 'redeliver 专用：那次执行的 id（错投的那条回执）。',
  },
  reason: {
    type: 'string',
    description: 'retry-abandoned 专用：为什么现在重试这些放弃行（审计要求，⛔ 不许静默清）。',
  },
  focusAction: {
    type: 'string',
    enum: ['list', 'acquire', 'pause', 'resume'],
    description: 'focus 专用：list=看本会话与全部焦点；acquire=领取某需求；pause=暂停（paused-user）；resume=恢复。',
  },
  focusReqId: { type: 'string', description: 'focus 专用：目标需求号（R-…）。' },
  focusReason: { type: 'string', description: 'focus pause 专用：为什么暂停（人读）。' },
  confirmationMode: { type: 'string', enum: ['ask', 'echo'], description: 'accept 专用：ask=工具直接弹选项确认；echo=调用方已问过、只传 confirmationRef。' },
  confirmationRef: { type: 'string', description: 'accept 专用：宿主返回的 answer/ask id（echo 路径必填；ask 路径由工具生成）。' },
  pendingAction: { type: 'string', enum: ['list', 'record', 'close'], description: 'pending 专用：list=看待决清单；record=登记一条；close=带答案关闭。' },
  pendingQuestion: { type: 'string', description: 'pending record 专用：要用户拍板的问题（一句话）。' },
  pendingKey: { type: 'string', description: 'pending record 专用：幂等键（同一件事只登记一次；缺省取问题前 40 字）。' },
  pendingOptions: { type: 'array', description: 'pending record 专用：选项列表（A/B/C 各一条）。' },
  pendingRecommended: { type: 'string', description: 'pending record 专用：推荐项（可缺省）。' },
  pendingId: { type: 'string', description: 'pending close 专用：待决条目 id（PEND-N）。' },
  pendingAnswer: { type: 'string', description: 'pending close 专用：用户的答案（⛔ 不许无答案关闭）。' },
  taskId: {
    type: 'string',
    description: 'redeliver 专用：卡 id（用来现读这张卡的 `createdBy.sessionId` 作为收件人）。',
  },
  note: {
    type: 'string',
    description: 'watch-wait 专用（**可选**）：一句话说明为什么切回等待。'
      + '⚠ 它是给人读的说明，⛔ 不是原因码、⛔ 不是门槛 —— 不填也能切。',
  },
  returnTo: {
    type: 'string',
    enum: ['back-to-requirement', 'back-to-plan', 'back-to-task'],
    description: 'send-back 专用：退回目标阶段。需求错回 1、方案错回 2、实现错回 3；缺省 back-to-task。'
      + '⚠ 它不是自由文本：只允许这三个值。',
  },
  productConfirmation: {
    type: 'string',
    description: 'accept 专用：产品确认（用户接受结果符合目标）。⚠ 不接受技术测试结论代替产品确认。',
  },
  evidence: {
    type: 'array',
    description: 'verify 专用：证据条目（evidence_kind 判据）：{ command, exitCode } / { artifact } / { reading }；投影时会落成 EVD 单元并挂到 VER。不给 ⇒ VER 不计入技术验证（返回体会警告）。',
  },
  verificationRefs: {
    type: 'json',
    description: 'accept 专用：技术验证证据数组（优先 EVD-*）；缺 ⇒ 投影判不出，不落 ACC。',
  },
  verdict: {
    type: 'string',
    enum: ['pass', 'send-back', 'waived'],
    description: 'verify 专用：技术验证结论。',
  },
  verifier: {
    type: 'string',
    description: 'verify 专用：独立技术验证者会话 id。',
  },
  waiverSource: {
    type: 'string',
    description: 'verify 专用：**仅 verdict=waived 时必需三件套之一** —— 豁免来源（谁批准的 / 依据什么）。'
      + '缺 ⇒ 工具入口拒绝并点名。',
  },
  waivedBy: {
    type: 'string',
    description: 'verify 专用：**仅 verdict=waived 时必需三件套之一** —— 豁免批准人（如 user）。'
      + '缺 ⇒ 工具入口拒绝并点名。',
  },
  waiverReason: {
    type: 'string',
    description: 'verify 专用：**仅 verdict=waived 时必需三件套之一** —— 为什么这次可以不验证（人读理由）。'
      + '缺 ⇒ 工具入口拒绝并点名。',
  },
  verificationSession: {
    type: 'string',
    description: 'verify 专用：独立技术验证会话 id（缺省用 verifier）。',
  },
  criteriaRefs: {
    type: 'json',
    description: 'verify 专用：逐条验收条件引用数组。',
  },
  nonconformanceRefs: {
    type: 'json',
    description: 'verify 专用：未关闭非符合项引用数组；pass 时必须为空。',
  },
  riskReviewRefs: {
    type: 'json',
    description: 'verify 专用：逐条风险控制证据数组；方案有硬触发或 high/critical 时，pass 必须至少每条硬触发一份。',
  },
  newRiskRefs: { type: 'json', description: 'verify 专用：发现但方案未声明的风险引用；有值时不能 pass，必须回 G2 重评。' },
  newRiskReason: { type: 'string', description: 'verify 专用：发现新风险的事实依据。' },
  reqId: {
    type: 'string',
    description: 'close-delivery 专用：要收口的需求 id。',
  },
  closureMode: {
    type: 'string',
    enum: ['skipped', 'standard', 'strict'],
    description: 'close-delivery 专用：收口档位。',
  },
  releaseRefs: { type: 'json', description: 'close-delivery 专用：构建 / 发布证据。' },
  rollbackRefs: { type: 'json', description: 'strict 收口专用：回滚 / 恢复证据。' },
  monitoringRefs: { type: 'json', description: 'strict 收口专用：发布后监控证据。' },
  chainAcceptanceRef: { type: 'string', description: 'close-delivery 专用：G5 产品验收接受证据（ACC- 或链引用）。' },
  riskAssessmentRef: { type: 'string', description: 'close-delivery 专用：本次收口使用的风险评定修订 / 摘要引用。' },
  residualRiskDecisionRef: { type: 'string', description: 'close-delivery 专用：残余风险接受决定（或明确的无需接受证据）引用。' },
  skipReason: { type: 'string', description: 'skipped 收口专用：跳过理由。' },
  liens: { type: 'json', description: 'close-delivery 专用：未关闭整改项数组；有值不得收口。' },
  acceptedBy: { type: 'string', description: 'close-delivery 专用：收口决定者（skipped / strict 必填）。' },
  approvalRef: { type: 'string', description: 'strict 收口专用：独立发布审批引用。' },
  exampleResults: {
    type: 'json',
    description: 'accept 专用：用户例子逐条结果数组，每条形如 `EX-1 | pass | EVD-001 | 注`；非 pass 必须带证据引用。',
  },
  planId: {
    type: 'string',
    description: 'plan-complete 专用：要收口的计划编号。只有该计划汇合责任人可收；'
      + '计划必须先到 joining。',
  },
} as const
