// 工具箱渲染核心。
//
// 每个工具脚本调用 Toolbox.registerTool({ id, group, title, subtitle, mount }).
// mount(root, ctx) 负责把界面写进 #content 并可返回清理函数。切换到其他页面或
// 刷新当前页时，核心会调用注册的清理函数，避免轮询和 IPC 监听泄漏。
(function () {
  const registry = new Map();
  const groupItems = new Map();
  const PINNED_GROUP = '常用';
  const PINNED_TOOLS = new Set(['remote', 'totp']);
  let activeId = null;
  let cleanups = [];
  let chromeScheduled = false;

  // 工具箱脚本在 app.js 首次渲染之后加载，注册完需要重新渲染侧栏。
  function scheduleChrome() {
    if (chromeScheduled) return;
    chromeScheduled = true;
    setTimeout(() => {
      chromeScheduled = false;
      if (typeof window.renderChrome === 'function') window.renderChrome();
    }, 0);
  }

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));

  function cleanup() {
    for (const handler of cleanups.splice(0)) {
      try { handler(); } catch { /* 清理失败不影响页面切换 */ }
    }
    activeId = null;
  }

  function notify(message = '', error = false) {
    if (typeof window.setNotice === 'function') window.setNotice(message, error);
  }

  function serviceFromCore(createService) {
    return createService({
      call: (action, payload = {}) => window.sera.toolbox(action, payload),
      onEvent: (handler) => {
        if (!window.sera?.onToolboxEvent) return () => {};
        return window.sera.onToolboxEvent((name, data) => handler(name, data));
      },
      notify,
      copyText: async (text, success = '已复制') => {
        if (!text) { notify('没有可复制的内容', true); return false; }
        try { await window.sera.clipboardWrite(text); notify(success); return true; }
        catch (error) { notify(error.message || String(error), true); return false; }
      }
    });
  }

  function mount(id) {
    cleanup();
    const def = registry.get(id);
    if (!def) return;
    const root = document.getElementById('content');
    const pageActions = document.getElementById('page-actions');
    if (!root) return;
    if (pageActions) pageActions.innerHTML = '';
    activeId = id;
    cleanups = [];
    const ctx = {
      root,
      esc: escapeHtml,
      call: (action, payload = {}) => window.sera.toolbox(action, payload),
      onEvent: (handler) => {
        if (!window.sera?.onToolboxEvent) return () => {};
        const off = window.sera.onToolboxEvent((name, data) => handler(name, data));
        cleanups.push(off);
        return off;
      },
      onCleanup: (handler) => { if (typeof handler === 'function') cleanups.push(handler); },
      listen: (target, type, handler, options) => {
        if (!target) return;
        target.addEventListener(type, handler, options);
        cleanups.push(() => target.removeEventListener(type, handler, options));
      },
      interval: (handler, ms) => {
        const timer = setInterval(handler, ms);
        cleanups.push(() => clearInterval(timer));
        return timer;
      },
      timeout: (handler, ms) => {
        const timer = setTimeout(handler, ms);
        cleanups.push(() => clearTimeout(timer));
        return timer;
      },
      setActions: (html) => { if (pageActions) pageActions.innerHTML = html; },
      notify,
      copyText: async (text, success = '已复制') => {
        if (!text) { notify('没有可复制的内容', true); return false; }
        try { await window.sera.clipboardWrite(text); notify(success); return true; }
        catch (error) { notify(error.message || String(error), true); return false; }
      },
      // 生成一个限定在工具自己的 root 内的元素查询函数。
      q: (selector) => root.querySelector(selector),
      qa: (selector) => Array.from(root.querySelectorAll(selector))
    };
    try {
      const result = def.mount(root, ctx);
      if (typeof result === 'function') cleanups.push(result);
      if (result && typeof result.then === 'function') {
        result.catch((error) => {
          if (!root.isConnected) return;
          root.innerHTML = `<div class="empty">加载失败：${escapeHtml(error?.message || error)}</div>`;
        });
      }
    } catch (error) {
      root.innerHTML = `<div class="empty">加载失败：${escapeHtml(error?.message || error)}</div>`;
    }
  }

  function registerTool(def) {
    if (!def || typeof def !== 'object') throw new Error('工具定义无效');
    if (!def.id || !def.group || !def.title || typeof def.mount !== 'function') {
      throw new Error('工具定义缺少 id、group、title 或 mount');
    }
    const groupName = PINNED_TOOLS.has(def.id) ? PINNED_GROUP : def.group;
    registry.set(def.id, def);
    if (typeof titles !== 'undefined') titles[def.id] = [groupName, def.title];
    if (typeof subtitles !== 'undefined') subtitles[def.id] = def.subtitle || '';
    if (typeof standaloneSections !== 'undefined') standaloneSections.add(def.id);
    if (typeof loaders !== 'undefined') loaders[def.id] = async () => {};
    if (typeof renders !== 'undefined') renders[def.id] = () => mount(def.id);
    if (typeof groups !== 'undefined') {
      if (!groupItems.has(groupName)) {
        const items = [];
        groupItems.set(groupName, items);
        if (groupName === PINNED_GROUP) {
          groups.unshift([groupName, items]);
        } else {
          groups.push([groupName, items]);
        }
      }
      groupItems.get(groupName).push([def.id, def.title]);
    }
    scheduleChrome();
  }

  // 页面切换时清理上一个工具；同一工具刷新会在 mount() 开头清理。
  window.addEventListener('sera:section', (event) => {
    if (event.detail?.section !== activeId) cleanup();
  });

  window.Toolbox = Object.freeze({
    registerTool,
    createService: serviceFromCore,
    cleanup,
    get activeId() { return activeId; },
    get tools() { return registry; }
  });
})();
