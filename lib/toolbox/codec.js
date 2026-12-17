const fs = require('node:fs');
const iconv = require('iconv-lite');

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const SEPARATORS = { none: '', space: ' ', colon: ':', dash: '-', comma: ',', newline: '\n' };
const DEFAULT_OPTIONS = {
  base64: { urlSafe: false, keepPadding: true, wrap76: false },
  base32: {},
  hex: { uppercase: false, prefix: false, separator: 'space', wrapEvery: 0 },
  binary: { separator: 'space', wrapEvery: 0 },
  octal: { separator: 'space', wrapEvery: 0 },
  decimal: { separator: 'space', wrapEvery: 0 },
  url: { strict: true, plusAsSpace: false },
  html: { numericOnly: false },
  unicode: { braced: false, escapeASCII: false },
  jsonString: { escapeUnicode: false }
};

function base64Encode(buffer, options = {}) {
  let text = buffer.toString('base64');
  if (options.urlSafe) text = text.replace(/\+/g, '-').replace(/\//g, '_');
  if (!options.keepPadding) text = text.replace(/=+$/, '');
  if (options.wrap76) text = text.replace(/(.{76})/g, '$1\n').replace(/\n$/, '');
  return text;
}

function base64Decode(text, options = {}) {
  let value = String(text || '').trim();
  const marker = value.indexOf('base64,');
  if (marker >= 0) value = value.slice(marker + 7);
  if (/^data:[^,]*,/.test(value)) value = value.replace(/^data:[^,]*,/, '');
  const hadContent = value.replace(/[\s"'`]/g, '').length > 0;
  value = value.replace(/[\s"'`]/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error('不是合法的 Base64 内容，检查一下是不是复制漏了字符。');
  if (value.length % 4 === 1) value = value.slice(0, -1);
  while (value.length % 4) value += '=';
  const buffer = Buffer.from(value, 'base64');
  if (!buffer.length && hadContent && !/^=+$/.test(value)) throw new Error('不是合法的 Base64 内容，检查一下是不是复制漏了字符。');
  return buffer;
}

function base32Encode(buffer) {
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
  while (output.length % 8) output += '=';
  return output;
}

function base32Decode(text) {
  const clean = String(text || '').toUpperCase().replace(/[\s\-=]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error(`“${char}” 里出现了 Base32 不认识的字符（只允许 A–Z 和 2–7）。`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(bytes);
}

// ---- HTML 实体（与 Swift 端 HTMLNamedEntities 同一张表） ----
const ENTITY_PAIRS = 'quot:34,amp:38,apos:39,lt:60,gt:62,nbsp:160,iexcl:161,cent:162,pound:163,curren:164,yen:165,brvbar:166,sect:167,uml:168,copy:169,ordf:170,laquo:171,not:172,shy:173,reg:174,macr:175,deg:176,plusmn:177,sup2:178,sup3:179,acute:180,micro:181,para:182,middot:183,cedil:184,sup1:185,ordm:186,raquo:187,frac14:188,frac12:189,frac34:190,iquest:191,Agrave:192,Aacute:193,Acirc:194,Atilde:195,Auml:196,Aring:197,AElig:198,Ccedil:199,Egrave:200,Eacute:201,Ecirc:202,Euml:203,Igrave:204,Iacute:205,Icirc:206,Iuml:207,ETH:208,Ntilde:209,Ograve:210,Oacute:211,Ocirc:212,Otilde:213,Ouml:214,times:215,Oslash:216,Ugrave:217,Uacute:218,Ucirc:219,Uuml:220,Yacute:221,THORN:222,szlig:223,agrave:224,aacute:225,acirc:226,atilde:227,auml:228,aring:229,aelig:230,ccedil:231,egrave:232,eacute:233,ecirc:234,euml:235,igrave:236,iacute:237,icirc:238,iuml:239,eth:240,ntilde:241,ograve:242,oacute:243,ocirc:244,otilde:245,ouml:246,divide:247,oslash:248,ugrave:249,uacute:250,ucirc:251,uuml:252,yacute:253,thorn:254,yuml:255,OElig:338,oelig:339,Scaron:352,scaron:353,Yuml:376,fnof:402,circ:710,tilde:732,Alpha:913,Beta:914,Gamma:915,Delta:916,Epsilon:917,Zeta:918,Eta:919,Theta:920,Iota:921,Kappa:922,Lambda:923,Mu:924,Nu:925,Xi:926,Omicron:927,Pi:928,Rho:929,Sigma:931,Tau:932,Upsilon:933,Phi:934,Chi:935,Psi:936,Omega:937,alpha:945,beta:946,gamma:947,delta:948,epsilon:949,zeta:950,eta:951,theta:952,iota:953,kappa:954,lambda:955,mu:956,nu:957,xi:958,omicron:959,pi:960,rho:961,sigmaf:962,sigma:963,tau:964,upsilon:965,phi:966,chi:967,psi:968,omega:969,thetasym:977,upsih:978,piv:982,ensp:8194,emsp:8195,thinsp:8201,zwnj:8204,zwj:8205,lrm:8206,rlm:8207,ndash:8211,mdash:8212,lsquo:8216,rsquo:8217,sbquo:8218,ldquo:8220,rdquo:8221,bdquo:8222,dagger:8224,Dagger:8225,bull:8226,hellip:8230,permil:8240,prime:8242,Prime:8243,lsaquo:8249,rsaquo:8250,oline:8254,frasl:8260,euro:8364,trade:8482,larr:8592,uarr:8593,rarr:8594,darr:8595,harr:8596,crarr:8629,lArr:8656,uArr:8657,rArr:8658,dArr:8659,hArr:8660,forall:8704,part:8706,exist:8707,empty:8709,nabla:8711,isin:8712,notin:8713,ni:8715,prod:8719,sum:8721,minus:8722,lowast:8727,radic:8730,prop:8733,infin:8734,ang:8736,and:8743,or:8744,cap:8745,cup:8746,int:8747,there4:8756,sim:8764,cong:8773,asymp:8776,ne:8800,equiv:8801,le:8804,ge:8805,sub:8834,sup:8835,nsub:8836,sube:8838,supe:8839,oplus:8853,otimes:8855,perp:8869,sdot:8901,lceil:8968,rceil:8969,lfloor:8970,rfloor:8971,lang:9001,rang:9002,loz:9674,spades:9824,clubs:9827,hearts:9829,diams:9830';
const ENTITY_BY_NAME = new Map();
const ENTITY_BY_CODE = new Map();
for (const pair of ENTITY_PAIRS.split(',')) {
  const [name, codeText] = pair.split(':');
  const code = Number(codeText);
  ENTITY_BY_NAME.set(name, code);
  if (!ENTITY_BY_CODE.has(code)) ENTITY_BY_CODE.set(code, name);
}

function htmlEncode(text, options = {}) {
  const numericOnly = Boolean(options.numericOnly ?? options.htmlNumericOnly);
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0);
    if (char === '&') out += '&amp;';
    else if (char === '<') out += '&lt;';
    else if (char === '>') out += '&gt;';
    else if (char === '"') out += '&quot;';
    else if (char === "'") out += '&#39;';
    else if (code > 0x7e) {
      const name = ENTITY_BY_CODE.get(code);
      if (!numericOnly && name) out += `&${name};`;
      else out += `&#${code};`;
    } else out += char;
  }
  return out;
}

function htmlDecode(text) {
  const input = String(text ?? '');
  let out = '';
  let i = 0;
  while (i < input.length) {
    const char = input[i];
    if (char !== '&') { out += char; i += 1; continue; }
    let semi = -1;
    for (let j = i + 1; j < Math.min(input.length, i + 34); j += 1) {
      if (input[j] === ';') { semi = j; break; }
      if (input[j] === '&') break;
    }
    let replaced = null;
    if (semi > i + 1) {
      const body = input.slice(i + 1, semi);
      if (/^#[xX][0-9a-fA-F]+$/.test(body)) {
        const value = parseInt(body.slice(2), 16);
        if (value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)) replaced = String.fromCodePoint(value);
      } else if (/^#[0-9]+$/.test(body)) {
        const value = parseInt(body.slice(1), 10);
        if (value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)) replaced = String.fromCodePoint(value);
      } else if (ENTITY_BY_NAME.has(body)) {
        replaced = String.fromCodePoint(ENTITY_BY_NAME.get(body));
      }
    }
    if (replaced !== null) { out += replaced; i = semi + 1; }
    else { out += char; i += 1; }
  }
  return out;
}

function unicodeEncode(text, options = {}) {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0);
    const needsEscape = code < 0x20 || code === 0x7f || code > 0x7e || options.escapeASCII;
    if (!needsEscape) { out += char; continue; }
    if (options.braced) {
      out += `\\u{${code.toString(16).toUpperCase()}}`;
    } else if (code > 0xffff) {
      const high = Math.floor((code - 0x10000) / 0x400) + 0xd800;
      const low = ((code - 0x10000) % 0x400) + 0xdc00;
      out += `\\u${high.toString(16).toUpperCase().padStart(4, '0')}\\u${low.toString(16).toUpperCase().padStart(4, '0')}`;
    } else {
      out += `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`;
    }
  }
  return out;
}

function unicodeDecode(text) {
  const input = String(text ?? '');
  let out = '';
  for (let i = 0; i < input.length;) {
    if (input[i] !== '\\') { out += input[i]; i += 1; continue; }
    const next = input[i + 1];
    if (next === 'u' && input[i + 2] === '{') {
      const end = input.indexOf('}', i + 3);
      const hex = end > i + 3 ? input.slice(i + 3, end) : '';
      if (end > 0 && /^[0-9a-fA-F]{1,6}$/.test(hex)) {
        const value = parseInt(hex, 16);
        if (value <= 0x10ffff) { out += String.fromCodePoint(value); i = end + 1; continue; }
      }
    } else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, i + 6))) {
      out += String.fromCharCode(parseInt(input.slice(i + 2, i + 6), 16));
      i += 6;
      continue;
    } else if (next === 'U' && /^[0-9a-fA-F]{8}$/.test(input.slice(i + 2, i + 10))) {
      const value = parseInt(input.slice(i + 2, i + 10), 16);
      if (value <= 0x10ffff) { out += String.fromCodePoint(value); i += 10; continue; }
    } else if (next === 'x' && /^[0-9a-fA-F]{2}$/.test(input.slice(i + 2, i + 4))) {
      out += String.fromCharCode(parseInt(input.slice(i + 2, i + 4), 16));
      i += 4;
      continue;
    }
    out += '\\';
    i += 1;
  }
  return out;
}

function jsonStringEncode(text, options = {}) {
  const escapeUnicode = Boolean(options.escapeUnicode ?? options.jsonEscapeUnicode);
  let out = '"';
  for (const char of text) {
    const code = char.codePointAt(0);
    if (char === '"') out += '\\"';
    else if (char === '\\') out += '\\\\';
    else if (char === '\n') out += '\\n';
    else if (char === '\r') out += '\\r';
    else if (char === '\t') out += '\\t';
    else if (char === '\b') out += '\\b';
    else if (char === '\f') out += '\\f';
    else if (code < 0x20) out += `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`;
    else if (escapeUnicode && code > 0x7e) {
      if (code <= 0xffff) out += `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`;
      else {
        const high = Math.floor((code - 0x10000) / 0x400) + 0xd800;
        const low = ((code - 0x10000) % 0x400) + 0xdc00;
        out += `\\u${high.toString(16).toUpperCase().padStart(4, '0')}\\u${low.toString(16).toUpperCase().padStart(4, '0')}`;
      }
    } else out += char;
  }
  return `${out}"`;
}

function jsonStringDecode(text) {
  const trimmed = String(text ?? '').trim();
  const wrapped = trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2 ? trimmed : `"${trimmed}"`;
  try {
    const value = JSON.parse(`[${wrapped}]`);
    if (Array.isArray(value) && value.length === 1 && typeof value[0] === 'string') return value[0];
  } catch { /* fall through */ }
  throw new Error('不是合法的 JSON 字符串内容，注意引号和控制字符都需要转义。');
}

function byteEncode(buffer, base, options = {}) {
  if (!buffer.length) return '';
  const radix = { binary: 2, octal: 8, decimal: 10, hex: 16 }[base];
  const width = base === 'binary' ? 8 : base === 'octal' ? 3 : 2;
  const hexUppercase = Boolean(options.hexUppercase ?? options.uppercase);
  const hexPrefix = Boolean(options.hexPrefix ?? options.prefix);
  const sepKey = options.separator === undefined ? 'space' : options.separator;
  let separator = SEPARATORS[sepKey] ?? ' ';
  if (sepKey === 'none' && (base !== 'hex' || hexPrefix)) separator = ' ';
  const parts = [...buffer].map((byte) => {
    if (base === 'decimal') return String(byte);
    const digits = byte.toString(radix).padStart(width, '0');
    const text = hexUppercase ? digits.toUpperCase() : digits;
    return base === 'hex' && hexPrefix ? `${hexUppercase ? '0X' : '0x'}${text}` : text;
  });
  const wrapEvery = Math.max(0, Math.trunc(Number(options.wrapEvery)) || 0);
  if (wrapEvery > 0 && sepKey !== 'newline') {
    const lines = [];
    for (let i = 0; i < parts.length; i += wrapEvery) lines.push(parts.slice(i, i + wrapEvery).join(separator));
    return lines.join('\n');
  }
  return parts.join(separator);
}

function parseByteString(text, radix, width) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return Buffer.alloc(0);
  if (radix === 10) {
    const tokens = trimmed.split(/[^0-9]+/).filter(Boolean);
    const bytes = tokens.map((token) => {
      const value = Number(token);
      if (!Number.isFinite(value) || value > 255) throw new Error(`“${token}” 不是 0–255 之间的字节值。`);
      return value;
    });
    return Buffer.from(bytes);
  }
  const cleanedRaw = trimmed.replace(/0x/gi, '');
  const allowed = radix === 2 ? '01' : radix === 8 ? '01234567' : '0123456789abcdefABCDEF';
  const cleaned = [...cleanedRaw].filter((char) => allowed.includes(char)).join('');
  if (!cleaned.length || cleaned.length % width !== 0) {
    throw new Error(`位数对不上：${radix} 进制下每 ${width} 个字符代表一个字节，现在有 ${cleaned.length} 个有效字符。`);
  }
  const bytes = [];
  for (let i = 0; i < cleaned.length; i += width) bytes.push(parseInt(cleaned.slice(i, i + width), radix));
  return Buffer.from(bytes);
}

function decodeBuffer(buffer) {
  if (!buffer.length) return '';
  const utf8 = buffer.toString('utf8');
  if (!utf8.includes('\ufffd')) return utf8;
  let gb;
  try { gb = iconv.decode(buffer, 'gb18030'); } catch { gb = ''; }
  if (gb && !gb.includes('\ufffd')) return gb;
  throw new Error('解码出来的字节不是合法的 UTF-8 / GB18030 文本，可能内容本身是二进制数据。');
}

function encode(algo, text, options = {}) {
  const input = String(text ?? '');
  const bytes = Buffer.from(input, 'utf8');
  switch (algo) {
    case 'base64': return base64Encode(bytes, options);
    case 'base32': return base32Encode(bytes);
    case 'hex': return byteEncode(bytes, 'hex', options);
    case 'binary':
    case 'octal':
    case 'decimal':
      return byteEncode(bytes, algo, options);
    case 'url': {
      let encoded = encodeURIComponent(input);
      if (options.urlStrict) {
        encoded = encoded.replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
      } else {
        // Swift 的 .urlQueryAllowed：保留查询串里常见的符号，不把它们转义。
        const keep = { '%24': '$', '%26': '&', '%2B': '+', '%2C': ',', '%2F': '/', '%3A': ':', '%3B': ';', '%3D': '=', '%3F': '?', '%40': '@' };
        encoded = encoded.replace(/%24|%26|%2B|%2C|%2F|%3A|%3B|%3D|%3F|%40/gi, (match) => keep[match.toUpperCase()]);
      }
      return encoded;
    }
    case 'html': return htmlEncode(input, options);
    case 'unicode': return unicodeEncode(input, options);
    case 'jsonString': return jsonStringEncode(input, options);
    default: throw new Error(`不支持的编码算法：${algo}`);
  }
}

function decode(algo, text, options = {}) {
  const input = String(text ?? '');
  switch (algo) {
    case 'base64': return input.trim() ? decodeBuffer(base64Decode(input, options)) : '';
    case 'base32': return input.trim() ? decodeBuffer(base32Decode(input)) : '';
    case 'hex': return decodeBuffer(parseByteString(input, 16, 2));
    case 'binary': return decodeBuffer(parseByteString(input, 2, 8));
    case 'octal': return decodeBuffer(parseByteString(input, 8, 3));
    case 'decimal': return decodeBuffer(parseByteString(input, 10, 1));
    case 'url': {
      if (!input.trim()) return '';
      const source = input.trim();
      const prepared = options.urlPlusAsSpace ? source.replace(/\+/g, ' ') : source;
      try { return decodeURIComponent(prepared); }
      catch { throw new Error('百分号编码不完整，可能是孤立的 % 或者截断的字节。'); }
    }
    case 'html': return htmlDecode(input);
    case 'unicode': return unicodeDecode(input);
    case 'jsonString': return jsonStringDecode(input);
    default: throw new Error(`不支持的解码算法：${algo}`);
  }
}

const CHARSETS = [
  { id: 'utf8', name: 'UTF-8' },
  { id: 'utf16', name: 'UTF-16（带 BOM）' },
  { id: 'utf16-le', name: 'UTF-16 LE' },
  { id: 'utf16-be', name: 'UTF-16 BE' },
  { id: 'utf32', name: 'UTF-32' },
  { id: 'ascii', name: 'ASCII' },
  { id: 'latin1', name: 'ISO-8859-1' },
  { id: 'win1252', name: 'Windows-1252' },
  { id: 'gb18030', name: 'GB18030 / GBK' },
  { id: 'big5', name: 'Big5（繁体）' },
  { id: 'shift_jis', name: 'Shift-JIS（日文）' },
  { id: 'euc-kr', name: 'EUC-KR（韩文）' },
  { id: 'macroman', name: 'Mac Roman' }
];

function hexDump(buffer, limit = 256) {
  const lines = [];
  const end = Math.min(buffer.length, limit);
  for (let offset = 0; offset < end; offset += 16) {
    const chunk = buffer.subarray(offset, Math.min(offset + 16, buffer.length));
    const hexPart = [...chunk].map((byte) => `${byte.toString(16).toUpperCase().padStart(2, '0')} `).join('').padEnd(48, ' ');
    const ascii = [...chunk].map((byte) => (byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '.')).join('');
    lines.push(`${offset.toString(16).toUpperCase().padStart(4, '0')}  ${hexPart} ${ascii}`);
  }
  return lines.join('\n');
}

function charsetConvert(payload) {
  const from = CHARSETS.find((item) => item.id === payload.from) || CHARSETS[0];
  const to = CHARSETS.find((item) => item.id === payload.to) || CHARSETS[0];
  const inputKind = payload.inputKind || 'text';
  const rawText = String(payload.text ?? '');
  let buffer;
  if (inputKind === 'hex') {
    const cleaned = rawText.replace(/0x/gi, '').replace(/[\s,:;\-_]/g, '');
    if (!/^[0-9a-f]*$/i.test(cleaned) || cleaned.length % 2 !== 0) throw new Error('Hex 内容里有非法字符，或者位数不是偶数。');
    buffer = Buffer.from(cleaned, 'hex');
  } else if (inputKind === 'base64') {
    buffer = base64Decode(rawText);
  } else {
    // Swift 语义：文本先按源编码变成字节，再把同一串字节按目标编码解释。
    if (from.id === 'ascii' && /[^\x00-\x7f]/.test(rawText)) throw new Error(`这段文本里有 ${from.name} 表示不了的字符，换个源编码或者删掉那些字符。`);
    buffer = iconv.encode(rawText, from.id);
    let roundtrip = null;
    try { roundtrip = iconv.decode(buffer, from.id); } catch { roundtrip = null; }
    if (roundtrip !== null && roundtrip.replace(/^\uFEFF/, '') !== rawText.replace(/^\uFEFF/, '')) {
      throw new Error(`这段文本里有 ${from.name} 表示不了的字符，换个源编码或者删掉那些字符。`);
    }
  }
  if (to.id === 'ascii' && buffer.some((byte) => byte > 0x7f)) {
    throw new Error(`这些字节按 ${to.name} 解释时有 0x80 以上的字节，${to.name} 里没有对应字符。`);
  }
  let result;
  try { result = iconv.decode(buffer, to.id); }
  catch { throw new Error(`这些字节按 ${to.name} 解码时出错了。`); }
  if (to.id === 'utf8' && result.includes('\ufffd')) {
    throw new Error('这些字节按 UTF-8 解码时有对应不上的字节，结果不完整。');
  }
  return {
    base64: buffer.toString('base64'),
    hex: buffer.toString('hex'),
    text: result,
    bytes: buffer.length,
    from: { id: from.id, name: from.name },
    to: { id: to.id, name: to.name },
    dump: hexDump(buffer),
    dumpTruncated: buffer.length > 256
  };
}

module.exports = function register(ctx = {}) {
  return {
    async 'codec.encode'(payload) {
      return { value: encode(payload.algorithm, payload.text, payload.options || {}) };
    },
    async 'codec.decode'(payload) {
      return { value: decode(payload.algorithm, payload.text, payload.options || {}) };
    },
    async 'codec.charsets'() {
      return { charsets: CHARSETS };
    },
    async 'codec.charset'(payload) {
      return charsetConvert(payload);
    },
    async 'codec.saveFile'(payload) {
      if (!ctx.dialog || typeof ctx.dialog.showSaveDialog !== 'function') throw new Error('当前环境没有保存对话框');
      const suggested = String(payload.suggestedName || 'codec-result.txt');
      const result = await ctx.dialog.showSaveDialog({ defaultPath: suggested, filters: [{ name: '文本文件', extensions: ['txt'] }] });
      if (!result || result.canceled || !result.filePath) return { saved: false, canceled: true, path: '' };
      await fs.promises.writeFile(result.filePath, String(payload.text ?? ''), 'utf8');
      return { saved: true, canceled: false, path: result.filePath };
    },
    async 'codec.readClipboard'() {
      if (!ctx.clipboard || typeof ctx.clipboard.readText !== 'function') throw new Error('当前环境读不到剪贴板');
      return { text: await ctx.clipboard.readText() };
    }
  };
};

module.exports.encode = encode;
module.exports.decode = decode;
module.exports.charsetConvert = charsetConvert;
module.exports.CHARSETS = CHARSETS;
module.exports.DEFAULT_OPTIONS = DEFAULT_OPTIONS;
