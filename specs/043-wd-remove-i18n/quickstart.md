# Quickstart 验收：043 删除 i18n

前置：仓库根 `D:\project\springboot-demo`；改动只在 `demo/wwork-daddy/`。

## 1. 静态检查

```bash
cd demo/wwork-daddy
node --check scripts/inject.js
node --check scripts/daemon.js
node --check scripts/automation.js
grep -rn "WBS_I18N_EN\|wbsTranslateString\|WBS_LANGUAGE\|data-wbs-language\|titleEn\|promptEn\|protocolEn" scripts/ test/
```

期望：3 条 `--check` 无输出；grep 无命中（注释里的历史说明也须清掉）。

## 2. 测试

```bash
cd demo/wwork-daddy
node --test test/*.test.js 2>&1 | grep -E "^# (tests|pass|fail)"
```

期望：`fail` 不超过改动前基线。当前基线为 8 条存量红
（`update-layout.test.js` 6 条：切号刷新 / 跨账号激活 ×2 / macOS DMG / Windows 打包 ×2 / 导出密码；
`i18n.test.js` 1 条 builtin 任务名；两项合计随文件删除会自然减少）。

## 3. 注入实测

```bash
# 同步到已安装目录并重启 daemon
cp demo/wwork-daddy/scripts/inject.js "$LOCALAPPDATA/Programs/WorkDaddy/scripts/inject.js"
cp demo/wwork-daddy/scripts/daemon.js "$LOCALAPPDATA/Programs/WorkDaddy/scripts/daemon.js"
curl -s http://127.0.0.1:47832/api/status            # 版本应为递增后的值
curl -s -X POST http://127.0.0.1:47832/api/inject    # {"ok":true,"mounted":true}
```

## 4. 界面核对（CDP 9225）

```javascript
// Runtime.evaluate，预期输出 true / false
document.documentElement.hasAttribute('data-wbs-language')            // false
document.documentElement.innerHTML.indexOf('data-wbs-language') >= 0  // false
!!document.querySelector('.wbs-language-card')                        // false
document.body.innerText.match(/[A-Za-z]{4,}/g)                        // 仅剩专名：WorkBuddy/CodeBuddy/UIN/GitHub/Sentry
```

再逐页目视：账号卡片（手机 / 有效期至 / 上一次切换 / 剩余 / 今日已使用 / 24小时即将过期）、
设置页（无「语言」卡片）、自动化页（示例标题、执行日志时间、接口协议弹窗）、会话页空态文案。

## 5. 回归对照

```bash
git diff --stat -- demo/wwork-daddy
```

期望：改动仅限 `scripts/inject.js`、`scripts/daemon.js`、`scripts/automation.js`、
`test/` 下允许的文件；`scripts/lib.js`、`scripts/session-*.js`、账号文件格式不动。

## 6. 回滚

单文件回滚即可：`git checkout -- demo/wwork-daddy/scripts/inject.js scripts/daemon.js scripts/automation.js`，
`localStorage['workdaddy.ui.language']` 未被删除，回滚后语言偏好原值仍可用。
