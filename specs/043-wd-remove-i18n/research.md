# Phase 0 调研：043 删除 i18n

## D1. 删除粒度：一次性删 vs 保留 `t()` 空壳

- **Decision**：一次性删干净（字典、翻译函数、调用点、CSS、语言卡、持久化）。
- **Rationale**：spec 澄清 Q1 选 B。留空壳 `t()` 会让「新增文案该不该同步英文」的疑问继续存在，且 grep 验收无法收敛。
- **Alternatives**：① 只固定 `WBS_LANGUAGE='zh'`（改动 3 行，但字典 1876 条继续被测试守着）；② 只删面板 UI 部分（daemon/内置任务仍双语，与「全项目」矛盾）。

## D2. `t()` 与 `wbsTranslateString` 的调用点改法

- **Decision**：逐个改成中文字面量，不做机械正则替换。
- **Rationale**：47 处 `t()` + 若干 `wbsTranslateString(...)` 中，有 5 处是**运行时文本**（`toast` 消息、`session-usage` 空态、`legacy` 账号名、`未设置` 后缀、`后台运行`/`关闭` 按钮），参数是变量而非字面量，替换后要保持变量直传语义。
- **Alternatives**：把 `t(x)=>x` 留作恒等函数（省事，但留下死代码与误导性命名）。

## D3. DOM 翻译观察器

- **Decision**：整体删除 `applyI18n` / `applyInjectedI18n` / `i18nObserver` / `i18nApplying` / `isSkipped` 及 `registerDisposer` 中对应项。
- **Rationale**：这套机制在每次面板 DOM 变更时遍历子树翻译文本与 `title/aria-label/placeholder/alt/data-tip`；单语后无消费者，留着是纯开销，且会与后续新增中文文案冲突。
- **Alternatives**：保留观察器但让 `wbsTranslateString` 恒等返回（仍每次遍历，性能与可读性双输）。

## D4. `data-wbs-i18n-skip` 标记

- **Decision**：删除该属性及其分支；仅为跳过翻译而存在的包装 `<span data-wbs-i18n-skip>` 一并展平。
- **Rationale**：属性唯一用途是"这块别翻译"，翻译器消失后无意义。
- **Alternatives**：保留属性（无害但误导，且 grep 残留会让后人以为还有 i18n）。

## D5. 内置自动化 JSON

- **Decision**：JSON 不改（文件里只有中文 `name`/`description`，无 `nameEn` 一类字段），只把 `wbsAutomationText` 等三个函数退化为直取字段。
- **Rationale**：spec FR-005 的条件式表述；实测 `scripts/builtin/automations/*.json` 无 `*En` 键。
- **Alternatives**：改 schema（不必要，无字段可删）。

## D5-b. 英文并列内容的真实来源

- **Decision**：英文内容不在 JSON，而在 `scripts/automation.js`（`titleEn`/`promptEn`、`PROTOCOL.en.txt`、`language === 'en'` 分支）与 `daemon.js` 的 examples/capabilities 响应字段。这两处一并删，作为 spec FR-009/010。
- **Rationale**：只删面板会留下 daemon 继续生成英文协议文件与英文 prompt，"全项目"做不到；且面板取值恒取中文后这些字段无消费者。
- **Alternatives**：保留 daemon 双语仅面板中文（残留英文文件与死数据）。
- **风险**：`/api/automations/capabilities` 去掉 `protocolEn` 属于内部接口字段变更，需确认没有其它消费者（当前仅 inject.js 读取）。

## D6. 语言偏好与旧数据

- **Decision**：删除读取；**不**主动清除 `localStorage['workdaddy.ui.language']`。
- **Rationale**：残留一个无用 key 无副作用；加清理代码反而多一条写入路径与回滚风险。
- **Alternatives**：启动时 `removeItem` 清理（为了干净多改三行，收益为零）。

## D7. 测试策略

- **Decision**：删 `test/i18n.test.js`、`test/i18n-coverage.test.js`；其余 9 个引用 `WBS_LANGUAGE`/字典 key 的测试把断言改为中文期望。
- **Rationale**：spec 澄清 Q5 选 A。删掉的两个文件断言对象已不存在；另 9 个只借用语言分支做断言，改期望即可继续有效。
- **Alternatives**：改成"禁止出现 i18n 符号"的守卫测试（Q5 已明确不必）。

## D8. 验收口径

- **Decision**：以 `grep -rn "WBS_I18N_EN\|wbsTranslateString\|WBS_LANGUAGE\|data-wbs-language" scripts/ test/` 全空 + `node --check` + 测试失败集合不新增 为通过条件。
- **Rationale**：`labels/` 无类型系统，grep 是唯一能兜住"删了定义没删引用"的机械手段。
- **Alternatives**：依赖人工通读 21929 行（不可靠）。

## 未决 / 留到实现阶段

- `wbsTranslateString` 在 `scripts/automation*.js` / `session-*.js` 内是否同名实现（当前 grep 仅命中 `inject.js`，实现时再核一次）。
- `inject.js` 中 `chrome`/`toast` 等第三方模块是否自带语言分支（`toast-runtime.js` 未见，实现时核）。
