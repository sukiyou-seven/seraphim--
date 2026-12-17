const crypto = require('node:crypto');
const fs = require('node:fs');

const HASHES = ['md5', 'sha1', 'sha256', 'sha384', 'sha512', 'crc32'];
const JWT_ALGORITHMS = ['HS256', 'HS384', 'HS512', 'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'none'];
const JWT_ALG_INFO = {
  HS256: { family: 'hmac', name: 'HMAC-SHA256', note: 'HMAC + SHA-256：双方共用一个密钥，适合内部服务' },
  HS384: { family: 'hmac', name: 'HMAC-SHA384', note: 'HMAC + SHA-384：双方共用一个密钥' },
  HS512: { family: 'hmac', name: 'HMAC-SHA512', note: 'HMAC + SHA-512：双方共用一个密钥' },
  RS256: { family: 'rsa', name: 'RSASSA-PKCS1-v1_5 + SHA-256', note: 'RSA 签名：私钥签名、公钥验签，JWKS 里最常见' },
  RS384: { family: 'rsa', name: 'RSASSA-PKCS1-v1_5 + SHA-384', note: 'RSA 签名：私钥签名、公钥验签' },
  RS512: { family: 'rsa', name: 'RSASSA-PKCS1-v1_5 + SHA-512', note: 'RSA 签名：私钥签名、公钥验签' },
  PS256: { family: 'rsa', name: 'RSASSA-PSS + SHA-256', note: 'RSA-PSS 签名：概率性填充，比 PKCS#1 v1.5 更现代' },
  PS384: { family: 'rsa', name: 'RSASSA-PSS + SHA-384', note: 'RSA-PSS 签名' },
  PS512: { family: 'rsa', name: 'RSASSA-PSS + SHA-512', note: 'RSA-PSS 签名' },
  ES256: { family: 'ec', name: 'ECDSA P-256 + SHA-256', note: 'ECDSA 签名：签名更短，用 raw r||s 格式' },
  ES384: { family: 'ec', name: 'ECDSA P-384 + SHA-384', note: 'ECDSA 签名：签名更短' },
  ES512: { family: 'ec', name: 'ECDSA P-521 + SHA-512', note: 'ECDSA 签名：签名更短' },
  none: { family: 'none', name: '不签名', note: '不签名。生产环境出现它基本等于没做校验，看到就要警惕' }
};
const WEAK_HASH_WARNINGS = {
  md5: 'MD5 早已被攻破：能很容易造出碰撞，不要再拿它判断文件是否可信。',
  sha1: 'SHA-1 已不推荐用于安全场景（2017 年起可以低成本制造碰撞）。',
  crc32: 'CRC32 只是校验码，不防篡改，不能当安全摘要用。'
};
const AMBIGUOUS_CHARS = new Set([...'0O1lI|']);

function weakDigestName(algorithm) {
  const name = String(algorithm || '').toLowerCase();
  return HASHES.includes(name) ? name : String(algorithm || '').toLowerCase();
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function digestData(buffer, algorithm, hmacKey) {
  const name = String(algorithm || '').toLowerCase();
  if (name === 'crc32') {
    if (hmacKey !== undefined && hmacKey !== null && hmacKey !== '') throw new Error('CRC32 不是密码学摘要，没法配 HMAC');
    const out = Buffer.alloc(4);
    out.writeUInt32BE(crc32(buffer));
    return out;
  }
  if (!HASHES.includes(name)) throw new Error(`不支持的摘要算法：${name}`);
  if (hmacKey !== undefined && hmacKey !== null && hmacKey !== '') {
    if (!hmacKey.length) throw new Error('密钥不能是空的');
    return crypto.createHmac(name, hmacKey).update(buffer).digest();
  }
  return crypto.createHash(name).update(buffer).digest();
}

function parseKeyText(text, format) {
  const value = String(text ?? '');
  const fmt = format === 'base64' || format === 'hex' ? format : 'text';
  if (fmt === 'hex') {
    const cleaned = value.trim().replace(/^0x/i, '').replace(/[\s:]/g, '');
    if (!/^[0-9a-f]*$/i.test(cleaned) || cleaned.length % 2 !== 0) throw new Error('密钥不是合法的 Hex（需要偶数个十六进制字符）');
    return Buffer.from(cleaned, 'hex');
  }
  if (fmt === 'base64') {
    const cleaned = value.trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (cleaned && !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) throw new Error('密钥不是合法的 Base64');
    return Buffer.from(cleaned + '='.repeat((4 - cleaned.length % 4) % 4), 'base64');
  }
  return Buffer.from(value, 'utf8');
}

function digestResult(buffer, payload) {
  const algorithm = weakDigestName(payload.algorithm);
  const key = payload.hmac ? parseKeyText(payload.key, payload.keyFormat) : null;
  const result = digestData(buffer, payload.algorithm, key);
  return {
    hex: result.toString('hex'),
    base64: result.toString('base64'),
    bytes: result.length,
    algorithm,
    weak: Boolean(WEAK_HASH_WARNINGS[algorithm]),
    warning: WEAK_HASH_WARNINGS[algorithm] || ''
  };
}

// ---- CRC 参数模型（Rocksoft，与 Swift 版 ChecksumEngine 预设一致） ----
function crcEntry(name, width, poly, initial, refin, refout, xorout, check, alias, note) {
  return { name, width, poly: BigInt(`0x${poly}`), initial: BigInt(`0x${initial}`), refin, refout, xorout: BigInt(`0x${xorout}`), check: BigInt(`0x${check}`), alias: alias || '', note: note || '' };
}

const CRC_PRESETS = [
  // CRC-8
  crcEntry('CRC-8/SMBUS', 8, '07', '00', false, false, '00', 'F4', 'CRC-8', 'SMBus / I²C 总线报文尾'),
  crcEntry('CRC-8/MAXIM', 8, '31', '00', true, true, '00', 'A1', 'MAXIM-DOW、DOW-CRC', '1-Wire 总线，DS18B20 温度传感器用它'),
  crcEntry('CRC-8/AUTOSAR', 8, '2F', 'FF', false, false, 'FF', 'DF', '', 'AUTOSAR 车载网络'),
  crcEntry('CRC-8/SAE-J1850', 8, '1D', 'FF', false, false, 'FF', '4B', '', 'SAE J1850 车载总线'),
  crcEntry('CRC-8/BLUETOOTH', 8, 'A7', '00', true, true, '00', '26', '', '蓝牙包头校验'),
  crcEntry('CRC-8/ROHC', 8, '07', 'FF', true, true, '00', 'D0', '', 'ROHC 头部压缩'),
  crcEntry('CRC-8/CDMA2000', 8, '9B', 'FF', false, false, '00', 'DA', '', 'cdma2000 寻呼信道'),
  crcEntry('CRC-8/ITU', 8, '07', '00', false, false, '55', 'A1', 'I-432-1、CRC-8/ATM', '和 SMBUS 只差最后一步异或'),
  // CRC-16
  crcEntry('CRC-16/ARC', 16, '8005', '0000', true, true, '0000', 'BB3D', 'IBM、LHA', '早期协议通用，LHA 压缩包用它'),
  crcEntry('CRC-16/MODBUS', 16, '8005', 'FFFF', true, true, '0000', '4B37', '', 'Modbus RTU 报文尾，发出去时低字节在前'),
  crcEntry('CRC-16/USB', 16, '8005', 'FFFF', true, true, 'FFFF', 'B4C8', '', 'USB 令牌包'),
  crcEntry('CRC-16/MAXIM', 16, '8005', '0000', true, true, 'FFFF', '44C2', '', '1-Wire 长报文'),
  crcEntry('CRC-16/CCITT-FALSE', 16, '1021', 'FFFF', false, false, '0000', '29B1', '', '网上抄来的「CRC-16-CCITT」九成是它'),
  crcEntry('CRC-16/XMODEM', 16, '1021', '0000', false, false, '0000', '31C3', 'ZMODEM、ACORN', 'XMODEM 文件传输'),
  crcEntry('CRC-16/X-25', 16, '1021', 'FFFF', true, true, 'FFFF', '906E', 'IBM-SDLC、ISO-HDLC', 'HDLC / PPP 帧校验序列'),
  crcEntry('CRC-16/KERMIT', 16, '1021', '0000', true, true, '0000', '2189', 'V-41', 'Kermit 文件传输'),
  crcEntry('CRC-16/DNP', 16, '3D65', '0000', true, true, 'FFFF', 'EA82', '', 'DNP3 电力规约'),
  crcEntry('CRC-16/EN-13757', 16, '3D65', '0000', false, false, 'FFFF', 'C2B7', '', '欧洲仪表总线 M-Bus'),
  crcEntry('CRC-16/T10-DIF', 16, '8BB7', '0000', false, false, '0000', 'D0DB', '', 'SCSI 端到端数据完整性'),
  crcEntry('CRC-16/DECT-R', 16, '0589', '0000', false, false, '0001', '007E', 'R-CRC-16', 'DECT 无绳电话'),
  crcEntry('CRC-16/TELEDISK', 16, 'A097', '0000', false, false, '0000', '0FB3', '', 'Teledisk 磁盘镜像'),
  // 兼容旧版的额外预设名
  crcEntry('CRC-16/BUYPASS', 16, '8005', '0000', false, false, '0000', 'FEE8', 'CRC-16/UMTS', ''),
  crcEntry('CRC-16/GENIBUS', 16, '1021', 'FFFF', false, false, 'FFFF', 'D64E', 'CRC-16/DARC、CRC-16/EPC、CRC-16/I-CODE', ''),
  crcEntry('CRC-16/MCRF4XX', 16, '1021', 'FFFF', true, true, '0000', '6F91', '', ''),
  crcEntry('CRC-16/RIELLO', 16, '1021', 'B2AA', true, true, '0000', '63D0', '', ''),
  crcEntry('CRC-16/AUG-CCITT', 16, '1021', '1D0F', false, false, '0000', 'E5CC', '', ''),
  crcEntry('CRC-16/SICK', 16, '8005', '0000', false, false, '0000', '56A6', '', ''),
  // CRC-32
  crcEntry('CRC-32/ISO-HDLC', 32, '04C11DB7', 'FFFFFFFF', true, true, 'FFFFFFFF', 'CBF43926', 'CRC-32、PKZIP、ADCCP', 'ZIP / RAR / PNG / 以太网帧尾，平时说的 CRC32 就是它'),
  crcEntry('CRC-32C', 32, '1EDC6F41', 'FFFFFFFF', true, true, 'FFFFFFFF', 'E3069283', 'Castagnoli、CRC-32/ISCSI', 'iSCSI、SSE4.2 有硬件指令、ext4/Btrfs 元数据'),
  crcEntry('CRC-32/BZIP2', 32, '04C11DB7', 'FFFFFFFF', false, false, 'FFFFFFFF', 'FC891918', 'AAL5', 'bzip2 压缩块、ATM AAL5'),
  crcEntry('CRC-32/MPEG-2', 32, '04C11DB7', 'FFFFFFFF', false, false, '00000000', '0376E6E7', '', 'MPEG-2 传输流'),
  crcEntry('CRC-32/POSIX', 32, '04C11DB7', '00000000', false, false, 'FFFFFFFF', '765E7680', 'CKSUM', 'Unix cksum 命令'),
  crcEntry('CRC-32/JAMCRC', 32, '04C11DB7', 'FFFFFFFF', true, true, '00000000', '340BC6D9', '', '和 ISO-HDLC 只差最后取反那一步'),
  crcEntry('CRC-32/AUTOSAR', 32, 'F4ACFB13', 'FFFFFFFF', true, true, 'FFFFFFFF', '1697D06A', '', 'AUTOSAR 车载网络'),
  crcEntry('CRC-32/CD-ROM-EDC', 32, '8001801B', '00000000', true, true, '00000000', '6EC2EDC4', '', 'CD-ROM 扇区纠错码'),
  crcEntry('CRC-32/XFER', 32, '000000AF', '00000000', false, false, '00000000', 'BD0BE338', '', 'XFER 传输协议'),
  // 兼容旧版预设名
  crcEntry('CRC-32/ISCSI', 32, '1EDC6F41', 'FFFFFFFF', true, true, 'FFFFFFFF', 'E3069283', 'CRC-32C', ''),
  crcEntry('CRC-32/CKSum', 32, '04C11DB7', '00000000', false, false, 'FFFFFFFF', '765E7680', 'CRC-32/POSIX', ''),
  // CRC-64
  crcEntry('CRC-64/ECMA-182', 64, '42F0E1EBA9EA3693', '0000000000000000', false, false, '0000000000000000', '6C40DF5F0B497347', '', 'ECMA-182、DECT'),
  crcEntry('CRC-64/XZ', 64, '42F0E1EBA9EA3693', 'FFFFFFFFFFFFFFFF', true, true, 'FFFFFFFFFFFFFFFF', '995DC9BBDF1939FA', 'GO-ECMA', '.xz 压缩包、Go 的 hash/crc64 默认'),
  crcEntry('CRC-64/WE', 64, '42F0E1EBA9EA3693', 'FFFFFFFFFFFFFFFF', false, false, 'FFFFFFFFFFFFFFFF', '62EC59E3F1A4F00A', '', '和 XZ 同多项式，差别全在参数上'),
  crcEntry('CRC-64/ISO', 64, '000000000000001B', 'FFFFFFFFFFFFFFFF', true, true, 'FFFFFFFFFFFFFFFF', 'B90956C775A41001', 'CRC-64/GO-ISO', 'ISO 3309 高速传输')
];

function reflectBits(value, width) {
  let result = 0n;
  for (let i = 0; i < width; i += 1) {
    if ((value >> BigInt(i)) & 1n) result |= 1n << BigInt(width - 1 - i);
  }
  return result;
}

function crcCompute(buffer, spec) {
  const width = Math.max(1, Math.min(64, Number(spec.width) || 32));
  const mask = (1n << BigInt(width)) - 1n;
  const poly = BigInt(spec.poly) & mask;
  let crc = BigInt(spec.initial) & mask;
  for (const byte of buffer) {
    let value = byte;
    if (spec.refin) value = Number(reflectBits(BigInt(byte), 8));
    crc ^= BigInt(value) << BigInt(width - 8);
    crc &= mask;
    for (let i = 0; i < 8; i += 1) {
      if ((crc & (1n << BigInt(width - 1))) !== 0n) crc = ((crc << 1n) ^ poly) & mask;
      else crc = (crc << 1n) & mask;
    }
  }
  if (spec.refout) crc = reflectBits(crc, width);
  crc ^= BigInt(spec.xorout) & mask;
  return crc & mask;
}

function crcByteCount(width) {
  return Math.max(1, Math.floor(Number(width) / 8));
}

function crcByteText(value, width, bigEndian = true) {
  const count = crcByteCount(width);
  const mask = (1n << BigInt(width)) - 1n;
  const normalized = value & mask;
  const bytes = [];
  for (let index = 0; index < count; index += 1) {
    const shift = BigInt(index * 8);
    bytes.push(Number((normalized >> shift) & 0xffn).toString(16).toUpperCase().padStart(2, '0'));
  }
  if (bigEndian) bytes.reverse();
  return bytes.join(' ');
}

function crcSwapBytes(value, width) {
  const count = crcByteCount(width);
  const mask = (1n << BigInt(width)) - 1n;
  const normalized = value & mask;
  let swapped = 0n;
  for (let index = 0; index < count; index += 1) {
    swapped = (swapped << 8n) | ((normalized >> BigInt(index * 8)) & 0xffn);
  }
  return swapped;
}

function compareExpected(raw, computed, width) {
  const text = String(raw ?? '').trim();
  const byteFields = () => ({
    bytesBigEndian: crcByteText(computed, width, true),
    bytesLittleEndian: crcByteText(computed, width, false)
  });
  if (!text) return {
    provided: false, matches: null, matchSwapped: false, diff: null, expected: '',
    expectedBase: null, expectedValue: null, expectedSwapped: null, valid: true, ...byteFields()
  };
  const stripped = text.replace(/^0x/i, '').replace(/[\s:_-]/g, '');
  const digits = Math.ceil(width / 4);
  let value;
  let base;
  if (/^[0-9a-f]+$/i.test(stripped) && (/^0x/i.test(text) || /[a-f]/i.test(stripped) || stripped.length === digits)) {
    value = BigInt(`0x${stripped}`);
    base = 16;
  } else if (/^\d+$/.test(stripped)) {
    value = BigInt(stripped);
    base = 10;
  } else {
    return {
      provided: true, matches: false, matchSwapped: false, diff: null, expected: text,
      expectedBase: null, expectedValue: null, expectedSwapped: null, valid: false, ...byteFields()
    };
  }
  const swapped = crcSwapBytes(value, width);
  const swappedHex = swapped.toString(16).toUpperCase().padStart(digits, '0');
  return {
    provided: true,
    matches: computed === value,
    matchSwapped: computed === swapped,
    diff: (computed - value).toString(),
    expected: text,
    expectedBase: base,
    expectedValue: value.toString(),
    expectedSwapped: swappedHex,
    valid: true,
    ...byteFields()
  };
}

// ---- 对称加密（与 Swift 端 STM1 封装兼容） ----
const PBKDF2_ROUNDS = 100000;

function parseRawKey(text) {
  const cleaned = String(text || '').trim().replace(/[\s:]/g, '').replace(/^0x/i, '');
  if (cleaned.length % 2 === 0 && /^[0-9a-f]+$/i.test(cleaned)) return Buffer.from(cleaned, 'hex');
  const normalized = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  const buffer = Buffer.from(normalized, 'base64');
  return buffer.length ? buffer : null;
}

function makeKey(secret, salt, source) {
  if (source === 'rawKey') {
    const key = parseRawKey(secret);
    if (!key) throw new Error('密钥读不出来。原始密钥要填 64 位十六进制，或者 Base64 编码的 32 字节。');
    if (key.length !== 32) throw new Error(`密钥长度不对：AES-256 需要 32 字节，当前是 ${key.length} 字节。`);
    return key;
  }
  if (!salt.length) throw new Error('派生密钥缺少盐');
  return crypto.pbkdf2Sync(Buffer.from(String(secret), 'utf8'), salt, PBKDF2_ROUNDS, 32, 'sha256');
}

function encryptSymmetric({ text, secret, source, algorithm }) {
  if (!secret) throw new Error('密钥不能是空的。');
  const alg = ['aesGCM', 'aesCBC', 'chacha'].includes(algorithm) ? algorithm : 'aesGCM';
  const usePassphrase = source !== 'rawKey';
  const salt = usePassphrase ? crypto.randomBytes(16) : Buffer.alloc(0);
  const key = makeKey(secret, salt, usePassphrase ? 'passphrase' : 'rawKey');
  let payload;
  if (alg === 'aesGCM') {
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
    const body = Buffer.concat([cipher.update(Buffer.from(text, 'utf8')), cipher.final()]);
    payload = Buffer.concat([nonce, body, cipher.getAuthTag()]);
  } else if (alg === 'chacha') {
    const nonce = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
    const body = Buffer.concat([cipher.update(Buffer.from(text, 'utf8')), cipher.final()]);
    payload = Buffer.concat([nonce, body, cipher.getAuthTag()]);
  } else {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    payload = Buffer.concat([iv, cipher.update(Buffer.from(text, 'utf8')), cipher.final()]);
  }
  return `STM1.${alg}.${usePassphrase ? salt.toString('base64') : '-'}.${payload.toString('base64')}`;
}

function decryptSymmetric({ text, secret }) {
  if (!secret) throw new Error('密钥不能是空的。');
  const compact = String(text || '').trim().replace(/\s+/g, '');
  const parts = compact.split('.');
  if (parts.length !== 4 || parts[0] !== 'STM1') throw new Error('密文格式不对，应该是以 STM1. 开头的完整内容，检查是不是复制漏了。');
  const alg = parts[1];
  if (!['aesGCM', 'aesCBC', 'chacha'].includes(alg)) throw new Error(`密文标记的算法 "${alg}" 这个版本还不认识。`);
  const salt = parts[2] === '-' ? Buffer.alloc(0) : Buffer.from(parts[2], 'base64');
  const payload = Buffer.from(parts[3], 'base64');
  const key = makeKey(secret, salt, salt.length ? 'passphrase' : 'rawKey');
  try {
    let plain;
    if (alg === 'aesGCM') {
      if (payload.length < 12 + 16) throw new Error('密文太短');
      const nonce = payload.subarray(0, 12);
      const tag = payload.subarray(payload.length - 16);
      const body = payload.subarray(12, payload.length - 16);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
      decipher.setAuthTag(tag);
      plain = Buffer.concat([decipher.update(body), decipher.final()]);
    } else if (alg === 'chacha') {
      if (payload.length < 12 + 16) throw new Error('密文太短');
      const nonce = payload.subarray(0, 12);
      const tag = payload.subarray(payload.length - 16);
      const body = payload.subarray(12, payload.length - 16);
      const decipher = crypto.createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
      decipher.setAuthTag(tag);
      plain = Buffer.concat([decipher.update(body), decipher.final()]);
    } else {
      if (payload.length <= 16 || (payload.length - 16) % 16 !== 0) throw new Error('密文格式不对');
      const decipher = crypto.createDecipheriv('aes-256-cbc', key, payload.subarray(0, 16));
      plain = Buffer.concat([decipher.update(payload.subarray(16)), decipher.final()]);
    }
    return plain.toString('utf8');
  } catch (error) {
    if (error.message && /密文|格式/.test(error.message)) throw error;
    throw new Error('解不开。要么口令错了，要么内容被改动过、或者复制不完整。');
  }
}

// ---- 古典密码 ----
function caesar(text, shift) {
  const normalized = ((Number(shift) % 26) + 26) % 26;
  if (!normalized) return text;
  return text.replace(/[A-Za-z]/g, (char) => {
    const base = char >= 'a' ? 97 : 65;
    return String.fromCharCode(base + ((char.charCodeAt(0) - base + normalized) % 26));
  });
}

function vigenere(text, key, decode) {
  const shifts = [...String(key || '').toUpperCase()].filter((c) => c >= 'A' && c <= 'Z').map((c) => c.charCodeAt(0) - 65);
  if (!shifts.length) return text;
  let cursor = 0;
  return text.replace(/[A-Za-z]/g, (char) => {
    const base = char >= 'a' ? 97 : 65;
    const shift = shifts[cursor % shifts.length] * (decode ? -1 : 1);
    cursor += 1;
    return String.fromCharCode(base + (((char.charCodeAt(0) - base + shift) % 26 + 26) % 26));
  });
}

const MORSE = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....',
  I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.',
  Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
  Y: '-.--', Z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-',
  5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.', '.': '.-.-.-', ',': '--..--',
  '?': '..--..', "'": '.----.', '!': '-.-.--', '/': '-..-.', '(': '-.--.', ')': '-.--.-',
  '&': '.-...', ':': '---...', ';': '-.-.-.', '=': '-...-', '+': '.-.-.', '-': '-....-',
  _: '..--.-', '"': '.-..-.', '$': '...-..-', '@': '.--.-.'
};

function xorBytes(data, key) {
  const keyBytes = Buffer.from(String(key || ''), 'utf8');
  if (!keyBytes.length) return data;
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i += 1) out[i] = data[i] ^ keyBytes[i % keyBytes.length];
  return out;
}

function classic({ cipher, direction, text, key, shift, format }) {
  const decode = direction === 'decode';
  const input = String(text || '');
  switch (cipher) {
    case 'caesar': {
      const raw = Number(shift);
      const amount = Number.isFinite(raw) ? Math.trunc(raw) : 3;
      return caesar(input, amount * (decode ? -1 : 1));
    }
    case 'rot13':
      return caesar(input, 13);
    case 'vigenere':
      return vigenere(input, key, decode);
    case 'xor': {
      if (!key) throw new Error('异或需要密钥');
      if (!decode) {
        const bytes = xorBytes(Buffer.from(input, 'utf8'), key);
        if (format === 'base64') return bytes.toString('base64');
        if (format === 'text') {
          const textValue = bytes.toString('utf8');
          return textValue.includes('\ufffd') ? bytes.toString('hex').toUpperCase() : textValue;
        }
        return bytes.toString('hex').toUpperCase();
      }
      const trimmed = input.trim();
      const compact = trimmed.replace(/[\s:]/g, '');
      let bytes;
      if (compact.length % 2 === 0 && /^[0-9a-f]+$/i.test(compact)) bytes = Buffer.from(compact, 'hex');
      else {
        try { bytes = Buffer.from(compact.replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }
        catch { bytes = Buffer.from(trimmed, 'utf8'); }
        if (!bytes.length) bytes = Buffer.from(trimmed, 'utf8');
      }
      const plain = xorBytes(bytes, key);
      return plain.toString('utf8').includes('\ufffd') ? plain.toString('hex').toUpperCase() : plain.toString('utf8');
    }
    case 'morse': {
      if (!decode) {
        return input.toUpperCase().split(/\s+/).filter(Boolean)
          .map((word) => [...word].map((char) => MORSE[char] || '').filter(Boolean).join(' '))
          .join(' / ');
      }
      const reverse = {};
      for (const [char, code] of Object.entries(MORSE)) if (!reverse[code]) reverse[code] = char;
      return input.split('/').map((word) => word.trim().split(/\s+/).map((code) => reverse[code] || '').join('')).join(' ').trim();
    }
    default:
      throw new Error(`不支持的古典密码：${cipher}`);
  }
}

function uniformIndex(modulo) {
  const limit = Math.floor(0x100000000 / modulo) * modulo;
  let value;
  do { value = crypto.randomBytes(4).readUInt32BE(0); } while (value >= limit);
  return value % modulo;
}

function shuffle(values) {
  for (let i = values.length - 1; i > 0; i -= 1) {
    const j = uniformIndex(i + 1);
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

function strengthOf(entropy) {
  if (entropy < 28) return { level: 'bad', label: '很弱' };
  if (entropy < 36) return { level: 'warn', label: '弱' };
  if (entropy < 60) return { level: 'ok', label: '中等' };
  if (entropy < 80) return { level: 'good', label: '强' };
  return { level: 'good', label: '很强' };
}

const PASSWORD_CLASSES = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digit: '0123456789',
  symbol: '!@#$%^&*()-_=+[]{};:,.?/~'
};

function randomPassword(payload) {
  const length = Math.max(1, Math.min(4096, Math.trunc(Number(payload.length)) || 20));
  let alphabet = String(payload.alphabet || '');
  let groups = [];
  const excludeAmbiguous = Boolean(payload.excludeAmbiguous);
  const classes = payload.classes && typeof payload.classes === 'object' ? payload.classes : {};
  const pick = (key, fallback) => (payload[key] !== undefined ? Boolean(payload[key]) : (classes[key] !== undefined ? Boolean(classes[key]) : fallback));
  if (!alphabet) {
    const useUpper = pick('upper', pick('uppercase', true));
    const useLower = pick('lower', pick('lowercase', true));
    const useDigit = pick('digit', pick('digits', true));
    const useSymbol = pick('symbol', pick('symbols', true));
    const map = { upper: useUpper, lower: useLower, digit: useDigit, symbol: useSymbol };
    for (const [key, chars] of Object.entries(PASSWORD_CLASSES)) {
      if (!map[key]) continue;
      const filtered = [...chars].filter((char) => !excludeAmbiguous || !AMBIGUOUS_CHARS.has(char)).join('');
      if (filtered) groups.push(filtered);
    }
    alphabet = groups.join('');
    if (!alphabet) throw new Error('至少勾选一种字符类，否则密码没处取字符。');
  }
  const chars = [...alphabet];
  const out = [];
  if (groups.length && length >= groups.length) {
    // 保证每个选中的字符类至少出现一次，再统一洗牌。
    for (const group of groups) out.push(group[uniformIndex(group.length)]);
    while (out.length < length) out.push(chars[uniformIndex(chars.length)]);
    shuffle(out);
  } else {
    for (let i = 0; i < length; i += 1) out.push(chars[uniformIndex(chars.length)]);
  }
  const value = out.join('');
  const entropy = Math.round(length * Math.log2(chars.length) * 10) / 10;
  return { value, length, alphabetSize: chars.length, entropy, strength: strengthOf(entropy) };
}

// ---- JWT ----
function base64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function fromBase64url(text) {
  const normalized = String(text).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized + '='.repeat((4 - normalized.length % 4) % 4), 'base64');
}
function parseJwtKey(text, format) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  if (format === 'base64') {
    const cleaned = trimmed.replace(/\s+/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    if (!/^[A-Za-z0-9_-]+={0,2}$/.test(cleaned)) throw new Error('密钥不是合法的 Base64');
    return fromBase64url(cleaned.replace(/=+$/, ''));
  }
  if (format === 'hex') {
    const cleaned = trimmed.replace(/^0x/i, '').replace(/[\s:]/g, '');
    if (!/^[0-9a-f]*$/i.test(cleaned) || cleaned.length % 2 !== 0) throw new Error('密钥不是合法的 Hex');
    return Buffer.from(cleaned, 'hex');
  }
  return Buffer.from(trimmed, 'utf8');
}
function hashForJwt(alg) {
  return { 256: 'sha256', 384: 'sha384', 512: 'sha512' }[Number(alg.slice(2))];
}

function stripToken(raw) {
  let text = String(raw ?? '').trim();
  text = text.replace(/^(?:Bearer|JWT|token\s*=)\s*/i, '');
  text = text.replace(/\s+/g, '');
  return text;
}

function decodeSegment(segment, label) {
  if (!segment) throw new Error(`${label} 段是空的`);
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(segment) || segment.length % 4 === 1) throw new Error(`${label} 段不是合法的 base64url 编码`);
  return fromBase64url(segment.replace(/=+$/, '')).toString('utf8');
}

function humanDuration(seconds) {
  const value = Math.abs(Number(seconds) || 0);
  if (value < 1) return '不到 1 秒';
  if (value < 60) return `${value.toFixed(0)} 秒`;
  if (value < 3600) return `${(value / 60).toFixed(1)} 分钟`;
  if (value < 86400) return `${(value / 3600).toFixed(1)} 小时`;
  if (value < 2592000) return `${(value / 86400).toFixed(1)} 天`;
  return `${(value / 2592000).toFixed(1)} 个月`;
}

function formatTime(seconds) {
  const date = new Date(Number(seconds) * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const CLAIM_ORDER = ['iss', 'sub', 'aud', 'exp', 'nbf', 'iat', 'jti', 'scope', 'azp', 'sid'];
const CLAIM_MEANINGS = {
  iss: '签发者（issuer）：谁发的这个 token',
  sub: '主体（subject）：token 代表谁',
  aud: '接收方（audience）：发给谁的，对不上就该拒收',
  jti: '唯一编号（JWT ID），防重放用',
  azp: '授权方（authorized party）',
  sid: '会话编号',
  client_id: '客户端标识',
  email: '邮箱',
  name: '用户名',
  preferred_username: '用户名',
  roles: '角色 / 用户组',
  role: '角色 / 用户组',
  groups: '角色 / 用户组',
  nonce: '一次性随机串，防重放',
  at_hash: 'access_token 的摘要，OIDC 用来校验',
  typ: '类型',
  scope: '权限范围',
  scopes: '权限范围'
};
const TIME_CLAIMS = new Set(['exp', 'nbf', 'iat', 'auth_time']);

function numericTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) return Number(value);
  return null;
}

function valueText(value) {
  if (typeof value === 'string') return value;
  if (value === null) return 'null';
  if (typeof value === 'object') { try { return JSON.stringify(value); } catch { return String(value); } }
  return String(value);
}

function buildClaims(payload, now) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const keys = Object.keys(payload);
  const ordered = keys.filter((key) => CLAIM_ORDER.includes(key));
  const rest = keys.filter((key) => !CLAIM_ORDER.includes(key)).sort((a, b) => a.localeCompare(b));
  return [...ordered, ...rest].map((key) => {
    const value = payload[key];
    const claim = {
      key,
      value,
      valueText: valueText(value),
      meaning: CLAIM_MEANINGS[key] || '自定义声明',
      status: 'normal',
      statusText: ''
    };
    if (key === 'scope' || key === 'scopes') {
      let count = 0;
      if (Array.isArray(value)) count = value.length;
      else if (typeof value === 'string') count = value.split(/\s+/).filter(Boolean).length;
      claim.statusText = `权限范围：${count} 项`;
    }
    if (TIME_CLAIMS.has(key)) {
      const seconds = numericTime(value);
      if (seconds !== null) {
        claim.time = seconds;
        claim.timeText = `${Math.round(seconds)} 秒 → ${formatTime(seconds)}`;
        if (key === 'exp') {
          if (now >= seconds) {
            claim.status = 'bad';
            claim.statusText = `过期时间：已经过期 ${humanDuration(now - seconds)}`;
          } else {
            const left = seconds - now;
            claim.status = left < 300 ? 'warn' : 'ok';
            claim.statusText = `过期时间：还有 ${humanDuration(left)} 失效`;
          }
        } else if (key === 'nbf') {
          if (now < seconds) {
            claim.status = 'warn';
            claim.statusText = `生效时间：还要等 ${humanDuration(seconds - now)} 才生效`;
          } else {
            claim.status = 'ok';
            claim.statusText = '生效时间：已生效';
          }
        } else if (key === 'iat') {
          if (now < seconds) {
            claim.status = 'warn';
            claim.statusText = `签发时间：比现在还晚 ${humanDuration(seconds - now)}`;
          } else {
            claim.status = 'ok';
            claim.statusText = `签发时间：${humanDuration(now - seconds)}前签发`;
          }
        }
      }
    }
    return claim;
  });
}

function timeVerdictOf(payload, header, now) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { status: 'info', text: 'payload 不是 JSON 对象，没法判断有效期' };
  }
  const exp = numericTime(payload.exp);
  const nbf = numericTime(payload.nbf);
  if (exp !== null && now >= exp) return { status: 'bad', text: `已过期（${humanDuration(now - exp)}前）` };
  if (nbf !== null && now < nbf) return { status: 'warn', text: '还没到生效时间' };
  if (exp !== null) return { status: 'ok', text: `在有效期内，还有 ${humanDuration(exp - now)}` };
  const alg = header && header.alg;
  if (!alg || alg === 'none') return { status: 'warn', text: '没有过期时间（exp），也没有签名——这类 token 谁拿到都能用' };
  return { status: 'warn', text: 'payload 里没有 exp，不会过期' };
}

function decodeJwt(token, now = Math.floor(Date.now() / 1000)) {
  const raw = stripToken(token);
  if (!raw) throw new Error('先把 token 贴进来');
  const parts = raw.split('.');
  if (parts.length < 2) throw new Error(`JWT 应该是 3 段（用 . 分隔），现在只有 ${parts.length} 段——是不是复制漏了？`);
  if (parts.length > 3) throw new Error(`JWT 应该是 3 段（用 . 分隔），现在有 ${parts.length} 段——检查一下是不是复制多了。`);
  const headerRaw = decodeSegment(parts[0], 'HEADER');
  const payloadRaw = decodeSegment(parts[1], 'PAYLOAD');
  let header;
  let payload;
  try { header = JSON.parse(headerRaw); } catch (error) { throw new Error(`HEADER 段不是合法 JSON：${error.message}`); }
  try { payload = JSON.parse(payloadRaw); } catch (error) { throw new Error(`PAYLOAD 段不是合法 JSON：${error.message}`); }
  const signatureText = parts[2] || '';
  let signature = Buffer.alloc(0);
  if (signatureText) {
    if (!/^[A-Za-z0-9_-]+={0,2}$/.test(signatureText) || signatureText.length % 4 === 1) throw new Error('SIGNATURE 段不是合法的 base64url 编码');
    signature = fromBase64url(signatureText.replace(/=+$/, ''));
  }
  const alg = header && typeof header === 'object' ? header.alg : undefined;
  const info = JWT_ALG_INFO[alg] || null;
  return {
    header: headerRaw,
    headerPretty: JSON.stringify(header, null, 2),
    payload: payloadRaw,
    payloadPretty: JSON.stringify(payload, null, 2),
    signature: signatureText,
    signatureBytes: signature.length,
    signatureHex: signature.toString('hex'),
    signatureBase64Url: signatureText,
    headerObject: header,
    payloadObject: payload,
    alg: alg || '',
    algorithmNote: info ? info.note : '',
    family: info ? info.family : 'unknown',
    claims: buildClaims(payload, now),
    timeVerdict: timeVerdictOf(payload, header, now),
    signingInput: `${parts[0]}.${parts[1]}`,
    token: raw
  };
}

function keyProblem(error, kind) {
  const message = String(error && error.message ? error.message : error || '');
  if (/private key/i.test(message)) return '这是私钥。验签要用公钥（PUBLIC KEY）或证书';
  if (/certificate/i.test(message)) return '证书读不出来，确认是完整的 PEM（含 BEGIN/END 两行）';
  if (/DECODER|asn1|nested|wrong tag|unsupported|bad/i.test(message)) {
    return kind === 'private'
      ? (kind === 'private' && /RSA/i.test(message) ? 'RSA 私钥读不出来，支持 PKCS#8（BEGIN PRIVATE KEY）和 PKCS#1（BEGIN RSA PRIVATE KEY）' : '私钥读不出来，确认是完整的 PEM（PKCS#8 / PKCS#1）')
      : '认不出的密钥格式，支持 PEM 公钥 / PEM 证书 / 裸 base64 DER';
  }
  return message || '密钥读不出来';
}

function loadPublicKey(raw) {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('公钥不能是空的');
  if (text.includes('-----BEGIN')) {
    if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text)) throw new Error('这是私钥。验签要用公钥（PUBLIC KEY）或证书');
    if (!/-----END [A-Z0-9 ]+-----/.test(text)) throw new Error('认不出的 PEM 块，看看是不是复制时漏了头尾');
    if (/-----BEGIN CERTIFICATE-----/.test(text)) {
      let cert;
      try { cert = new crypto.X509Certificate(text); } catch { throw new Error('证书读不出来，确认是完整的 PEM（含 BEGIN/END 两行）'); }
      return cert.publicKey;
    }
    if (!/-----BEGIN (?:RSA )?PUBLIC KEY-----/.test(text)) throw new Error('认不出的 PEM 块，看看是不是复制时漏了头尾');
    try { return crypto.createPublicKey(text); } catch { throw new Error('认不出的密钥格式，支持 PEM 公钥 / PEM 证书 / 裸 base64 DER'); }
  }
  const cleaned = text.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) throw new Error('认不出的密钥格式，支持 PEM 公钥 / PEM 证书 / 裸 base64 DER');
  const der = Buffer.from(cleaned + '='.repeat((4 - cleaned.length % 4) % 4), 'base64');
  for (const type of ['spki', 'pkcs1']) {
    try { return crypto.createPublicKey({ key: der, format: 'der', type }); } catch { /* 尝试下一种 DER 布局 */ }
  }
  throw new Error('认不出的密钥格式，支持 PEM 公钥 / PEM 证书 / 裸 base64 DER');
}

const ES_SIGNATURE_LENGTH = { ES256: 64, ES384: 96, ES512: 132 };

function verifyJwt({ token, key, keyFormat, expectedAlgorithm }, now = Math.floor(Date.now() / 1000)) {
  const decoded = decodeJwt(token, now);
  const alg = String(decoded.alg || '');
  const header = decoded.headerObject;
  const base = {
    header,
    headerObject: header,
    payloadObject: decoded.payloadObject,
    claims: decoded.claims,
    timeVerdict: decoded.timeVerdict,
    alg,
    algorithmNote: decoded.algorithmNote,
    signatureHex: decoded.signatureHex,
    signatureBytes: decoded.signatureBytes,
    headerPretty: decoded.headerPretty,
    payloadPretty: decoded.payloadPretty,
    headerRaw: decoded.header,
    payloadRaw: decoded.payload
  };
  const result = (valid, status, text) => ({ valid, status, reason: text, text, ...base });
  if (expectedAlgorithm && JWT_ALGORITHMS.includes(expectedAlgorithm) && expectedAlgorithm !== alg) {
    return result(false, 'unsupported', `token 的 alg 是 ${alg}，不是预期的 ${expectedAlgorithm}`);
  }
  const info = JWT_ALG_INFO[alg];
  if (!info) return result(false, 'unsupported', `header 里的 alg 是 "${alg}"，不认识这个算法`);
  if (alg === 'none') return result(false, 'noSignature', '没有签名');
  if (!decoded.signature) return result(false, 'invalid', `alg 写着 ${alg}，但第三段是空的`);
  if (!String(key ?? '').trim()) {
    if (info.family === 'hmac') return result(false, 'notAttempted', `验 ${alg} 签名需要填密钥（就是签名时用的那个）`);
    return result(false, 'notAttempted', `验 ${alg} 需要填公钥（PEM 或证书）`);
  }
  if (info.family === 'hmac') {
    let keyData;
    try { keyData = parseJwtKey(key, keyFormat || 'text'); }
    catch (error) { return result(false, 'badKey', `密钥读不出来：${error.message}`); }
    if (!keyData || !keyData.length) return result(false, 'badKey', '密钥读不出来：密钥不能是空的');
    const expected = crypto.createHmac(hashForJwt(alg), keyData).update(Buffer.from(decoded.signingInput)).digest();
    const valid = expected.length === decoded.signatureBytes && crypto.timingSafeEqual(expected, fromBase64url(decoded.signature.replace(/=+$/, '')));
    return result(valid, valid ? 'valid' : 'invalid', valid ? `${info.name} 校验通过` : '签名对不上：密钥不对，或者 token 被改过');
  }
  let keyObject;
  try { keyObject = loadPublicKey(key); }
  catch (error) { return result(false, 'badKey', `密钥读不出来：${error.message}`); }
  const message = Buffer.from(decoded.signingInput);
  const signature = fromBase64url(decoded.signature.replace(/=+$/, ''));
  try {
    let valid;
    if (alg.startsWith('ES')) {
      const expectedLength = ES_SIGNATURE_LENGTH[alg];
      if (signature.length !== expectedLength) {
        return result(false, 'invalid', `签名长度不对：${alg} 应该是 ${expectedLength} 字节，现在是 ${signature.length}`);
      }
      valid = crypto.verify(hashForJwt(alg), message, { key: keyObject, dsaEncoding: 'ieee-p1363' }, signature);
    } else if (alg.startsWith('PS')) {
      valid = crypto.verify(hashForJwt(alg), message, {
        key: keyObject, padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST
      }, signature);
    } else {
      valid = crypto.verify(hashForJwt(alg), message, keyObject, signature);
    }
    const label = alg.startsWith('ES') ? `ECDSA ${alg === 'ES256' ? 'P-256' : alg === 'ES384' ? 'P-384' : 'P-521'}` : (alg.startsWith('PS') ? 'RSA-PSS' : 'RSA');
    return result(valid, valid ? 'valid' : 'invalid', valid ? `${label} 校验通过` : '签名对不上：密钥不对，或者 token 被改过');
  } catch (error) {
    const messageText = String(error && error.message || error);
    if (/key|PEM|modulus|curve|type|algorithm/i.test(messageText)) return result(false, 'badKey', `密钥读不出来：${keyProblem(error)}`);
    return result(false, 'invalid', `验签失败：${messageText}`);
  }
}

function jwtSign({ payload, algorithm, key, keyFormat, kid }) {
  const alg = JWT_ALGORITHMS.includes(algorithm) ? algorithm : 'HS256';
  let payloadObject;
  if (typeof payload === 'string') {
    const text = payload.trim();
    if (!text) throw new Error('payload 得是一个 JSON 对象，比如 {"sub":"123"}');
    try { payloadObject = JSON.parse(text); } catch { throw new Error('payload 得是一个 JSON 对象，比如 {"sub":"123"}'); }
  } else {
    payloadObject = payload;
  }
  if (!payloadObject || typeof payloadObject !== 'object' || Array.isArray(payloadObject)) throw new Error('payload 得是一个 JSON 对象，比如 {"sub":"123"}');
  const header = { alg, typ: 'JWT' };
  if (kid !== undefined && kid !== null && String(kid).trim()) header.kid = String(kid).trim();
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payloadObject))}`;
  const info = JWT_ALG_INFO[alg];
  if (alg === 'none') return { token: `${signingInput}.`, header, payload: payloadObject, algorithm: alg, signatureBytes: 0 };
  const message = Buffer.from(signingInput);
  let signature;
  if (info.family === 'hmac') {
    if (!String(key ?? '').trim()) throw new Error(`${alg} 需要一个密钥（随便一长串，越长越好）`);
    let keyData;
    try { keyData = parseJwtKey(key, keyFormat || 'text'); } catch (error) { throw new Error(`密钥读不出来：${error.message}`); }
    if (!keyData || !keyData.length) throw new Error(`${alg} 需要一个密钥（随便一长串，越长越好）`);
    signature = crypto.createHmac(hashForJwt(alg), keyData).update(message).digest();
  } else {
    if (!String(key ?? '').trim()) throw new Error(`${alg} 需要私钥（PEM，PKCS#8 或 PKCS#1 都行）`);
    let privateKey;
    try { privateKey = crypto.createPrivateKey(String(key)); } catch (error) {
      if (alg.startsWith('ES')) throw new Error('EC 私钥读不出来，支持 PKCS#8（BEGIN PRIVATE KEY）');
      throw new Error('RSA 私钥读不出来，支持 PKCS#8（BEGIN PRIVATE KEY）和 PKCS#1（BEGIN RSA PRIVATE KEY）');
    }
    try {
      if (alg.startsWith('ES')) signature = crypto.sign(hashForJwt(alg), message, { key: privateKey, dsaEncoding: 'ieee-p1363' });
      else if (alg.startsWith('PS')) signature = crypto.sign(hashForJwt(alg), message, { key: privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST });
      else signature = crypto.sign(hashForJwt(alg), message, privateKey);
    } catch (error) { throw new Error(`签名失败：${error.message}`); }
  }
  return { token: `${signingInput}.${base64url(signature)}`, header, payload: payloadObject, algorithm: alg, signatureBytes: signature.length };
}

function generateJwtKeyPair(algorithm) {
  const alg = JWT_ALGORITHMS.includes(algorithm) ? algorithm : 'ES256';
  if (alg.startsWith('ES')) {
    const curve = { ES256: 'prime256v1', ES384: 'secp384r1', ES512: 'secp521r1' }[alg];
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: curve,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' }
    });
    return { privateKey, publicKey, algorithm: alg };
  }
  if (alg.startsWith('RS') || alg.startsWith('PS')) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' }
    });
    return { privateKey, publicKey, algorithm: alg };
  }
  throw new Error('只有非对称算法才能生成密钥对，HS 系列请直接填密钥');
}

const EXAMPLE_JWT = (() => {
  const key = 'seraphim-tools-demo-key';
  const payload = { sub: '1234567890', name: 'Seraphim', admin: true, iat: 1516239022 };
  return { key, keyFormat: 'text', algorithm: 'HS256', payload, token: jwtSign({ payload, algorithm: 'HS256', key, keyFormat: 'text' }).token };
})();

module.exports = function register(ctx = {}) {
  return {
    async 'crypto.digest'(payload) {
      let buffer;
      if (payload.encoding === 'base64') {
        buffer = Buffer.from(String(payload.text || '').replace(/\s+/g, ''), 'base64');
      } else if (payload.hex) {
        const cleaned = String(payload.text || '').replace(/\s+/g, '');
        if (!/^[0-9a-f]*$/i.test(cleaned) || cleaned.length % 2 !== 0) throw new Error('Hex 输入里出现了非法字符，或者位数不是偶数。');
        buffer = Buffer.from(cleaned, 'hex');
      } else {
        buffer = Buffer.from(String(payload.text || ''), 'utf8');
      }
      return digestResult(buffer, payload);
    },
    async 'crypto.hashFile'(payload) {
      let buffer;
      if (payload.path) {
        try { buffer = await fs.promises.readFile(String(payload.path)); }
        catch (error) { throw new Error(`文件读取失败：${error.message}`); }
      } else {
        const raw = String(payload.base64 || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
        buffer = Buffer.from(raw, 'base64');
      }
      return digestResult(buffer, payload);
    },
    async 'crypto.random'(payload) {
      const kind = payload.kind || 'bytes';
      if (kind === 'password') return randomPassword(payload);
      if (kind === 'bytes') {
        const count = Math.max(1, Math.min(1024, Math.trunc(Number(payload.length)) || 32));
        const bytes = crypto.randomBytes(count);
        return { hex: bytes.toString('hex'), base64: bytes.toString('base64'), bytes: count };
      }
      const count = Math.max(1, Math.min(100, Math.trunc(Number(payload.count)) || 1));
      const values = Array.from({ length: count }, () => crypto.randomUUID());
      return { value: values[0], values, count };
    },
    async 'crypto.encrypt'(payload) {
      return { value: encryptSymmetric(payload) };
    },
    async 'crypto.decrypt'(payload) {
      return { value: decryptSymmetric(payload) };
    },
    async 'crypto.classic'(payload) {
      return { value: classic(payload) };
    },
    async 'crypto.classic.caesarAll'(payload) {
      return { values: Array.from({ length: 25 }, (_, i) => ({ shift: i + 1, text: caesar(String(payload.text || ''), i + 1) })) };
    },
    async 'crypto.crcPresets'() {
      return {
        presets: CRC_PRESETS.map((p) => ({
          ...p,
          widthDigits: Math.ceil(p.width / 4),
          poly: `0x${p.poly.toString(16).toUpperCase().padStart(Math.ceil(p.width / 4), '0')}`,
          initial: `0x${p.initial.toString(16).toUpperCase().padStart(Math.ceil(p.width / 4), '0')}`,
          xorout: `0x${p.xorout.toString(16).toUpperCase().padStart(Math.ceil(p.width / 4), '0')}`,
          check: p.check.toString(16).toUpperCase().padStart(Math.ceil(p.width / 4), '0')
        }))
      };
    },
    async 'crypto.checksum'(payload) {
      let spec = CRC_PRESETS.find((item) => item.name === payload.preset);
      if (payload.preset === 'custom') {
        spec = {
          width: Number(payload.width) || 32,
          poly: BigInt(payload.poly || '0x04c11db7'),
          initial: BigInt(payload.initial || '0x0'),
          refin: Boolean(payload.refin),
          refout: Boolean(payload.refout),
          xorout: BigInt(payload.xorout || '0x0')
        };
      }
      if (!spec) throw new Error('未知的 CRC 预设');
      let buffer;
      if (payload.encoding === 'base64') buffer = Buffer.from(String(payload.text || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, ''), 'base64');
      else if (payload.inputKind === 'hex') buffer = Buffer.from(String(payload.text || '').replace(/\s/g, ''), 'hex');
      else if (payload.inputKind === 'base64') buffer = Buffer.from(String(payload.text || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, ''), 'base64');
      else buffer = Buffer.from(String(payload.text || ''), 'utf8');
      const value = crcCompute(buffer, spec);
      const digits = Math.ceil(spec.width / 4);
      const hex = value.toString(16).toUpperCase().padStart(digits, '0');
      const comparison = compareExpected(payload.expected, value, spec.width);
      return {
        hex,
        decimal: value.toString(),
        bytes: Math.max(1, Math.ceil(spec.width / 8)),
        inputBytes: buffer.length,
        expected: comparison.expected,
        expectedProvided: comparison.provided,
        expectedValid: comparison.valid,
        expectedBase: comparison.expectedBase,
        matches: comparison.matches,
        matchSwapped: comparison.matchSwapped,
        diff: comparison.diff,
        expectedValue: comparison.expectedValue,
        expectedSwapped: comparison.expectedSwapped,
        bytesBigEndian: comparison.bytesBigEndian,
        bytesLittleEndian: comparison.bytesLittleEndian,
        preset: spec.name || 'custom'
      };
    },
    async 'crypto.checksumFile'(payload) {
      let buffer;
      if (payload.path) {
        try { buffer = await fs.promises.readFile(String(payload.path)); }
        catch (error) { throw new Error(`文件读取失败：${error.message}`); }
      } else {
        const raw = String(payload.base64 || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
        buffer = Buffer.from(raw, 'base64');
      }
      let spec = CRC_PRESETS.find((item) => item.name === payload.preset);
      if (payload.preset === 'custom') {
        try {
          spec = {
            name: 'custom',
            width: Number(payload.width) || 32,
            poly: BigInt(payload.poly || '0x04c11db7'),
            initial: BigInt(payload.initial || '0x0'),
            refin: Boolean(payload.refin),
            refout: Boolean(payload.refout),
            xorout: BigInt(payload.xorout || '0x0')
          };
        } catch { throw new Error('自定义 CRC 参数里有不合法的数字，十六进制建议写成 0x 开头。'); }
      }
      if (!spec) throw new Error('未知的 CRC 预设');
      const value = crcCompute(buffer, spec);
      const digits = Math.ceil(spec.width / 4);
      const hex = value.toString(16).toUpperCase().padStart(digits, '0');
      const comparison = compareExpected(payload.expected, value, spec.width);
      return {
        hex,
        decimal: value.toString(),
        bytes: Math.max(1, Math.ceil(spec.width / 8)),
        inputBytes: buffer.length,
        expected: comparison.expected,
        expectedProvided: comparison.provided,
        expectedValid: comparison.valid,
        expectedBase: comparison.expectedBase,
        matches: comparison.matches,
        matchSwapped: comparison.matchSwapped,
        diff: comparison.diff,
        expectedValue: comparison.expectedValue,
        expectedSwapped: comparison.expectedSwapped,
        bytesBigEndian: comparison.bytesBigEndian,
        bytesLittleEndian: comparison.bytesLittleEndian,
        preset: spec.name || 'custom'
      };
    },
    async 'crypto.jwt.decode'(payload) {
      return decodeJwt(payload.token, Number(payload.now) || Math.floor(Date.now() / 1000));
    },
    async 'crypto.jwt.sign'(payload) {
      return jwtSign(payload);
    },
    async 'crypto.jwt.verify'(payload) {
      return verifyJwt(payload, Number(payload.now) || Math.floor(Date.now() / 1000));
    },
    async 'crypto.jwt.generateKeyPair'(payload) {
      return generateJwtKeyPair(payload.algorithm);
    },
    async 'crypto.jwt.example'() {
      return { ...EXAMPLE_JWT };
    },
    async 'crypto.readClipboard'() {
      if (!ctx.clipboard || typeof ctx.clipboard.readText !== 'function') throw new Error('当前环境读不到剪贴板');
      return { text: await ctx.clipboard.readText() };
    }
  };
};

module.exports.CRC_PRESETS = CRC_PRESETS;
module.exports.crcCompute = crcCompute;
module.exports.digestData = digestData;
module.exports.humanDuration = humanDuration;
module.exports.JWT_ALG_INFO = JWT_ALG_INFO;
