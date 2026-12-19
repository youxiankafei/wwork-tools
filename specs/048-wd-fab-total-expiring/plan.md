# Implementation Plan: 048 浮球全账号即将过期白色合计

**Branch**: `048-wd-fab-total-expiring` | **Date**: 2026-12-15 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/048-wd-fab-total-expiring/spec.md`

## Summary

在浮球下方现有「绿（当前账号24h即将过期）/ 黄（今日已使用）」后追加白色第三段，显示所有账户 24h 即将过期积分合计。数据源复用 `refreshFabUsage` 已拿到的 `/api/accounts` 全量账号数组，前端本地求和，零新增官方接口请求、零 daemon 改动。

## Technical Context

**Language/Version**: JavaScript (Node.js，项目自带 node 22.23.4；前端注入脚本 CommonJS 风格)

**Primary Dependencies**: 无新增依赖；复用 `expiringSoonCredits` / `fmtCredits`（`scripts/inject.js`）

**Storage**: 只读本地积分快照 `accountCreditCache`（经 `/api/accounts` 下发），无写入

**Testing**: `node --test`；入口 `test/run-tests.js <文件名>`（隔离真实登录态）

**Target Platform**: Windows 桌面客户端 WorkDaddy（CDP 注入 WorkBuddy 渲染进程）

**Project Type**: 桌面增强工具注入脚本（非 Maven 模块）

**Performance Goals**: 白段计算随现有 60s 刷新同步完成；15 账号 × 数百积分段的求和开销可忽略

**Constraints**: 不新增官方接口请求、不改 daemon 定时器、不改 `/api/accounts` 契约；沿用 `CAPS.accounts` / `is-quiet` 守卫

**Scale/Scope**: 账号数 ≤ 几十；仅改 `scripts/inject.js` + 1 个测试文件

## Constitution Check

- 原则 1.1 禁止行内导包：无新导包。PASS
- 原则 1.2 命名规范：新增函数 `totalExpiringSoon` 小驼峰，与现有 `expiringSoonCredits` 一致。PASS
- 原则 4.1 单测可独立运行：新用例进 `test/fab-usage-expiring.test.js`，`fnSource()` 切片独立跑。PASS
- 原则 5.1 Feature 先行：spec 048 已建。PASS
- 原则 5.3 文档目录：全部产物落 `specs/048-wd-fab-total-expiring/`。PASS
- 原则 5.4 中文文档：全部中文。PASS
- 原则 5.5 合规检查引用 zbm_dev_rule：纯 JS UI 文案/展示改动，无 Java/Mapper/XML，不触发。PASS

无违规项，Complexity Tracking 不适用。

## Project Structure

### Documentation (this feature)

```text
specs/048-wd-fab-total-expiring/
├── spec.md
├── research.md
├── data-model.md
├── quickstart.md
├── plan.md
├── contracts/            # 无：未改任何对外接口契约
└── tasks.md              # /speckit-tasks 产出
```

### Source Code

```text
demo/wwork-daddy/
├── scripts/inject.js                       # totalExpiringSoon + setFabUsageText 第三参 + CSS + title
└── test/fab-usage-expiring.test.js         # 白段计算与三段输出的守卫测试
```

**Structure Decision**: 单文件前端改动，就近扩展既有测试文件；不新增目录、不新建测试文件。

## Implementation Outline

1. `scripts/inject.js` 新增 `totalExpiringSoon(accounts)`：遍历账号、复用 `expiringSoonCredits`、求和后保留两位小数。
2. `setFabUsageText(account, accounts)` 加第二参数；第三色 span 用 `fmtCredits(totalExpiringSoon(accounts))`；无数据记 `0`。
3. 三处调用点把 `accounts` 全量数组传下去：`refreshFabUsage` 成功分支、`syncFabUsage`；`refreshFabUsage` 失败分支传空。
4. CSS 增 `.wbs-fab-usage-total{color:#fff}`。
5. `fab.setAttribute('title', WBS_BRAND)` 拼接三段含义。
6. `test/fab-usage-expiring.test.js` 新增白段用例、更新三段拼接断言。

## Complexity Tracking

无违规项。
