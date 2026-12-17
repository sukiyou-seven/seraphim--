const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const remoteRegister = require('../lib/toolbox/remote');
const autoclickRegister = require('../lib/toolbox/autoclick');

function makeContext(overrides = {}) {
  const stores = new Map();
  const events = [];
  const disposers = [];
  const dataDir = overrides.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'sera-tool-test-'));
  const ctx = {
    app: overrides.app || { isPackaged: false, getBundleId: () => 'com.test.seraphim' },
    dataDir,
    platform: overrides.platform || 'linux',
    home: overrides.home || os.tmpdir(),
    userData: overrides.userData || os.tmpdir(),
    safeStorage: overrides.safeStorage,
    clipboard: { writeText() {} },
    dialog: overrides.dialog,
    shell: overrides.shell || { openExternal: async () => {} },
    storage(name) {
      if (!stores.has(name)) {
        stores.set(name, {
          data: null,
          read() { return this.data == null ? null : JSON.parse(JSON.stringify(this.data)); },
          write(value) { this.data = JSON.parse(JSON.stringify(value)); }
        });
      }
      return stores.get(name);
    },
    sendEvent(name, data) { events.push({ name, data }); },
    onDispose(fn) { disposers.push(fn); }
  };
  return {
    ctx, stores, events, disposers,
    async dispose() { for (const fn of disposers) await fn(); },
    cleanup() { fs.rmSync(dataDir, { recursive: true, force: true }); }
  };
}

function makeSafeStorage() {
  const state = { available: true };
  return {
    isEncryptionAvailable: () => state.available,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
    decryptString: (buffer) => Buffer.from(buffer).toString('utf8').replace(/^enc:/, ''),
    setAvailable: (value) => { state.available = value; }
  };
}

function storedServer(ctx) {
  return ctx.storage('remote').read().servers[0];
}

test('remote: 保存新会话时加密密码，并持久化登录后命令与备注', async (t) => {
  const c = makeContext({ safeStorage: makeSafeStorage() });
  t.after(() => c.cleanup());
  const actions = remoteRegister(c.ctx);
  const saved = await actions['remote.save']({
    name: '测试机', host: 'example.com', port: 2222, username: 'alice', authType: 'password',
    password: 'secret-pw', passphrase: 'secret-pp', initialCommand: 'cd /tmp && ls', note: '备注信息'
  });
  assert.equal(saved.servers.length, 1);
  const view = saved.servers[0];
  assert.equal(view.host, 'example.com');
  assert.equal(view.port, 2222);
  assert.equal(view.hasPassword, true);
  assert.equal(view.hasPassphrase, true);
  assert.equal(view.password, undefined);
  assert.equal(view.passphrase, undefined);
  assert.equal(view.initialCommand, 'cd /tmp && ls');
  assert.equal(view.note, '备注信息');
  const raw = storedServer(c.ctx);
  assert.equal(raw.password.encrypted, true);
  assert.notEqual(raw.password.value, 'secret-pw');
  assert.equal(Buffer.from(raw.password.value, 'base64').toString('utf8'), 'enc:secret-pw');
  assert.equal(Buffer.from(raw.passphrase.value, 'base64').toString('utf8'), 'enc:secret-pp');

  // 编辑会话：密码/口令留空（或字段缺省）不能覆盖原凭据。
  const edited = await actions['remote.save']({
    id: view.id, host: 'example.com', port: 2222, username: 'alice', authType: 'password',
    password: '', initialCommand: 'echo hi', note: '新备注'
  });
  assert.equal(edited.servers[0].hasPassword, true);
  assert.equal(edited.servers[0].hasPassphrase, true);
  assert.equal(edited.servers[0].initialCommand, 'echo hi');
  assert.equal(edited.servers[0].note, '新备注');
  let current = storedServer(c.ctx);
  assert.equal(current.password.value, raw.password.value);
  assert.equal(current.passphrase.value, raw.passphrase.value);

  const editedAgain = await actions['remote.save']({
    id: view.id, host: 'example.com', port: 2222, username: 'alice', authType: 'password',
    initialCommand: 'echo hi', note: '新备注'
  });
  assert.equal(editedAgain.servers[0].hasPassword, true);
  current = storedServer(c.ctx);
  assert.equal(current.password.value, raw.password.value);

  // 输入新密码才覆盖；未填的口令仍保持。
  await actions['remote.save']({
    id: view.id, host: 'example.com', port: 2222, username: 'alice', authType: 'password',
    password: 'new-pw', initialCommand: 'echo hi', note: '新备注'
  });
  current = storedServer(c.ctx);
  assert.equal(Buffer.from(current.password.value, 'base64').toString('utf8'), 'enc:new-pw');
  assert.equal(current.passphrase.value, raw.passphrase.value);

  // 密钥认证的口令同样遵循留空不覆盖。
  const keySaved = await actions['remote.save']({
    id: view.id, host: 'example.com', port: 2222, username: 'alice', authType: 'key',
    privateKeyPath: '~/.ssh/id_ed25519', passphrase: 'key-pass', initialCommand: '', note: ''
  });
  assert.equal(keySaved.servers[0].authType, 'key');
  assert.equal(keySaved.servers[0].hasPassphrase, true);
  assert.equal(keySaved.servers[0].initialCommand, '');
  const keyPassValue = storedServer(c.ctx).passphrase.value;
  assert.equal(Buffer.from(keyPassValue, 'base64').toString('utf8'), 'enc:key-pass');
  await actions['remote.save']({
    id: view.id, host: 'example.com', port: 2222, username: 'alice', authType: 'key',
    privateKeyPath: '~/.ssh/id_ed25519', passphrase: ''
  });
  assert.equal(storedServer(c.ctx).passphrase.value, keyPassValue);

  const listed = await actions['remote.list']();
  assert.equal(listed.servers.length, 1);
  assert.equal(listed.servers[0].hasPassword, true);
  assert.equal(listed.platform, process.platform);

  // 无 safeStorage 时回退明文，但响应仍不暴露密码。
  const fallback = makeContext();
  t.after(() => fallback.cleanup());
  const fallbackActions = remoteRegister(fallback.ctx);
  const plainSaved = await fallbackActions['remote.save']({
    host: 'h', username: 'u', authType: 'password', password: 'plain'
  });
  assert.equal(plainSaved.servers[0].hasPassword, true);
  assert.equal(storedServer(fallback.ctx).password.encrypted, false);
  assert.equal(storedServer(fallback.ctx).password.value, 'plain');

  await assert.rejects(() => actions['remote.save']({ host: '', username: '' }), /请填写主机地址/);
  const clamped = await actions['remote.save']({ host: 'h', username: 'u', port: 70000, authType: 'bad' });
  assert.equal(clamped.servers.find((item) => item.host === 'h').port, 65535);
  assert.equal(clamped.servers.find((item) => item.host === 'h').authType, 'password');

  const removed = await actions['remote.remove']({ id: view.id });
  assert.equal(removed.servers.some((item) => item.id === view.id), false);
  assert.equal(c.ctx.storage('remote').read().servers.some((item) => item.id === view.id), false);
});

test('remote: 本地文件栏列出目录、跳过隐藏文件并支持文件选择', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sera-local-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'sub'));
  fs.writeFileSync(path.join(root, 'b.txt'), 'bbb');
  fs.writeFileSync(path.join(root, 'a.txt'), 'a');
  fs.writeFileSync(path.join(root, '.hidden'), 'nope');

  const c = makeContext({
    home: root,
    dialog: {
      calls: [],
      async showOpenDialog(options) {
        this.calls.push(options);
        return options.properties.includes('openDirectory')
          ? { canceled: false, filePaths: [path.join(root, 'sub')] }
          : { canceled: false, filePaths: [path.join(root, 'a.txt')] };
      }
    }
  });
  t.after(() => c.cleanup());
  const actions = remoteRegister(c.ctx);

  const listed = await actions['remote.local.list']({ path: root });
  assert.equal(listed.path, path.resolve(root));
  assert.equal(listed.home, root);
  assert.equal(listed.parent, path.dirname(root));
  assert.equal(listed.separator, path.sep);
  assert.deepEqual(listed.items.map((item) => item.name), ['sub', 'a.txt', 'b.txt']);
  assert.equal(listed.items[0].isDirectory, true);
  assert.equal(listed.items[1].isDirectory, false);
  assert.equal(listed.items[1].size, 1);
  assert.equal(listed.items[1].path, path.join(root, 'a.txt'));
  assert.ok(listed.items.every((item) => !item.name.startsWith('.')));

  const sub = await actions['remote.local.list']({ path: path.join(root, 'sub') });
  assert.deepEqual(sub.items, []);
  assert.equal(sub.parent, path.resolve(root));

  const fileChoice = await actions['remote.local.choose']({ kind: 'file' });
  assert.equal(fileChoice.path, path.join(root, 'a.txt'));
  assert.deepEqual(c.ctx.dialog.calls[0].properties, ['openFile']);
  const dirChoice = await actions['remote.local.choose']({ kind: 'directory' });
  assert.equal(dirChoice.path, path.join(root, 'sub'));
  assert.deepEqual(c.ctx.dialog.calls[1].properties, ['openDirectory']);

  const canceled = makeContext({ dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) } });
  t.after(() => canceled.cleanup());
  const canceledActions = remoteRegister(canceled.ctx);
  assert.equal((await canceledActions['remote.local.choose']({ kind: 'file' })).path, null);

  const unsupported = makeContext();
  t.after(() => unsupported.cleanup());
  const unsupportedActions = remoteRegister(unsupported.ctx);
  await assert.rejects(() => unsupportedActions['remote.local.choose']({ kind: 'file' }), /不支持文件选择/);
  await assert.rejects(() => actions['remote.sftp.mkdir']({ sessionId: 'none', path: '' }), /请填写目录路径/);
  await assert.rejects(() => actions['remote.sftp.remove']({ sessionId: 'none', path: '/' }), /不能删除这个路径/);
  await assert.rejects(() => actions['remote.sftp.rename']({ sessionId: 'none', from: '', to: '' }), /请填写原路径和新路径/);
});

test('remote: SFTP 权限与错误的中文提示', () => {
  assert.equal(remoteRegister.friendlyError(new Error('Permission denied')), '权限不足：服务器拒绝了操作');
  assert.equal(remoteRegister.friendlyError(new Error('No such file')), '文件或目录不存在');
  assert.equal(remoteRegister.friendlyError(new Error('connect ECONNREFUSED 127.0.0.1:22')), '连接被拒绝：检查主机和端口');
  assert.equal(remoteRegister.friendlyError(new Error('All configured authentication methods failed')), '认证失败：检查密码或密钥');
  assert.equal(remoteRegister.friendlyError(new Error('Timed out while waiting for handshake')), '连接超时：主机不可达');
  assert.equal(remoteRegister.friendlyError({ code: 4 }), '操作失败（code 4）');
  assert.equal(remoteRegister.friendlyError(new Error('some other failure')), 'some other failure');
  assert.equal(remoteRegister.modeToPermissions(0o100644), '-rw-r--r--');
  assert.equal(remoteRegister.modeToPermissions(0o040755), 'drwxr-xr-x');
  assert.equal(remoteRegister.modeToPermissions(0o120777), 'lrwxrwxrwx');
  assert.equal(remoteRegister.modeToPermissions(0o104755), '-rwsr-xr-x');
  assert.equal(remoteRegister.expandHome('~'), os.homedir());
  assert.equal(remoteRegister.expandHome('~/x'), path.join(os.homedir(), 'x'));
  assert.equal(remoteRegister.expandHome('/abs/path'), '/abs/path');
});

test('remote: 用户名可留空，并持久化选中项与上次本地/远端路径', async (t) => {
  const c = makeContext();
  t.after(() => c.cleanup());
  const actions = remoteRegister(c.ctx);

  const first = await actions['remote.save']({
    host: 'one.example', username: '', authType: 'password', password: 'pw'
  });
  assert.equal(first.servers.length, 1);
  assert.equal(first.servers[0].username, '');
  assert.equal(first.selectedID, first.servers[0].id);
  assert.equal(first.lastRemotePath, '.');

  const second = await actions['remote.save']({
    host: 'two.example', username: 'bob', authType: 'key', privateKeyPath: '~/.ssh/id_ed25519'
  });
  assert.equal(second.selectedID, first.servers[0].id);
  const selected = await actions['remote.select']({ id: second.servers[1].id });
  assert.equal(selected.selectedID, second.servers[1].id);

  const paths = await actions['remote.paths']({ localPath: '/tmp/local', remotePath: '/srv/app' });
  assert.equal(paths.lastLocalPath, '/tmp/local');
  assert.equal(paths.lastRemotePath, '/srv/app');

  const reopened = await remoteRegister(c.ctx)['remote.list']();
  assert.equal(reopened.selectedID, second.servers[1].id);
  assert.equal(reopened.lastLocalPath, '/tmp/local');
  assert.equal(reopened.lastRemotePath, '/srv/app');

  const removed = await actions['remote.remove']({ id: second.servers[1].id });
  assert.equal(removed.servers.length, 1);
  assert.equal(removed.selectedID, first.servers[0].id);
});

test('remote: 密钥认证默认私钥回退与已存密码回退', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sera-remote-home-'));
  const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sera-remote-empty-'));
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(emptyHome, { recursive: true, force: true });
  });
  fs.mkdirSync(path.join(home, '.ssh'));
  const keyFile = path.join(home, '.ssh', 'id_ed25519');
  fs.writeFileSync(keyFile, 'PRIVATE-KEY-DATA');
  const decrypt = (entry) => entry?.value || '';
  const item = {
    host: 'example.com', username: '', authType: 'key', privateKeyPath: '',
    password: { value: 'backup-pw', encrypted: false }, passphrase: { value: '', encrypted: false }
  };

  const withKey = remoteRegister.buildAuthCandidates(item, { homeDir: home, decrypt });
  assert.equal(withKey.username, remoteRegister.normalizeUsername(item));
  assert.equal(withKey.username, os.userInfo().username || 'root');
  assert.equal(withKey.candidates.length, 2);
  assert.equal(withKey.candidates[0].label, `私钥 ${keyFile}`);
  assert.equal(withKey.candidates[0].config.privateKey.toString('utf8'), 'PRIVATE-KEY-DATA');
  assert.equal(withKey.candidates[1].label, '密码');
  assert.equal(withKey.candidates[1].config.password, 'backup-pw');
  assert.equal(withKey.candidates[1].keyboard, 'backup-pw');

  const withoutKey = remoteRegister.buildAuthCandidates(item, { homeDir: emptyHome, decrypt });
  assert.equal(withoutKey.candidates.length, 1);
  assert.equal(withoutKey.candidates[0].label, '密码');

  assert.throws(() => remoteRegister.buildAuthCandidates({
    ...item, password: { value: '', encrypted: false }
  }, { homeDir: emptyHome, decrypt }), /没有找到默认私钥/);
  assert.throws(() => remoteRegister.buildAuthCandidates({
    ...item, privateKeyPath: '/no/such/private-key', password: { value: '', encrypted: false }
  }, { homeDir: home, decrypt }), /无法读取私钥/);
});

test('autoclick: 配置归一化覆盖范围限制、别名与修饰键顺序', () => {
  assert.deepEqual(autoclickRegister.normalizeConfig({}), { ...autoclickRegister.DEFAULT_CONFIG, keyModifiers: [] });

  const value = autoclickRegister.normalizeConfig({
    target: 'keyboard', button: 'right', clickStyle: 'double', pressMs: 9999,
    positionMode: 'fixed', fixedX: 12.6, fixedY: -3.4, movePointer: false,
    keyCode: 999, keyLabel: 'K'.repeat(50), keyModifiers: ['cmd', 'CTRL', 'alt', 'shift', 'cmd', 'bogus'],
    holdKey: true, interval: 2, randomize: true, randomMinMs: 500, randomMaxMs: 100,
    repeatMode: 'count', count: 99999999, startHotkey: '  F8  ', pickHotkeyEnabled: false, soundFeedback: false
  });
  assert.equal(value.target, 'keyboard');
  assert.equal(value.button, 'right');
  assert.equal(value.clickStyle, 'double');
  assert.equal(value.pressMs, 2000);
  assert.equal(value.positionMode, 'fixed');
  assert.equal(value.fixedX, 13);
  assert.equal(value.fixedY, -3);
  assert.equal(value.movePointer, false);
  assert.equal(value.keyCode, 255);
  assert.equal(value.keyLabel.length, 32);
  assert.deepEqual(value.keyModifiers, ['control', 'option', 'shift', 'command']);
  assert.equal(value.holdKey, true);
  assert.equal(value.intervalMs, 2000);
  assert.equal(value.randomize, true);
  assert.equal(value.randomMinMs, 100);
  assert.equal(value.randomMaxMs, 500);
  assert.equal(value.repeatMode, 'count');
  assert.equal(value.count, 10000000);
  assert.equal(value.startHotkey, 'F8');
  assert.equal(value.pickHotkey, 'F7');
  assert.equal(value.pickHotkeyEnabled, false);
  assert.equal(value.soundFeedback, false);

  const low = autoclickRegister.normalizeConfig({ intervalMs: 1, pressMs: -5, count: -3, keyCode: -1, fixedX: 1e9 });
  assert.equal(low.intervalMs, 10);
  assert.equal(low.pressMs, 0);
  assert.equal(low.count, 1);
  assert.equal(low.keyCode, 0);
  assert.equal(low.fixedX, 10000000);
  assert.equal(autoclickRegister.normalizeConfig({ intervalMs: 1e9 }).intervalMs, 3600000);

  const alias = autoclickRegister.normalizeConfig({ keyDisplay: 'Q', hotKey: 'F9', modifiers: ['cmd', 'shift'] });
  assert.equal(alias.keyLabel, 'Q');
  assert.equal(alias.startHotkey, 'F9');
  assert.deepEqual(alias.keyModifiers, ['shift', 'command']);

  const invalid = autoclickRegister.normalizeConfig({ target: 'tablet', button: 'x', clickStyle: 'triple', positionMode: 'auto', repeatMode: 'forever' });
  assert.equal(invalid.target, 'mouse');
  assert.equal(invalid.button, 'left');
  assert.equal(invalid.clickStyle, 'single');
  assert.equal(invalid.positionMode, 'cursor');
  assert.equal(invalid.repeatMode, 'infinite');
});

test('autoclick: 旧版点击 payload 兼容与新 helper 载荷', () => {
  assert.equal(autoclickRegister.isLegacyPayload({ x: 1, y: 2, button: 'right', count: 3, interval: 0.5 }), true);
  assert.equal(autoclickRegister.isLegacyPayload({ legacy: true }), true);
  assert.equal(autoclickRegister.isLegacyPayload({ config: {} }), false);
  assert.equal(autoclickRegister.isLegacyPayload({ positionMode: 'fixed', x: 1, y: 2 }), false);
  assert.equal(autoclickRegister.isLegacyPayload({ intervalMs: 100 }), false);
  assert.equal(autoclickRegister.isLegacyPayload(null), false);

  const legacy = autoclickRegister.legacyConfig({ x: 10.6, y: -4, button: 'middle', count: 5, interval: 0.5 });
  assert.equal(legacy.target, 'mouse');
  assert.equal(legacy.positionMode, 'fixed');
  assert.equal(legacy.fixedX, 11);
  assert.equal(legacy.fixedY, -4);
  assert.equal(legacy.button, 'middle');
  assert.equal(legacy.clickStyle, 'single');
  assert.equal(legacy.pressMs, 20);
  assert.equal(legacy.movePointer, true);
  assert.equal(legacy.intervalMs, 500);
  assert.equal(legacy.randomize, false);
  assert.equal(legacy.repeatMode, 'count');
  assert.equal(legacy.count, 5);

  const minimum = autoclickRegister.legacyConfig({ x: 0, y: 0, interval: 0.001, count: 0 });
  assert.equal(minimum.intervalMs, 20);
  assert.equal(minimum.count, 1);
  assert.equal(minimum.button, 'left');

  const payload = autoclickRegister.helperPayload(autoclickRegister.DEFAULT_CONFIG);
  assert.deepEqual(Object.keys(payload).sort(), [
    'target', 'button', 'clickStyle', 'pressMs', 'positionMode', 'fixedX', 'fixedY', 'movePointer',
    'keyCode', 'keyModifiers', 'holdKey', 'intervalMs', 'randomize', 'randomMinMs', 'randomMaxMs',
    'repeatMode', 'count', 'soundFeedback'
  ].sort());
  assert.equal(payload.intervalMs, 100);
  assert.equal(payload.repeatMode, 'infinite');

  const source = autoclickRegister.helperSource({ app: { isPackaged: false } });
  assert.equal(path.basename(source), 'autoclick.swift');
  assert.equal(fs.existsSync(source), true);
});

test('autoclick: 非 macOS 明确降级并保留状态与 stop 接口', async (t) => {
  const c = makeContext({ platform: 'linux' });
  t.after(() => c.cleanup());
  const actions = autoclickRegister(c.ctx);

  assert.deepEqual(await actions['autoclick.status'](), {
    running: false, platform: 'linux', config: autoclickRegister.normalizeConfig({})
  });
  assert.deepEqual(await actions['autoclick.stop'](), { stopped: true });
  assert.deepEqual(await actions['autoclick.hotkeys.unregister'](), { ok: true, platform: 'linux' });
  await assert.rejects(() => actions['autoclick.position'](), /自动点击器目前仅支持 macOS/);
  await assert.rejects(() => actions['autoclick.start']({ config: {} }), /自动点击器目前仅支持 macOS/);
  await assert.rejects(() => actions['autoclick.pick'](), /自动点击器目前仅支持 macOS/);

  const permission = await actions['autoclick.permission']();
  assert.equal(permission.supported, false);
  assert.equal(permission.platform, 'linux');
  assert.equal(permission.accessibility, false);
  assert.match(permission.message, /仅支持 macOS/);
  const requested = await actions['autoclick.permission.request']();
  assert.equal(requested.supported, false);
  assert.match(requested.message, /仅支持 macOS/);
  await assert.rejects(() => actions['autoclick.permission.openSettings'](), /仅支持 macOS/);
  await assert.rejects(() => actions['autoclick.permission.reset'](), /仅支持 macOS/);

  const hotkeys = await actions['autoclick.hotkeys.register']({
    config: { startHotkey: 'F6', startHotkeyEnabled: true, pickHotkey: 'F7', pickHotkeyEnabled: true }
  });
  assert.equal(hotkeys.platform, 'linux');
  assert.equal(hotkeys.start.registered, false);
  assert.equal(hotkeys.pick.registered, false);
  assert.ok(hotkeys.errors.length >= 1);
  assert.match(hotkeys.errors[0], /仅在 macOS/);
});

test('autoclick: 配置保存并跨实例恢复，热键字段变更触发注册', async (t) => {
  const c = makeContext({ platform: 'linux' });
  t.after(() => c.cleanup());
  const actions = autoclickRegister(c.ctx);

  const saved = await actions['autoclick.config.save']({
    config: {
      target: 'keyboard', keyCode: 13, keyLabel: '↩', keyModifiers: ['cmd', 'shift'],
      intervalMs: 250, repeatMode: 'infinite', randomize: true, randomMinMs: 200, randomMaxMs: 50,
      startHotkey: 'F9'
    }
  });
  assert.equal(saved.config.target, 'keyboard');
  assert.equal(saved.config.keyCode, 13);
  assert.equal(saved.config.keyLabel, '↩');
  assert.deepEqual(saved.config.keyModifiers, ['shift', 'command']);
  assert.equal(saved.config.intervalMs, 250);
  assert.equal(saved.config.repeatMode, 'infinite');
  assert.equal(saved.config.randomize, true);
  assert.equal(saved.config.randomMinMs, 50);
  assert.equal(saved.config.randomMaxMs, 200);
  assert.equal(saved.config.startHotkey, 'F9');
  assert.ok(saved.hotkeys, '热键字段变更时应返回注册结果');
  assert.equal(saved.hotkeys.platform, 'linux');

  const raw = c.ctx.storage('autoclick').read();
  assert.equal(raw.intervalMs, 250);
  assert.equal(raw.startHotkey, 'F9');

  const second = autoclickRegister(c.ctx);
  const restored = await second['autoclick.config.get']();
  assert.deepEqual(restored.config, saved.config);
  assert.equal(restored.platform, 'linux');
  assert.deepEqual((await second['autoclick.status']()).config, saved.config);

  const slim = await second['autoclick.config.save']({ pressMs: 55 });
  assert.equal(slim.config.pressMs, 55);
  assert.equal('hotkeys' in slim, false);

  const topLevel = await second['autoclick.config.save']({ button: 'right', interval: 1.5 });
  assert.equal(topLevel.config.button, 'right');
  assert.equal(topLevel.config.intervalMs, 1500);
  await c.dispose();
});

function makeFakeElectron(options = {}) {
  const calls = [];
  const registered = new Map();
  const occupied = new Set(options.occupied || []);
  const state = { accessible: !!options.accessible };
  const fake = {
    systemPreferences: {
      isTrustedAccessibilityClient(prompt) {
        calls.push({ type: 'trust', prompt });
        return state.accessible;
      }
    },
    globalShortcut: {
      register(accelerator, callback) {
        calls.push({ type: 'register', accelerator });
        if (occupied.has(accelerator) || registered.has(accelerator)) return false;
        registered.set(accelerator, callback);
        return true;
      },
      unregister(accelerator) {
        calls.push({ type: 'unregister', accelerator });
        registered.delete(accelerator);
      },
      isRegistered(accelerator) { return registered.has(accelerator); }
    }
  };
  return { fake, calls, registered, occupied, state };
}

async function withFakeElectron(env, handler) {
  const original = Module._load;
  Module._load = function fakeLoad(request) {
    if (request === 'electron') return env.fake;
    return original.apply(this, arguments);
  };
  try {
    return await handler();
  } finally {
    Module._load = original;
  }
}

test('autoclick: macOS 全局热键注册、占用/冲突提示与注销', async (t) => {
  const c = makeContext({ platform: 'darwin' });
  t.after(() => c.cleanup());
  const env = makeFakeElectron();
  await withFakeElectron(env, async () => {
    const actions = autoclickRegister(c.ctx);
    let result = await actions['autoclick.hotkeys.register']({
      config: { startHotkey: 'F6', startHotkeyEnabled: true, pickHotkey: 'F7', pickHotkeyEnabled: true }
    });
    assert.equal(result.platform, 'darwin');
    assert.equal(result.start.registered, true);
    assert.equal(result.pick.registered, true);
    assert.deepEqual(result.errors, []);
    assert.deepEqual([...env.registered.keys()], ['F6', 'F7']);

    env.occupied.add('F8');
    const saved = await actions['autoclick.config.save']({ startHotkey: 'F8' });
    assert.ok(saved.hotkeys);
    assert.equal(saved.hotkeys.start.registered, false);
    assert.match(saved.hotkeys.start.error, /注册失败/);
    assert.match(saved.hotkeys.start.error, /占用/);
    assert.equal(saved.hotkeys.pick.registered, true);
    assert.ok(env.registered.has('F7'));
    assert.ok(!env.registered.has('F6'));

    const conflict = await actions['autoclick.hotkeys.register']({
      config: { startHotkey: 'F9', pickHotkey: 'F9', startHotkeyEnabled: true, pickHotkeyEnabled: true }
    });
    assert.equal(conflict.start.registered, true);
    assert.equal(conflict.pick.registered, false);
    assert.match(conflict.pick.error, /冲突/);
    assert.equal([...env.registered.keys()].filter((key) => key === 'F9').length, 1);

    const disabled = await actions['autoclick.hotkeys.register']({
      config: { startHotkey: 'F6', startHotkeyEnabled: false, pickHotkey: 'F7', pickHotkeyEnabled: false }
    });
    assert.equal(disabled.start.registered, false);
    assert.equal(disabled.pick.registered, false);
    assert.deepEqual(disabled.errors, []);
    assert.equal(env.registered.size, 0);

    const off = await actions['autoclick.hotkeys.unregister']();
    assert.equal(off.ok, true);
    assert.equal(env.registered.size, 0);
    await c.dispose();
  });
});

test('autoclick: macOS 辅助功能权限检测与请求', async (t) => {
  const c = makeContext({ platform: 'darwin' });
  t.after(() => c.cleanup());
  const env = makeFakeElectron({ accessible: false });
  await withFakeElectron(env, async () => {
    const actions = autoclickRegister(c.ctx);
    let status = await actions['autoclick.permission']();
    assert.equal(status.supported, true);
    assert.equal(status.accessibility, false);
    assert.equal(status.postEvents, false);
    let trustCall = env.calls.filter((call) => call.type === 'trust').pop();
    assert.equal(trustCall.prompt, false);

    status = await actions['autoclick.permission.request']();
    assert.equal(status.accessibility, false);
    assert.equal(status.prompted, true);
    trustCall = env.calls.filter((call) => call.type === 'trust').pop();
    assert.equal(trustCall.prompt, true);

    env.state.accessible = true;
    status = await actions['autoclick.permission']();
    assert.equal(status.accessibility, true);
    assert.equal(status.postEvents, true);
    await c.dispose();
  });
});

test('autoclick: 运行时长期望与格式化（count/infinite）', () => {
  const base = autoclickRegister.normalizeConfig({});
  assert.equal(autoclickRegister.estimatedDurationMs(base), null);
  assert.equal(autoclickRegister.estimatedDurationMs({ ...base, repeatMode: 'count', count: 10, intervalMs: 120, randomize: false }), 1200);
  assert.equal(autoclickRegister.estimatedDurationMs({ ...base, repeatMode: 'count', count: 4, randomize: true, randomMinMs: 80, randomMaxMs: 120 }), 400);
  assert.equal(autoclickRegister.formatDuration(250), '250 毫秒');
  assert.equal(autoclickRegister.formatDuration(1250), '1.3 秒');
  assert.equal(autoclickRegister.formatDuration(61000), '1 分 1 秒');
  assert.equal(autoclickRegister.formatDuration(3660000), '1 小时 1 分');
  assert.equal(autoclickRegister.appBundleFromExecutable('/Applications/Seraphim.app/Contents/MacOS/x'), '/Applications/Seraphim.app');
  assert.equal(autoclickRegister.appBundleFromExecutable('/tmp/helper'), null);
});

test('autoclick: 注册工具即注册应用级全局热键（darwin）', async (t) => {
  const c = makeContext({ platform: 'darwin' });
  t.after(() => c.cleanup());
  const env = makeFakeElectron();
  await withFakeElectron(env, async () => {
    autoclickRegister(c.ctx);
    assert.deepEqual([...env.registered.keys()], ['F6', 'F7']);
    await c.dispose();
    assert.equal(env.registered.size, 0);
  });
});
