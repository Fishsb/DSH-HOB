/**
 * Real-browser harness for the Hob panel (2026-12-20 · FIX-G).
 *
 * This file is bundled by scripts/check-hob-browser.mjs with tsdown, loaded in
 * a real Chromium page, and driven by Playwright. It mounts the *production*
 * React components with injected read-only fixtures; it does not mock the UI.
 */
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { StagesPanel } from '../../src/client/project-panel.tsx'
import { HobCreateOverlayLive, HobCreatedNoticeLive, createDialogState } from '../../src/client/create-hob-dialog.tsx'

const STAGES = {
  ok: true,
  readAt: '2026-12-20T00:00:00.000Z',
  stages: [
    { step: 1, name: '需求规格', state: 'done', done: 1, total: 1, items: [{ id: 'R-001', title: '需求一', status: 'agreed', extra: '' }] },
    { step: 2, name: '实现方案', state: 'done', done: 1, total: 1, items: [{ id: 'CHG-001', title: '方案一', status: 'settled', extra: '' }] },
    { step: 3, name: '编码任务', state: 'done', done: 1, total: 1, items: [{ id: 'TSK-001', title: '任务一', status: 'built', extra: '' }] },
    { step: 4, name: '任务执行', state: 'doing', done: 0, total: 1, items: [{ id: 'RUN-001', title: '执行一', status: 'running', extra: '' }] },
    { step: 5, name: '验收核对', state: 'todo', done: 0, total: 1, items: [{ id: 'ACC-001', title: '验收一', status: 'unverified', extra: '' }] },
  ],
  caps: [{ id: 'CAP-1', title: '能力一', status: 'live', lastReading: '2026-12-20 00:00 · 正常' }],
}

function chainsFromStages(res: any) {
  if (res?.ok !== true || !Array.isArray(res.stages)) return res
  const req = (res.stages[0]?.items ?? [])[0] ?? { id: 'R-FIXTURE', status: 'agreed', presentation: { displayTitle: '夹具需求' } }
  const steps = res.stages.map((st: any) => ({
    step: st.step,
    name: st.name,
    displayState: st.state === 'done' ? 'done' : st.state === 'doing' ? 'doing' : 'todo',
    summary: '',
    total: Array.isArray(st.items) ? st.items.length : 0,
    done: Number(st.done ?? 0),
    doing: 0,
    waiting: 0,
    itemIds: Array.isArray(st.items) ? st.items.map((x: any) => String(x.id)) : [],
  }))
  const current = steps.find((x: any) => x.displayState !== 'done')?.step ?? null
  const chain = {
    reqId: String(req.id), title: String(req.presentation?.displayTitle ?? req.id), reqStatus: String(req.status ?? ''),
    state: current === null ? 'completed' : 'active', inFlight: current !== null, complete: current === null,
    currentStep: current, missing: [], steps,
    pipeline: {
      pipelineVersion: '3', reqId: String(req.id), title: String(req.presentation?.displayTitle ?? req.id),
      activeStage: 4, state: 'active', gate: null, nextActor: 'developer', nextAction: '执行任务', blockedBy: [],
      stages: [
        { step: 1, id: 'requirements', name: '需求规格', state: 'completed', summary: '', itemIds: ['R-001'] },
        { step: 2, id: 'plan', name: '实现方案', state: 'completed', summary: '', itemIds: ['CHG-001'] },
        { step: 3, id: 'tasks', name: '编码任务', state: 'completed', summary: '', itemIds: ['TSK-001'] },
        { step: 4, id: 'execution', name: '任务执行', state: 'active', summary: '', itemIds: ['RUN-001'] },
        { step: 5, id: 'verification', name: '技术验证', state: 'draft', summary: '', itemIds: [] },
        { step: 6, id: 'acceptance', name: '产品验收', state: 'draft', summary: '', itemIds: [] },
        { step: 7, id: 'closure', name: '交付收口', state: 'draft', summary: '', itemIds: [] },
      ],
      requirementRevision: 1, planRevision: 1,
      requirementApproval: { state: 'approved', reason: 'fixture' },
      planApproval: { state: 'approved', reason: 'fixture' },
    },
    next: { kind: 'wait-user', target: String(req.id), why: '等待用户确认需求', blockedBy: [] },
    summary: {}, itemIds: steps.flatMap((x: any) => x.itemIds),
  }
  return { ok: true, readAt: res.readAt, activeCount: 1, completedCount: 0, retiredCount: 0, historyItemCount: 0, chains: [chain], retiredChains: [], unattached: [] }
}

const fetchStages = async () => STAGES
const fetchChains = async () => chainsFromStages(STAGES)
const fetchExec = async () => ({
  ok: true, readAt: '2026-12-20T00:00:00.000Z', source: 'runtime/orch-watches.json',
  items: [{ target: 'run-1', state: 'running', bucket: 'now', count: 1, unrunCount: 0, elapsedMs: 65000, rechecks: 2 }],
})
const fetchProgress = async () => ({ ok: true, rows: [{ name: '需求规格', step: '1', blockedBy: '' }], readAt: '2026-12-20T00:00:00.000Z', source: 'volumes/tasks/INDEX.md' })
const fetchUnseen = async () => ({ ok: true, count: 0, names: [], items: [], summary: '0 条 —— 当前没有待确认的工具' })
const fetchCurrent = async () => ({ ok: true, text: '# Current\n\n## 一、现在在等谁\n- 等待用户确认需求\n\n## 二、下一步\n- 确认后进入方案' })
const fetchPlans = async () => ({ ok: true, mode: 'multi', plans: [], unreadable: [] })
const fetchLedgers = async () => ({ ok: true, home: '/fixture-ledgers', currentResolved: true, items: [{ name: 'fixture', units: 1, state: 'data', current: true }], summary: { current: 1, outdated: 0, empty: 0, unreadable: 0, backup: 0 } })

const dialogState = createDialogState()
const calls: string[] = []
let createdId = ''

function call(body: any): Promise<any> {
  calls.push(String(body?.action ?? ''))
  if (body?.action === 'enums') {
    return Promise.resolve({
      ok: true,
      levels: ['ledger', 'project', 'workspace'],
      openLevels: ['ledger', 'project', 'workspace'],
      modes: ['auto', 'single', 'multi'],
      floorLevel: 'ledger', defaultMode: 'auto', preset: 'Hob',
      levelsNote: '新建 Hob 会话当前开放三档可读范围：账本权限 / 文档权限 / 完全权限（三档都能选，且都只读）。',
      workspaces: [{ id: 'ws-e2e', label: 'E2E Workspace' }],
    })
  }
  if (body?.action === 'issue') return Promise.resolve({ ok: true, ticket: 'ticket-e2e', expiresAt: Date.now() + 60000 })
  if (body?.action === 'create') return Promise.resolve({ ok: true, sessionId: 'hob-e2e-ui', policyPersisted: true })
  if (body?.action === 'write') return Promise.resolve({ ok: true, state: 'recorded' })
  return Promise.resolve({ ok: false, reason: 'unexpected action ' + String(body?.action) })
}

const App = () => {
  const [showNotice, setShowNotice] = React.useState(false)
  return (
    <div>
      <button id="open-create" type="button" onClick={() => dialogState.open()}>open-create</button>
      <StagesPanel
        agentPreset="Hob"
        sessionId="session-e2e"
        pollMs={0}
        tabVisible={true}
        liveClient={null}
        fetchProgress={fetchProgress}
        fetchExec={fetchExec}
        fetchStages={fetchStages}
        fetchChains={fetchChains}
        fetchUnseen={fetchUnseen}
        fetchCurrent={fetchCurrent}
        fetchPlans={fetchPlans}
        fetchLedgers={fetchLedgers}
      />
      <HobCreateOverlayLive
        state={dialogState}
        call={call}
        onCreated={(id) => { createdId = id; setShowNotice(true) }}
      />
      {showNotice ? <HobCreatedNoticeLive state={dialogState} openSession={() => {}} /> : null}
      <div id="e2e-created-id" data-created-id={createdId} style={{ display: 'none' }}>{createdId}</div>
      <div id="e2e-calls" style={{ display: 'none' }}>{calls.join(',')}</div>
    </div>
  )
}

const mount = document.getElementById('root')
if (mount === null) throw new Error('missing #root')
createRoot(mount).render(<App />)
