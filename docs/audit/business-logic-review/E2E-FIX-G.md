# FIX-G · E2E 加固记录（2026-12-20）

> 范围：真实浏览器 UI、写路由真 HTTP、独立临时 DSH 实例重启、selfwake 真实卡库。
> **当前 3080 宿主未重启**；所有重启只发生在临时实例（3199）。

## 1. 真实浏览器 UI

命令：

```bash
npm run probe:hob-browser
```

读数：**14/14 通过**，浏览器 = 系统 Chrome 156.0.8078.79（Playwright 1.66.1，headless）。
截图：[hob-panel-browser.png](evidence/hob-panel-browser.png)。

覆盖：

- 五个阶段行头真实渲染；
- 第 4 步（doing）默认展开、执行项 RUN-001/执行中/已跑/重核可见；
- 第 1 步点击展开、再点收起（真实 click + aria-expanded）；
- Current 只读区块；
- 创建弹窗：新建模式、三档可读范围、三档推进方式、选择工作区后「创建」可用、成功结果条显示 session id、调用链 enums → issue → create；
- 浏览器控制台零 pageerror。

边界（如实说）：本探针在**真实 Chromium** 中挂载**生产 React 组件**，数据通过组件公开注入缝传入固定 fixture；⛔ 不是 DSH 宿主页面的像素级 E2E。后者由下节的独立实例与重启清单覆盖。

## 2. 写路由真 HTTP

命令（指向一次性实例）：

```bash
npm run probe:hob-write-route-http -- \
  --base http://127.0.0.1:3199 \
  --log /tmp/hob-dsh-e2e-web6.log --allow-write
```

读数：**8/8 通过**。

覆盖：

- `POST /api/dsh-hob/session-create`：enums 200、非法档 `root` 400、合法 issue 200 + ticket、带票 create 200 + sessionId；
- `POST /api/dsh-hob/session-policy`：新会话 read=recorded、write 200、写后 read=recorded、未知会话 write 400（fail-closed）。

## 3. 独立临时 DSH 实例 · 重启回读

临时环境：`DSH_HOME=/tmp/hob-dsh-e2e-KzSpS5`、独立端口 `3199`、profile 的 `node_modules` 为隔离的逐项符号链接，未改当前 profile。

写入（真实 HTTP）：

- `session-create` 创建 `hob-e2e-1`；
- `session-policy write` 写入 `project/multi`；
- 真实 taskboard 插件（dsh-taskboard@0.10.6）创建 `t-mxvn21r3-u4hdef`。

停止 3199 进程 → 重新启动 → 回读。三个文件重启前后哈希**完全一致**：

| 文件 | 重启前 | 重启后 |
|---|---|---|
| `sessions/.../hob-e2e-1/session.v4.jsonl.zstd` | `b75a58b6…1799` | `b75a58b6…1799` |
| `dsh-taskboard.json` | `4c01deaa…302e` | `4c01deaa…302e` |
| `hob-ledgers/hob-dsh-e2e-workspace/runtime/session-policy.json` | `d0548fdd…3b82` | `d0548fdd…3b82` |

重启后 `GET /dsh-taskboard/state` = **HTTP 200**，仍返回同一张真卡（id/标题/status 均为原值）。

局限（如实说）：重启后 `session-policy read` 对 `hob-e2e-1` 返回 `state:"unknown"`，因为该会话尚未重新加载进实例（路由按“不在当前实例”的既有语义处理）；策略文件本身已确认持久化（上表）。⛔ 不把“文件在”冒充成“路由已回读”。

## 4. selfwake 真实卡库

临时实例安装了真实 `dsh-taskboard@0.10.6`，通过 `POST /dsh-taskboard/tasks` 创建 `t-mxvn21r3-u4hdef`（`createdBy.kind=user`，无执行记录）。

命令：

```bash
DSH_HOME=/tmp/hob-dsh-e2e-KzSpS5 \
HOB_BOARD_FILE=/tmp/hob-dsh-e2e-KzSpS5/dsh-taskboard.json \
npm run check:selfwake
```

读数：**exit 2（未执行）** —— 真实卡库可读，但里面没有“执行方 == 建卡会话”的卡；探针按设计 `noObject`，**不造 fixture 冒充通过**。

同时修复了 selfwake 自检的两个口径问题：

1. `--selftest` 现在在真实卡库检查之前执行，clean machine 上也能证明“真产物 + 最小真形卡库 ⇒ PASS；摘闸 ⇒ FAIL”（3/3 通过，临时件已清净）；
2. “缺看板卡库”与“有卡库但没有自产自收卡”不再共用同一句误导性输出。

## 5. 本轮发现并修复的产品问题

- `src/client/project-panel.tsx`：账本列表异步落定后清空 `expanded`，但默认展开 effect 不会重跑 ⇒ 真浏览器里首屏五步全折叠。增加 `ledgerEpoch` 代际，让账本落定后补跑一次默认展开；用户手动开合不受影响。
- `scripts/probe-selfwake-e2e.mjs`：selftest 顺序与“缺卡库 / 无自产自收卡”诊断口径。

## 6. 最终全量读数

- `npm run check`：**exit 2**；51 族 = **50 通过 / 0 失败 / 1 未执行（check:selfwake）/ 3 族内跳过**（archive / convergence / orch 各 1 处）。
- `npm run check:doc-shape`：**1046/1046 通过**。
- `npm run check:build:strict`：**exit 1** —— 运行中的 DSH 宿主早于本次 build 启动（部署门禁）；⛔ 本会话不重启当前宿主，因此这是**部署时点**问题，不是代码失败。
- `npm run typecheck` / `npm run build`：**exit 0**。

## 7. 复跑入口

```bash
npm run probe:hob-browser          # 真实 Chromium（需系统 Chrome）
npm run probe:hob-write-route-http -- --base <一次性实例> --log <启动日志> --allow-write
npm run check:selfwake             # 无真实自产自收卡时 exit 2（未执行，不算通过）
```
