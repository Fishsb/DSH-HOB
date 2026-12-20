#!/usr/bin/env node
/**
 * `check:doc-shape` 的独立可执行入口（R-15 · 2026-12-19）。
 *
 * ⚠ 真正的判据函数仍在 `check-doc-shape.mjs`（库），本文件只负责：
 *   ① 给 `runDocShape` / `runTableIntegrity` / `runResidualMarkers` 提供计数器；
 *   ② 把 ok / bad / noObject / skip 四档汇总成人读输出；
 *   ③ 按 `0 / 1 / 2` 三档退出（⛔ 不把「没对象」写成通过）。
 * ⚠ 它**不**替代 `check:gitignore`：后者仍把同一批函数嵌在自己的族里跑。
 */
import { runDocCounts, runDocShape, runResidualMarkers, runTableIntegrity } from './check-doc-shape.mjs'

let pass = 0
let fail = 0
let noObject = 0
let skip = 0
const ok = (m) => { pass++; console.log(`  ✓ ${m}`) }
const bad = (m) => { fail++; console.log(`  ✗ ${m}`) }
const noteNoObject = (m) => { noObject++; console.log(`  · ${m}`) }
const noteSkip = (m) => { skip++; console.log(`  · ${m}`) }

console.log('\n文档形态机检（独立入口 · 与 check:gitignore 共享实现）\n')
try {
  runDocShape({ bad, ok, noObject: noteNoObject, skip: noteSkip })
  runTableIntegrity({ bad, ok })
  await runResidualMarkers({ bad, ok, skip: noteSkip })
  runDocCounts({ bad, ok })
} catch (e) {
  bad(`check:doc-shape 自身异常：${String(e?.stack ?? e)}（⛔ 不按通过处理）`)
}

console.log('')
console.log(`  处级口径：查了 ${pass + fail} 处 · 过了 ${pass} 处${fail > 0 ? ` · 没过 ${fail} 处` : ''} · 跳过 ${skip} 处`
  + ` · **未执行 ${noObject} 处**（⚠ 跳过 / 未执行都不计入通过）`)
console.log('')
if (fail > 0) {
  console.log('判定：FAIL —— 至少一处文档形态不成立（看上面 ✗ 的原文）。')
  process.exitCode = 1
} else if (noObject > 0 || skip > 0) {
  console.log('判定：**未执行** —— 没有失败，但有对象/基准缺失；⚠ exit 2 **不代表通过**。')
  process.exitCode = 2
} else {
  console.log('判定：PASS —— 文档形态、表格完整性、残留标记三组都真跑过且通过。')
  process.exitCode = 0
}
