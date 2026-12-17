'use strict';

const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const DEFAULT_CONFIG = Object.freeze({
  target: 'mouse',
  button: 'left',
  clickStyle: 'single',
  pressMs: 30,
  positionMode: 'cursor',
  fixedX: 0,
  fixedY: 0,
  movePointer: true,
  keyCode: 0,
  keyLabel: 'A',
  keyModifiers: [],
  holdKey: false,
  intervalMs: 100,
  randomize: false,
  randomMinMs: 80,
  randomMaxMs: 120,
  repeatMode: 'infinite',
  count: 100,
  startHotkey: 'F6',
  startHotkeyEnabled: true,
  pickHotkey: 'F7',
  pickHotkeyEnabled: true,
  soundFeedback: true
});

const BUTTONS = ['left', 'right', 'middle'];
const MODIFIERS = ['control', 'option', 'shift', 'command'];
const MAX_COUNT = 10000000;
const MAX_INTERVAL = 3600000;
const MIN_INTERVAL = 10;
const MAX_PRESS = 2000;
const HOTKEY_FIELDS = ['startHotkey', 'startHotkeyEnabled', 'pickHotkey', 'pickHotkeyEnabled'];
const ACCESSIBILITY_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';

function averageIntervalMs(config) {
  return config.randomize ? (config.randomMinMs + config.randomMaxMs) / 2 : config.intervalMs;
}

function estimatedDurationMs(config) {
  if (config.repeatMode !== 'count') return null;
  return Math.max(1, config.count) * averageIntervalMs(config);
}

function formatDuration(ms) {
  if (ms == null || !Number.isFinite(Number(ms))) return '';
  const value = Math.max(0, Number(ms));
  if (value < 1000) return `${Math.round(value)} 毫秒`;
  if (value < 60000) return `${(value / 1000).toFixed(1)} 秒`;
  const totalSeconds = Math.max(0, Math.round(value / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  return `${minutes} 分 ${seconds} 秒`;
}

function appBundleFromExecutable(executable) {
  let current = executable ? String(executable) : '';
  for (let depth = 0; current && depth < 8; depth += 1) {
    if (/\.app$/i.test(current)) return current;
    const parent = path.dirname(current);
    if (!parent || parent === current) break;
    current = parent;
  }
  return null;
}

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}
function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}
function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}
function normalizeModifier(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'cmd' || text === 'meta' || text === 'command' || text === '⌘') return 'command';
  if (text === 'ctrl' || text === 'control' || text === '⌃') return 'control';
  if (text === 'alt' || text === 'option' || text === '⌥') return 'option';
  if (text === 'shift' || text === '⇧') return 'shift';
  return null;
}
function normalizeConfig(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const base = DEFAULT_CONFIG;
  const modifiersInput = Array.isArray(source.keyModifiers)
    ? source.keyModifiers
    : (Array.isArray(source.modifiers) ? source.modifiers : []);
  const modifierSet = new Set();
  for (const item of modifiersInput) {
    const normalized = normalizeModifier(item);
    if (normalized) modifierSet.add(normalized);
  }
  const keyModifiers = MODIFIERS.filter((item) => modifierSet.has(item));
  const intervalInput = source.intervalMs != null
    ? source.intervalMs
    : (source.interval != null ? Number(source.interval) * 1000 : base.intervalMs);
  const intervalMs = Math.round(clampNumber(intervalInput, MIN_INTERVAL, MAX_INTERVAL, base.intervalMs));
  let randomMinMs = Math.round(clampNumber(source.randomMinMs, MIN_INTERVAL, MAX_INTERVAL, base.randomMinMs));
  let randomMaxMs = Math.round(clampNumber(source.randomMaxMs, MIN_INTERVAL, MAX_INTERVAL, base.randomMaxMs));
  if (randomMinMs > randomMaxMs) { const swap = randomMinMs; randomMinMs = randomMaxMs; randomMaxMs = swap; }
  const startHotkey = String(source.startHotkey != null ? source.startHotkey : (typeof source.hotKey === 'string' ? source.hotKey : base.startHotkey)).trim().slice(0, 64) || base.startHotkey;
  const pickHotkey = String(source.pickHotkey != null ? source.pickHotkey : base.pickHotkey).trim().slice(0, 64) || base.pickHotkey;
  return {
    target: source.target === 'keyboard' ? 'keyboard' : 'mouse',
    button: BUTTONS.includes(source.button) ? source.button : base.button,
    clickStyle: source.clickStyle === 'double' ? 'double' : 'single',
    pressMs: Math.round(clampNumber(source.pressMs, 0, MAX_PRESS, base.pressMs)),
    positionMode: source.positionMode === 'fixed' ? 'fixed' : 'cursor',
    fixedX: Math.round(clampNumber(source.fixedX, -1e7, 1e7, base.fixedX)),
    fixedY: Math.round(clampNumber(source.fixedY, -1e7, 1e7, base.fixedY)),
    movePointer: bool(source.movePointer, base.movePointer),
    keyCode: clampInt(source.keyCode, 0, 255, base.keyCode),
    keyLabel: String(source.keyLabel != null ? source.keyLabel : (source.keyDisplay != null ? source.keyDisplay : base.keyLabel)).slice(0, 32) || base.keyLabel,
    keyModifiers,
    holdKey: bool(source.holdKey, base.holdKey),
    intervalMs,
    randomize: bool(source.randomize, base.randomize),
    randomMinMs,
    randomMaxMs,
    repeatMode: source.repeatMode === 'infinite' ? 'infinite' : (source.repeatMode === 'count' ? 'count' : base.repeatMode),
    count: clampInt(source.count, 1, MAX_COUNT, base.count),
    startHotkey,
    startHotkeyEnabled: bool(source.startHotkeyEnabled, base.startHotkeyEnabled),
    pickHotkey,
    pickHotkeyEnabled: bool(source.pickHotkeyEnabled, base.pickHotkeyEnabled),
    soundFeedback: bool(source.soundFeedback, base.soundFeedback)
  };
}
function cloneConfig(config) {
  return { ...config, keyModifiers: [...config.keyModifiers] };
}
function isLegacyPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  if ('config' in payload) return false;
  if (payload.legacy === true) return true;
  if (payload.target !== undefined || payload.positionMode !== undefined || payload.repeatMode !== undefined || payload.intervalMs !== undefined) return false;
  return 'x' in payload || 'y' in payload || 'interval' in payload || 'button' in payload || 'count' in payload;
}
function legacyConfig(payload, current) {
  const count = Math.max(1, Math.min(100000, Number(payload.count) || 1));
  return normalizeConfig({
    ...(current || {}),
    target: 'mouse',
    positionMode: 'fixed',
    fixedX: Math.round(Number(payload.x) || 0),
    fixedY: Math.round(Number(payload.y) || 0),
    button: BUTTONS.includes(payload.button) ? payload.button : 'left',
    clickStyle: 'single',
    pressMs: 20,
    movePointer: true,
    intervalMs: Math.max(20, Math.min(MAX_INTERVAL, Math.round((Number(payload.interval) || 0.1) * 1000))),
    randomize: false,
    repeatMode: count > 0 ? 'count' : 'infinite',
    count
  });
}
function helperPayload(config) {
  return {
    target: config.target,
    button: config.button,
    clickStyle: config.clickStyle,
    pressMs: config.pressMs,
    positionMode: config.positionMode,
    fixedX: config.fixedX,
    fixedY: config.fixedY,
    movePointer: config.movePointer,
    keyCode: config.keyCode,
    keyModifiers: config.keyModifiers,
    holdKey: config.holdKey,
    intervalMs: config.intervalMs,
    randomize: config.randomize,
    randomMinMs: config.randomMinMs,
    randomMaxMs: config.randomMaxMs,
    repeatMode: config.repeatMode,
    count: config.count,
    soundFeedback: config.soundFeedback
  };
}
function helperSource(ctx) {
  const candidates = [];
  const roots = [];
  if (ctx.app && ctx.app.isPackaged && process.resourcesPath) {
    roots.push(path.join(process.resourcesPath, 'Resources'), path.join(process.resourcesPath, 'resources'), process.resourcesPath);
  }
  roots.push(path.join(__dirname, '..', '..', 'Resources'), path.join(__dirname, '..', '..', 'resources'));
  roots.push(path.join(process.cwd(), 'Resources'), path.join(process.cwd(), 'resources'));
  for (const root of roots) {
    const candidate = path.join(root, 'autoclick.swift');
    if (!candidates.includes(candidate)) candidates.push(candidate);
  }
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0];
}

function register(ctx) {
  const platform = ctx.platform || process.platform;
  const store = ctx.storage('autoclick');
  let saved = null;
  try { saved = store.read(); } catch { saved = null; }
  let config = normalizeConfig(saved && typeof saved === 'object' ? saved : {});
  let running = false;
  let starting = false;
  let helper = null;
  let compilePromise = null;
  let diagnosticsCache = null;
  let diagnosticsPromise = null;
  let postEventsCache = null;
  const registeredHotkeys = new Map();
  const emit = (name, data) => {
    if (typeof ctx.sendEvent === 'function') ctx.sendEvent('autoclick.event', { name, data });
  };
  const helperBinary = () => path.join(ctx.dataDir, 'cores', 'autoclick-helper');
  const writeConfig = () => { try { store.write(config); } catch { /* 配置写入失败不影响运行 */ } };
  function getElectron() {
    try {
      // eslint-disable-next-line global-require
      const electron = require('electron');
      return electron && typeof electron === 'object' ? electron : null;
    } catch { return null; }
  }
  function runCapture(command, args, timeout = 10000) {
    return new Promise((resolve) => {
      execFile(command, args, { timeout, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
        resolve({ error, stdout: String(stdout || ''), stderr: String(stderr || '') });
      });
    });
  }
  function collectDiagnostics() {
    if (diagnosticsCache) return Promise.resolve(diagnosticsCache);
    if (diagnosticsPromise) return diagnosticsPromise;
    diagnosticsPromise = (async () => {
      const result = { appPath: null, bundlePath: null, signatureHash: null };
      try {
        if (ctx.app && typeof ctx.app.getPath === 'function') result.appPath = ctx.app.getPath('exe');
      } catch { /* 忽略 */ }
      if (!result.appPath) {
        try { result.appPath = process.execPath; } catch { result.appPath = null; }
      }
      result.bundlePath = appBundleFromExecutable(result.appPath);
      if (platform === 'darwin' && result.bundlePath) {
        try {
          const info = await runCapture('/usr/bin/codesign', ['-dvvv', result.bundlePath], 8000);
          const text = `${info.stdout}\n${info.stderr}`;
          const match = /^CDHash=([0-9a-fA-F]+)/m.exec(text);
          if (match) result.signatureHash = match[1];
        } catch { /* 忽略签名读取失败 */ }
      }
      diagnosticsCache = result;
      return result;
    })().finally(() => { diagnosticsPromise = null; });
    return diagnosticsPromise;
  }
  function playSound(name) {
    if (!ctx.app || typeof ctx.app.getPath !== 'function') return Promise.resolve();
    if (platform !== 'darwin') return Promise.resolve();
    return ensureHelper()
      .then((binary) => run(binary, ['sound', name], 5000))
      .catch(() => {});
  }
  function run(command, args, timeout = 30000) {
    return new Promise((resolve, reject) => {
      execFile(command, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) reject(new Error(String(stderr || error.message).trim() || error.message));
        else resolve(String(stdout || '').trim());
      });
    });
  }
  async function ensureHelper() {
    if (platform !== 'darwin') throw new Error(`自动点击器目前仅支持 macOS（当前平台：${platform}）`);
    const binary = helperBinary();
    const source = helperSource(ctx);
    if (!fs.existsSync(source)) throw new Error('缺少点击助手源码：Resources/autoclick.swift');
    let needsBuild = !fs.existsSync(binary);
    if (!needsBuild) {
      try { needsBuild = fs.statSync(source).mtimeMs > fs.statSync(binary).mtimeMs; } catch { needsBuild = true; }
    }
    if (needsBuild) {
      if (!compilePromise) {
        compilePromise = (async () => {
          fs.mkdirSync(path.dirname(binary), { recursive: true });
          try {
            await run('swiftc', ['-O', source, '-o', binary], 180000);
          } catch (error) {
            throw new Error(`编译点击助手失败：${error.message}`);
          }
        })().finally(() => { compilePromise = null; });
      }
      await compilePromise;
    }
    return binary;
  }
  function unregisterHotkeys() {
    const electron = getElectron();
    const globalShortcut = electron && electron.globalShortcut;
    if (globalShortcut && registeredHotkeys.size) {
      for (const accelerator of registeredHotkeys.values()) {
        try { globalShortcut.unregister(accelerator); } catch { /* 忽略 */ }
      }
    }
    registeredHotkeys.clear();
  }
  function handleHotkey(kind) {
    if (kind === 'pick') {
      if (running || starting) {
        if (config.soundFeedback) playSound('Basso');
        emit('error', { message: '自动点击运行中，暂不能拾取位置' });
        return;
      }
      pickPosition().then((result) => {
        if (config.soundFeedback) playSound('Morse');
        emit('pick', { x: result.x, y: result.y, config: cloneConfig(result.config) });
      }).catch((error) => {
        if (config.soundFeedback) playSound('Basso');
        emit('error', { message: error.message });
      });
      return;
    }
    if (running) { stopRunning(); return; }
    startWithConfig(config).catch((error) => emit('error', { message: error.message }));
  }
  function registerHotkeys() {
    unregisterHotkeys();
    const result = {
      platform,
      start: { accelerator: config.startHotkey, enabled: config.startHotkeyEnabled, registered: false, error: null },
      pick: { accelerator: config.pickHotkey, enabled: config.pickHotkeyEnabled, registered: false, error: null },
      errors: []
    };
    const markError = (entry, message) => {
      entry.error = message;
      if (!result.errors.includes(message)) result.errors.push(message);
    };
    if (platform !== 'darwin') {
      const message = `全局快捷键仅在 macOS 上启用（当前平台：${platform}）`;
      if (result.start.enabled) markError(result.start, message);
      if (result.pick.enabled) markError(result.pick, message);
      return result;
    }
    const electron = getElectron();
    const globalShortcut = electron && electron.globalShortcut;
    if (!globalShortcut) {
      const message = '当前环境不支持全局快捷键（需要在桌面应用内运行）';
      if (result.start.enabled) markError(result.start, message);
      if (result.pick.enabled) markError(result.pick, message);
      return result;
    }
    const used = new Map();
    const entries = [
      ['start', result.start],
      ['pick', result.pick]
    ];
    for (const [id, entry] of entries) {
      if (!entry.enabled) continue;
      const accelerator = entry.accelerator;
      if (!accelerator) { markError(entry, '未设置全局快捷键'); continue; }
      const key = accelerator.toLowerCase();
      if (used.has(key)) {
        markError(entry, `开始/停止与拾取位置快捷键冲突（${accelerator}），请换一个`);
        continue;
      }
      let ok = false;
      try {
        ok = globalShortcut.register(accelerator, () => handleHotkey(id));
      } catch (error) {
        markError(entry, `快捷键 ${accelerator} 注册失败：${error.message}`);
        continue;
      }
      if (ok === false) {
        markError(entry, `快捷键 ${accelerator} 注册失败——可能被别的 App 占用了，换一个试试`);
        continue;
      }
      used.set(key, id);
      registeredHotkeys.set(id, accelerator);
      entry.registered = true;
    }
    return result;
  }
  function finish(snapshot, event) {
    if (snapshot.finalized) return;
    snapshot.finalized = true;
    if (helper === snapshot) helper = null;
    if (running) running = false;
    const elapsedMs = snapshot.startedAt ? Math.max(0, Date.now() - snapshot.startedAt) : 0;
    const payload = event && event.data && typeof event.data === 'object'
      ? { ...event.data, elapsedMs, startedAt: snapshot.startedAt || null, estimatedDurationMs: snapshot.estimatedDurationMs }
      : event && event.data;
    if (event) emit(event.name, payload);
    emit('state', {
      running,
      config: cloneConfig(config),
      startedAt: null,
      elapsedMs,
      count: snapshot.count || 0,
      estimatedDurationMs: snapshot.estimatedDurationMs != null ? snapshot.estimatedDurationMs : null
    });
  }
  function handleLine(snapshot, line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (message.type === 'progress') {
      snapshot.count = Number(message.count) || snapshot.count;
      if (message.x != null) snapshot.x = Math.round(Number(message.x));
      if (message.y != null) snapshot.y = Math.round(Number(message.y));
      emit('progress', {
        count: snapshot.count,
        x: snapshot.x,
        y: snapshot.y,
        elapsedMs: snapshot.startedAt ? Math.max(0, Date.now() - snapshot.startedAt) : 0,
        startedAt: snapshot.startedAt || null,
        estimatedDurationMs: snapshot.estimatedDurationMs
      });
    } else if (message.type === 'done') {
      if (message.count != null) snapshot.count = Number(message.count) || snapshot.count;
      if (message.x != null) snapshot.x = Math.round(Number(message.x));
      if (message.y != null) snapshot.y = Math.round(Number(message.y));
      finish(snapshot, {
        name: 'done',
        data: { code: 0, x: snapshot.x, y: snapshot.y, count: snapshot.count, log: snapshot.log.slice(0, 500), reason: message.reason || 'completed' }
      });
    } else if (message.type === 'error') {
      finish(snapshot, { name: 'error', data: { message: String(message.message || '点击助手出错'), code: message.code } });
    }
  }
  async function startWithConfig(nextConfig) {
    if (running || starting) throw new Error('自动点击正在执行');
    starting = true;
    try {
      const binary = await ensureHelper();
      if (running || helper) throw new Error('自动点击正在执行');
      const snapshot = {
        child: null, config: nextConfig, finalized: false, stopped: false,
        log: '', buffer: '', count: 0,
        x: nextConfig.positionMode === 'fixed' ? nextConfig.fixedX : 0,
        y: nextConfig.positionMode === 'fixed' ? nextConfig.fixedY : 0,
        startedAt: Date.now(),
        estimatedDurationMs: estimatedDurationMs(nextConfig)
      };
      const child = spawn(binary, ['run'], { stdio: ['pipe', 'pipe', 'pipe'] });
      snapshot.child = child;
      helper = snapshot;
      running = true;
      emit('state', {
        running: true,
        config: cloneConfig(nextConfig),
        startedAt: snapshot.startedAt,
        elapsedMs: 0,
        count: 0,
        estimatedDurationMs: snapshot.estimatedDurationMs
      });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        snapshot.buffer += chunk;
        let index = snapshot.buffer.indexOf('\n');
        while (index >= 0) {
          const line = snapshot.buffer.slice(0, index).trim();
          snapshot.buffer = snapshot.buffer.slice(index + 1);
          if (line) handleLine(snapshot, line);
          index = snapshot.buffer.indexOf('\n');
        }
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => { snapshot.log = (snapshot.log + chunk).slice(-2000); });
      child.on('error', (error) => {
        finish(snapshot, { name: 'error', data: { message: `点击助手启动失败：${error.message}` } });
      });
      child.on('close', (code, signal) => {
        if (snapshot.finalized) return;
        if (snapshot.stopped) {
          finish(snapshot, { name: 'done', data: { code: 0, x: snapshot.x, y: snapshot.y, count: snapshot.count, log: snapshot.log.slice(0, 500), stopped: true } });
        } else if (code === 0) {
          finish(snapshot, { name: 'done', data: { code: 0, x: snapshot.x, y: snapshot.y, count: snapshot.count, log: snapshot.log.slice(0, 500) } });
        } else {
          const detail = snapshot.log.trim() ? `：${snapshot.log.trim().slice(0, 300)}` : '';
          finish(snapshot, { name: 'error', data: { message: `点击助手异常退出（代码 ${code != null ? code : signal}）${detail}` } });
        }
      });
      try {
        child.stdin.end(JSON.stringify(helperPayload(nextConfig)));
      } catch { /* 忽略写入失败，退出事件会处理 */ }
      return snapshot;
    } finally {
      starting = false;
    }
  }
  function stopRunning() {
    const snapshot = helper;
    if (!snapshot) { running = false; return; }
    snapshot.stopped = true;
    try { snapshot.child.kill('SIGTERM'); } catch { /* 忽略 */ }
    const timer = setTimeout(() => {
      if (!snapshot.finalized) { try { snapshot.child.kill('SIGKILL'); } catch { /* 忽略 */ } }
    }, 2500);
    if (timer.unref) timer.unref();
  }
  async function pickPosition() {
    if (running || starting) throw new Error('自动点击运行中，暂不能拾取位置');
    const binary = await ensureHelper();
    const output = await run(binary, ['position']);
    const [x, y] = output.split(/\s+/).map((part) => Math.round(Number(part)));
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`无法读取鼠标位置：${output}`);
    config = normalizeConfig({ ...config, positionMode: 'fixed', fixedX: x, fixedY: y });
    writeConfig();
    return { x, y, config: cloneConfig(config) };
  }
  async function permissionStatus(command) {
    const diagnostics = await collectDiagnostics();
    if (platform !== 'darwin') {
      return {
        platform, supported: false, accessibility: false, postEvents: false,
        message: `自动点击器目前仅支持 macOS（当前平台：${platform}）`, ...diagnostics
      };
    }
    const electron = getElectron();
    const systemPreferences = electron && electron.systemPreferences;
    if (systemPreferences && typeof systemPreferences.isTrustedAccessibilityClient === 'function') {
      let accessibility = false;
      try { accessibility = !!systemPreferences.isTrustedAccessibilityClient(command === 'request-permission'); } catch { /* 忽略 */ }
      let postEvents = accessibility;
      if (ctx.app && typeof ctx.app.getPath === 'function') {
        const now = Date.now();
        if (postEventsCache && now - postEventsCache.at < 1500) {
          postEvents = postEventsCache.value;
        } else {
          try {
            const binary = await ensureHelper();
            const output = await run(binary, ['permission'], 10000);
            const parsed = JSON.parse(output);
            postEvents = !!parsed.postEvents;
            postEventsCache = { at: now, value: postEvents };
          } catch { postEvents = accessibility; }
        }
      }
      return {
        platform, supported: true, accessibility, postEvents,
        prompted: command === 'request-permission', ...diagnostics
      };
    }
    const binary = await ensureHelper();
    const output = await run(binary, [command || 'permission']);
    let parsed;
    try { parsed = JSON.parse(output); } catch { throw new Error(`无法解析权限状态：${output || '空输出'}`); }
    return {
      platform, supported: true, accessibility: !!parsed.accessibility,
      postEvents: !!parsed.postEvents, prompted: command === 'request-permission', ...diagnostics
    };
  }
  function startResponse(nextConfig, snapshot) {
    return {
      started: true,
      x: snapshot ? snapshot.x : nextConfig.fixedX,
      y: snapshot ? snapshot.y : nextConfig.fixedY,
      count: nextConfig.repeatMode === 'count' ? nextConfig.count : 0,
      interval: nextConfig.intervalMs / 1000,
      intervalMs: nextConfig.intervalMs,
      target: nextConfig.target,
      config: cloneConfig(nextConfig)
      , startedAt: snapshot ? snapshot.startedAt : null
      , estimatedDurationMs: snapshot && snapshot.estimatedDurationMs != null ? snapshot.estimatedDurationMs : estimatedDurationMs(nextConfig)
    };
  }
  function resolveStartConfig(payload) {
    const input = payload && typeof payload === 'object' ? payload : {};
    if (input.config && typeof input.config === 'object') return normalizeConfig({ ...config, ...input.config });
    if (isLegacyPayload(input)) return legacyConfig(input, config);
    return normalizeConfig({ ...config, ...input });
  }

  // 全局热键是应用级能力：工具页打开即注册，离开页面保持生效，应用退出时统一清理。
  registerHotkeys();

  ctx.onDispose(async () => {
    unregisterHotkeys();
    if (helper) { try { helper.child.kill('SIGTERM'); } catch { /* 忽略 */ } helper = null; }
    running = false;
  });

  return {
    async 'autoclick.position'() {
      const binary = await ensureHelper();
      const output = await run(binary, ['position']);
      const [x, y] = output.split(/\s+/).map(Number);
      return { x, y };
    },
    async 'autoclick.pick'() {
      const result = await pickPosition();
      return { x: result.x, y: result.y, config: result.config };
    },
    async 'autoclick.start'(payload) {
      const input = payload && typeof payload === 'object' ? payload : {};
      const legacy = isLegacyPayload(input);
      const nextConfig = resolveStartConfig(input);
      const snapshot = await startWithConfig(nextConfig);
      config = nextConfig;
      writeConfig();
      return startResponse(nextConfig, snapshot);
    },
    async 'autoclick.stop'() {
      stopRunning();
      return { stopped: true };
    },
    async 'autoclick.status'() {
      const base = { running, platform, config: cloneConfig(config) };
      const snapshot = running ? helper : null;
      if (!snapshot) return base;
      return {
        ...base,
        startedAt: snapshot.startedAt || null,
        count: snapshot.count || 0,
        estimatedDurationMs: snapshot.estimatedDurationMs != null ? snapshot.estimatedDurationMs : null
      };
    },
    async 'autoclick.config.get'() {
      return { config: cloneConfig(config), platform };
    },
    async 'autoclick.config.save'(payload) {
      const input = payload && typeof payload === 'object' ? payload : {};
      const patch = input.config && typeof input.config === 'object' ? input.config : input;
      const hotkeyChanged = HOTKEY_FIELDS.some((key) => key in patch && patch[key] !== config[key]);
      const merged = { ...config, ...patch };
      if (patch.interval != null && patch.intervalMs == null) delete merged.intervalMs;
      config = normalizeConfig(merged);
      writeConfig();
      const hotkeys = hotkeyChanged ? registerHotkeys() : undefined;
      return { config: cloneConfig(config), ...(hotkeys ? { hotkeys } : {}) };
    },
    async 'autoclick.hotkeys.register'(payload) {
      const input = payload && typeof payload === 'object' ? payload : {};
      const patch = {};
      for (const key of HOTKEY_FIELDS) if (key in input) patch[key] = input[key];
      if (input.config && typeof input.config === 'object') {
        for (const key of HOTKEY_FIELDS) if (key in input.config) patch[key] = input.config[key];
      }
      if (Object.keys(patch).length) {
        config = normalizeConfig({ ...config, ...patch });
        writeConfig();
      }
      return registerHotkeys();
    },
    async 'autoclick.hotkeys.unregister'() {
      unregisterHotkeys();
      return { ok: true, platform };
    },
    async 'autoclick.permission'() {
      return permissionStatus('permission');
    },
    async 'autoclick.permission.request'() {
      return permissionStatus('request-permission');
    },
    async 'autoclick.permission.openSettings'() {
      if (platform !== 'darwin') throw new Error(`自动点击器目前仅支持 macOS（当前平台：${platform}）`);
      if (!ctx.shell || typeof ctx.shell.openExternal !== 'function') throw new Error('当前环境无法打开系统设置');
      await ctx.shell.openExternal(ACCESSIBILITY_URL);
      return { opened: true };
    },
    async 'autoclick.permission.reset'() {
      if (platform !== 'darwin') throw new Error(`自动点击器目前仅支持 macOS（当前平台：${platform}）`);
      let bundleId = 'com.seraphim.desktop';
      try { if (ctx.app && typeof ctx.app.getBundleId === 'function') bundleId = ctx.app.getBundleId() || bundleId; } catch { /* 使用默认包名 */ }
      try {
        await run('tccutil', ['reset', 'Accessibility', bundleId], 15000);
      } catch (error) {
        throw new Error(`重置授权记录失败：${error.message}`);
      }
      return { ok: true, bundleId, message: '授权记录已重置，请重新在系统设置中允许本应用控制电脑' };
    }
  };
}

module.exports = register;
module.exports.DEFAULT_CONFIG = DEFAULT_CONFIG;
module.exports.normalizeConfig = normalizeConfig;
module.exports.legacyConfig = legacyConfig;
module.exports.isLegacyPayload = isLegacyPayload;
module.exports.helperPayload = helperPayload;
module.exports.helperSource = helperSource;
module.exports.averageIntervalMs = averageIntervalMs;
module.exports.estimatedDurationMs = estimatedDurationMs;
module.exports.formatDuration = formatDuration;
module.exports.appBundleFromExecutable = appBundleFromExecutable;
