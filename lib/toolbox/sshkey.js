const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

// 统一的子进程封装：默认失败即抛错，允许调用方拿原始退出码的场景用 exec()。
function exec(command, args, options = {}) {
  return new Promise((resolve) => {
    execFile(command, args, {
      timeout: options.timeout || 15000,
      maxBuffer: 8 * 1024 * 1024,
      env: options.env ? { ...process.env, ...options.env } : process.env
    }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({ ok: !error, code, stdout: String(stdout || ''), stderr: String(stderr || ''), error });
    });
  });
}

async function run(command, args, options = {}) {
  const result = await exec(command, args, options);
  if (!result.ok) {
    const error = new Error(String(result.stderr || result.stdout || result.error?.message || '命令执行失败').trim());
    error.stdout = result.stdout;
    error.stderr = result.stderr;
    error.code = result.code;
    throw error;
  }
  return { stdout: result.stdout, stderr: result.stderr };
}

const KEY_TYPE_RE = /^(ssh-(?:rsa|dss|ed25519)|ecdsa-sha2-nistp(?:256|384|521)|sk-(?:ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com)$/;

function keyTypeLike(token) {
  return KEY_TYPE_RE.test(token) || /^(ssh-|ecdsa-sha2-|sk-)/.test(token);
}

// 从 SSH 公钥二进制里按「长度 + 内容」把 RSA 模数读出来算位宽，其余算法直接查表。
function bitLength(type, blob) {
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
  if (!skip()) return 0; // 算法名 "ssh-rsa"
  if (!skip()) return 0; // 指数 e
  const modulus = skip();
  if (!modulus) return 0;
  let index = 0;
  while (index < modulus.length && modulus[index] === 0) index += 1;
  if (index >= modulus.length) return 0;
  const leadBits = 32 - Math.clz32(modulus[index]);
  return (modulus.length - index - 1) * 8 + leadBits;
}

// 解析一行公钥：支持裸公钥、known_hosts 行（主机名在前）和带选项的 authorized_keys 行。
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
    if (!keyTypeLike(type)) continue;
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
  const sha256 = `SHA256:${crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
  const md5 = `MD5:${crypto.createHash('md5').update(blob).digest('hex').match(/../g).join(':')}`;
  return {
    type,
    bits: bitLength(type, blob) || 0,
    sha256,
    md5,
    comment: tokens.slice(blobIndex + 1).join(' '),
    blobText: tokens[blobIndex],
    raw: line
  };
}

function friendlyKeygenError(raw) {
  const text = String(raw || '').trim();
  if (!text) return '命令没有返回内容';
  const lower = text.toLowerCase();
  if (lower.includes('permission denied')) return '没有权限写这个位置，检查一下 ~/.ssh 的权限';
  if (lower.includes('no such file or directory')) return '目标目录不存在';
  if (lower.includes('invalid filename') || (lower.includes('invalid') && lower.includes('name'))) return '文件名不合适，换个名字再试';
  if (lower.includes('bad permissions')) return '文件权限有问题，先到「权限体检」里修一下';
  if (lower.includes('incorrect passphrase') || lower.includes('passphrase')) return '这把私钥有密码短语，需要先解锁';
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 3).join('\n');
}

function agentFailureText(raw) {
  const text = String(raw || '').trim();
  const lower = text.toLowerCase();
  if (lower.includes('could not open a connection') || lower.includes('no such file or directory') || lower.includes('error connecting to agent')) {
    return '没有可用的 ssh-agent，先在终端里启动它：eval "$(ssh-agent -s)"';
  }
  if (lower.includes('the agent has no identities')) return 'agent 里还没有加载任何密钥';
  if (lower.includes('refused') || lower.includes('denied')) return friendlyKeygenError(text);
  return text || 'ssh-add 没有正常结束';
}

// 解析 ssh -v 的输出，各家平台的说法不一样。
function firstMatch(text, marker) {
  for (const line of String(text || '').split(/\r?\n/)) {
    const index = line.indexOf(marker);
    if (index < 0) continue;
    const value = line.slice(index + marker.length).trim();
    if (value) return value;
  }
  return null;
}

function shortenPath(text) {
  return String(text || '').trim().split(/\s+/).map((piece) => (piece.startsWith('/') ? path.basename(piece) : piece)).join(' ');
}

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

function firstLines(text, count = 3) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, count).join('\n');
}

const PLATFORM_LINKS = {
  'github.com': { ssh: 'https://github.com/settings/ssh/new', token: 'https://github.com/settings/tokens/new?scopes=repo&description=Seraphim' },
  'gitee.com': { ssh: 'https://gitee.com/profile/sshkeys', token: 'https://gitee.com/profile/personal_access_tokens' },
  'gitlab.com': { ssh: 'https://gitlab.com/-/user_settings/ssh_keys', token: 'https://gitlab.com/-/user_settings/personal_access_tokens' },
  'bitbucket.org': { ssh: 'https://bitbucket.org/account/settings/ssh-keys/', token: 'https://bitbucket.org/account/settings/app-passwords/' }
};

module.exports = function register(ctx) {
  const home = ctx.home || os.homedir();
  const sshDir = () => path.join(home, '.ssh');
  const chmodText = (mode) => (mode == null ? '读不到' : mode.toString(8).padStart(3, '0'));
  const expandTilde = (value) => (value === '~' ? home : value.startsWith('~/') ? path.join(home, value.slice(2)) : value);

  function identityExists(file) {
    const raw = String(file || '').replace(/^"|"$/g, '').trim();
    if (!raw) return false;
    const candidates = [raw, expandTilde(raw)];
    if (!path.isAbsolute(raw)) candidates.push(path.join(sshDir(), raw), path.join(home, raw));
    return candidates.some((candidate) => { try { return fs.existsSync(candidate); } catch { return false; } });
  }

  function listKeys() {
    const dir = sshDir();
    if (!fs.existsSync(dir)) return [];
    const names = fs.readdirSync(dir);
    const entries = [];
    for (const name of names) {
      const full = path.join(dir, name);
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      if (!stat.isFile()) continue;
      if (name.endsWith('.pub')) continue;
      const pubPath = `${full}.pub`;
      const knownPrefixes = ['id_', 'ssh-'];
      const isKey = knownPrefixes.some((prefix) => name.startsWith(prefix)) || fs.existsSync(pubPath);
      if (!isKey) continue;
      let content;
      try { content = fs.readFileSync(full, 'utf8'); } catch { continue; }
      if (!content.includes('PRIVATE KEY')) continue;
      const hasPublic = fs.existsSync(pubPath);
      let pubText = '';
      if (hasPublic) {
        try { pubText = fs.readFileSync(pubPath, 'utf8'); } catch { /* 公钥读不出来就当作缺失 */ }
      }
      const info = pubText ? parsePublicKeyText(pubText) : null;
      const encrypted = content.includes('ENCRYPTED');
      let publicMode = null;
      if (hasPublic) {
        try { publicMode = (fs.statSync(pubPath).mode & 0o777).toString(8); } catch { publicMode = null; }
      }
      entries.push({
        name,
        path: full,
        publicPath: hasPublic ? pubPath : null,
        hasPublic,
        mode: (stat.mode & 0o777).toString(8),
        publicMode,
        encrypted,
        lockState: encrypted ? 'passphrase' : 'unlocked',
        type: info?.type || 'unknown',
        bits: info?.bits || null,
        fingerprint: info?.sha256 || null,
        sha256: info?.sha256 || null,
        md5: info?.md5 || null,
        comment: info?.comment || '',
        publicKey: pubText.trim(),
        size: stat.size,
        createdAt: (stat.birthtime && stat.birthtime.getTime() > 0 ? stat.birthtime : stat.mtime).toISOString(),
        modifiedAt: stat.mtime.toISOString()
      });
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    return entries;
  }

  function parseConfigBlocks(content) {
    const blocks = [];
    const lines = String(content || '').split(/\r?\n/);
    let pending = null;
    let globalValues = [];
    let globalLine = 0;

    const makeBlock = (lineNumber, patterns, values, isGlobal) => {
      const first = (key) => { const hit = values.find((item) => item[0] === key); return hit ? hit[1] : null; };
      const identityFiles = values.filter((item) => item[0] === 'identityfile').map((item) => item[1]);
      const proxyJump = first('proxyjump') || first('proxycommand');
      const forward = String(first('forwardagent') || 'no').toLowerCase();
      const portText = first('port');
      const port = portText && /^\d+$/.test(portText) ? Number(portText) : null;
      const missingIdentityFiles = identityFiles.filter((file) => !identityExists(file));
      const summaryParts = [];
      if (first('hostname')) summaryParts.push(first('hostname'));
      if (first('user')) summaryParts.push(`用户 ${first('user')}`);
      if (port && port !== 22) summaryParts.push(`端口 ${port}`);
      if (identityFiles.length) summaryParts.push(`钥匙 ${identityFiles.length} 把`);
      if (proxyJump) summaryParts.push(`跳板 ${proxyJump}`);
      return {
        id: blocks.length,
        lineNumber,
        patterns,
        hostName: first('hostname') || null,
        user: first('user') || null,
        port,
        identityFiles,
        proxyJump: proxyJump || null,
        forwardAgent: forward === 'yes' || forward === 'true',
        isGlobal,
        title: isGlobal ? '全局默认' : patterns.join('、'),
        summary: summaryParts.length ? summaryParts.join(' · ') : '（没有额外设置）',
        missingIdentityFiles
      };
    };
    const flush = () => {
      if (pending) {
        blocks.push(makeBlock(pending.line, pending.patterns, pending.values, false));
        pending = null;
      } else if (globalValues.length) {
        blocks.push(makeBlock(globalLine, [], globalValues, true));
        globalValues = [];
      }
    };

    lines.forEach((rawLine, index) => {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) return;
      const body = line.split('#')[0].trim();
      if (!body) return;
      const pieces = body.split(/\s+/);
      const keyword = pieces[0];
      const args = pieces.slice(1);
      const key = keyword.toLowerCase();
      if (key === 'host') {
        flush();
        if (globalValues.length) {
          blocks.push(makeBlock(globalLine, [], globalValues, true));
          globalValues = [];
        }
        pending = { line: index + 1, patterns: args, values: [] };
        return;
      }
      if (!args.length) return;
      const value = args.join(' ');
      if (pending) {
        pending.values.push([key, value]);
      } else {
        if (!globalValues.length) globalLine = index + 1;
        globalValues.push([key, value]);
      }
    });
    flush();
    return blocks;
  }

  function auditPermissions() {
    const dir = sshDir();
    const reports = [];
    const add = (kind, target, reportPath, label, expected, actual, level, reason) => {
      reports.push({
        kind,
        target,
        path: reportPath,
        label,
        expected,
        actual,
        expectedText: chmodText(expected),
        actualText: chmodText(actual),
        level,
        reason,
        problem: level !== 'ok',
        canFix: actual != null && actual !== expected
      });
    };
    if (fs.existsSync(dir)) {
      let actual = null;
      try { actual = fs.statSync(dir).mode & 0o777; } catch { actual = null; }
      const loose = (actual ?? 0) & 0o077 ? true : false;
      add('dir', null, dir, '.ssh 目录', 0o700, actual, loose ? 'critical' : 'ok',
        loose ? '别的用户能进这个目录，ssh 会因为目录权限太松而拒绝使用里面的私钥' : '只有你能访问');
    }
    for (const key of listKeys()) {
      let actual = null;
      try { actual = fs.statSync(key.path).mode & 0o777; } catch { actual = null; }
      const loose = (actual ?? 0) & 0o077 ? true : false;
      add('private', key.name, key.path, `私钥 ${key.name}`, 0o600, actual, loose ? 'critical' : 'ok',
        loose ? `私钥权限是 ${chmodText(actual)}，太开了。ssh 会报 “Permissions … are too open” 然后不用它` : '只有你能读');
      if (key.hasPublic && key.publicPath) {
        let publicActual = null;
        try { publicActual = fs.statSync(key.publicPath).mode & 0o777; } catch { publicActual = null; }
        const odd = (publicActual ?? 0) & 0o022 ? true : false;
        add('public', key.name, key.publicPath, `公钥 ${key.name}.pub`, 0o644, publicActual, odd ? 'warning' : 'ok',
          odd ? '公钥谁都能读，但别让人能改它' : '正常');
      }
    }
    for (const name of ['config', 'authorized_keys']) {
      const file = path.join(dir, name);
      if (!fs.existsSync(file)) continue;
      let actual = null;
      try { actual = fs.statSync(file).mode & 0o777; } catch { actual = null; }
      const loose = (actual ?? 0) & 0o077 ? true : false;
      add(name, null, file, name, 0o600, actual, loose ? 'warning' : 'ok',
        loose ? (name === 'authorized_keys' ? '同组或其他人能改它，等于能把别人的钥匙塞进来' : '配置里有主机名和用户名，别让其他人读到') : '正常');
    }
    const knownHosts = path.join(dir, 'known_hosts');
    if (fs.existsSync(knownHosts)) {
      let actual = null;
      try { actual = fs.statSync(knownHosts).mode & 0o777; } catch { actual = null; }
      const odd = (actual ?? 0) & 0o022 ? true : false;
      add('known_hosts', null, knownHosts, 'known_hosts', 0o644, actual, odd ? 'warning' : 'ok',
        odd ? '别让其他人能改，不然主机指纹会被替换' : '正常');
    }
    return reports;
  }

  // 只允许操作 ~/.ssh 目录内的条目，防止名称注入路径。
  function keyName(payload) {
    const name = String(payload.name || '');
    if (!name || name.includes('/') || name.includes('\\')) throw new Error('密钥名称不合法');
    return name;
  }

  function agentArgs(payload) {
    const names = [];
    if (Array.isArray(payload.names)) names.push(...payload.names);
    if (payload.name) names.push(payload.name);
    const paths = names.map((name) => {
      const clean = keyName({ name });
      const full = path.join(sshDir(), clean);
      if (!fs.existsSync(full)) throw new Error(`找不到密钥 ${clean}`);
      return full;
    });
    return paths;
  }

  function probeTarget(payload) {
    let identityFile = null;
    if (payload.name) {
      const clean = keyName(payload);
      const full = path.join(sshDir(), clean);
      if (!fs.existsSync(full)) throw new Error('找不到这个密钥');
      identityFile = full;
    } else if (payload.identityFile) {
      identityFile = String(payload.identityFile);
      if (!fs.existsSync(identityFile)) throw new Error('找不到这个密钥文件');
    }
    return identityFile;
  }

  return {
    async 'sshkey.list'() {
      const dir = sshDir();
      return { dir, exists: fs.existsSync(dir), keys: listKeys() };
    },

    async 'sshkey.inspect'(payload) {
      const name = keyName(payload);
      const full = path.join(sshDir(), name);
      if (!fs.existsSync(full)) throw new Error('找不到这个密钥');
      const content = fs.readFileSync(full, 'utf8');
      const pubPath = `${full}.pub`;
      const hasPublic = fs.existsSync(pubPath);
      const pub = hasPublic ? fs.readFileSync(pubPath, 'utf8') : '';
      const info = pub ? parsePublicKeyText(pub) : null;
      let fingerprint = info?.sha256 || null;
      try {
        const result = await run('ssh-keygen', ['-lf', full, '-E', 'sha256']);
        fingerprint = result.stdout.trim() || fingerprint;
      } catch { /* 没有 ssh-keygen 时用自算指纹 */ }
      const stat = fs.statSync(full);
      let publicMode = null;
      if (hasPublic) {
        try { publicMode = (fs.statSync(pubPath).mode & 0o777).toString(8); } catch { publicMode = null; }
      }
      const encrypted = content.includes('ENCRYPTED');
      const style = payload.style === 'md5' ? 'md5' : 'sha256';
      const cleanFingerprint = style === 'md5' ? (info?.md5 || null) : (info?.sha256 || null);
      return {
        name,
        path: full,
        publicKey: pub.trim(),
        content,
        fingerprint: payload.style === 'md5' ? (info?.md5 || fingerprint) : (payload.style === 'sha256' ? (info?.sha256 || fingerprint) : fingerprint),
        sha256: info?.sha256 || null,
        md5: info?.md5 || null,
        fingerprints: { sha256: info?.sha256 || null, md5: info?.md5 || null },
        selectedFingerprint: cleanFingerprint,
        type: info?.type || 'unknown',
        bits: info?.bits || null,
        comment: info?.comment || '',
        encrypted,
        lockState: encrypted ? 'passphrase' : 'unlocked',
        hasPublic,
        publicPath: hasPublic ? pubPath : null,
        publicMode,
        mode: (stat.mode & 0o777).toString(8),
        size: stat.size,
        createdAt: (stat.birthtime && stat.birthtime.getTime() > 0 ? stat.birthtime : stat.mtime).toISOString(),
        modifiedAt: stat.mtime.toISOString()
      };
    },

    async 'sshkey.generate'(payload) {
      const type = payload.type || 'ed25519';
      let username = 'user';
      try { username = os.userInfo().username; } catch { /* 取不到就用默认 */ }
      const comment = String(payload.comment || `${username}@${os.hostname()}`).trim();
      const dir = sshDir();
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      try { fs.chmodSync(dir, 0o700); } catch { /* 目录权限修不了也不阻塞生成 */ }
      const name = String(payload.name || `id_${type.replace(/^ssh-/, '')}`).trim();
      if (!name || name.includes('/') || name.includes('\\') || name.startsWith('.') || name.startsWith('~')) throw new Error('文件名不合法');
      const target = path.join(dir, name);
      if (fs.existsSync(target)) throw new Error('同名密钥已存在');
      const args = ['-t', type, '-f', target, '-N', String(payload.passphrase || ''), '-C', comment];
      if (type === 'rsa') args.push('-b', String(Math.max(1024, Math.min(8192, Number(payload.bits) || 4096))));
      if (type === 'ecdsa') args.push('-b', String(payload.bits || 256));
      try {
        await run('ssh-keygen', args, { timeout: 60000 });
      } catch (error) {
        try { fs.rmSync(target, { force: true }); } catch { /* 清理半成品 */ }
        try { fs.rmSync(`${target}.pub`, { force: true }); } catch { /* 清理半成品 */ }
        throw new Error(friendlyKeygenError(error.message));
      }
      try { fs.chmodSync(target, 0o600); } catch { /* 忽略 */ }
      if (fs.existsSync(`${target}.pub`)) { try { fs.chmodSync(`${target}.pub`, 0o644); } catch { /* 忽略 */ } }
      const pub = fs.existsSync(`${target}.pub`) ? fs.readFileSync(`${target}.pub`, 'utf8').trim() : '';
      const info = pub ? parsePublicKeyText(pub) : null;
      return {
        name,
        path: target,
        publicPath: `${target}.pub`,
        publicKey: pub,
        type: info?.type || type,
        bits: info?.bits || (type === 'rsa' || type === 'ecdsa' ? Number(payload.bits) || (type === 'rsa' ? 4096 : 256) : null),
        comment: info?.comment || comment,
        sha256: info?.sha256 || null,
        md5: info?.md5 || null,
        fingerprint: info?.sha256 || null,
        encrypted: Boolean(payload.passphrase)
      };
    },

    async 'sshkey.delete'(payload) {
      const name = keyName(payload);
      const full = path.join(sshDir(), name);
      if (!fs.existsSync(full)) throw new Error('找不到这个密钥');
      const files = [full];
      if (fs.existsSync(`${full}.pub`)) files.push(`${full}.pub`);
      const trash = ctx.shell && typeof ctx.shell.trashItem === 'function'
        ? ctx.shell.trashItem.bind(ctx.shell)
        : null;
      if (trash) {
        const moved = [];
        for (const file of files) {
          try {
            await trash(file);
            moved.push(path.basename(file));
          } catch (error) {
            throw new Error(`无法把 ${path.basename(file)} 移到废纸篓：${error?.message || String(error)}`);
          }
        }
        return { ok: true, trashed: true, files: moved };
      }
      for (const file of files) {
        fs.rmSync(file, { force: true });
      }
      return { ok: true, trashed: false, files: files.map((file) => path.basename(file)) };
    },

    async 'sshkey.config'() {
      const file = path.join(sshDir(), 'config');
      const exists = fs.existsSync(file);
      const content = exists ? fs.readFileSync(file, 'utf8') : '';
      return { exists, path: file, content, blocks: parseConfigBlocks(content) };
    },

    async 'sshkey.config.save'(payload) {
      const content = String(payload.content ?? '');
      const dir = sshDir();
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = path.join(dir, 'config');
      fs.writeFileSync(file, content, { mode: 0o600 });
      try { fs.chmodSync(file, 0o600); } catch { /* 忽略 */ }
      return { ok: true, exists: true, path: file, content, blocks: parseConfigBlocks(content) };
    },

    // 把 config 里指向不存在文件的 IdentityFile 注释掉，避免 ssh 悄悄换钥匙或直接失败。
    async 'sshkey.config.fix'() {
      const file = path.join(sshDir(), 'config');
      if (!fs.existsSync(file)) return { ok: true, fixed: [], content: '', blocks: [], exists: false };
      const content = fs.readFileSync(file, 'utf8');
      const fixed = [];
      const lines = content.split(/\r?\n/);
      const next = lines.map((line) => {
        const match = line.match(/^(\s*)IdentityFile\s+(.+?)\s*$/i);
        if (!match) return line;
        const value = match[2].trim().replace(/^"|"$/g, '');
        if (identityExists(value)) return line;
        fixed.push(value);
        return `${match[1]}# [已修复] 缺失密钥：${line.trim()}`;
      });
      if (!fixed.length) return { ok: true, fixed, exists: true, content, blocks: parseConfigBlocks(content) };
      const nextContent = next.join('\n');
      fs.writeFileSync(file, nextContent, { mode: 0o600 });
      try { fs.chmodSync(file, 0o600); } catch { /* 忽略 */ }
      return { ok: true, fixed, exists: true, content: nextContent, blocks: parseConfigBlocks(nextContent) };
    },

    async 'sshkey.knownHosts'() {
      const file = path.join(sshDir(), 'known_hosts');
      if (!fs.existsSync(file)) return { exists: false, path: file, lines: [] };
      const rawLines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      const lines = [];
      rawLines.forEach((rawLine, index) => {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) return;
        let fields = line.split(/\s+/);
        if (fields.length < 3) return;
        let marker = null;
        if (fields[0].startsWith('@')) {
          marker = fields.shift();
          if (fields.length < 3) return;
        }
        const hostField = fields[0];
        const type = fields[1];
        const blobText = fields[2];
        const isHashed = hostField.startsWith('|1|');
        const hosts = isHashed ? [] : hostField.split(',').map((item) => item.trim()).filter(Boolean);
        let fingerprint = '';
        try {
          const blob = Buffer.from(blobText, 'base64');
          if (blob.length) fingerprint = `SHA256:${crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
        } catch { /* 指纹算不出来留空 */ }
        lines.push({
          id: lines.length,
          lineNumber: index + 1,
          host: hosts[0] || hostField,
          hosts,
          type,
          marker,
          isHashed,
          fingerprint,
          raw: line
        });
      });
      return { exists: true, path: file, lines };
    },

    async 'sshkey.knownHosts.remove'(payload) {
      const file = path.join(sshDir(), 'known_hosts');
      if (!fs.existsSync(file)) throw new Error('还没有 known_hosts 文件');
      if (payload.rawLine) {
        const target = String(payload.rawLine).trim();
        if (!target) throw new Error('缺少要删除的记录');
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
        let removed = 0;
        const next = lines.filter((line) => {
          if (line.trim() !== target) return true;
          removed += 1;
          return false;
        });
        if (removed) {
          const mode = fs.statSync(file).mode & 0o777;
          fs.writeFileSync(file, next.join('\n'), { mode });
          try { fs.chmodSync(file, mode); } catch { /* 忽略 */ }
        }
        return { ok: true, removed, host: null };
      }
      const host = String(payload.host || '').trim();
      if (!host) throw new Error('先填个主机名');
      if (/\s/.test(host)) throw new Error('主机名不合法');
      const result = await run('ssh-keygen', ['-R', host, '-f', file], { timeout: 20000 });
      return { ok: true, removed: 1, host, output: `${result.stdout}${result.stderr}`.trim() };
    },

    async 'sshkey.chmod'(payload) {
      const name = keyName(payload);
      const full = path.join(sshDir(), name);
      if (!fs.existsSync(full)) throw new Error('找不到这个密钥');
      fs.chmodSync(full, 0o600);
      let publicMode = null;
      if (fs.existsSync(`${full}.pub`)) {
        fs.chmodSync(`${full}.pub`, 0o644);
        publicMode = '644';
      }
      return { ok: true, mode: '600', publicMode };
    },

    async 'sshkey.audit'() {
      return { dir: sshDir(), exists: fs.existsSync(sshDir()), reports: auditPermissions() };
    },

    async 'sshkey.audit.fix'() {
      const fixed = [];
      for (const report of auditPermissions()) {
        if (!report.canFix) continue;
        try {
          fs.chmodSync(report.path, report.expected);
          fixed.push(report.label);
        } catch { /* 单个失败不影响其余修复 */ }
      }
      return { ok: true, fixed, reports: auditPermissions() };
    },

    async 'sshkey.rebuild'(payload) {
      const name = keyName(payload);
      const full = path.join(sshDir(), name);
      if (!fs.existsSync(full)) throw new Error('找不到这个密钥');
      const pubPath = `${full}.pub`;
      let oldComment = '';
      try {
        const oldPub = fs.existsSync(pubPath) ? fs.readFileSync(pubPath, 'utf8') : '';
        oldComment = parsePublicKeyText(oldPub)?.comment || '';
      } catch { oldComment = ''; }
      const result = await exec('ssh-keygen', ['-y', '-f', full], { timeout: 30000, env: { SSH_ASKPASS_REQUIRE: 'never' } });
      const line = result.stdout.trim();
      if (!result.ok || !line) {
        const text = `${result.stderr}\n${result.stdout}`.toLowerCase();
        if (text.includes('passphrase') || text.includes('encrypted')) throw new Error('这把私钥有密码短语，需要先解锁才能导出公钥');
        throw new Error(`公钥重建失败：${friendlyKeygenError(result.stderr || result.stdout)}`);
      }
      const publicKey = oldComment ? `${line} ${oldComment}` : line;
      fs.writeFileSync(pubPath, `${publicKey}\n`, { mode: 0o644 });
      try { fs.chmodSync(pubPath, 0o644); } catch { /* 忽略 */ }
      return { ok: true, name, path: pubPath, publicKey };
    },

    async 'sshkey.reveal'(payload) {
      let target = sshDir();
      if (payload.name) {
        const name = keyName(payload);
        target = path.join(sshDir(), name);
        if (!fs.existsSync(target)) throw new Error('找不到这个密钥');
      }
      if (!fs.existsSync(target)) throw new Error('还没有 ~/.ssh 目录');
      if (typeof ctx.shell?.showItemInFolder === 'function') ctx.shell.showItemInFolder(target);
      else if (typeof ctx.shell?.openPath === 'function') await ctx.shell.openPath(fs.statSync(target).isDirectory() ? target : path.dirname(target));
      else throw new Error('当前环境不支持在文件管理器中显示');
      return { ok: true, path: target };
    },

    async 'sshkey.export'(payload) {
      const name = keyName(payload);
      const pubPath = path.join(sshDir(), `${name}.pub`);
      if (!fs.existsSync(pubPath)) throw new Error('这把密钥没有公钥文件，可以先从私钥补出来');
      if (typeof ctx.dialog?.showSaveDialog !== 'function') throw new Error('当前环境不支持选择保存位置');
      const result = await ctx.dialog.showSaveDialog({
        title: '导出公钥',
        defaultPath: path.join(home, `${name}.pub`),
        filters: [{ name: 'SSH 公钥', extensions: ['pub'] }]
      });
      if (!result || result.canceled || !result.filePath) return { ok: false, canceled: true };
      const content = fs.readFileSync(pubPath, 'utf8').trim();
      fs.writeFileSync(result.filePath, `${content}\n`, { mode: 0o644 });
      return { ok: true, path: result.filePath };
    },

    async 'sshkey.agentStatus'() {
      const socket = process.env.SSH_AUTH_SOCK || null;
      const result = await exec('ssh-add', ['-l'], { timeout: 10000 });
      const text = `${result.stdout}${result.stderr}`.trim();
      const lower = text.toLowerCase();
      if (lower.includes('could not open a connection') || lower.includes('no such file or directory') || lower.includes('error connecting to agent')) {
        return { available: false, socket, keys: [], message: '没有可用的 ssh-agent。密钥没加载的话，每次用都要输密码短语。' };
      }
      if (lower.includes('the agent has no identities')) {
        return { available: true, socket, keys: [], message: 'agent 在跑，但一把钥匙都没加载。' };
      }
      if (!result.ok && !text) {
        return { available: false, socket, keys: [], message: '问不到 agent 的状态' };
      }
      if (!result.ok && !/\d+\s+\S+/.test(text)) {
        return { available: false, socket, keys: [], message: text || '问不到 agent 的状态' };
      }
      const keys = [];
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const pieces = line.split(/\s+/);
        if (pieces.length < 2 || !/^\d+$/.test(pieces[0])) continue;
        let algorithm = '';
        if (pieces[pieces.length - 1].startsWith('(')) algorithm = pieces[pieces.length - 1].replace(/[()]/g, '');
        const commentEnd = algorithm ? pieces.length - 1 : pieces.length;
        const comment = commentEnd > 3 ? pieces.slice(2, commentEnd).join(' ') : '';
        keys.push({ bits: Number(pieces[0]), fingerprint: pieces[1], comment, algorithm });
      }
      return { available: true, socket, keys, message: keys.length ? `已加载 ${keys.length} 把` : 'agent 在跑，但一把钥匙都没加载。' };
    },

    async 'sshkey.agentAdd'(payload) {
      const paths = agentArgs(payload);
      if (!paths.length) throw new Error('先选一把要加入 agent 的密钥');
      const useKeychain = payload.keychain === true && ctx.platform === 'darwin';
      const args = useKeychain ? ['--apple-use-keychain', ...paths] : [...paths];
      const result = await exec('ssh-add', args, { timeout: 25000, env: useKeychain ? undefined : { SSH_ASKPASS_REQUIRE: 'never' } });
      if (!result.ok) throw new Error(agentFailureText(`${result.stderr}${result.stdout}`));
      return { ok: true, output: `${result.stdout}${result.stderr}`.trim(), paths };
    },

    async 'sshkey.agentRemove'(payload) {
      const all = payload.all === true;
      const paths = all ? [] : agentArgs(payload);
      if (!all && !paths.length) throw new Error('先选一把要移除的密钥');
      const args = all ? ['-D'] : ['-d', ...paths];
      const result = await exec('ssh-add', args, { timeout: 25000, env: { SSH_ASKPASS_REQUIRE: 'never' } });
      if (!result.ok) throw new Error(agentFailureText(`${result.stderr}${result.stdout}`));
      return { ok: true, output: `${result.stdout}${result.stderr}`.trim(), paths, all };
    },

    async 'sshkey.probe'(payload) {
      const host = String(payload.host || '').trim();
      if (!host) throw new Error('先填个主机名');
      if (/[\s@]/.test(host) || host.startsWith('-')) throw new Error('主机名不合法');
      const user = String(payload.user || 'git').trim() || 'git';
      if (/[\s@]/.test(user) || user.startsWith('-')) throw new Error('用户名不合法');
      const rawPort = /^\d+$/.test(String(payload.port || '')) ? Number(payload.port) : 22;
      const port = rawPort >= 1 && rawPort <= 65535 ? rawPort : 22;
      const identityFile = probeTarget(payload);
      const args = ['-T', '-v', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=12'];
      if (identityFile) args.push('-o', 'IdentitiesOnly=yes', '-i', identityFile);
      if (port !== 22) args.push('-p', String(port));
      args.push(`${user}@${host}`);
      const result = await exec('ssh', args, { timeout: 30000, env: { SSH_ASKPASS_REQUIRE: 'never' } });
      const output = `${result.stdout}${result.stderr}`;
      const lower = output.toLowerCase();
      const accepted = firstMatch(output, 'Server accepts key:');
      const offeredKeys = [];
      for (const line of output.split(/\r?\n/)) {
        if (!line.includes('Offering public key:')) continue;
        const value = line.slice(line.indexOf('Offering public key:') + 'Offering public key:'.length).trim();
        if (value) offeredKeys.push(shortenPath(value));
      }
      const base = { offeredKeys, rawOutput: output };
      if (lower.includes('successfully authenticated') || lower.includes('welcome to') || lower.includes("you've successfully authenticated")) {
        return { ...base, ok: true, message: '平台认这把钥匙', account: accountNameFromOutput(output), acceptedKey: accepted ? shortenPath(accepted) : null };
      }
      if (lower.includes('permission denied')) {
        return {
          ...base,
          ok: false,
          message: offeredKeys.length ? '平台不认这把钥匙。把公钥加到平台账号的 SSH 设置里再试' : '平台不认。它一把钥匙都没试过——检查一下是不是指定了不存在的密钥文件',
          account: '',
          acceptedKey: accepted ? shortenPath(accepted) : null
        };
      }
      const failure = (message) => ({ ...base, ok: false, message, account: '', acceptedKey: accepted ? shortenPath(accepted) : null });
      if (lower.includes('could not resolve hostname') || lower.includes('nodename nor servname')) return failure('域名解析不了，检查网络或代理设置');
      if (lower.includes('operation timed out') || lower.includes('connection timed out') || (lower.includes('connect to host') && lower.includes('timed out'))) return failure('连接超时，网络到不了这个主机');
      if (lower.includes('connection refused')) return failure('对方拒绝连接，端口可能不对');
      if (lower.includes('host key verification failed')) return failure('主机指纹变了。到「主机与配置」里把旧记录删掉再连');
      const cleaned = output.trim();
      return failure(cleaned ? firstLines(cleaned, 3) : '没有收到回应');
    },

    async 'sshkey.authorizedKeys'() {
      const file = path.join(sshDir(), 'authorized_keys');
      const exists = fs.existsSync(file);
      const content = exists ? fs.readFileSync(file, 'utf8') : '';
      const keys = [];
      content.split(/\r?\n/).forEach((raw, index) => {
        const line = raw.trim();
        if (!line || line.startsWith('#')) return;
        const parsed = parsePublicKeyText(line);
        if (!parsed) return;
        keys.push({ lineNumber: index + 1, type: parsed.type, bits: parsed.bits, sha256: parsed.sha256, md5: parsed.md5, comment: parsed.comment, raw: line });
      });
      return { exists, path: file, keys };
    },

    async 'sshkey.authorizedAdd'(payload) {
      const raw = String(payload.key || '').trim();
      if (!raw) throw new Error('请粘贴公钥内容');
      const parsed = parsePublicKeyText(raw);
      if (!parsed) throw new Error('这不是有效的 SSH 公钥');
      const file = path.join(sshDir(), 'authorized_keys');
      const dir = sshDir();
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const content = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      const existing = content.split(/\r?\n/).map((line) => line.trim());
      if (!existing.includes(raw)) {
        const base = content && !content.endsWith('\n') ? `${content}\n` : content;
        fs.writeFileSync(file, `${base}${raw}\n`, { mode: 0o600 });
        try { fs.chmodSync(file, 0o600); } catch { /* 忽略 */ }
      }
      const keys = (await (async () => {
        const next = fs.readFileSync(file, 'utf8');
        return next.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#') && parsePublicKeyText(line)).length;
      })());
      return { ok: true, count: keys, duplicate: existing.includes(raw), path: file };
    },

    async 'sshkey.authorizedRemove'(payload) {
      const file = path.join(sshDir(), 'authorized_keys');
      if (!fs.existsSync(file)) throw new Error('还没有 authorized_keys 文件');
      const rawLine = payload.line ? String(payload.line).trim() : '';
      const fingerprint = payload.fingerprint ? String(payload.fingerprint).trim() : '';
      const lineNumber = Number(payload.lineNumber) || 0;
      if (!rawLine && !fingerprint && !lineNumber) throw new Error('缺少要移除的公钥');
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      let removed = 0;
      const next = lines.filter((line, index) => {
        const trimmed = line.trim();
        if (!trimmed) return true;
        const shouldRemove = (rawLine && trimmed === rawLine)
          || (lineNumber && index + 1 === lineNumber)
          || (fingerprint && (() => {
            const parsed = parsePublicKeyText(trimmed);
            return parsed && (parsed.sha256 === fingerprint || parsed.md5 === fingerprint);
          })());
        if (shouldRemove) { removed += 1; return false; }
        return true;
      });
      if (removed) {
        const mode = fs.statSync(file).mode & 0o777;
        fs.writeFileSync(file, next.join('\n'), { mode });
        try { fs.chmodSync(file, mode); } catch { /* 忽略 */ }
      }
      return { ok: true, removed };
    },

    async 'sshkey.openPlatform'(payload) {
      const host = String(payload.host || '').trim().toLowerCase();
      if (!host) throw new Error('先填个主机名');
      const kind = payload.kind === 'token' ? 'token' : 'ssh';
      const entry = PLATFORM_LINKS[host];
      const url = entry ? entry[kind] : `https://${host}`;
      if (typeof ctx.shell?.openExternal !== 'function') throw new Error('当前环境不支持打开浏览器');
      await ctx.shell.openExternal(url);
      return { ok: true, url, generic: !entry };
    }
  };
};
