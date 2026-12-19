'use strict';

/**
 * CodeBuddy（VS Code 派生版）「快捷短语」输入框按钮桥接。
 *
 * 背景：WorkBuddy / WorkBuddy AI 的聊天输入框在主页面 DOM 里，inject.js 直接
 * 用 WBS_COMPAT.findComposerToolbar(document) 就能定位工具栏。CodeBuddy CN /
 * CodeBuddy 是 VS Code workbench 形态，聊天 UI 运行在 vscode-webview:// 的
 * `iframe#active-frame` 内 —— 与 workbench 页面跨源，主页面既拿不到它的 DOM，
 * 也拿不到它的执行上下文。结果是 inject.js 的 insertStash() 永远返回 false，
 * 输入框下方的快捷短语按钮永远不出现（1.2.203 的实测结论）。
 *
 * 本模块的做法：用浏览器级 CDP 附着到这些 webview target，把 BRIDGE_SOURCE
 * 注入 webview 外壳文档；外壳与 #active-frame 同源，因此桥接脚本可以直接
 * 操作聊天 DOM，完成「按钮插入 / 悬浮菜单 / 写稿并发送」三件事。
 *
 * 与 daemon 的分工：
 *   - 短语数据仍在 daemon（settings.json 的 wbs.session），面板负责增删改；
 *   - 桥接只负责展示与发送，短语列表由 daemon 通过 setPhrases() 推送；
 *   - 这样 webview 不需要访问 http://127.0.0.1（webview 的 CSP 会拦 connect-src）。
 */

// 注入到 webview 外壳文档的脚本。必须自包含、幂等、ES5 可读。
// 注意：本字符串是模板字面量，内部所有正则/转义的反斜杠都要写成双份。
const BRIDGE_SOURCE = `(function () {
  var KEY = '__wbsCq';
  var BTN_ID = 'wbs-cq-btn';
  var POP_ID = 'wbs-cq-popup';
  var prior = window[KEY];
  if (prior && typeof prior.destroy === 'function') { try { prior.destroy(); } catch (e) {} }

  var st = {
    alive: true,
    doc: null,
    btn: null,
    pop: null,
    open: false,
    enabled: true,
    phrases: [],
    observer: null,
    retryTimer: null,
    debounceTimer: null,
    bound: false,
    lastTouch: 0
  };

  function byId(d, id) {
    if (!d) return null;
    return d.getElementById ? d.getElementById(id) : d.querySelector('#' + id);
  }

  function shown(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }

  // 聊天 UI 在外壳文档的 #active-frame 里（同源，可直接取 contentDocument）。
  // 若某天 CodeBuddy 把聊天渲染回顶层文档，第二个分支兜住。
  function resolveDoc() {
    var f = document.querySelector('iframe#active-frame') || document.querySelector('iframe');
    var d = null;
    try { d = f && f.contentDocument; } catch (e) { d = null; }
    if (d && d.querySelector('[data-slate-editor="true"]')) return d;
    if (document.querySelector('[data-slate-editor="true"]')) return document;
    return null;
  }

  // CodeBuddy 输入框工具栏的稳定锚点是 _inputBottom_ 这一层（findLegacyToolbar 也用它）。
  // 再从它向上找「包含 slate 编辑器」的那一层作为 composer 根，避免抓到别的编辑器。
  function composerParts(d) {
    var tb = d.querySelector('[class*="_inputBottom_"]');
    if (!tb) return null;
    var root = tb;
    for (var i = 0; i < 6 && root; i++) {
      if (root.querySelector && root.querySelector('[data-slate-editor="true"]')) break;
      root = root.parentElement;
    }
    if (!root || root === d) root = null;
    return { toolbar: tb, root: root };
  }

  function composerEditor(d) {
    var parts = composerParts(d);
    if (!parts) return null;
    if (parts.root) return parts.root.querySelector('[data-slate-editor="true"]');
    return d.querySelector('[data-slate-editor="true"]');
  }

  // 发送按钮 = 工具栏里最靠右的图标按钮（回复中它会变成「停止」，由 isSendHandler 兜住）。
  function findSendButton(toolbar) {
    var icons = toolbar.querySelectorAll('[class*="icon-button"]');
    var best = null;
    var bestX = -Infinity;
    for (var i = 0; i < icons.length; i++) {
      var el = icons[i];
      if (el.id === BTN_ID) continue;
      var r = el.getBoundingClientRect();
      if (r.width < 14 || r.height < 14) continue;
      if (r.x > bestX) { bestX = r.x; best = el; }
    }
    return best;
  }

  function isSendHandler(button) {
    // 只排除明确的「停止/中断」处理器；拿不到 props 时保持可用（宁可试一次）。
    try {
      var keys = Object.keys(button);
      var pk = null;
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].indexOf('__reactProps') === 0) { pk = keys[i]; break; }
      }
      var props = pk ? button[pk] : null;
      var fn = props && props.onClick;
      if (typeof fn !== 'function') return true;
      return !/handleStop|stopGenerat|stopRespond|abort/i.test(String(fn));
    } catch (e) { return true; }
  }

  function iconMarkup() {
    return '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M2.6 3.2h10.8a1 1 0 0 1 1 1v6.1a1 1 0 0 1-1 1H7.1L3.9 13.6a.5.5 0 0 1-.8-.4v-2H2.6a1 1 0 0 1-1-1V4.2a1 1 0 0 1 1-1Z" ' +
      'stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<path d="M4.6 6.3h6.8M4.6 8.7h4.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>';
  }

  function styleButton(el) {
    var s = el.style;
    s.setProperty('display', 'flex');
    s.setProperty('align-items', 'center');
    s.setProperty('justify-content', 'center');
    s.setProperty('width', '24px');
    s.setProperty('height', '24px');
    s.setProperty('flex', '0 0 auto');
    s.setProperty('border-radius', '6px');
    s.setProperty('cursor', 'pointer');
    s.setProperty('color', 'inherit');
    s.setProperty('opacity', '0.72');
    s.setProperty('transition', 'background .12s ease, opacity .12s ease');
  }

  function ensureButton(d) {
    var parts = composerParts(d);
    if (!parts || !parts.toolbar) return false;
    var toolbar = parts.toolbar;
    var existing = byId(d, BTN_ID);
    if (st.enabled === false) {
      // 面板里关掉「快捷短语」时直接撤掉按钮，不留空壳。
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      st.btn = null;
      closePopup();
      return true;
    }
    if (existing && existing.parentNode && toolbar.contains(existing)) {
      st.btn = existing;
      return true;
    }
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    var wrap = d.createElement('span');
    wrap.id = BTN_ID;
    wrap.setAttribute('role', 'button');
    wrap.setAttribute('tabindex', '0');
    wrap.setAttribute('title', '快捷短语');
    wrap.setAttribute('aria-label', '快捷短语');
    styleButton(wrap);
    wrap.innerHTML = iconMarkup();
    wrap.addEventListener('mouseenter', function () {
      wrap.style.setProperty('background', 'rgba(127,127,127,0.16)');
      wrap.style.setProperty('opacity', '1');
    });
    wrap.addEventListener('mouseleave', function () {
      wrap.style.setProperty('background', 'transparent');
      wrap.style.setProperty('opacity', '0.72');
    });
    wrap.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      st.lastTouch = Date.now();
      if (st.open) closePopup(); else openPopup();
    });

    var send = findSendButton(toolbar);
    var anchor = send;
    // 上溯到工具栏的直接子级：通常是右侧图标组，把按钮插到该组最左侧，
    // 与 WorkDaddy 的排列（快捷短语 → 其它图标 → 发送）一致。
    while (anchor && anchor.parentNode && anchor.parentNode !== toolbar) anchor = anchor.parentNode;
    if (anchor && anchor.parentNode === toolbar) {
      if (anchor === send) toolbar.insertBefore(wrap, anchor);
      else anchor.insertBefore(wrap, anchor.firstChild);
    } else {
      toolbar.appendChild(wrap);
    }
    st.btn = wrap;
    return true;
  }

  function palette(d) {
    var base = st.btn || (composerParts(d) || {}).toolbar || d.body;
    var color = '#1f2328';
    try { color = getComputedStyle(base).color || color; } catch (e) {}
    var m = /rgba?\\((\\d+)[ ,]+(\\d+)[ ,]+(\\d+)/.exec(String(color));
    var lum = m ? (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) : 0;
    if (lum > 140) {
      return { bg: '#2b2d31', fg: '#f2f3f5', muted: '#a2a7ae', hover: 'rgba(255,255,255,0.10)', border: 'rgba(255,255,255,0.14)' };
    }
    return { bg: '#ffffff', fg: '#1f2328', muted: '#7b8189', hover: 'rgba(0,0,0,0.06)', border: 'rgba(0,0,0,0.10)' };
  }

  // 点面板外部关闭：菜单挂在 body 上，不点按钮时也要能收起。
  function onDocPointerDown(ev) {
    if (!st.open) return;
    var target = ev.target;
    if (st.pop && (target === st.pop || st.pop.contains(target))) return;
    if (st.btn && (target === st.btn || st.btn.contains(target))) return;
    closePopup();
  }

  function closePopup() {
    if (st.pop && st.pop.parentNode) {
      try { st.pop.parentNode.removeChild(st.pop); } catch (e) {}
    }
    st.pop = null;
    st.open = false;
    var d = st.doc;
    if (d) {
      try { d.removeEventListener('pointerdown', onDocPointerDown, true); } catch (e) {}
    }
  }

  function positionPopup() {
    if (!st.pop || !st.btn || !st.doc) return;
    var d = st.doc;
    var r = st.btn.getBoundingClientRect();
    var pr = st.pop.getBoundingClientRect();
    var vw = d.documentElement.clientWidth || 0;
    var vh = d.documentElement.clientHeight || 0;
    var left = r.right - pr.width;
    if (left < 8) left = 8;
    if (vw && left + pr.width > vw - 8) left = vw - pr.width - 8;
    var top = r.top - pr.height - 8;
    if (top < 8) top = r.bottom + 8;
    if (vh && top + pr.height > vh - 8) top = Math.max(8, vh - pr.height - 8);
    st.pop.style.setProperty('left', Math.round(left) + 'px');
    st.pop.style.setProperty('top', Math.round(top) + 'px');
  }

  function openManager() {
    closePopup();
    // 面板在 workbench 顶层文档；webview 与它跨源，只能走 postMessage。
    try {
      if (window.top && window.top !== window) window.top.postMessage({ type: 'wbs-cq-open-phrases' }, '*');
    } catch (e) {}
  }

  function phraseRow(d, text, colors) {
    var el = d.createElement('div');
    el.setAttribute('role', 'menuitem');
    el.style.setProperty('padding', '6px 8px');
    el.style.setProperty('border-radius', '6px');
    el.style.setProperty('cursor', 'pointer');
    el.style.setProperty('white-space', 'nowrap');
    el.style.setProperty('overflow', 'hidden');
    el.style.setProperty('text-overflow', 'ellipsis');
    el.style.setProperty('line-height', '18px');
    el.textContent = String(text || '');
    el.addEventListener('mouseenter', function () { el.style.setProperty('background', colors.hover); });
    el.addEventListener('mouseleave', function () { el.style.setProperty('background', 'transparent'); });
    el.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      st.lastTouch = Date.now();
      closePopup();
      sendNow(text, null);
    });
    return el;
  }

  function popupFooter(d, colors) {
    var f = d.createElement('div');
    f.style.setProperty('display', 'flex');
    f.style.setProperty('align-items', 'center');
    f.style.setProperty('justify-content', 'space-between');
    f.style.setProperty('gap', '12px');
    f.style.setProperty('margin-top', '4px');
    f.style.setProperty('padding', '6px 8px 2px');
    f.style.setProperty('border-top', '1px solid ' + colors.border);
    f.style.setProperty('color', colors.muted);
    f.style.setProperty('font-size', '11px');
    var hint = d.createElement('span');
    hint.textContent = '点击后发送';
    var edit = d.createElement('span');
    edit.textContent = '编辑 →';
    edit.style.setProperty('cursor', 'pointer');
    edit.addEventListener('mouseenter', function () { edit.style.setProperty('color', colors.fg); });
    edit.addEventListener('mouseleave', function () { edit.style.setProperty('color', colors.muted); });
    edit.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      openManager();
    });
    f.appendChild(hint);
    f.appendChild(edit);
    return f;
  }

  function openPopup() {
    var d = st.doc || resolveDoc();
    if (!d || !d.body) return false;
    if (!st.btn) { if (!ensureButton(d)) return false; }
    closePopup();
    var colors = palette(d);
    var pop = d.createElement('div');
    pop.id = POP_ID;
    pop.setAttribute('role', 'menu');
    var s = pop.style;
    s.setProperty('position', 'fixed');
    s.setProperty('z-index', '2147483000');
    s.setProperty('box-sizing', 'border-box');
    s.setProperty('min-width', '180px');
    s.setProperty('max-width', '320px');
    s.setProperty('max-height', '264px');
    s.setProperty('overflow-y', 'auto');
    s.setProperty('padding', '6px');
    s.setProperty('border-radius', '10px');
    s.setProperty('background', colors.bg);
    s.setProperty('color', colors.fg);
    s.setProperty('border', '1px solid ' + colors.border);
    s.setProperty('box-shadow', '0 10px 30px rgba(0,0,0,0.24)');
    s.setProperty('font-size', '12px');
    s.setProperty('font-family', 'inherit');
    s.setProperty('text-align', 'left');
    s.setProperty('opacity', '0');
    s.setProperty('transition', 'opacity .12s ease');

    var list = st.phrases.slice();
    if (!list.length) {
      var empty = d.createElement('div');
      empty.style.setProperty('padding', '6px 8px');
      empty.style.setProperty('color', colors.muted);
      empty.textContent = '暂无快捷短语，点「编辑」添加';
      pop.appendChild(empty);
    } else {
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        pop.appendChild(phraseRow(d, item && item.text, colors));
      }
    }
    pop.appendChild(popupFooter(d, colors));
    d.body.appendChild(pop);
    st.pop = pop;
    st.open = true;
    positionPopup();
    try { d.addEventListener('pointerdown', onDocPointerDown, true); } catch (e) {}
    setTimeout(function () { if (st.pop === pop) pop.style.setProperty('opacity', '1'); }, 0);
    return true;
  }

  // 从 composer 编辑器沿 React fiber 找 CodeBuddy 暴露的输入接口：
  //   - 首选 composer 控制器上的 setInputText(text)（直接改写草稿并刷新发送按钮状态）
  //   - 次选 Slate ref 的 replace([{type:'text'}]) + flushPendingContentChange()
  function composerApi(d) {
    var ed = composerEditor(d);
    if (!ed) return null;
    var keys = Object.keys(ed);
    var fk = null;
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].indexOf('__reactFiber') === 0) { fk = keys[i]; break; }
    }
    if (!fk) return null;
    var f = ed[fk];
    var found = { setInput: null, slate: null };
    for (var hop = 0; f && hop < 90; hop++, f = f.return) {
      var cur = f.ref && f.ref.current;
      if (!cur || typeof cur !== 'object' || cur.nodeType === 1) continue;
      if (!found.setInput && typeof cur.setInputText === 'function') found.setInput = cur;
      if (!found.slate && typeof cur.replace === 'function' && typeof cur.prepareBeforeSubmit === 'function') found.slate = cur;
      if (found.setInput) break;
    }
    if (!found.setInput && !found.slate) return null;
    return found;
  }

  function applyText(d, text) {
    var api = composerApi(d);
    if (!api) return '';
    if (api.setInput) {
      try { if (typeof api.setInput.focusInput === 'function') api.setInput.focusInput(); } catch (e) {}
      api.setInput.setInputText(text);
      return 'setInputText';
    }
    api.slate.replace([{ type: 'text', text: text }]);
    if (typeof api.slate.flushPendingContentChange === 'function') api.slate.flushPendingContentChange();
    return 'replace';
  }

  function editorIsEmpty(d) {
    var ed = composerEditor(d);
    if (!ed) return false;
    var clone = ed.cloneNode(true);
    var junk = clone.querySelectorAll('[data-slate-placeholder="true"],[data-slate-zero-width]');
    for (var i = 0; i < junk.length; i++) { if (junk[i].parentNode) junk[i].parentNode.removeChild(junk[i]); }
    var raw = String(clone.innerText || clone.textContent || '');
    return raw.replace(/[\\uFEFF\\u200B\\u00A0\\s]/g, '').length === 0;
  }

  function clickButton(button) {
    try { button.click(); return true; } catch (e) {}
    try {
      var r = button.getBoundingClientRect();
      var types = ['mousedown', 'mouseup', 'click'];
      for (var i = 0; i < types.length; i++) {
        button.dispatchEvent(new MouseEvent(types[i], {
          bubbles: true, cancelable: true, button: 0,
          clientX: r.x + r.width / 2, clientY: r.y + r.height / 2
        }));
      }
      return true;
    } catch (e) { return false; }
  }

  function sendNow(text, done) {
    var finish = typeof done === 'function' ? done : function () {};
    var d = resolveDoc();
    if (!d) { finish({ ok: false, error: '未找到 CodeBuddy 聊天输入框' }); return; }
    st.doc = d;
    var value = String(text == null ? '' : text);
    if (!value.trim()) { finish({ ok: false, error: '发送内容为空' }); return; }
    var mode = '';
    try { mode = applyText(d, value); } catch (e) { mode = ''; }
    if (!mode) { finish({ ok: false, error: '未找到 CodeBuddy 输入框接口' }); return; }
    var tries = 0;
    (function waitReady() {
      if (!st.alive) { finish({ ok: false, error: '桥接已销毁' }); return; }
      var parts = composerParts(d);
      var send = parts && parts.toolbar ? findSendButton(parts.toolbar) : null;
      var ready = !!send && !/_disabled_/.test(String(send.className || '')) && isSendHandler(send);
      if (ready) {
        clickButton(send);
        setTimeout(function () {
          finish(editorIsEmpty(d)
            ? { ok: true, mode: mode }
            : { ok: false, error: '已点击发送但输入框未清空', mode: mode });
        }, 800);
        return;
      }
      if (++tries > 32) { finish({ ok: false, error: '发送按钮不可用（可能正在回复）' }); return; }
      setTimeout(waitReady, 80);
    })();
  }

  function bindTouch(d) {
    if (st.bound || !d) return;
    st.bound = true;
    var mark = function () { st.lastTouch = Date.now(); };
    d.addEventListener('pointerdown', mark, true);
    d.addEventListener('keydown', mark, true);
  }

  function tick() {
    if (!st.alive) return;
    var d = resolveDoc();
    if (!d) { scheduleRetry(); return; }
    if (st.doc !== d) { st.doc = d; st.bound = false; closePopup(); }
    bindTouch(d);
    watch(d);
    if (!ensureButton(d)) { scheduleRetry(); return; }
    if (st.open) positionPopup();
  }

  function scheduleRetry() {
    if (st.retryTimer) return;
    st.retryTimer = setTimeout(function () { st.retryTimer = null; tick(); }, 1000);
  }

  function watch(d) {
    if (st.observer || !d || !d.body) return;
    try {
      st.observer = new MutationObserver(function () {
        if (st.debounceTimer) return;
        st.debounceTimer = setTimeout(function () { st.debounceTimer = null; tick(); }, 180);
      });
      st.observer.observe(d.body, { childList: true, subtree: true });
    } catch (e) {}
  }

  function destroy() {
    st.alive = false;
    closePopup();
    if (st.observer) { try { st.observer.disconnect(); } catch (e) {} }
    st.observer = null;
    if (st.retryTimer) clearTimeout(st.retryTimer);
    if (st.debounceTimer) clearTimeout(st.debounceTimer);
    var d = st.doc || resolveDoc();
    var b = d ? byId(d, BTN_ID) : null;
    if (b && b.parentNode) b.parentNode.removeChild(b);
  }

  window[KEY] = {
    alive: true,
    version: 1,
    setPhrases: function (list, enabled) {
      st.phrases = Array.isArray(list) ? list : [];
      if (enabled !== undefined) st.enabled = enabled !== false;
      if (st.enabled === false) {
        closePopup();
        var offDoc = st.doc || resolveDoc();
        var offBtn = offDoc ? byId(offDoc, BTN_ID) : null;
        if (offBtn && offBtn.parentNode) offBtn.parentNode.removeChild(offBtn);
        st.btn = null;
      } else {
        tick();
      }
      if (st.open) { closePopup(); openPopup(); }
      return st.phrases.length;
    },
    open: function () { return openPopup(); },
    close: closePopup,
    send: function (text, done) { sendNow(text, done); },
    sendAsync: function (text) {
      return new Promise(function (resolve) { sendNow(text, resolve); });
    },
    state: function () {
      return {
        ok: true,
        hasComposer: !!composerParts(resolveDoc() || document),
        button: !!st.btn,
        enabled: st.enabled !== false,
        phrases: st.phrases.length,
        lastTouch: st.lastTouch,
        open: st.open
      };
    },
    destroy: destroy
  };

  tick();
})();`;

const WEBVIEW_PREFIX = 'vscode-webview://';
// 巡检间隔：webview 会在切换视图/重载时重建，桥接需要重新注入。
const SYNC_INTERVAL = 4000;

function createCodeBuddyComposerBridge(options) {
  const opts = options || {};
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const getPort = typeof opts.getPort === 'function' ? opts.getPort : () => 0;
  const WebSocketCtor = opts.WebSocketCtor;
  const bridge = {
    ws: null,
    connecting: false,
    seq: 0,
    pending: new Map(),
    sessions: new Map(), // targetId -> { sessionId, injectedAt }
    phrases: [],
    enabled: true,
    timer: null,
    started: false,
    lastError: '',
    lastSyncAt: 0,
  };

  function send(method, params, sessionId) {
    if (!bridge.ws || bridge.ws.readyState !== 1) return Promise.reject(new Error('webview CDP 未连接'));
    const id = ++bridge.seq;
    return new Promise((resolve, reject) => {
      bridge.pending.set(id, { resolve, reject });
      const payload = { id, method, params: params || {} };
      if (sessionId) payload.sessionId = sessionId;
      try {
        bridge.ws.send(JSON.stringify(payload));
      } catch (error) {
        bridge.pending.delete(id);
        reject(error);
      }
    });
  }

  function dropSession(targetId) {
    if (!targetId) return;
    bridge.sessions.delete(targetId);
  }

  function onMessage(ev) {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch (_) {
      return;
    }
    if (msg.id !== undefined) {
      const pending = bridge.pending.get(msg.id);
      if (!pending) return;
      bridge.pending.delete(msg.id);
      if (msg.error) pending.reject(new Error(msg.error.message || 'CDP 调用失败'));
      else pending.resolve(msg.result);
      return;
    }
    if (msg.method === 'Target.detachedFromTarget') {
      const sid = msg.params && msg.params.sessionId;
      for (const [targetId, rec] of bridge.sessions) {
        if (rec.sessionId === sid) bridge.sessions.delete(targetId);
      }
    } else if (msg.method === 'Target.targetDestroyed') {
      dropSession(msg.params && msg.params.targetId);
    }
  }

  async function connect() {
    if (!WebSocketCtor) throw new Error('当前运行时没有 WebSocket');
    if (bridge.ws && bridge.ws.readyState === 1) return true;
    if (bridge.connecting) return false;
    const port = Number(getPort());
    if (!port) throw new Error('CDP 端口未知');
    bridge.connecting = true;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
      const info = await res.json();
      const url = info && info.webSocketDebuggerUrl;
      if (!url) throw new Error('CDP 未提供浏览器级 WebSocket 地址');
      await new Promise((resolve, reject) => {
        let settled = false;
        const ws = new WebSocketCtor(url);
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try { ws.close(); } catch (_) {}
          reject(new Error('连接 CDP 超时'));
        }, 2500);
        if (timer.unref) timer.unref();
        ws.onmessage = onMessage;
        ws.onopen = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          bridge.ws = ws;
          resolve();
        };
        ws.onerror = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(new Error('连接 CDP 失败'));
        };
        ws.onclose = () => {
          if (bridge.ws === ws) {
            bridge.ws = null;
            bridge.sessions.clear();
          }
        };
      });
      log(`[codebuddy-composer] 已连接 webview CDP (port=${port})`);
      return true;
    } catch (error) {
      bridge.lastError = error.message;
      throw error;
    } finally {
      bridge.connecting = false;
    }
  }

  async function evaluate(sessionId, expression, awaitPromise) {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: awaitPromise === true,
    }, sessionId);
    if (result && result.exceptionDetails) {
      const ex = result.exceptionDetails.exception;
      throw new Error((ex && (ex.description || ex.value)) || result.exceptionDetails.text || '页面执行异常');
    }
    return result && result.result ? result.result.value : undefined;
  }

  async function pushTo(rec) {
    if (!rec || !rec.sessionId) return;
    const payload = JSON.stringify(bridge.phrases || []);
    try {
      await evaluate(rec.sessionId, `(function(){var b=window.__wbsCq;return b?b.setPhrases(${payload},${bridge.enabled !== false}):-1;})()`);
    } catch (_) {
      /* 会话可能刚被销毁，下一轮巡检会重新附着 */
    }
  }

  async function ensureInjected(rec) {
    let alive = false;
    try {
      alive = (await evaluate(rec.sessionId, '!!(window.__wbsCq && window.__wbsCq.alive)')) === true;
    } catch (_) {
      return false;
    }
    if (!alive) {
      try {
        await send('Runtime.evaluate', { expression: BRIDGE_SOURCE, returnByValue: false }, rec.sessionId);
        rec.injectedAt = Date.now();
      } catch (error) {
        bridge.lastError = error.message;
        return false;
      }
    }
    await pushTo(rec);
    return true;
  }

  async function sync() {
    if (!bridge.ws) return;
    const result = await send('Target.getTargets');
    const infos = (result && result.targetInfos) || [];
    const wanted = infos.filter((t) => t.type === 'iframe' && String(t.url || '').indexOf(WEBVIEW_PREFIX) === 0);
    const alive = new Set(wanted.map((t) => t.targetId));
    for (const targetId of [...bridge.sessions.keys()]) {
      if (!alive.has(targetId)) bridge.sessions.delete(targetId);
    }
    for (const target of wanted) {
      let rec = bridge.sessions.get(target.targetId);
      if (!rec) {
        try {
          const attached = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
          const sessionId = attached && attached.sessionId;
          if (!sessionId) continue;
          rec = { sessionId, injectedAt: 0 };
          bridge.sessions.set(target.targetId, rec);
        } catch (error) {
          bridge.lastError = error.message;
          continue;
        }
      }
      await ensureInjected(rec);
    }
    bridge.lastSyncAt = Date.now();
  }

  async function tick() {
    try {
      await connect();
      await sync();
    } catch (error) {
      bridge.lastError = error.message;
      if (/未连接|连接/.test(error.message)) {
        try { if (bridge.ws) bridge.ws.close(); } catch (_) {}
        bridge.ws = null;
      }
    }
  }

  function start() {
    if (bridge.started) return;
    bridge.started = true;
    const loop = () => {
      if (!bridge.started) return;
      tick().catch(() => {}).then(() => {
        if (!bridge.started) return;
        bridge.timer = setTimeout(loop, SYNC_INTERVAL);
        if (bridge.timer.unref) bridge.timer.unref();
      });
    };
    bridge.timer = setTimeout(loop, 1500);
    if (bridge.timer.unref) bridge.timer.unref();
  }

  function stop() {
    bridge.started = false;
    if (bridge.timer) clearTimeout(bridge.timer);
    bridge.timer = null;
    bridge.sessions.clear();
    if (bridge.ws) {
      try { bridge.ws.close(); } catch (_) {}
    }
    bridge.ws = null;
  }

  function available() {
    return bridge.sessions.size > 0;
  }

  function setPhrases(list, enabled) {
    bridge.phrases = Array.isArray(list)
      ? list.map((item) => ({ id: String(item && item.id || ''), text: String(item && item.text || '') }))
        .filter((item) => item.text)
      : [];
    if (enabled !== undefined) bridge.enabled = enabled !== false;
    for (const rec of bridge.sessions.values()) pushTo(rec).catch(() => {});
  }

  // 选择「用户当前正在用」的那个窗口：优先最近有交互的会话。
  async function pickSession() {
    let best = null;
    for (const rec of bridge.sessions.values()) {
      let state = null;
      try {
        state = await evaluate(rec.sessionId, '(function(){var b=window.__wbsCq;return b?b.state():null;})()');
      } catch (_) {
        continue;
      }
      if (!state || !state.hasComposer || state.enabled === false) continue;
      const score = Number(state.lastTouch || 0) + (state.button ? 1 : 0);
      if (!best || score > best.score) best = { rec, score };
    }
    return best && best.rec;
  }

  async function sendPhrase(text) {
    const message = String(text || '').trim();
    if (!message) throw new Error('发送内容为空');
    if (bridge.enabled === false) return false;
    if (!bridge.sessions.size) return false;
    const rec = await pickSession();
    if (!rec) return false;
    const value = await evaluate(rec.sessionId, `(function(){var b=window.__wbsCq;return b?b.sendAsync(${JSON.stringify(message)}):null;})()`, true);
    if (value && value.ok) {
      log('[codebuddy-composer] 已通过 webview 桥接发送快捷短语');
      return true;
    }
    if (value && value.error) log('[codebuddy-composer] 桥接发送失败: ' + value.error);
    return false;
  }

  function status() {
    return {
      started: bridge.started,
      connected: !!(bridge.ws && bridge.ws.readyState === 1),
      sessions: bridge.sessions.size,
      phrases: (bridge.phrases || []).length,
      enabled: bridge.enabled !== false,
      lastSyncAt: bridge.lastSyncAt,
      lastError: bridge.lastError,
    };
  }

  return { start, stop, setPhrases, sendPhrase, available, status, BRIDGE_SOURCE };
}

module.exports = { createCodeBuddyComposerBridge, BRIDGE_SOURCE };
