const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');

function execFileAsync(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      cwd: options.dir,
      timeout: options.timeout || 20000,
      maxBuffer: 8 * 1024 * 1024,
      env: options.env || process.env
    }, (error, stdout, stderr) => {
      if (error) {
        const failure = new Error(String(stderr || stdout || error.message || '命令执行失败').trim());
        failure.stdout = String(stdout || '');
        failure.stderr = String(stderr || '');
        failure.code = typeof error.code === 'number' ? error.code : 1;
        reject(failure);
        return;
      }
      resolve(String(stdout || ''));
    });
  });
}

function parseStatus(raw) {
  const lines = String(raw || '').split(/\r?\n/);
  const first = lines.shift() || '';
  let branch = '';
  let ahead = 0;
  let behind = 0;
  if (first.startsWith('## ')) {
    let header = first.slice(3).trim();
    let extras = '';
    const stateMatch = header.match(/^(.*?)\s+\[([^\]]+)\]$/);
    if (stateMatch) {
      header = stateMatch[1].trim();
      extras = stateMatch[2];
    }
    const parts = header.split('...');
    branch = parts[0].trim();
    if (branch === 'HEAD (no branch)' || branch === 'HEAD') branch = '';
    if (branch.startsWith('No commits yet on ')) branch = branch.slice('No commits yet on '.length).trim();
    if (branch.startsWith('Initial commit on ')) branch = branch.slice('Initial commit on '.length).trim();
    const aheadMatch = extras.match(/ahead (\d+)/);
    const behindMatch = extras.match(/behind (\d+)/);
    if (aheadMatch) ahead = Number(aheadMatch[1]);
    if (behindMatch) behind = Number(behindMatch[1]);
  }
  const files = [];
  for (const line of lines) {
    if (line.length < 3) continue;
    const index = line[0];
    const worktree = line[1];
    const filePath = line.slice(3);
    if (index === '?' && worktree === '?') {
      files.push({ index, worktree, path: filePath, untracked: true });
    } else {
      files.push({ index, worktree, path: filePath, untracked: false });
    }
  }
  const dirty = files.length > 0;
  return {
    branch,
    ahead,
    behind,
    files,
    clean: !dirty,
    raw
  };
}

function parseBranches(raw) {
  const branches = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const current = line.startsWith('*');
    const body = line.replace(/^\*?\s+/, '');
    const name = body.split(/\s+/)[0];
    if (!name) continue;
    const rest = body.slice(name.length).trim();
    branches.push({ name, current, label: rest ? `${current ? '● ' : ''}${name}  ${rest}` : `${current ? '● ' : ''}${name}` });
  }
  return branches;
}

function parseLog(raw) {
  const commits = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\x1f');
    if (parts.length < 6) continue;
    const [hash, author, email, isoDate, subject, refs] = parts;
    const date = isoDate ? new Date(isoDate) : null;
    commits.push({
      hash,
      shortHash: hash.slice(0, 7),
      author,
      email,
      date: date && !Number.isNaN(date.getTime()) ? date.toLocaleString('zh-CN', { hour12: false }) : isoDate,
      subject,
      refs: refs ? refs.trim() : ''
    });
  }
  return commits;
}

const KEY_TYPE_RE = /^(ssh-(?:rsa|dss|ed25519)|ecdsa-sha2-nistp(?:256|384|521)|sk-(?:ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com)$/;

function parsePublicKeyText(input) {
  const line = String(input || '').trim();
  if (!line || line.startsWith('#')) return null;
  const tokens = line.split(/\s+/);
  let typeIndex = -1;
  let blobIndex = -1;
  let blob = null;
  for (let index = 0; index < tokens.length - 1; index += 1) {
    const type = tokens[index];
    const blobText = tokens[index + 1] || '';
    if (!(KEY_TYPE_RE.test(type) || /^(ssh-|ecdsa-sha2-|sk-)/.test(type))) continue;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(blobText)) continue;
    const candidate = Buffer.from(blobText, 'base64');
    if (!candidate.length) continue;
    typeIndex = index;
    blobIndex = index + 1;
    blob = candidate;
    break;
  }
  if (typeIndex < 0) return null;
  const type = tokens[typeIndex];
  const bits = keyBits(type, blob);
  const sha256 = `SHA256:${crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
  const md5 = `MD5:${crypto.createHash('md5').update(blob).digest('hex').match(/../g).join(':')}`;
  return { type, bits, sha256, md5, comment: tokens.slice(blobIndex + 1).join(' '), raw: line };
}

function keyBits(type, blob) {
  if (type.includes('ed25519')) return 256;
  if (type.includes('nistp256')) return 256;
  if (type.includes('nistp384')) return 384;
  if (type.includes('nistp521')) return 521;
  if (type.includes('dsa')) return 1024;
  if (!type.includes('rsa')) return 0;
  let offset = 0;
  const skip = () => {
    if (offset + 4 > blob.length) return null;
    const length = blob.readUInt32BE(offset);
    offset += 4;
    if (offset + length > blob.length) return null;
    const value = blob.subarray(offset, offset + length);
    offset += length;
    return value;
  };
  if (!skip() || !skip()) return 0;
  const modulus = skip();
  if (!modulus) return 0;
  let index = 0;
  while (index < modulus.length && modulus[index] === 0) index += 1;
  if (index >= modulus.length) return 0;
  return (modulus.length - index - 1) * 8 + (32 - Math.clz32(modulus[index]));
}

function parseRepoUrl(rawInput) {
  let text = String(rawInput || '').trim();
  if (!text) return { ok: false, error: '还没填仓库地址' };
  text = text.replace(/^["'“”‘’<>]+|["'“”‘’<>]+$/g, '');
  if (!text) return { ok: false, error: '还没填仓库地址' };
  if (/\s/.test(text)) return { ok: false, error: '地址里有空格，是不是粘贴错了' };

  let host = '';
  let port = '';
  let repoPath = '';
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(text)) {
    let parsed;
    try {
      parsed = new URL(text);
    } catch {
      return { ok: false, error: `看不懂这个地址：${text}` };
    }
    const protocol = parsed.protocol.replace(':', '').toLowerCase();
    if (!['http', 'https', 'ssh', 'git', 'ftps', 'ftp'].includes(protocol)) {
      return { ok: false, error: `不支持的地址类型：${protocol}://` };
    }
    host = parsed.hostname;
    port = parsed.port || '';
    repoPath = parsed.pathname;
  } else {
    const scp = text.match(/^(?:([^@/]+)@)?([^:/]+):(.+)$/);
    if (scp) {
      host = scp[2];
      repoPath = scp[3];
    } else {
      const trimmed = text.replace(/[?#].*$/, '');
      const slash = trimmed.indexOf('/');
      if (slash > 0) {
        host = trimmed.slice(0, slash);
        repoPath = trimmed.slice(slash + 1);
      } else {
        host = trimmed;
        repoPath = '';
      }
    }
  }
  host = host.trim().toLowerCase().replace(/\/+$/, '');
  if (!host || !host.includes('.')) return { ok: false, error: `看不懂这个地址：${text}` };
  if (host.startsWith('-')) return { ok: false, error: `看不懂这个地址：${text}` };
  let segments = repoPath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (!segments.length) return { ok: false, error: '地址里没有用户名' };
  if (segments.length === 1) {
    segments = [segments[0]];
    return { ok: false, error: '地址里没有仓库名' };
  }
  let name = segments[segments.length - 1];
  if (name.endsWith('.git')) name = name.slice(0, -4);
  if (!name) return { ok: false, error: '地址里没有仓库名' };
  const owner = segments.slice(0, -1).join('/');
  const hostForUrl = port ? `${host}:${port}` : host;
  const canonicalPath = `${owner}/${name}`;
  const lowerHost = host;
  let hostTitle = host;
  if (lowerHost === 'github.com' || lowerHost.endsWith('.github.com')) hostTitle = 'GitHub';
  else if (lowerHost === 'gitee.com' || lowerHost.endsWith('.gitee.com')) hostTitle = 'Gitee';
  else if (lowerHost === 'gitlab.com' || lowerHost.endsWith('.gitlab.com')) hostTitle = 'GitLab';
  else if (lowerHost === 'bitbucket.org' || lowerHost.endsWith('.bitbucket.org')) hostTitle = 'Bitbucket';
  return {
    ok: true,
    host,
    domain: host,
    port: port ? Number(port) : null,
    owner,
    name,
    slug: canonicalPath,
    folderName: name,
    httpsURL: `https://${hostForUrl}/${owner}/${name}.git`,
    sshURL: port ? `ssh://git@${hostForUrl}/${owner}/${name}.git` : `git@${host}:${owner}/${name}.git`,
    webURL: `https://${hostForUrl}/${owner}/${name}`,
    hostTitle,
    raw: text
  };
}

// 从 ssh -T / ssh -v 的输出里抠平台账号名。
function accountNameFromOutput(output) {
  const hi = output.indexOf('Hi ');
  if (hi >= 0) {
    const tail = output.slice(hi + 3);
    const end = tail.search(/[!, \n]/);
    const name = (end >= 0 ? tail.slice(0, end) : tail).trim();
    if (name) return name;
  }
  const welcome = output.indexOf('Welcome to ');
  if (welcome >= 0) {
    const tail = output.slice(welcome + 'Welcome to '.length);
    const comma = tail.indexOf(',');
    if (comma >= 0) {
      const after = tail.slice(comma + 1).trim();
      const end = after.search(/[! \n]/);
      return (end >= 0 ? after.slice(0, end) : after).trim();
    }
  }
  return '';
}

function probeVerdict(output) {
  const text = String(output || '');
  const lower = text.toLowerCase();
  const base = {};
  if (lower.includes('successfully authenticated') || lower.includes('welcome to') || lower.includes("you've successfully authenticated")) {
    return { ...base, ok: true, message: '平台认这把钥匙', account: accountNameFromOutput(text) };
  }
  const offered = /Offering public key:/.test(text);
  if (lower.includes('permission denied')) {
    return {
      ...base,
      ok: false,
      message: offered ? '平台不认这把钥匙。把公钥加到平台账号的 SSH 设置里再试' : '平台不认。它一把钥匙都没试过——检查一下是不是指定了不存在的密钥文件',
      account: ''
    };
  }
  if (lower.includes('could not resolve hostname') || lower.includes('nodename nor servname')) {
    return { ...base, ok: false, message: '域名解析不了，检查网络或代理设置', account: '' };
  }
  if (lower.includes('operation timed out') || lower.includes('connection timed out') || (lower.includes('connect to host') && lower.includes('timed out'))) {
    return { ...base, ok: false, message: '连接超时，网络到不了这个主机', account: '' };
  }
  if (lower.includes('connection refused')) return { ...base, ok: false, message: '对方拒绝连接，端口可能不对', account: '' };
  if (lower.includes('host key verification failed')) return { ...base, ok: false, message: '主机指纹变了，先确认是不是你想连的机器', account: '' };
  const cleaned = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 3).join('\n');
  return { ...base, ok: false, message: cleaned || '没有收到回应', account: '' };
}

const PLATFORM_LINKS = {
  'github.com': { ssh: 'https://github.com/settings/ssh/new', token: 'https://github.com/settings/tokens/new?scopes=repo&description=Seraphim' },
  'gitee.com': { ssh: 'https://gitee.com/profile/sshkeys', token: 'https://gitee.com/profile/personal_access_tokens' },
  'gitlab.com': { ssh: 'https://gitlab.com/-/user_settings/ssh_keys', token: 'https://gitlab.com/-/user_settings/personal_access_tokens' },
  'bitbucket.org': { ssh: 'https://bitbucket.org/account/settings/ssh-keys/', token: 'https://bitbucket.org/account/settings/app-passwords/' }
};

module.exports = function register(ctx) {
  const home = ctx.home || os.homedir();
  const store = ctx.storage('git');
  const activeTasks = new Map();
  const sshDir = () => path.join(home, '.ssh');

  function emit(taskId, kind, type, extra = {}) {
    if (!taskId || typeof ctx.sendEvent !== 'function') return;
    try {
      ctx.sendEvent('git.event', { taskId, kind, type, ...extra });
    } catch { /* 窗口可能已经关了，进度事件丢了不影响结果 */ }
  }

  function recordAccounts(list) {
    return list.map(({ token, ...rest }) => rest);
  }

  function readAccounts() {
    const data = store.read();
    return Array.isArray(data?.accounts) ? data.accounts : [];
  }

  function writeAccounts(accounts) {
    store.write({ accounts });
  }

  function accountForRemote(remoteUrl) {
    const match = String(remoteUrl || '').match(/^https?:\/\/([^/]+)\//);
    if (!match) return null;
    const host = match[1].toLowerCase().replace(/:\d+$/, '');
    return readAccounts().filter((account) => account.host === host)
      .sort((a, b) => (b.username === 'x-access-token' ? 1 : 0) - (a.username === 'x-access-token' ? 1 : 0))[0] || null;
  }

  let askpassPath = '';
  function ensureAskpassScript() {
    if (askpassPath && fs.existsSync(askpassPath)) return askpassPath;
    const file = path.join(os.tmpdir(), `seraphim-git-askpass-${process.pid}.sh`);
    fs.writeFileSync(file, [
      '#!/bin/sh',
      'case "$1" in',
      '  *sername*) printf \'%s\\n\' "${SERAPHIM_GIT_USERNAME:-}" ;;',
      '  *) printf \'%s\\n\' "${SERAPHIM_GIT_PASSWORD:-}" ;;',
      'esac',
      ''
    ].join('\n'), { mode: 0o700 });
    try { fs.chmodSync(file, 0o700); } catch { /* 忽略 */ }
    askpassPath = file;
    return file;
  }

  // 认证信息只通过 askpass 脚本的环境变量传入，绝不进入 git 命令行 argv。
  function authArgs() { return []; }

  function authEnv(account) {
    if (!account || !account.token?.value) return {};
    const secret = account.token.encrypted
      ? ctx.safeStorage.decryptString(Buffer.from(account.token.value, 'base64'))
      : account.token.value;
    const username = account.username || (account.host === 'github.com' ? 'x-access-token' : 'oauth2');
    return {
      GIT_ASKPASS: ensureAskpassScript(),
      GIT_ASKPASS_REQUIRE: 'force',
      SERAPHIM_GIT_USERNAME: username,
      SERAPHIM_GIT_PASSWORD: secret
    };
  }

  const gitEnv = () => ({
    ...process.env,
    HOME: home,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C'
  });

  function git(args, options = {}) {
    return execFileAsync('git', args, { dir: options.dir, timeout: options.timeout, env: { ...gitEnv(), ...(options.env || {}) } });
  }

  function dirCheck(dir) {
    const target = String(dir || '').trim();
    if (!target || !fs.existsSync(target) || !fs.statSync(target).isDirectory()) throw new Error('请选择一个存在的目录');
    return path.resolve(target);
  }

  async function currentBranch(dir) {
    try {
      return (await git(['branch', '--show-current'], { dir })).trim() || null;
    } catch {
      return null;
    }
  }

  function keyNameOf(payload) {
    const name = String(payload.name || '').trim();
    if (!name || name.includes('/') || name.includes('\\') || name.startsWith('.')) throw new Error('密钥名称不合法');
    return name;
  }

  function listSshKeys() {
    const dir = sshDir();
    if (!fs.existsSync(dir)) return [];
    const keys = [];
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.pub')) continue;
      const full = path.join(dir, name);
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      if (!stat.isFile()) continue;
      const pubPath = `${full}.pub`;
      const hasPublic = fs.existsSync(pubPath);
      const isKey = name.startsWith('id_') || name.startsWith('ssh-') || hasPublic;
      if (!isKey) continue;
      let content;
      try { content = fs.readFileSync(full, 'utf8'); } catch { continue; }
      if (!content.includes('PRIVATE KEY')) continue;
      let pubText = '';
      if (hasPublic) {
        try { pubText = fs.readFileSync(pubPath, 'utf8'); } catch { /* 缺失按无公钥处理 */ }
      }
      const info = pubText ? parsePublicKeyText(pubText) : null;
      keys.push({
        name,
        path: full,
        publicPath: hasPublic ? pubPath : null,
        hasPublic,
        type: info?.type || 'unknown',
        bits: info?.bits || null,
        comment: info?.comment || '',
        sha256: info?.sha256 || null,
        md5: info?.md5 || null,
        fingerprint: info?.sha256 || null,
        publicKey: pubText.trim(),
        encrypted: content.includes('ENCRYPTED'),
        mode: (stat.mode & 0o777).toString(8)
      });
    }
    keys.sort((a, b) => a.name.localeCompare(b.name));
    return keys;
  }

  // 带进度输出、可取消的子进程执行。取消时 reject 的 error 带 canceled:true。
  function streamGit(args, options = {}) {
    const { dir, taskId = '', kind = '' } = options;
    return new Promise((resolve, reject) => {
      emit(taskId, kind, 'start', { args: args.join(' ') });
      let child;
      try {
        child = spawn('git', args, { cwd: dir, env: { ...gitEnv(), ...(options.env || {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        emit(taskId, kind, 'error', { ok: false, message: error.message });
        reject(error);
        return;
      }
      let stdout = '';
      let stderr = '';
      let canceled = false;
      let settled = false;
      let timer = null;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        if (taskId) activeTasks.delete(taskId);
      };
      const sendLine = (line) => {
        const text = String(line || '').trim();
        if (!text) return;
        const percentMatch = text.match(/(\d{1,3})%/);
        const percent = percentMatch ? Math.min(100, Number(percentMatch[1])) : null;
        emit(taskId, kind, 'line', { line: text, percent });
        if (percent != null) emit(taskId, kind, 'progress', { percent });
      };
      const attach = (stream, key) => {
        let buffer = '';
        stream.on('data', (chunk) => {
          const text = chunk.toString('utf8');
          if (key === 'stdout') stdout += text;
          else stderr += text;
          buffer += text;
          const parts = buffer.split(/[\r\n]+/);
          buffer = parts.pop() || '';
          for (const part of parts) sendLine(part);
        });
        stream.on('end', () => {
          if (buffer.trim()) sendLine(buffer);
          buffer = '';
        });
      };
      attach(child.stdout, 'stdout');
      attach(child.stderr, 'stderr');
      if (options.timeout) {
        timer = setTimeout(() => { try { child.kill('SIGTERM'); } catch { /* 已退出 */ } }, options.timeout);
      }
      if (taskId) {
        activeTasks.set(taskId, () => {
          canceled = true;
          try { child.kill('SIGTERM'); } catch { /* 已退出 */ }
          setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* 已退出 */ } }, 1500).unref?.();
        });
      }
      if (options.register) options.register(child);
      const finalize = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) {
          emit(taskId, kind, 'error', { ok: false, canceled: !!error.canceled, message: error.message });
          reject(error);
        } else {
          const done = { output: stdout, ...(options.extraDone || {}) };
          emit(taskId, kind, 'done', { ok: true, ...(options.extraDone || {}) });
          resolve(done);
        }
      };
      child.on('error', (error) => {
        const failure = new Error(error.message || 'git 没启动成功');
        failure.stdout = stdout;
        finalize(failure);
      });
      child.on('close', (code) => {
        if (canceled) {
          const failure = new Error('已取消');
          failure.canceled = true;
          failure.stdout = stdout;
          failure.stderr = stderr;
          finalize(failure);
          return;
        }
        if (code !== 0) {
          const message = String(stderr || stdout || 'git 命令失败').trim();
          const failure = new Error(message || 'git 命令失败');
          failure.stdout = stdout;
          failure.stderr = stderr;
          failure.code = code;
          finalize(failure);
          return;
        }
        finalize(null);
      });
    });
  }

  function identityState(dir) {
    const read = async (args, scopedDir) => {
      try {
        return (await git(args, scopedDir ? { dir: scopedDir } : {})).trim();
      } catch {
        return '';
      }
    };
    return (async () => {
      const globalName = await read(['config', '--global', '--get', 'user.name']);
      const globalEmail = await read(['config', '--global', '--get', 'user.email']);
      let localName = '';
      let localEmail = '';
      if (dir) {
        localName = await read(['config', '--local', '--get', 'user.name'], dir);
        localEmail = await read(['config', '--local', '--get', 'user.email'], dir);
      }
      const name = localName || globalName;
      const email = localEmail || globalEmail;
      return {
        dir: dir || null,
        global: { name: globalName, email: globalEmail },
        local: { name: localName, email: localEmail },
        effective: { name, email },
        needsIdentity: !name || !email
      };
    })();
  }

  function identityFailureMessage(message) {
    return /author identity unknown|unable to auto-detect email|empty ident name|please tell me who you are/i.test(String(message || ''))
      ? '还没有设置提交名字和邮箱，先在「推送身份」里填一下'
      : null;
  }

  function parseCloneArgs(payload) {
    const url = String(payload.url || '').trim();
    const dir = String(payload.dir || '').trim();
    if (!url || !dir) throw new Error('请填写仓库地址和目标目录');
    return { url, dir: path.resolve(dir) };
  }

  const actions = {
    async 'git.accounts'() {
      return { accounts: recordAccounts(readAccounts()) };
    },

    async 'git.account.save'(payload) {
      const host = String(payload.host || 'github.com').trim().toLowerCase();
      const name = String(payload.name || host).trim();
      const username = String(payload.username || (host === 'github.com' ? 'x-access-token' : 'oauth2')).trim();
      const token = String(payload.token || '').trim();
      if (!token) throw new Error('请填写访问令牌');
      if (!host) throw new Error('请填写平台域名');
      const accounts = readAccounts();
      const id = payload.id || crypto.randomUUID();
      let stored;
      if (ctx.safeStorage.isEncryptionAvailable()) {
        stored = { value: ctx.safeStorage.encryptString(token).toString('base64'), encrypted: true };
      } else {
        stored = { value: token, encrypted: false };
      }
      const account = {
        id,
        name,
        host,
        username,
        token: stored,
        createdAt: new Date().toISOString()
      };
      const index = accounts.findIndex((item) => item.id === id);
      if (index >= 0) accounts[index] = account;
      else accounts.unshift(account);
      writeAccounts(accounts);
      return { accounts: recordAccounts(accounts) };
    },

    async 'git.account.remove'(payload) {
      const id = String(payload.id || '');
      const accounts = readAccounts().filter((account) => account.id !== id);
      writeAccounts(accounts);
      return { accounts: recordAccounts(accounts) };
    },

    async 'git.status'(payload) {
      const dir = dirCheck(payload.dir);
      try {
        const status = parseStatus(await git(['status', '--porcelain=v1', '-b'], { dir }));
        let remotes = [];
        try {
          remotes = (await git(['remote', '-v'], { dir })).split(/\r?\n/).filter(Boolean);
        } catch { remotes = []; }
        let root = dir;
        try { root = path.resolve(await git(['rev-parse', '--show-toplevel'], { dir }), '') || dir; } catch { /* 用传入目录 */ }
        root = root.trim();
        return { status, remotes, root, isRepo: true };
      } catch {
        return { isRepo: false, message: '这里还不是 Git 仓库', root: dir };
      }
    },

    async 'git.init'(payload) {
      const dir = dirCheck(payload.dir);
      let branch = 'main';
      try {
        const version = await git(['--version']);
        const match = version.match(/(\d+)\.(\d+)/);
        if (match && Number(match[1]) < 2) branch = 'master';
      } catch { /* 沿用 main */ }
      const output = await git(['init', '-b', branch], { dir });
      return { output, branch };
    },

    async 'git.version'() {
      try {
        const output = (await execFileAsync('git', ['--version'], { timeout: 5000 })).trim();
        return { ok: true, version: output, message: output };
      } catch (error) {
        return { ok: false, version: '', message: error?.message || '找不到 git 命令' };
      }
    },

    async 'git.log'(payload) {
      const dir = dirCheck(payload.dir);
      const limit = Math.max(1, Math.min(200, Number(payload.limit) || 15));
      try {
        const raw = await git(['log', `-n`, String(limit), '--pretty=format:%H%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%D'], { dir });
        return { commits: parseLog(raw) };
      } catch (error) {
        // 刚 init 的仓库还没有提交，git log 会失败，这不是错误。
        if (/does not have any commits yet|unknown revision|bad default revision|your current branch .* does not have any commits/i.test(String(error.message || ''))) {
          return { commits: [] };
        }
        throw error;
      }
    },

    async 'git.diff'(payload) {
      const dir = dirCheck(payload.dir);
      const file = payload.file ? String(payload.file) : '';
      const args = ['diff'];
      if (payload.staged) args.push('--cached');
      if (file) args.push('--', file);
      const diff = await git(args, { dir });
      return { diff: diff || '' };
    },

    async 'git.stage'(payload) {
      const dir = dirCheck(payload.dir);
      const files = Array.isArray(payload.files) && payload.files.length ? payload.files.map(String) : null;
      const args = ['add'];
      if (files) args.push('--', ...files);
      else args.push('-A');
      await git(args, { dir });
      return { ok: true };
    },

    async 'git.unstage'(payload) {
      const dir = dirCheck(payload.dir);
      const files = Array.isArray(payload.files) && payload.files.length ? payload.files.map(String) : null;
      try {
        if (files) await git(['restore', '--staged', '--', ...files], { dir });
        else await git(['restore', '--staged', '.'], { dir });
      } catch {
        if (files) await git(['reset', 'HEAD', '--', ...files], { dir });
        else await git(['reset', 'HEAD'], { dir });
      }
      return { ok: true };
    },

    async 'git.commit'(payload) {
      const dir = dirCheck(payload.dir);
      const message = String(payload.message || '').trim();
      if (!message) throw new Error('请填写提交信息');
      try {
        const output = await git(['commit', '-m', message], { dir });
        let shortHash = '';
        try { shortHash = (await git(['rev-parse', '--short', 'HEAD'], { dir })).trim(); } catch { shortHash = ''; }
        return { ok: true, shortHash, output };
      } catch (error) {
        const friendly = identityFailureMessage(error.message);
        if (friendly) throw new Error(friendly);
        throw error;
      }
    },

    async 'git.branches'(payload) {
      const dir = dirCheck(payload.dir);
      const branches = parseBranches(await git(['branch', '-vv'], { dir }));
      return { branches };
    },

    async 'git.checkout'(payload) {
      const dir = dirCheck(payload.dir);
      const branch = String(payload.branch || '').trim();
      if (!branch) throw new Error('请选择要切换的分支');
      if (branch.startsWith('-')) throw new Error('分支名不合法');
      await git(['checkout', branch], { dir });
      return { ok: true, branch };
    },

    async 'git.newBranch'(payload) {
      const dir = dirCheck(payload.dir);
      const branch = String(payload.branch || '').trim();
      if (!branch) throw new Error('请填写新分支名');
      if (branch.startsWith('-') || /\s/.test(branch)) throw new Error('分支名不合法');
      await git(['checkout', '-b', branch], { dir });
      return { ok: true, branch };
    },

    async 'git.remote'(payload) {
      const dir = dirCheck(payload.dir);
      const url = String(payload.url || '').trim();
      if (!url) throw new Error('请填写远程仓库地址');
      const remote = String(payload.remote || 'origin').trim() || 'origin';
      if (remote.startsWith('-')) throw new Error('远程名不合法');
      let exists = false;
      try {
        const list = await git(['remote'], { dir });
        exists = list.split(/\r?\n/).map((line) => line.trim()).includes(remote);
      } catch { exists = false; }
      if (exists) await git(['remote', 'set-url', remote, url], { dir });
      else await git(['remote', 'add', remote, url], { dir });
      return { ok: true, remote, url };
    },

    async 'git.pull'(payload) {
      const dir = dirCheck(payload.dir);
      const remote = String(payload.remote || '').trim() || null;
      let branch = String(payload.branch || '').trim() || null;
      if (remote && (remote.startsWith('-') || /\s/.test(remote))) throw new Error('远程名不合法');
      if (branch && (branch.startsWith('-') || /\s/.test(branch))) throw new Error('分支名不合法');
      const taskId = payload.taskId ? String(payload.taskId) : '';
      let account = null;
      try {
        account = accountForRemote(await git(['remote', 'get-url', remote || 'origin'], { dir }));
      } catch { account = null; }
      const args = ['pull', '--ff-only'];
      if (remote) {
        if (!branch) branch = await currentBranch(dir);
        args.push(remote);
        if (branch) args.push(branch);
      }
      if (branch && branch.startsWith('-')) throw new Error('分支名不合法');
      const done = await streamGit(args, { dir, taskId, kind: 'pull', env: authEnv(account), extraDone: {} });
      return { output: done.output ?? (done.stdout || ''), pulled: true };
    },

    async 'git.push'(payload) {
      const dir = dirCheck(payload.dir);
      const remote = String(payload.remote || '').trim() || 'origin';
      let branch = String(payload.branch || '').trim() || null;
      if (remote.startsWith('-') || /\s/.test(remote)) throw new Error('远程名不合法');
      if (branch && (branch.startsWith('-') || /\s/.test(branch))) throw new Error('分支名不合法');
      if (!branch) branch = await currentBranch(dir);
      if (branch && (branch.startsWith('-') || /\s/.test(branch))) throw new Error('分支名不合法');
      const taskId = payload.taskId ? String(payload.taskId) : '';
      let account = null;
      try {
        account = accountForRemote(await git(['remote', 'get-url', remote], { dir }));
      } catch { account = null; }
      const env = authEnv(account);
      const setUpstream = payload.setUpstream !== false;
      const pushArgs = ['push'];
      if (setUpstream) pushArgs.push('-u');
      pushArgs.push(remote);
      if (branch) pushArgs.push(branch);
      const pullArgs = ['pull', '--ff-only', remote];
      if (branch) pullArgs.push(branch);
      const retryable = (message) => /non-fast-forward|rejected|fetch first|failed to push some refs|updates were rejected|behind/i.test(String(message || ''));
      let pulled = false;
      if (payload.pullFirst) {
        await streamGit(pullArgs, { dir, taskId, kind: 'pull', env });
        pulled = true;
      }
      try {
        const result = await streamGit(pushArgs, { dir, taskId, kind: 'push', env });
        return { output: result.output ?? '', pulled };
      } catch (error) {
        if (error.canceled) throw error;
        if (!pulled && retryable(error.message) && (payload.pullThenRetry || payload.autoPull)) {
          await streamGit(pullArgs, { dir, taskId, kind: 'pull', env });
          const result = await streamGit(pushArgs, { dir, taskId, kind: 'push', env });
          return { output: result.output ?? '', pulled: true, retried: true };
        }
        const hint = retryable(error.message)
          ? '远程有你本地没有的提交，先拉取再推一次'
          : null;
        if (hint) throw new Error(`${hint}\n${error.message}`);
        throw error;
      }
    },

    async 'git.clone'(payload) {
      const { url, dir } = parseCloneArgs(payload);
      const parent = path.dirname(dir);
      fs.mkdirSync(parent, { recursive: true });
      if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error('目标目录已经存在而且不是空的');
      const taskId = payload.taskId ? String(payload.taskId) : '';
      const depth = Number(payload.depth);
      let account = null;
      try { account = accountForRemote(url); } catch { account = null; }
      const args = ['clone', '--progress'];
      if (Number.isFinite(depth) && depth > 0) args.push('--depth', String(Math.floor(depth)));
      if (payload.branch) args.push('--branch', String(payload.branch));
      args.push(url, dir);
      const result = await streamGit(args, { dir: parent, taskId, kind: 'clone', env: authEnv(account), extraDone: { dir } });
      return { output: result.output ?? '', dir, url, name: path.basename(dir) };
    },

    async 'git.cancel'(payload) {
      const taskId = payload.taskId ? String(payload.taskId) : '';
      if (!taskId) {
        let canceled = 0;
        for (const cancel of activeTasks.values()) { cancel(); canceled += 1; }
        return { ok: true, canceled: canceled > 0, count: canceled };
      }
      const cancel = activeTasks.get(taskId);
      if (!cancel) return { ok: true, canceled: false };
      cancel();
      return { ok: true, canceled: true };
    },

    async 'git.config'(payload) {
      const dir = dirCheck(payload.dir);
      const read = async (key) => {
        try { return (await git(['config', '--get', key], { dir })).trim(); } catch { return ''; }
      };
      const config = {
        'user.name': await read('user.name'),
        'user.email': await read('user.email'),
        'core.editor': await read('core.editor')
      };
      return { config };
    },

    async 'git.parseUrl'(payload) {
      return parseRepoUrl(payload.url);
    },

    // 给地址推一个不重名的目标目录，克隆页在点按钮前先展示给用户看。
    async 'git.suggestDir'(payload) {
      const parsed = parseRepoUrl(payload.url);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      const parent = path.resolve(String(payload.parent || '').trim() || home);
      let dir = path.join(parent, parsed.folderName);
      if (fs.existsSync(dir)) {
        let index = 2;
        while (fs.existsSync(`${dir}-${index}`)) index += 1;
        dir = `${dir}-${index}`;
      }
      return { ok: true, parent, dir, name: parsed.folderName, exists: fs.existsSync(dir), hostTitle: parsed.hostTitle, slug: parsed.slug };
    },

    async 'git.identity'(payload) {
      const dir = payload.dir ? dirCheck(payload.dir) : '';
      return identityState(dir);
    },

    async 'git.identity.save'(payload) {
      const name = String(payload.name || '').trim();
      const email = String(payload.email || '').trim();
      if (!name) throw new Error('请填写名字');
      if (!email) throw new Error('请填写邮箱');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('邮箱格式不太对');
      if (/[\r\n]/.test(name) || /[\r\n]/.test(email)) throw new Error('名字或邮箱里不能有换行');
      const scope = payload.scope === 'local' || payload.scope === 'global'
        ? payload.scope
        : (payload.global === false ? 'local' : 'global');
      let dir = '';
      if (scope === 'local') {
        dir = dirCheck(payload.dir);
        await git(['config', '--local', 'user.name', name], { dir });
        await git(['config', '--local', 'user.email', email], { dir });
      } else {
        dir = payload.dir ? dirCheck(payload.dir) : '';
        await git(['config', '--global', 'user.name', name]);
        await git(['config', '--global', 'user.email', email]);
      }
      const state = await identityState(dir);
      return { ...state, ok: true, scope };
    },

    async 'git.ssh.list'() {
      const dir = sshDir();
      return { dir, exists: fs.existsSync(dir), keys: listSshKeys() };
    },

    async 'git.ssh.generate'(payload) {
      const dir = sshDir();
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      try { fs.chmodSync(dir, 0o700); } catch { /* 忽略 */ }
      const name = keyNameOf({ name: payload.name || 'id_ed25519' });
      const target = path.join(dir, name);
      if (fs.existsSync(target)) throw new Error(`同名密钥已存在：${name}`);
      try {
        let hostname = 'localhost';
        let username = 'user';
        try { hostname = os.hostname(); } catch { /* 用默认 */ }
        try { username = os.userInfo().username; } catch { /* 用默认 */ }
        const comment = String(payload.comment || `${username}@${hostname}`).trim();
        const args = ['-t', 'ed25519', '-f', target, '-N', String(payload.passphrase || ''), '-C', comment];
        await execFileAsync('ssh-keygen', args, { timeout: 30000 });
        try { fs.chmodSync(target, 0o600); } catch { /* 忽略 */ }
        const pubPath = `${target}.pub`;
        if (fs.existsSync(pubPath)) { try { fs.chmodSync(pubPath, 0o644); } catch { /* 忽略 */ } }
        const publicKey = fs.existsSync(pubPath) ? fs.readFileSync(pubPath, 'utf8').trim() : '';
        const info = parsePublicKeyText(publicKey);
        return {
          name,
          path: target,
          publicPath: pubPath,
          publicKey,
          type: info?.type || 'ssh-ed25519',
          bits: info?.bits || 256,
          fingerprint: info?.sha256 || null,
          sha256: info?.sha256 || null,
          comment: info?.comment || comment
        };
      } catch (error) {
        try { fs.rmSync(target, { force: true }); } catch { /* 忽略 */ }
        try { fs.rmSync(`${target}.pub`, { force: true }); } catch { /* 忽略 */ }
        const text = String(error.message || '');
        const lower = text.toLowerCase();
        if (lower.includes('permission denied')) throw new Error('没有权限写 ~/.ssh，检查一下目录权限');
        if (lower.includes('no such file or directory')) throw new Error('目标目录不存在');
        throw new Error(text.split(/\r?\n/).filter(Boolean).slice(0, 3).join('\n') || '生成密钥失败');
      }
    },

    async 'git.ssh.test'(payload) {
      const host = String(payload.host || 'github.com').trim().toLowerCase();
      if (!host) throw new Error('先填个主机名');
      if (/[\s@]/.test(host) || host.startsWith('-')) throw new Error('主机名不合法');
      const port = /^\d+$/.test(String(payload.port || '')) ? Number(payload.port) : 22;
      const user = String(payload.user || 'git').trim() || 'git';
      let keyPath = null;
      let keyName = null;
      if (payload.name || payload.key) {
        keyName = keyNameOf({ name: payload.name || payload.key });
        keyPath = path.join(sshDir(), keyName);
        if (!fs.existsSync(keyPath)) throw new Error('找不到这个密钥');
      }
      const args = ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=12'];
      if (keyPath) args.push('-o', 'IdentitiesOnly=yes', '-i', keyPath);
      if (port !== 22) args.push('-p', String(port));
      args.push(`${user}@${host}`);
      const result = await new Promise((resolve) => {
        execFile('ssh', args, { timeout: 30000, env: { ...process.env, SSH_ASKPASS_REQUIRE: 'never' }, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
          resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
        });
      });
      const output = `${result.stdout}${result.stderr}`;
      const verdict = probeVerdict(output);
      return { ...verdict, host, port, key: keyName, output, rawOutput: output };
    },

    async 'git.openPath'(payload) {
      const target = String(payload.path || '').trim();
      if (!target) throw new Error('请选择要打开的目录');
      if (!fs.existsSync(target)) throw new Error('这个目录不存在');
      if (typeof ctx.shell?.openPath !== 'function') throw new Error('当前环境不支持打开文件夹');
      const failure = await ctx.shell.openPath(target);
      if (failure) throw new Error(String(failure));
      return { ok: true, path: target };
    },

    async 'git.reveal'(payload) {
      const target = String(payload.path || '').trim();
      if (!target) throw new Error('请选择要显示的目录');
      if (!fs.existsSync(target)) throw new Error('这个目录不存在');
      if (typeof ctx.shell?.showItemInFolder === 'function') ctx.shell.showItemInFolder(target);
      else if (typeof ctx.shell?.openPath === 'function') await ctx.shell.openPath(target);
      else throw new Error('当前环境不支持在文件管理器中显示');
      return { ok: true, path: target };
    },

    async 'git.openUrl'(payload) {
      const url = String(payload.url || '').trim();
      if (!/^https?:\/\//i.test(url)) throw new Error('只支持打开 http/https 地址');
      if (typeof ctx.shell?.openExternal !== 'function') throw new Error('当前环境不支持打开浏览器');
      await ctx.shell.openExternal(url);
      return { ok: true, url };
    },

    async 'git.openPlatform'(payload) {
      const host = String(payload.host || 'github.com').trim().toLowerCase();
      if (!host) throw new Error('请填写平台域名');
      const kind = payload.kind === 'token' ? 'token' : 'ssh';
      const entry = PLATFORM_LINKS[host];
      const url = entry ? entry[kind] : `https://${host}`;
      if (typeof ctx.shell?.openExternal !== 'function') throw new Error('当前环境不支持打开浏览器');
      await ctx.shell.openExternal(url);
      return { ok: true, url, generic: !entry };
    }
  };

  if (typeof ctx.onDispose === 'function') {
    ctx.onDispose(() => {
      for (const cancel of activeTasks.values()) {
        try { cancel(); } catch { /* 忽略 */ }
      }
      activeTasks.clear();
    });
  }

  return actions;
};
