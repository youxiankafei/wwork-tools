#!/usr/bin/env node
/*
 * WorkBuddy 升级兼容性自检（只读）：把 inject.js 依赖的客户端选择器拿到当前 WorkBuddy
 * renderer 里逐个实测，按「组件」分组给出 命中/缺失，并区分「需要当前状态才存在」的项。
 *
 * 用法：
 *   node scripts/check-upgrade-dom.js
 * 退出码：0 = 必选项全部命中；1 = 必选项有缺失。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const DATA_DIR = process.env.WBSWITCH_DATA_DIR || path.join(os.homedir(), 'AppData', 'Roaming', 'WorkDaddy');

// tier: must=无关页面状态的存在性断言（缺了就是失效）；state=只在特定页面/弹层/功能渲染时存在
const G = [
  ['侧栏/会话列表', [
    ['.conversation-list-content', '会话列表容器', 'must'],
    ['.conversation-section-groups', '分组区（侧栏分组条注入点）', 'must'],
    ['.conversation-item[data-conversation-id]', '会话项（分组/排序/标题匹配）', 'must'],
    ['.conversation-item', '会话项（类名）', 'must'],
    ['.conversation-list-tab-button', '新建任务 tab（isNewTaskTab 判定）', 'must'],
  ]],
  ['聊天区', [
    ['.cr-document[data-root-id]', '会话文档根（用量条挂载点）', 'must'],
    ['.cr-message-list', '消息列表根', 'must'],
    ['.cr-document__virtual-item[data-index]', '虚拟列表项（用量/消息导航）', 'must'],
    ['.conversation-shell', '会话外壳', 'must'],
    ['.conversation-finished-footer', '消息完成 footer（用量/反馈挂载点）', 'must'],
    ['.conversation-agent-card', '会话卡片', 'must'],
    ['.conversation-timeline', '消息时间线', 'must'],
    ['.cr-message-list__bottom-mask', '消息列表底部渐隐', 'state'],
  ]],
  ['输入区（新布局）', [
    ['.cr-input-box', '输入框容器', 'must'],
    ['.cr-input-box__main', '输入框主体', 'must'],
    ['.cr-input-toolbar', '输入工具栏', 'must'],
    ['.cr-input-toolbar__right', '输入工具栏右侧（快捷短语/按钮注入点）', 'must'],
    ['.cr-send-button', '发送按钮', 'must'],
    ['.cr-voice-trigger-wrap', '语音按钮包装', 'state'],
    ['[data-slate-editor="true"]', 'Slate 输入编辑器', 'must'],
    ['[data-slate-placeholder]', '输入占位符', 'state'],
  ]],
  ['会话详情/侧栏', [
    ['.detail-panel-container', '详情面板', 'must'],
    ['.user-menu-trigger-avatar', '用户菜单头像', 'must'],
  ]],
  ['屏蔽自动更新（update-block）', [
    ['[class*="sidebar-update-entry"]', '侧栏更新入口（无更新时不存在，属状态项）', 'state'],
  ]],
  ['屏蔽/隐藏营销位', [
    ['[class*="conversation-list-invite-friends"]', '邀请好友卡（按类名；另有文案兜底）', 'state'],
  ]],
  ['旧布局兼容（缺失无害）', [
    ['.voice-mic-wrap', '旧版语音栏', 'state'],
    ['.wb-home-page', '欢迎页根（非欢迎页时不存在）', 'state'],
    ['.main-content--welcome', '欢迎页旧类名', 'state'],
    ['.cb-assistant-message', '旧版助手消息', 'state'],
    ['.cb-user-message', '旧版用户消息', 'state'],
    ['.chat-container', '旧版聊天容器', 'state'],
  ]],
];

function readCdpPort() {
  // 取 daemon.log 里最近一次 /api/status 里报告的端口（daemon 重启后会换端口）
  try {
    const log = fs.readFileSync(path.join(DATA_DIR, 'daemon.log'), 'utf8').slice(-400000);
    const ms = [...log.matchAll(/Web 界面: http:\/\/127\.0\.0\.1:(\d+)/g)];
    if (ms.length) {
      const dl = fs.readFileSync(path.join(DATA_DIR, 'cdp-port.json'), 'utf8');
      void dl;
      return { apiPort: Number(ms[ms.length - 1][1]) };
    }
  } catch (_) {}
  void readCdpPort;
  return {};
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

async function main() {
  const cdp = readJson(path.join(DATA_DIR, 'cdp-port.json'));
  const port = (cdp && cdp.port) || 9225;
  const apiPort = readCdpPort().apiPort || 47832;
  console.log(`数据目录: ${DATA_DIR}\nCDP 端口: ${port}   API 端口: ${apiPort}`);

  let targets;
  try {
    targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  } catch (e) { console.log('  [X] 连不上 CDP: ' + e.message); return 1; }
  const page = (targets || []).find((t) => t.type === 'page' && t.url && t.url.includes('renderer/index.html')) || (targets || []).find((t) => t.type === 'page');
  if (!page) { console.log('  [X] 没找到 renderer 页面 target'); return 1; }
  console.log('target: ' + page.url.slice(0, 110) + '...');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let msgId = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id); clearTimeout(p.timer);
      if (m.error) p.reject(new Error(m.error.message || JSON.stringify(m.error)));
      else p.resolve(m.result && m.result.result ? m.result.result.value : undefined);
    }
  };
  const evalInPage = (expr) => new Promise((resolve, reject) => {
    const id = ++msgId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('timeout')); }, 10000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } }));
  });
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('ws error'));
    setTimeout(() => reject(new Error('ws timeout')), 8000);
  });

  try {
    // 页面状态
    const state = await evalInPage(`(function(){
      return {
        inWelcome: !!(document.querySelector('.wb-home-page') || document.querySelector('.main-content--welcome')),
        inChat: !!document.querySelector('.cr-document[data-root-id]'),
        hasSidebar: !!document.querySelector('.conversation-list-content'),
        hasComposer: !!document.querySelector('[data-slate-editor="true"], [contenteditable="true"]'),
        wbsRoot: !!document.querySelector('.wbs-root'),
        wbsFab: !!document.querySelector('.wbs-fab'),
        wbsPanel: !!document.querySelector('.wbs-panel'),
        viewport: innerWidth + 'x' + innerHeight
      };
    })()`);
    console.log('页面状态: ' + JSON.stringify(state));

    console.log('\n== 客户端选择器实测（按组件） ==');
    let mustMiss = 0, mustTotal = 0, stateMiss = 0;
    for (const [group, items] of G) {
      console.log('[' + group + ']');
      for (const [sel, label, tier] of items) {
        const r = await evalInPage(`(function(){try{var n=document.querySelectorAll(${JSON.stringify(sel)});return {n:n.length,f:n[0]?String(n[0].className).slice(0,60)||n[0].tagName:null}}catch(e){return {e:String(e&&e.message||e)}}})()`);
        const n = (r && r.n) || 0;
        const isMust = tier === 'must';
        if (isMust) mustTotal++;
        if (!n) {
          if (isMust) { mustMiss++; console.log(`  [缺失] ${label}  ${sel}  0 命中`); }
          else { stateMiss++; console.log(`  [状态] ${label}  ${sel}  0 命中（当前状态无此节点）`); }
        } else {
          console.log(`  [OK]   ${label}  ${sel}  x${n}  (${String(r.f).slice(0, 40)})`);
        }
      }
    }
    console.log(`\n必选项: ${mustTotal - mustMiss}/${mustTotal} 命中；状态项未命中: ${stateMiss}（不判失败）`);

    // 营销卡文案兜底（按文案命中才算）
    console.log('\n== 营销卡文案兜底 ==');
    const promo = await evalInPage(`(function(){var probes=['做任务赢积分','完成任务领','好友加入，积分上涨','邀请一位好友可获得'];var found=[];document.querySelectorAll('div').forEach(function(d){if(d.children.length>6)return;var t=(d.innerText||'').slice(0,200);for(var i=0;i<probes.length;i++){if(t.indexOf(probes[i])>=0){found.push(probes[i]+' @ '+String(d.className||'').slice(0,60));break;}}});return found.slice(0,8);})()`);
    if (!promo || !promo.length) console.log('  （当前页面没有营销卡，或已隐藏）');
    else promo.forEach((x) => console.log('  命中营销卡: ' + x));

    ws.close();
    return mustMiss ? 1 : 0;
  } finally {
    try { ws.close(); } catch (_) {}
  }
}

main().then((code) => process.exit(code)).catch((e) => { console.error('异常:', e && e.stack || e); process.exit(2); });
