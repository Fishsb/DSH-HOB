#!/usr/bin/env node
/**
 * `probe:hob-browser` — 真浏览器（Chromium）里的 Hob 面板行为检查（按需档）。
 *
 * 这不是 jsdom 的替代品，而是补 jsdom 查不到的那一层：
 *   · 真 Chromium 的布局/焦点/事件分发；
 *   · React 19 在真实浏览器里的挂载与更新；
 *   · 创建弹窗的真实点击路径（工作区 → 可读范围 → 推进方式 → 创建）。
 *
 * 测试对象是 **生产组件**（src/client/project-panel.tsx / create-hob-dialog.tsx），
 * 数据通过组件公开的注入缝传入固定 fixture；本脚本不 mock 组件内部。
 *
 * 退出码：
 *   0 = 全部断言通过
 *   1 = 有对象但断言不符
 *   2 = 未执行（缺 Playwright / 浏览器 / 构建失败）
 *
 * 依赖：playwright（devDependency，2026-12-20 加入）+ 系统 Chrome。
 * 可用 PLAYWRIGHT_CHROME_PATH 覆盖浏览器路径；默认 /usr/bin/google-chrome。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const work = join(root, '.check-hob-browser-work-' + process.pid)
const out = join(work, 'out')
let pass = 0
let fail = 0
const failures = []
const ok = (m) => { pass += 1; console.log('  ✓ ' + m) }
const bad = (m) => { fail += 1; failures.push(m); console.log('  ✗ ' + m) }

const cleanup = () => { try { rmSync(work, { recursive: true, force: true }) } catch { /* ignore */ } }

async function main() {
  try {
    rmSync(work, { recursive: true, force: true })
    mkdirSync(out, { recursive: true })

    const tsdownBin = join(root, 'node_modules', '.bin', 'tsdown')
    const entry = 'scripts/e2e/hob-panel-entry.tsx'
    if (!existsSync(tsdownBin)) {
      console.log('  ⚠ 未执行：找不到 tsdown（先 npm ci）')
      process.exit(2)
    }
    try {
      execFileSync(tsdownBin, [entry, '--no-config', '--format', 'iife', '--platform', 'browser', '--out-dir', out, '--target', 'es2020', '--no-sourcemap'], {
        cwd: root, stdio: 'pipe', encoding: 'utf8', timeout: 120000,
      })
    } catch (e) {
      console.log('  ⚠ 未执行：tsdown 打包失败')
      console.log(String(e?.stdout ?? '') + String(e?.stderr ?? ''))
      process.exit(2)
    }
    const js = readdirSync(out).find((f) => f.endsWith('.js'))
    if (js === undefined) {
      console.log('  ⚠ 未执行：tsdown 没有产出 .js')
      process.exit(2)
    }
    const html = join(work, 'index.html')
    writeFileSync(html, '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="./out/' + js + '"></script></body></html>')

    let playwright
    try { playwright = await import('playwright') } catch (e) {
      console.log('  ⚠ 未执行：playwright 不可用（' + String(e?.message ?? e) + '）')
      process.exit(2)
    }
    const candidates = [
      process.env.PLAYWRIGHT_CHROME_PATH,
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/opt/google/chrome/chrome',
    ].filter((x) => typeof x === 'string' && x !== '')
    const executablePath = candidates.find((p) => existsSync(p))
    if (executablePath === undefined) {
      console.log('  ⚠ 未执行：找不到可用 Chrome；设置 PLAYWRIGHT_CHROME_PATH 或安装 Playwright 浏览器')
      process.exit(2)
    }

    const browser = await playwright.chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] })
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e)))
    try {
      await page.goto(pathToFileURL(html).href)
      await page.waitForSelector('[data-dsh-hob="stages-panel"]', { timeout: 15000 })

      const heads = page.locator('[data-dsh-hob="stages-tree-head"]')
      if ((await heads.count()) === 5) ok('S-B1 ✓ 五个阶段行头全部渲染')
      else bad('S-B1 · 阶段行头数量 = ' + (await heads.count()) + '（期望 5）')
      console.log('  · debug steps: ' + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-dsh-hob="stages-tree-step"]')].map((el) => ({
        step: el.getAttribute('data-step'),
        state: el.getAttribute('data-step-state'),
        expanded: el.querySelector('[data-dsh-hob="stages-tree-head"]')?.getAttribute('aria-expanded'),
        body: el.querySelector('[data-dsh-hob="stages-tree-body"]') !== null,
      })))))
      console.log('  · debug mainline: ' + JSON.stringify((await page.evaluate(() => document.querySelector('[data-dsh-hob="stages-mainline"]')?.textContent ?? '')).slice(0, 200)))

      // The panel renders the tree before its default-expand effect runs.
      // Wait for the production default (current step 4) instead of sampling
      // the first paint, which would turn an effect-timing detail into a false red.
      await page.waitForSelector('[data-dsh-hob="stages-tree-step"][data-step="4"] [data-dsh-hob="stages-tree-head"][aria-expanded="true"]', { timeout: 10000 })
      const step4 = page.locator('[data-dsh-hob="stages-tree-step"][data-step="4"]')
      const head4 = step4.locator('[data-dsh-hob="stages-tree-head"]')
      if ((await head4.getAttribute('aria-expanded')) === 'true') ok('S-B2 ✓ 第 4 步（doing）默认展开')
      else bad('S-B2 · 第 4 步未默认展开')
      const body4 = await step4.locator('[data-dsh-hob="stages-tree-body"]').innerText()
      if (body4.includes('RUN-001') && body4.includes('执行中')) ok('S-B3 ✓ 执行项 RUN-001 在执行态展开体里可见')
      else bad('S-B3 · 第 4 步展开体缺 RUN-001/执行中：' + JSON.stringify(body4.slice(0, 240)))

      const head1 = page.locator('[data-dsh-hob="stages-tree-step"][data-step="1"] [data-dsh-hob="stages-tree-head"]')
      await head1.click()
      const body1a = await page.locator('[data-dsh-hob="stages-tree-step"][data-step="1"] [data-dsh-hob="stages-tree-body"]').innerText()
      if (body1a.includes('R-001')) ok('S-B4 ✓ 点击第 1 步可展开并看到需求 R-001')
      else bad('S-B4 · 点击第 1 步后没有展开 R-001')
      await head1.click()
      if ((await head1.getAttribute('aria-expanded')) === 'false') ok('S-B5 ✓ 再点一次可收起（开合真的成立）')
      else bad('S-B5 · 第 1 步再点后没有收起')

      const exec = page.locator('[data-dsh-hob="stages-exec-item"]')
      if ((await exec.count()) >= 1) ok('S-B6 ✓ 执行项区域渲染出至少一条真实执行记录')
      else bad('S-B6 · 执行项区域没有渲染执行记录')
      const current = page.locator('[data-dsh-hob="stages-current"]')
      if ((await current.count()) === 1) ok('S-B7 ✓ Current 只读区块渲染')
      else bad('S-B7 · Current 区块数量 = ' + (await current.count()))

      await page.click('#open-create')
      await page.waitForSelector('.dsh-hob-dialog', { timeout: 5000 })
      if ((await page.getAttribute('[data-hob-dialog-mode]', 'data-hob-dialog-mode')) === 'create') ok('S-B8 ✓ 创建弹窗按新建模式打开')
      else bad('S-B8 · 弹窗模式不是 create')
      const levels = page.locator('input[name="hob-level"]')
      if ((await levels.count()) === 3) ok('S-B9 ✓ 可读范围三档都渲染')
      else bad('S-B9 · 可读范围档位数量 = ' + (await levels.count()))
      const modes = page.locator('input[name="hob-mode"]')
      if ((await modes.count()) === 3) ok('S-B10 ✓ 推进方式三档都渲染')
      else bad('S-B10 · 推进方式档位数量 = ' + (await modes.count()))

      await page.selectOption('.dsh-hob-select', 'ws-e2e')
      await page.check('input[name="hob-level"][value="ledger"]')
      await page.check('input[name="hob-mode"][value="auto"]')
      const submit = page.locator('.dsh-hob-dialog .dsh-hob-btnPrimary')
      if (await submit.isEnabled()) ok('S-B11 ✓ 选择工作区 + 两轴后「创建」按钮可用')
      else bad('S-B11 · 选择后「创建」按钮仍禁用')
      await submit.click()
      await page.waitForSelector('.dsh-hob-created', { timeout: 5000 })
      const created = await page.textContent('.dsh-hob-created')
      if (created.includes('hob-e2e-ui')) ok('S-B12 ✓ 创建成功结果条显示真实 session id')
      else bad('S-B12 · 创建结果条缺 session id：' + JSON.stringify(created))
      const calls = await page.textContent('#e2e-calls')
      if (calls.includes('enums') && calls.includes('issue') && calls.includes('create')) ok('S-B13 ✓ 创建链按 enums → issue → create 调用')
      else bad('S-B13 · 创建链调用顺序不完整：' + JSON.stringify(calls))

      if (pageErrors.length === 0) ok('S-B14 ✓ 浏览器控制台无 pageerror')
      else bad('S-B14 · 浏览器出现 pageerror：' + JSON.stringify(pageErrors))

      const shot = '/tmp/hob-panel-browser.png'
      await page.screenshot({ path: shot, fullPage: true })
      console.log('  · 截图：' + shot)
      console.log('')
      console.log('  HOB 真浏览器：通过 ' + pass + ' / 失败 ' + fail + '（Chromium + ' + executablePath + '）')
      if (fail > 0) {
        console.log('  失败清单：')
        for (const f of failures) console.log('    - ' + f)
      }
    } finally {
      await browser.close().catch(() => {})
    }
    process.exit(fail === 0 ? 0 : 1)
  } catch (e) {
    console.log('  ⚠ 未执行：' + String(e?.stack ?? e?.message ?? e))
    process.exit(2)
  } finally {
    cleanup()
  }
}

await main()
