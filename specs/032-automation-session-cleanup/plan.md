# Implementation Plan: 自动化任务「清理久期历史会话」

**Branch**: `032-automation-session-cleanup` | **Date**: 2026-12-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/032-automation-session-cleanup/spec.md`

## Summary

在 `demo/wwork-daddy` 的自动化层新增一个原生能力 `session.cleanup`，由 daemon 在每天 00:00 按「最近活动早于 10 天」删除全部账号的过期会话，删除走现有 `/api/sessions/delete` 同一段逻辑（preview + previewToken + `scope=lineage`），运行中会话剔除并计数。配套新增内置任务 `cleanup-old-sessions`（默认停用）与一条自动化示例卡片。保留期由 5 天修订为 10 天：内置任务 `revision` 4→5 并把 rev4 内容哈希追加进 `upgradeFromContentHashes`，已装且未自改步骤的用户启动时升级，自改过的置 `managed:false` 保持原样。

## Technical Context

**Language/Version**: Node.js 22（`node:sqlite` 依赖已存在，daemon 以 `require('node:sqlite')` 使用）— `demo/wwork-daddy/scripts` 为纯 CommonJS 脚本层

**Primary Dependencies**: 无新增依赖。复用 `node:sqlite`（会话库）、`node:http`（本地 API）、现有 `automation.js` / `automation-runtime.js` / `codebuddy-session-store.js`

**Storage**: 本地 SQLite。会话表 `sessions`（`id`、`user_id`、`deleted_at`、`last_activity_at`、`updated_at`、`created_at`、`status`、`is_background_automation`）；自动化任务存 `<dataDir>/automations.json`；内置任务标记 `<dataDir>/automation-builtins.json`

**Testing**: `node --test`（项目现有 197 个测试文件均用 `node:test` + `node:assert/strict`）

**Target Platform**: Windows / macOS 桌面客户端（Electron 外壳 + 本机 daemon）

**Project Type**: 桌面应用的多账号守护脚本层（非 Maven 模块，不参与 `mvn` 构建）

**Performance Goals**: 200 个候选单批删除在 30 秒内完成；无过期会话时切号不产生任何删除请求

**Constraints**: 面板本地 API 有 40 秒超时上限；`POST /api/sessions/delete` 前置 `assertSessionSyncIdle`，存在运行中会话会整批失败；删除不可恢复；`lineage` 范围必须带 `previewToken`

**Scale/Scope**: 单机，会话量级数百到数千；单次任务最多 200 个删除，内置任务 1 个，新增 op 1 个，改动文件 6 个

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| 原则 | 判定 | 说明 |
|---|---|---|
| 5.1 Feature 先行 | PASS | `specs/032-automation-session-cleanup/spec.md` 已由 clarify 定稿 |
| 5.4 新建文档优先中文 | PASS | 本 feature 全部文档中文，技术名词保留英文 |
| 4.1 单测可独立运行 | PASS | 新增测试为 `node --test` 单文件，不依赖 Electron / daemon 启动 |
| 5.5 zbm_dev_rule 合规检查 | PASS（实现阶段执行） | 通用项适用；zbm 微服务专用规则不适用于本 feature，越界项按宪法 5.5 边界排除 |
| 1.x / 2.x Java 规范（导包、Hutool、`@Autowired`、Maven 模块） | N/A | 本 feature 位于 Node.js 脚本层，不涉及 Java 与 Maven |
| 3.1 HTTP 调用日志完整路径 | N/A | 不新增外部 HTTP 调用；仅进程内复用本地删除逻辑 |

**结论**：无违规项，无需 Complexity Tracking。

## Project Structure

### Documentation (this feature)

```text
specs/032-automation-session-cleanup/
├── plan.md              # 本文件
├── spec.md              # 已定稿（含 Clarifications）
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/           # Phase 1
│   └── session-cleanup-op.md
└── tasks.md             # Phase 2（speckit-tasks 输出）
```

### Source Code (repository root)

```text
demo/wwork-daddy/
├── scripts/
│   ├── automation.js            # 加 CAPABILITIES 条目、steps 校验、协议文本、示例卡片
│   ├── daemon.js                # 抽 deleteSessionsInternal + 新增 cleanupSessionsByAge + 接 options + 预设清单
│   └── builtin/automations/
│       └── cleanup-old-sessions.json      # 新增内置任务
└── test/
    ├── automation-session-cleanup.test.js  # 新增
    └── automation.test.js                  # 能力总目录断言（现有，预期不改）
```

**Structure Decision**: 全部改动落在 `demo/wwork-daddy` 已有目录，不新建模块、不新增依赖。daemon.js 单文件已 16000+ 行，本次只做两处局部改动（删除逻辑抽函数、新增清理函数），不改动路由语义。

## Phase 0 关键决策（详见 research.md）

1. **不做 HTTP 自调用**：本机 `/api/` 需 `X-WorkDaddy-Token`，自动化能力里放本地凭据不可接受 → 必须在 daemon 进程内实现。
2. **抽出 `deleteSessionsInternal`**：现在删除逻辑内联在路由里（约 100 行），复制一份会产生两份不可逆删除实现 → 抽成函数，路由与清理共用。
3. **运行中会话靠二分拆分兜底**：库里的 `status` 可能滞后于 CDP 真实忙闲，`assertSessionSyncIdle` 会整批拒绝 → 失败时二分拆批，单个仍失败才计入失败。
4. **提示只在有动作时弹**：每次切号都弹「已清理 0 个」是噪音 → 数量全为 0 时只写运行日志（据此微调 FR-009 措辞）。

## Phase 1 产物

- `data-model.md`：筛选字段、候选集、清理结果、任务定义
- `contracts/session-cleanup-op.md`：op 的入参/返回/错误语义 + 内置任务 JSON 契约
- `quickstart.md`：三层验证（单测 / 手工 executeTask / 真实 daemon + SQL 对拍）
