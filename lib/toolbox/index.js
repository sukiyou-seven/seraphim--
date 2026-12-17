// 工具箱主进程注册中心。
//
// 每个工具模块导出一个工厂函数 `(ctx) => actions`，actions 是
// `{ 'tool.action': async (payload) => result }` 形式的映射。渲染层统一通过
// `toolbox:call` 调用，事件通过 `toolbox:event` 推回页面。
const fs = require('node:fs');
const path = require('node:path');

const MODULES = [
  'clipboard',
  'totp',
  'crypto',
  'codec',
  'qrcode',
  'net',
  'devkit',
  'generator',
  'units',
  'calendar',
  'image',
  'picker',
  'screenshot',
  'balance',
  'sshkey',
  'git',
  'remote',
  'v2ray',
  'autoclick'
];

function createJsonStorage(file) {
  const read = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch { return null; }
  };
  const write = (value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, file);
  };
  return { read, write, file };
}

function createToolbox({ app, dataDir, safeStorage, sendEvent, clipboard, dialog, shell }) {
  const disposers = [];
  const ctx = {
    app,
    dataDir,
    platform: process.platform,
    home: app.getPath('home'),
    userData: app.getPath('userData'),
    safeStorage,
    clipboard,
    dialog,
    shell,
    storage: (name) => createJsonStorage(path.join(dataDir, `${name}.json`)),
    sendEvent: (name, data) => sendEvent(name, data),
    onDispose: (handler) => { if (typeof handler === 'function') disposers.push(handler); },
    async close() {
      for (const handler of disposers.splice(0)) {
        try { await handler(); } catch { /* 退出时忽略清理失败 */ }
      }
    }
  };
  const actions = Object.create(null);
  for (const name of MODULES) {
    let mod;
    try { mod = require(`./${name}`); }
    catch (error) { throw new Error(`工具箱模块 ${name} 加载失败：${error.message}`); }
    const registered = mod(ctx) || {};
    for (const [key, handler] of Object.entries(registered)) {
      if (typeof handler !== 'function') continue;
      actions[key] = handler;
    }
  }
  async function call(action, payload) {
    if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(actions, action)) {
      throw new Error(`未知的工具箱功能：${String(action)}`);
    }
    return actions[action](payload || {});
  }
  return { call, actions, ctx, close: () => ctx.close() };
}

module.exports = { createToolbox, createJsonStorage };
