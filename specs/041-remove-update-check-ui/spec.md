# 041 - 下线「检查更新」与「本项目」链接

## 问题

「关于」页有两块不再需要：

- 「检查更新」设置卡：自动检查版本更新开关 + 手动检查按钮 + 状态文案
- 「本项目 gitee.com/harrydeep/wwork-daddy」外链行

版本更新当前只走本地编译，检查入口留着只会误导。

## 范围

改 `demo/wwork-daddy/scripts/inject.js`：

- 删设置卡 DOM（`#wbs-update-settings-card`：`#wbs-update-auto`、`#wbs-update-check-btn`、`#wbs-update-check-status`）
- 删「发现新版本」提示卡 DOM（`#wbs-update-card`）：检查入口移除后它永不可达
- 删「本项目」外链行（`#wbs-about-fork`）
- 删 `wireUpdateSettings()`、`getAutoCheckUpdate()`、`setAutoCheckUpdate()`、`clearUpdateNotice()`、`checkForUpdateNow()`、`checkForUpdate()` 及 `WBS_UPDATE_AUTO_KEY`
- 删两处触发点：`buildAboutPane()` 末尾、`setOpen()` 打开分支

## 不改

- daemon 侧 `/api/update-check` 接口与缓存逻辑
- `startUpdate` / `pollUpdateProgress` 等下载安装链路（本就无入口，函数内已有 null 保护）
- 「原项目」链接与「基于原项目版本」行

## 风险

- 移除后「关于」页不再有任何版本更新提示；需要恢复时按本 spec 反查即可
- `startUpdate` 引用的 `#wbs-update-progress` / `#wbs-update-card` 已不存在，函数内均为 `card ? ... : null` 形式，无入口调用不会抛错
