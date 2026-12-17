const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Client } = require('ssh2');

const MAX_PREVIEW = 512 * 1024;

function expandHome(input) {
  const value = String(input || '');
  if (value === '~') return os.homedir();
  if (/^~[\\/]/.test(value)) return path.join(os.homedir(), value.slice(1));
  return value;
}

// 把 ssh2 / SFTP 的英文错误翻译成中文提示（对齐 Swift 版 SFTPEngine.friendlyError）。
function friendlyError(error) {
  let raw;
  if (error && typeof error === 'object') {
    raw = error.message != null ? String(error.message) : '';
  } else {
    raw = String(error == null ? '' : error);
  }
  raw = raw.trim();
  const lower = raw.toLowerCase();
  if (lower.includes('permission denied')) return '权限不足：服务器拒绝了操作';
  if (lower.includes('no such file') || lower.includes('no such directory') || lower.includes('not found')) return '文件或目录不存在';
  if (lower.includes('connection refused') || lower.includes('econnrefused')) return '连接被拒绝：检查主机和端口';
  if (lower.includes('authentication') || lower.includes('all configured authentication') || lower.includes('auth fail')) return '认证失败：检查密码或密钥';
  if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('etimedout')) return '连接超时：主机不可达';
  if (!raw) {
    const code = error && error.code !== undefined ? error.code : '未知';
    return `操作失败（code ${code}）`;
  }
  return raw;
}

// 把 SFTP 的 mode 转成 ls 风格的权限字符串，例如 -rw-r--r-- / drwxr-xr-x / lrwxrwxrwx。
function modeToPermissions(mode) {
  const value = Number(mode) || 0;
  const kindBits = value & 0o170000;
  let type = '-';
  if (kindBits === 0o040000) type = 'd';
  else if (kindBits === 0o120000) type = 'l';
  else if (kindBits === 0o020000) type = 'c';
  else if (kindBits === 0o060000) type = 'b';
  else if (kindBits === 0o010000) type = 'p';
  else if (kindBits === 0o140000) type = 's';
  const rwx = (bits) => `${bits & 4 ? 'r' : '-'}${bits & 2 ? 'w' : '-'}${bits & 1 ? 'x' : '-'}`;
  const owner = rwx((value >> 6) & 7);
  const group = rwx((value >> 3) & 7);
  const other = rwx(value & 7);
  const special = (triplet, bit, lower, upper) => {
    if (!(value & bit)) return triplet;
    return triplet[2] === 'x' ? `${triplet.slice(0, 2)}${lower}` : `${triplet.slice(0, 2)}${upper}`;
  };
  return type + special(owner, 0o4000, 's', 'S') + special(group, 0o2000, 's', 'S') + special(other, 0o1000, 't', 'T');
}

function joinRemote(dir, name) {
  return path.posix.join(String(dir || '.'), String(name));
}

const DEFAULT_KEY_NAMES = ['id_ed25519', 'id_ecdsa', 'id_rsa', 'id_dsa'];

// 与 Swift 版保持一致：用户名留空时使用当前系统用户。
function normalizeUsername(item) {
  const explicit = String(item?.username || '').trim();
  if (explicit) return explicit;
  try { return os.userInfo().username || 'root'; } catch { return 'root'; }
}

// 私钥路径留空时，按 ssh 常见的默认文件名依次尝试。
function defaultKeyPaths(homeDir) {
  return DEFAULT_KEY_NAMES
    .map((name) => path.join(homeDir, '.ssh', name))
    .filter((target) => fs.existsSync(target));
}

function buildAuthCandidates(item, { homeDir, decrypt }) {
  const authType = ['password', 'key', 'agent'].includes(item.authType) ? item.authType : 'password';
  const username = normalizeUsername(item);
  const base = {
    host: item.host, port: Number(item.port) || 22, username,
    readyTimeout: 20000, keepaliveInterval: 15000, keepaliveCountMax: 3
  };
  const candidates = [];
  const password = decrypt(item.password);
  const passphrase = decrypt(item.passphrase);
  const pushPassword = () => {
    if (password) {
      candidates.push({
        label: '密码', keyboard: password,
        config: { ...base, password, tryKeyboard: true }
      });
    }
  };
  if (authType === 'key') {
    const explicit = expandHome(String(item.privateKeyPath || '').trim());
    const keyPaths = explicit ? [explicit] : defaultKeyPaths(homeDir);
    const keyErrors = [];
    for (const keyPath of keyPaths) {
      try {
        const config = { ...base, privateKey: fs.readFileSync(keyPath) };
        if (passphrase) config.passphrase = passphrase;
        candidates.push({ label: `私钥 ${keyPath}`, config });
      } catch (error) {
        keyErrors.push(`${keyPath}（${friendlyError(error)}）`);
      }
    }
    // 密钥认证失败后回退到已保存的密码（对应 Swift 版的 publickey,password 顺序）。
    pushPassword();
    if (!candidates.length) {
      const detail = explicit
        ? (keyErrors.length ? `无法读取私钥 ${keyErrors.join('；')}` : `没有找到指定的私钥 ${explicit}`)
        : (keyErrors.length ? `无法读取默认私钥 ${keyErrors.join('；')}` : `没有找到默认私钥（~/.ssh/${DEFAULT_KEY_NAMES.join('、~/.ssh/')}）`);
      throw new Error(`SSH 连接失败：${detail}，也没有保存备用密码`);
    }
  } else if (authType === 'agent') {
    const config = { ...base };
    if (process.env.SSH_AUTH_SOCK) config.agent = process.env.SSH_AUTH_SOCK;
    else if (process.platform === 'win32') config.agent = 'pageant';
    else throw new Error('SSH 连接失败：没有可用的 SSH Agent（SSH_AUTH_SOCK 未设置）');
    candidates.push({ label: 'SSH Agent', config });
  } else if (password) {
    pushPassword();
  } else {
    candidates.push({
      label: '密码', keyboard: '',
      config: { ...base, password: '', tryKeyboard: true }
    });
  }
  return { username, candidates };
}

module.exports = function register(ctx) {
  const store = ctx.storage('remote');
  const sessions = new Map();
  const homeDir = ctx.home || os.homedir();

  const loadData = () => {
    const data = store.read();
    const servers = Array.isArray(data?.servers) ? data.servers : [];
    const selectedID = servers.some((item) => item.id === data?.selectedID) ? data.selectedID : null;
    return {
      servers,
      selectedID,
      lastLocalPath: typeof data?.lastLocalPath === 'string' ? data.lastLocalPath : '',
      lastRemotePath: typeof data?.lastRemotePath === 'string' && data.lastRemotePath ? data.lastRemotePath : '.'
    };
  };
  const saveData = (state) => store.write({
    servers: Array.isArray(state.servers) ? state.servers : [],
    selectedID: state.selectedID || null,
    lastLocalPath: typeof state.lastLocalPath === 'string' ? state.lastLocalPath : '',
    lastRemotePath: typeof state.lastRemotePath === 'string' && state.lastRemotePath ? state.lastRemotePath : '.'
  });
  const listState = () => {
    const state = loadData();
    return {
      servers: state.servers.map(publicView), platform: process.platform,
      selectedID: state.selectedID, lastLocalPath: state.lastLocalPath, lastRemotePath: state.lastRemotePath
    };
  };
  const encrypt = (plain) => {
    try {
      if (plain && ctx.safeStorage?.isEncryptionAvailable()) return { value: ctx.safeStorage.encryptString(plain).toString('base64'), encrypted: true };
    } catch { /* 回退明文 */ }
    return { value: plain || '', encrypted: false };
  };
  const decrypt = (entry) => {
    if (!entry?.value) return '';
    if (!entry.encrypted) return entry.value;
    try { return ctx.safeStorage.decryptString(Buffer.from(entry.value, 'base64')); } catch { return ''; }
  };
  const publicView = (item) => ({
    id: item.id, name: item.name, host: item.host, port: item.port, username: item.username,
    authType: item.authType, privateKeyPath: item.privateKeyPath || '',
    initialCommand: item.initialCommand || '', note: item.note || '',
    hasPassword: !!(item.password && item.password.value),
    hasPassphrase: !!(item.passphrase && item.passphrase.value),
    createdAt: item.createdAt
  });
  const emit = (sessionId, type, data) => ctx.sendEvent?.('remote.event', { sessionId, type, data });

  ctx.onDispose(async () => {
    for (const entry of sessions.values()) {
      try { entry.stream?.end(); entry.conn.end(); } catch { /* 忽略 */ }
    }
    sessions.clear();
  });

  function sessionEntry(sessionId) {
    const entry = sessions.get(sessionId);
    if (!entry) throw new Error('终端会话不存在');
    return entry;
  }

  // 每次操作临时开一个 SFTP 通道，完成后释放，避免长期占用会话。
  function withSftp(sessionId, handler) {
    return new Promise((resolve, reject) => {
      let entry;
      try { entry = sessionEntry(sessionId); }
      catch (error) { reject(error); return; }
      entry.conn.sftp((error, sftp) => {
        if (error) { reject(new Error(`SFTP 打开失败：${friendlyError(error)}`)); return; }
        Promise.resolve().then(() => handler(sftp)).then(resolve, reject).finally(() => { try { sftp.end(); } catch { /* 忽略 */ } });
      });
    });
  }

  // 单条传输进度对象：等待 → 进行中 → 完成 / 失败：原因。
  function createTransfer(sessionId, direction, localPath, remotePath) {
    const state = {
      id: crypto.randomUUID(), direction, localPath, remotePath,
      transferred: 0, total: 0, progress: 0, state: '等待'
    };
    let lastEmit = 0;
    const send = (force) => {
      const now = Date.now();
      if (!force && now - lastEmit < 80) return;
      lastEmit = now;
      emit(sessionId, 'transfer', { ...state });
    };
    send(true);
    return {
      state,
      progress(transferred, total) {
        state.transferred = Number(transferred) || 0;
        state.total = Number(total) || 0;
        state.progress = total > 0 ? Math.max(0, Math.min(1, transferred / total)) : 0;
        state.state = '进行中';
        send(false);
      },
      finish(label) {
        if (label === '完成') state.progress = 1;
        state.state = label;
        send(true);
      }
    };
  }

  const sftpMkdir = (sftp, target) => new Promise((resolve, reject) => {
    sftp.mkdir(target, (error) => { if (error) reject(error); else resolve(); });
  });

  const sftpStat = (sftp, target) => new Promise((resolve, reject) => {
    sftp.lstat(target, (error, stats) => { if (error) reject(error); else resolve(stats); });
  });

  async function removeRemoteRecursive(sftp, target) {
    const stats = await sftpStat(sftp, target);
    if (!stats.isDirectory() || stats.isSymbolicLink?.()) {
      await new Promise((resolve, reject) => sftp.unlink(target, (error) => (error ? reject(error) : resolve())));
      return;
    }
    const list = await new Promise((resolve, reject) => sftp.readdir(target, (error, items) => (error ? reject(error) : resolve(items || []))));
    for (const item of list) {
      await removeRemoteRecursive(sftp, joinRemote(target, item.filename));
    }
    await new Promise((resolve, reject) => sftp.rmdir(target, (error) => (error ? reject(error) : resolve())));
  }

  async function uploadLocalEntry(sftp, sessionId, localPath, remotePath) {
    const stats = await fsp.stat(localPath);
    if (stats.isDirectory()) {
      try { await sftpMkdir(sftp, remotePath); }
      catch (error) {
        // 目录已存在时忽略；其它错误留给后续写入报出更明确的错误。
        const raw = String(error?.message || '').toLowerCase();
        if (!raw.includes('exist') && !raw.includes('failure')) throw error;
      }
      const children = await fsp.readdir(localPath, { withFileTypes: true });
      for (const child of children) {
        if (child.name === '.' || child.name === '..') continue;
        await uploadLocalEntry(sftp, sessionId, path.join(localPath, child.name), joinRemote(remotePath, child.name));
      }
      return;
    }
    const transfer = createTransfer(sessionId, 'upload', localPath, remotePath);
    await new Promise((resolve, reject) => {
      sftp.fastPut(localPath, remotePath, {
        step: (transferred, _chunk, total) => transfer.progress(transferred, total)
      }, (error) => {
        if (error) {
          const message = friendlyError(error);
          transfer.finish(`失败：${message}`);
          reject(new Error(message));
        } else {
          transfer.progress(stats.size, stats.size);
          transfer.finish('完成');
          resolve();
        }
      });
    });
  }

  async function downloadRemoteEntry(sftp, sessionId, remotePath, localPath) {
    const stats = await sftpStat(sftp, remotePath);
    if (stats.isDirectory() && !stats.isSymbolicLink?.()) {
      await fsp.mkdir(localPath, { recursive: true });
      const list = await new Promise((resolve, reject) => sftp.readdir(remotePath, (error, items) => (error ? reject(error) : resolve(items || []))));
      for (const item of list) {
        await downloadRemoteEntry(sftp, sessionId, joinRemote(remotePath, item.filename), path.join(localPath, item.filename));
      }
      return;
    }
    const transfer = createTransfer(sessionId, 'download', localPath, remotePath);
    await new Promise((resolve, reject) => {
      sftp.fastGet(remotePath, localPath, {
        step: (transferred, _chunk, total) => transfer.progress(transferred, total)
      }, (error) => {
        if (error) {
          const message = friendlyError(error);
          transfer.finish(`失败：${message}`);
          reject(new Error(message));
        } else {
          transfer.progress(stats.size, stats.size);
          transfer.finish('完成');
          resolve();
        }
      });
    });
  }

  function connectSession(item, candidate, sessionId) {
    return new Promise((resolve, reject) => {
      const conn = new Client();
      let settled = false;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        try { conn.end(); } catch { /* 忽略 */ }
        reject(error);
      };
      conn.once('ready', () => {
        conn.shell({ term: 'xterm-256color', cols: 100, rows: 30 }, (error, stream) => {
          if (error) { fail(new Error(`打开终端失败：${error.message}`)); return; }
          sessions.set(sessionId, { conn, stream, serverId: item.id || null });
          stream.on('data', (chunk) => emit(sessionId, 'data', chunk.toString('base64')));
          stream.stderr?.on('data', (chunk) => emit(sessionId, 'data', chunk.toString('base64')));
          stream.on('close', () => {
            const current = sessions.get(sessionId);
            if (current && current.conn === conn) {
              sessions.delete(sessionId);
              emit(sessionId, 'close', null);
            }
            try { conn.end(); } catch { /* 忽略 */ }
          });
          // 登录后命令：按行写入交互终端，等价于用户登录后手动敲入。
          const initialCommand = String(item.initialCommand || '').trim();
          if (initialCommand) {
            const script = initialCommand.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join('\r');
            if (script) stream.write(`${script}\r`);
          }
          if (!settled) { settled = true; resolve({ conn, stream }); }
        });
      });
      if (typeof candidate.keyboard === 'string') {
        conn.on('keyboard-interactive', (_name, _instr, _lang, prompts, finish) => {
          finish(prompts.map(() => candidate.keyboard));
        });
      }
      conn.on('banner', (message) => { if (settled) emit(sessionId, 'banner', message); });
      conn.on('error', (error) => {
        if (!settled) { fail(error); return; }
        emit(sessionId, 'error', error.message);
      });
      conn.on('close', () => {
        if (!settled) { fail(new Error('连接已关闭')); return; }
        if (sessions.has(sessionId)) {
          sessions.delete(sessionId);
          emit(sessionId, 'close', null);
        }
      });
      try { conn.connect(candidate.config); }
      catch (error) { fail(error); }
    });
  }

  return {
    async 'remote.list'() {
      return listState();
    },
    async 'remote.save'(payload) {
      const host = String(payload.host || '').trim();
      const username = String(payload.username || '').trim();
      if (!host) throw new Error('请填写主机地址');
      const port = Math.max(1, Math.min(65535, Number(payload.port) || 22));
      const authType = ['password', 'key', 'agent'].includes(payload.authType) ? payload.authType : 'password';
      const state = loadData();
      const servers = state.servers;
      const existing = payload.id ? servers.find((item) => item.id === payload.id) : null;
      const password = typeof payload.password === 'string' ? payload.password : '';
      const passphrase = typeof payload.passphrase === 'string' ? payload.passphrase : '';
      const value = {
        name: String(payload.name || '').trim() || (username ? `${username}@${host}` : host),
        host, username, port, authType,
        privateKeyPath: String(payload.privateKeyPath || '').trim(),
        initialCommand: String(payload.initialCommand || '').trim(),
        note: String(payload.note || '').trim()
      };
      if (existing) {
        // 编辑会话时留空密码/口令表示不修改，不能用空串覆盖已保存的凭据。
        Object.assign(existing, value);
        if (password) existing.password = encrypt(password);
        else if (!existing.password) existing.password = encrypt('');
        if (passphrase) existing.passphrase = encrypt(passphrase);
        else if (!existing.passphrase) existing.passphrase = encrypt('');
      } else {
        const created = {
          id: crypto.randomUUID(), ...value,
          password: encrypt(password), passphrase: encrypt(passphrase),
          createdAt: new Date().toISOString()
        };
        servers.push(created);
        if (!state.selectedID) state.selectedID = created.id;
      }
      saveData(state);
      return listState();
    },
    async 'remote.remove'(payload) {
      for (const [sessionId, entry] of sessions) {
        if (entry.serverId === payload.id) {
          try { entry.stream?.end(); entry.conn.end(); } catch { /* 忽略 */ }
          sessions.delete(sessionId);
        }
      }
      const state = loadData();
      state.servers = state.servers.filter((item) => item.id !== payload.id);
      if (state.selectedID === payload.id) state.selectedID = state.servers[0]?.id || null;
      saveData(state);
      return listState();
    },
    async 'remote.select'(payload) {
      const state = loadData();
      state.selectedID = state.servers.some((item) => item.id === payload.id) ? payload.id : null;
      saveData(state);
      return listState();
    },
    async 'remote.paths'(payload) {
      const state = loadData();
      if (typeof payload.localPath === 'string') state.lastLocalPath = payload.localPath;
      if (typeof payload.remotePath === 'string' && payload.remotePath.trim()) state.lastRemotePath = payload.remotePath.trim();
      saveData(state);
      return { selectedID: state.selectedID, lastLocalPath: state.lastLocalPath, lastRemotePath: state.lastRemotePath };
    },
    async 'remote.connect'(payload) {
      const item = payload.id
        ? loadData().servers.find((server) => server.id === payload.id)
        : payload;
      if (!item) throw new Error('找不到这个远程主机');
      const { candidates } = buildAuthCandidates(item, { homeDir, decrypt });
      const sessionId = crypto.randomUUID();
      let lastError = null;
      for (const candidate of candidates) {
        try {
          await connectSession(item, candidate, sessionId);
          const state = loadData();
          if (item.id && state.servers.some((server) => server.id === item.id) && state.selectedID !== item.id) {
            state.selectedID = item.id;
            saveData(state);
          }
          return { sessionId, host: item.host };
        } catch (error) {
          lastError = error;
        }
      }
      throw new Error(`SSH 连接失败：${friendlyError(lastError || '认证方式不可用')}`);
    },
    async 'remote.write'(payload) {
      const entry = sessions.get(payload.sessionId);
      if (!entry) throw new Error('终端会话不存在');
      entry.stream.write(Buffer.from(String(payload.data || ''), 'utf8'));
      return { ok: true };
    },
    async 'remote.resize'(payload) {
      const entry = sessions.get(payload.sessionId);
      if (!entry) throw new Error('终端会话不存在');
      entry.stream.setWindow(Math.max(20, Number(payload.rows) || 30), Math.max(40, Number(payload.cols) || 100));
      return { ok: true };
    },
    async 'remote.disconnect'(payload) {
      const entry = sessions.get(payload.sessionId);
      if (!entry) return { ok: true };
      try { entry.stream.end(); entry.conn.end(); } catch { /* 忽略 */ }
      sessions.delete(payload.sessionId);
      return { ok: true };
    },
    async 'remote.sftp.list'(payload) {
      return withSftp(payload.sessionId, (sftp) => new Promise((resolve, reject) => {
        const dir = String(payload.path || '.');
        sftp.readdir(dir, (error, list) => {
          if (error) return reject(new Error(`读取目录失败：${friendlyError(error)}`));
          const items = list.map((item) => {
            const mode = Number(item.attrs?.mode) || 0;
            return {
              name: item.filename,
              isDirectory: item.attrs.isDirectory(),
              isSymlink: typeof item.attrs.isSymbolicLink === 'function' ? item.attrs.isSymbolicLink() : ((mode & 0o170000) === 0o120000),
              permissions: modeToPermissions(mode),
              size: item.attrs.size,
              mtime: new Date(item.attrs.mtime * 1000).toISOString(),
              path: joinRemote(dir, item.filename)
            };
          });
          resolve({ path: dir, items });
        });
      }));
    },
    async 'remote.sftp.read'(payload) {
      return withSftp(payload.sessionId, (sftp) => new Promise((resolve, reject) => {
        sftp.readFile(payload.path, (error, buffer) => {
          if (error) return reject(new Error(`读取文件失败：${friendlyError(error)}`));
          const limited = buffer.subarray(0, MAX_PREVIEW);
          resolve({ content: limited.toString('utf8'), size: buffer.length, truncated: buffer.length > limited.length });
        });
      }));
    },
    async 'remote.sftp.write'(payload) {
      return withSftp(payload.sessionId, (sftp) => new Promise((resolve, reject) => {
        sftp.writeFile(String(payload.path || ''), Buffer.from(String(payload.content || ''), 'utf8'), (error) => {
          if (error) return reject(new Error(`写入文件失败：${friendlyError(error)}`));
          resolve({ ok: true });
        });
      }));
    },
    async 'remote.sftp.mkdir'(payload) {
      const target = String(payload.path || '').trim();
      if (!target) throw new Error('请填写目录路径');
      return withSftp(payload.sessionId, async (sftp) => {
        try { await sftpMkdir(sftp, target); }
        catch (error) { throw new Error(`新建目录失败：${friendlyError(error)}`); }
        return { ok: true, path: target };
      });
    },
    async 'remote.sftp.remove'(payload) {
      const target = String(payload.path || '').trim();
      if (!target || target === '.' || target === '/') throw new Error('不能删除这个路径');
      return withSftp(payload.sessionId, async (sftp) => {
        try { await removeRemoteRecursive(sftp, target); }
        catch (error) { throw new Error(`删除失败：${friendlyError(error)}`); }
        return { ok: true, path: target };
      });
    },
    async 'remote.sftp.rename'(payload) {
      const from = String(payload.from || '').trim();
      const to = String(payload.to || '').trim();
      if (!from || !to) throw new Error('请填写原路径和新路径');
      return withSftp(payload.sessionId, (sftp) => new Promise((resolve, reject) => {
        sftp.rename(from, to, (error) => {
          if (error) return reject(new Error(`重命名失败：${friendlyError(error)}`));
          resolve({ ok: true, from, to });
        });
      }));
    },
    async 'remote.local.list'(payload) {
      const target = path.resolve(expandHome(String(payload.path || homeDir)));
      let entries;
      try { entries = await fsp.readdir(target, { withFileTypes: true }); }
      catch (error) { throw new Error(`读取本地目录失败：${friendlyError(error)}`); }
      const items = [];
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const full = path.join(target, entry.name);
        let stats;
        try { stats = await fsp.lstat(full); } catch { continue; }
        items.push({
          name: entry.name, path: full, isDirectory: stats.isDirectory(), isSymlink: stats.isSymbolicLink(),
          size: stats.size, mtime: stats.mtime.toISOString()
        });
      }
      items.sort((a, b) => (a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1));
      return {
        path: target, home: homeDir, parent: path.dirname(target) === target ? null : path.dirname(target),
        separator: path.sep, items
      };
    },
    async 'remote.local.choose'(payload) {
      if (!ctx.dialog?.showOpenDialog) throw new Error('当前环境不支持文件选择');
      const kind = payload.kind === 'directory' ? 'directory' : 'file';
      const result = await ctx.dialog.showOpenDialog({
        title: kind === 'directory' ? '选择本地文件夹' : '选择本地文件',
        properties: kind === 'directory' ? ['openDirectory'] : ['openFile']
      });
      if (!result || result.canceled || !result.filePaths?.length) return { path: null };
      return { path: result.filePaths[0] };
    },
    async 'remote.local.upload'(payload) {
      const localPath = String(payload.localPath || '').trim();
      if (!localPath) throw new Error('请选择本地文件或文件夹');
      const remoteDir = String(payload.remoteDir || '.').trim() || '.';
      const remotePath = joinRemote(remoteDir, path.basename(localPath));
      return withSftp(payload.sessionId, async (sftp) => {
        try { await uploadLocalEntry(sftp, payload.sessionId, localPath, remotePath); }
        catch (error) { throw new Error(`上传失败：${friendlyError(error)}`); }
        return { ok: true, localPath, path: remotePath };
      });
    },
    async 'remote.sftp.download'(payload) {
      const remotePath = String(payload.remotePath || '').trim();
      if (!remotePath) throw new Error('请选择远程文件或文件夹');
      let localDir = expandHome(String(payload.localDir || homeDir));
      try {
        const stats = await fsp.stat(localDir);
        if (!stats.isDirectory()) localDir = path.dirname(localDir);
      } catch { /* 目录不存在时让后续写入报错 */ }
      const localPath = path.join(localDir, path.posix.basename(remotePath));
      return withSftp(payload.sessionId, async (sftp) => {
        try { await downloadRemoteEntry(sftp, payload.sessionId, remotePath, localPath); }
        catch (error) { throw new Error(`下载失败：${friendlyError(error)}`); }
        return { ok: true, remotePath, localPath };
      });
    }
  };
};

module.exports.friendlyError = friendlyError;
module.exports.modeToPermissions = modeToPermissions;
module.exports.expandHome = expandHome;
module.exports.normalizeUsername = normalizeUsername;
module.exports.defaultKeyPaths = defaultKeyPaths;
module.exports.buildAuthCandidates = buildAuthCandidates;
module.exports.DEFAULT_KEY_NAMES = DEFAULT_KEY_NAMES;
