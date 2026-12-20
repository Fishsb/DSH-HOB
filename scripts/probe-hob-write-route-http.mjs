#!/usr/bin/env node
/**
 * `probe-hob-write-route-http` — 真 HTTP 写路由探针（按需档）。
 *
 * 目标：在**一次性 DSH 实例**上，用真实 HTTP 走通 Hob 的两条写路径：
 *   ① POST /api/dsh-hob/session-create
 *        - action=enums（读枚举）
 *        - action=issue 非法档 ⇒ 400（服务端是唯一门）
 *        - action=issue 合法档 ⇒ 200 票据
 *        - action=create 带票 ⇒ 200 + sessionId
 *   ② POST /api/dsh-hob/session-policy
 *        - action=write 给刚建的会话写两项 ⇒ 200
 *        - action=read 回读 ⇒ recorded
 *        - action=write 未知会话 ⇒ 400（fail-closed）
 *
 * ⚠ 它会**创建会话并写策略**：只允许指向一次性实例。
 *   必须显式传 `--allow-write`；默认 exit 2（未执行），⛔ 不把“没跑”当通过。
 *
 * 用法：
 *   node scripts/probe-hob-write-route-http.mjs --base http://127.0.0.1:3199 --log /tmp/hob-dsh-e2e-web.log --allow-write
 *   （token 也可用 --token / HOB_TOKEN 直接给；不打印 token。）
 *
 * 退出码：0=有对象且符合；1=有对象但不符合；2=未执行（缺 base/token/workspace）。
 */
import { existsSync, readFileSync } from 'node:fs'

const argv = process.argv.slice(2)
const arg = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? String(argv[i + 1] ?? '') : ''
}
const BASE = (arg('--base') || process.env.HOB_BASE_URL || '').replace(/\/+$/, '')
const LOG = arg('--log') || process.env.HOB_WEB_LOG || ''
const ALLOW = argv.includes('--allow-write')
let TOKEN = arg('--token') || process.env.HOB_TOKEN || ''

let pass = 0
let fail = 0
const ok = (m) => { pass += 1; console.log('  ✓ ' + m) }
const bad = (m) => { fail += 1; console.log('  ✗ ' + m) }
const noObject = (why) => { console.log('  ⚠ 未执行：' + why); process.exit(2) }

if (BASE === '') noObject('缺 --base（一次性实例地址）')
if (!ALLOW) noObject('缺 --allow-write（本探针会创建会话并写策略，只允许一次性实例）')
if (TOKEN === '' && LOG !== '') {
  try {
    const text = readFileSync(LOG, 'utf8')
    const m = [...text.matchAll(/token=([^\s&]+)/g)].at(-1)
    if (m !== undefined) TOKEN = m[1]
  } catch { /* 下面统一报 */ }
}
if (TOKEN === '') noObject('拿不到 launch token（给 --token 或 --log）')

const cookies = new Map()
function absorbCookies(res) {
  const set = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  for (const raw of set) {
    const first = String(raw).split(';')[0]
    const eq = first.indexOf('=')
    if (eq > 0) cookies.set(first.slice(0, eq), first.slice(eq + 1))
  }
}
const cookieHeader = () => [...cookies.entries()].map(([k, v]) => k + '=' + v).join('; ')

async function request(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookies.size > 0 ? { cookie: cookieHeader() } : {}) },
    body: JSON.stringify(body),
    redirect: 'manual',
  })
  absorbCookies(res)
  let json
  const text = await res.text()
  try { json = JSON.parse(text) } catch { json = undefined }
  return { status: res.status, text, json }
}

async function login() {
  const res = await fetch(BASE + '/?token=' + encodeURIComponent(TOKEN), { redirect: 'manual' })
  absorbCookies(res)
  if (res.status >= 500) noObject('login HTTP ' + res.status)
}

console.log('')
console.log('HOB 写路由 · 真 HTTP 探针（一次性实例：' + BASE + '）')
console.log('')

await login()

// ① enums：确认有可创建的工作区。
let enums
{
  const r = await request('/api/dsh-hob/session-create', { action: 'enums' })
  if (r.status === 200 && r.json?.ok === true) enums = r.json
  else noObject('enums 没返回 ok:true（HTTP ' + r.status + '）')
  const workspaces = Array.isArray(enums.workspaces) ? enums.workspaces : []
  if (workspaces.length === 0) noObject('enums.workspaces 为空：没有工作区，无法走 create 成功分支')
  ok('W-1 ✓ enums HTTP 200，levels=' + JSON.stringify(enums.levels) + '，workspaces=' + workspaces.length)
}

const workspaceId = String((enums.workspaces[0] || {}).id ?? '')
const RUN = 'hob-write-' + Date.now().toString(36)

// ② 非法档：服务端拒绝。
{
  const r = await request('/api/dsh-hob/session-create', {
    action: 'issue', sessionId: RUN + '-bad', level: 'root', workMode: 'auto', workspaceId,
  })
  if (r.status === 400 && r.json?.ok === false && /不在合法枚举|开放范围/.test(String(r.json?.reason ?? ''))) {
    ok('W-2 ✓ issue 非法档 HTTP 400 + ok:false（reason=' + JSON.stringify(r.json.reason) + '）')
  } else bad('W-2 · issue 非法档期望 400/ok:false，实际 HTTP ' + r.status + ' ' + JSON.stringify(r.json ?? r.text.slice(0, 120)))
}

// ③ 合法 issue + create。
let sessionId = ''
{
  const issue = await request('/api/dsh-hob/session-create', {
    action: 'issue', sessionId: RUN + '-ok', level: 'ledger', workMode: 'auto', workspaceId,
  })
  if (issue.status === 200 && issue.json?.ok === true && typeof issue.json?.ticket === 'string') {
    ok('W-3 ✓ issue 合法档 HTTP 200 + ticket')
  } else {
    bad('W-3 · issue 合法档失败：HTTP ' + issue.status + ' ' + JSON.stringify(issue.json ?? issue.text.slice(0, 120)))
  }
  const ticket = String(issue.json?.ticket ?? '')
  const create = await request('/api/dsh-hob/session-create', {
    action: 'create', ticket, sessionId: RUN + '-ok',
  })
  if (create.status === 200 && create.json?.ok === true && typeof create.json?.sessionId === 'string') {
    sessionId = String(create.json.sessionId)
    ok('W-4 ✓ create 带票 HTTP 200 + sessionId=' + JSON.stringify(sessionId))
  } else {
    bad('W-4 · create 带票失败：HTTP ' + create.status + ' ' + JSON.stringify(create.json ?? create.text.slice(0, 120)))
  }
}

// ④ 策略 read/write/read；未知会话拒绝。
{
  const before = await request('/api/dsh-hob/session-policy', { action: 'read', sessionId })
  if (before.status === 200 && before.json?.ok === true && before.json?.state === 'recorded') {
    ok('W-5 ✓ 新会话策略 read HTTP 200 + state=recorded')
  } else bad('W-5 · 新会话策略 read 期望 recorded，实际 HTTP ' + before.status + ' ' + JSON.stringify(before.json ?? before.text.slice(0, 120)))

  const write = await request('/api/dsh-hob/session-policy', { action: 'write', sessionId, level: 'project', workMode: 'multi' })
  if (write.status === 200 && write.json?.ok === true && write.json?.state === 'recorded') {
    ok('W-6 ✓ session-policy write HTTP 200 + state=recorded')
  } else bad('W-6 · session-policy write 失败：HTTP ' + write.status + ' ' + JSON.stringify(write.json ?? write.text.slice(0, 120)))

  const after = await request('/api/dsh-hob/session-policy', { action: 'read', sessionId })
  if (after.status === 200 && after.json?.ok === true && after.json?.state === 'recorded') {
    ok('W-7 ✓ 写后回读 HTTP 200 + state=recorded（写入不是只报成功）')
  } else bad('W-7 · 写后回读不是 recorded：HTTP ' + after.status + ' ' + JSON.stringify(after.json ?? after.text.slice(0, 120)))

  const missing = await request('/api/dsh-hob/session-policy', { action: 'write', sessionId: RUN + '-missing', level: 'project', workMode: 'multi' })
  if (missing.status === 400 && missing.json?.ok === false && /不在当前实例里|拒绝写入/.test(String(missing.json?.reason ?? ''))) {
    ok('W-8 ✓ 未知会话 write HTTP 400 + 可读拒绝原因（fail-closed）')
  } else bad('W-8 · 未知会话 write 期望 400/ok:false，实际 HTTP ' + missing.status + ' ' + JSON.stringify(missing.json ?? missing.text.slice(0, 120)))
}

console.log('')
console.log('  HOB 写路由：通过 ' + pass + ' / 失败 ' + fail)
process.exit(fail === 0 ? 0 : 1)
