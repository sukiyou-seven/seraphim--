const crypto = require('node:crypto');

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALGORITHMS = ['sha1', 'sha256', 'sha512'];

function decodeBase32(input) {
  let text = String(input || '').toUpperCase().replace(/[\s\-=]/g, '');
  if (!text.length) throw new Error('secret 不能为空');
  if (!/^[A-Z2-7]+$/.test(text)) throw new Error('secret 不是合法的 Base32：只认 A–Z 和 2–7');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of text) {
    const index = BASE32.indexOf(char);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
    value &= (1 << bits) - 1;
  }
  if (!bytes.length) throw new Error('secret 太短');
  return Buffer.from(bytes);
}

function encodeBase32(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += BASE32[(value >>> bits) & 31];
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

function normalizeSecret(secret) {
  const text = String(secret || '').toUpperCase().replace(/[\s\-=]/g, '');
  if (!text) throw new Error('secret 不能为空');
  if (!/^[A-Z2-7]+$/.test(text) || text.length < 8) {
    throw new Error('secret 不是合法的 Base32：只认 A–Z 和 2–7，至少 8 位（空格和连字符会自动去掉）');
  }
  decodeBase32(text);
  return text;
}

function codeFor(entry, epochSeconds = Math.floor(Date.now() / 1000)) {
  const period = Math.min(3600, Math.max(10, Number(entry.period) || 30));
  const digits = entry.digits === 8 ? 8 : 6;
  const algorithm = ALGORITHMS.includes(entry.algorithm) ? entry.algorithm : 'sha1';
  const secret = decodeBase32(entry.secret);
  const counter = Math.floor(epochSeconds / period);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac(algorithm, secret).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24)
    | (digest[offset + 1] << 16)
    | (digest[offset + 2] << 8)
    | digest[offset + 3];
  const code = String(binary % (10 ** digits)).padStart(digits, '0');
  const remaining = period - (epochSeconds % period);
  return { code, remaining, period, digits, algorithm, counter };
}

function parseOtpauth(value) {
  let url;
  try { url = new URL(String(value || '').trim()); }
  catch { throw new Error('otpauth 链接格式不对，应该形如 otpauth://totp/发行方:账户?secret=XXXX'); }
  if (url.protocol !== 'otpauth:') throw new Error('只支持 otpauth:// 链接');
  if (url.hostname !== 'totp') throw new Error('只支持基于时间的 TOTP');
  let label;
  try { label = decodeURIComponent(url.pathname.replace(/^\/+/, '')); }
  catch { throw new Error('链接里的账户名编码不对，解不出来'); }
  let issuer = url.searchParams.get('issuer') || '';
  let account = label;
  if (label.includes(':')) {
    const [left, ...rest] = label.split(':');
    if (!issuer) issuer = left.trim();
    account = rest.join(':').trim();
  }
  const secret = url.searchParams.get('secret');
  if (!secret) throw new Error('链接里没有 secret');
  return {
    issuer,
    account,
    secret: normalizeSecret(secret),
    algorithm: String(url.searchParams.get('algorithm') || 'sha1').toLowerCase(),
    digits: Number(url.searchParams.get('digits') || 6) === 8 ? 8 : 6,
    period: Number(url.searchParams.get('period') || 30)
  };
}

module.exports = function register(ctx) {
  const storage = ctx.storage('totp');
  const load = () => {
    const data = storage.read();
    return Array.isArray(data && data.entries) ? data.entries : [];
  };
  const save = (entries) => storage.write({ entries });
  const now = () => Math.floor(Date.now() / 1000);
  const view = (entries) => entries.map((entry) => {
    let info;
    try { info = codeFor(entry, now()); }
    catch { info = null; }
    // `code` 保留为字符串，兼容旧渲染层与外部脚本；`codeInfo` 额外提供剩余秒数等信息。
    return { ...entry, code: info ? info.code : null, codeInfo: info };
  });
  const cleanAlgorithm = (value) => {
    const algorithm = String(value || '').toLowerCase();
    return ALGORITHMS.includes(algorithm) ? algorithm : 'sha1';
  };
  const cleanPeriod = (value) => Math.min(3600, Math.max(10, Math.round(Number(value) || 30)));
  const cleanDigits = (value) => (Number(value) === 8 ? 8 : 6);

  return {
    async 'totp.list'() {
      return view(load());
    },
    async 'totp.add'(payload) {
      const issuer = String(payload.issuer || '').trim();
      const account = String(payload.account || '').trim();
      if (!issuer && !account) throw new Error('发行方和账户至少填一个');
      const secret = normalizeSecret(payload.secret);
      const entry = {
        id: crypto.randomUUID(),
        issuer,
        account,
        secret,
        algorithm: cleanAlgorithm(payload.algorithm),
        digits: cleanDigits(payload.digits),
        period: cleanPeriod(payload.period),
        createdAt: Date.now()
      };
      const entries = load();
      entries.push(entry);
      save(entries);
      return view(entries);
    },
    async 'totp.importUri'(payload) {
      const parsed = parseOtpauth(payload.uri);
      if (!parsed.issuer && !parsed.account) throw new Error('链接里没有账户信息');
      parsed.algorithm = cleanAlgorithm(parsed.algorithm);
      parsed.period = cleanPeriod(parsed.period);
      parsed.digits = cleanDigits(parsed.digits);
      const entry = { ...parsed, id: crypto.randomUUID(), createdAt: Date.now() };
      const entries = load();
      entries.push(entry);
      save(entries);
      return view(entries);
    },
    async 'totp.update'(payload) {
      const entries = load();
      const index = entries.findIndex((entry) => entry.id === payload.id);
      if (index < 0) throw new Error('要更新的条目不存在');
      const old = entries[index];
      const issuer = payload.issuer !== undefined ? String(payload.issuer || '').trim() : old.issuer;
      const account = payload.account !== undefined ? String(payload.account || '').trim() : old.account;
      if (!issuer && !account) throw new Error('发行方和账户至少填一个');
      const secret = payload.secret !== undefined && String(payload.secret || '').trim() ? normalizeSecret(payload.secret) : old.secret;
      entries[index] = {
        ...old,
        issuer,
        account,
        secret,
        algorithm: payload.algorithm !== undefined ? cleanAlgorithm(payload.algorithm) : old.algorithm,
        digits: payload.digits !== undefined ? cleanDigits(payload.digits) : old.digits,
        period: payload.period !== undefined ? cleanPeriod(payload.period) : old.period,
        updatedAt: Date.now()
      };
      save(entries);
      return view(entries);
    },
    async 'totp.remove'(payload) {
      const entries = load().filter((entry) => entry.id !== payload.id);
      save(entries);
      return view(entries);
    },
    async 'totp.randomSecret'(payload = {}) {
      const bytes = Math.max(10, Math.min(64, Math.round(Number(payload.bytes || payload.length) || 20)));
      return encodeBase32(crypto.randomBytes(bytes));
    }
  };
};

module.exports.decodeBase32 = decodeBase32;
module.exports.encodeBase32 = encodeBase32;
module.exports.codeFor = codeFor;
module.exports.normalizeSecret = normalizeSecret;
module.exports.parseOtpauth = parseOtpauth;
