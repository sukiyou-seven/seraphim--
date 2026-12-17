const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const dnsPromises = require('node:dns').promises;
const { StringDecoder } = require('node:string_decoder');
const { execFile, spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let iconv = null;
try { iconv = require('iconv-lite'); } catch { /* 没有也能跑，只是不认非 UTF-8 编码 */ }

function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

function normalizeHeaderInput(input) {
  const list = [];
  const push = (name, value, enabled = true) => {
    const key = String(name ?? '').trim();
    if (!key) return;
    list.push({ name: key, value: String(value ?? ''), enabled: enabled !== false });
  };
  if (Array.isArray(input)) {
    for (const item of input) {
      if (item && typeof item === 'object') push(item.name, item.value, item.enabled);
      else if (typeof item === 'string') {
        const idx = item.indexOf(':');
        if (idx > 0) push(item.slice(0, idx), item.slice(idx + 1).trim());
      }
    }
  } else if (typeof input === 'string') {
    for (const line of input.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx > 0) push(line.slice(0, idx), line.slice(idx + 1).trim());
    }
  } else if (input && typeof input === 'object') {
    for (const [name, value] of Object.entries(input)) {
      if (Array.isArray(value)) push(name, value.join(', '));
      else push(name, value);
    }
  }
  return list;
}

function headersToObject(list, base) {
  const map = new Map();
  const add = (name, value) => {
    const key = String(name).toLowerCase();
    if (map.has(key)) map.get(key).value = value;
    else map.set(key, { name: String(name), value });
  };
  for (const item of normalizeHeaderInput(base)) if (item.enabled) add(item.name, item.value);
  for (const item of normalizeHeaderInput(list)) if (item.enabled) add(item.name, item.value);
  const out = {};
  for (const { name, value } of map.values()) out[name] = value;
  return out;
}

function headerValue(headersObj, name) {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headersObj)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

function setHeaderIfAbsent(headersObj, name, value) {
  if (headerValue(headersObj, name) === undefined) headersObj[name] = value;
}

function normalizeFields(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name ?? '').trim();
    if (!name) continue;
    out.push({
      name,
      value: String(item.value ?? ''),
      enabled: item.enabled !== false,
      path: item.path ? String(item.path) : '',
      filename: item.filename ? String(item.filename) : '',
      contentType: item.contentType ? String(item.contentType) : '',
      base64: typeof item.base64 === 'string' ? item.base64 : ''
    });
  }
  return out;
}

function decodeBuffer(buffer, contentType) {
  const charset = (String(contentType || '').match(/charset\s*=\s*"?([\w.:-]+)/i) || [])[1] || 'utf-8';
  const lower = charset.toLowerCase();
  if (lower === 'utf-8' || lower === 'utf8' || lower === 'us-ascii' || lower === 'ascii') return buffer.toString('utf8');
  if (iconv && iconv.encodingExists(charset)) {
    try { return iconv.decode(buffer, charset); } catch { /* 回退 */ }
  }
  try { return new TextDecoder(charset).decode(buffer); } catch { return buffer.toString('utf8'); }
}

function escapeMultipartValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '%0D%0A');
}

function buildMultipart(textFields, fileFields) {
  const boundary = `----SeraphimBoundary${randomBytes(10).toString('hex')}`;
  const chunks = [];
  const push = (text) => chunks.push(Buffer.from(text, 'utf8'));
  for (const field of textFields) {
    if (field.enabled === false) continue;
    push(`--${boundary}\r\nContent-Disposition: form-data; name="${escapeMultipartValue(field.name)}"\r\n\r\n${field.value}\r\n`);
  }
  for (const field of fileFields) {
    if (field.enabled === false) continue;
    let data;
    if (field.base64) data = Buffer.from(field.base64, 'base64');
    else if (field.path) data = fs.readFileSync(field.path);
    else data = Buffer.from(field.value || '', 'utf8');
    const filename = field.filename || (field.path ? path.basename(field.path) : 'file');
    const contentType = field.contentType || 'application/octet-stream';
    push(`--${boundary}\r\nContent-Disposition: form-data; name="${escapeMultipartValue(field.name)}"; filename="${escapeMultipartValue(filename)}"\r\nContent-Type: ${contentType}\r\n\r\n`);
    chunks.push(data);
    push('\r\n');
  }
  push(`--${boundary}--\r\n`);
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

// ---------------------------------------------------------------------------
// HTTP 请求器（自带耗时分解与重定向链）
// ---------------------------------------------------------------------------

function buildHttpBody(payload, headersObj) {
  const payloadFields = normalizeFields(payload.dataFields || payload.formFields || payload.fields || []);
  const fileFields = normalizeFields(payload.fileFields || payload.files || []);
  let bodyMode = payload.bodyMode;
  if (!bodyMode) {
    if (fileFields.length || payloadFields.some((f) => f.path || f.base64)) bodyMode = 'multipart';
    else if (payloadFields.length) bodyMode = 'form';
    else if (payload.body !== undefined && payload.body !== null && payload.body !== '') bodyMode = 'raw';
    else bodyMode = 'none';
  }
  let body = null;
  if (bodyMode === 'json' || bodyMode === 'raw') {
    const raw = payload.rawBody !== undefined ? String(payload.rawBody ?? '') : (payload.body !== undefined && payload.body !== null ? (typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body)) : '');
    body = Buffer.from(raw, 'utf8');
    if (bodyMode === 'json') setHeaderIfAbsent(headersObj, 'Content-Type', 'application/json');
  } else if (bodyMode === 'form') {
    const fields = payloadFields.filter((f) => f.enabled);
    const encoded = fields.map((f) => `${encodeURIComponent(f.name)}=${encodeURIComponent(f.value)}`).join('&');
    body = Buffer.from(encoded, 'utf8');
    setHeaderIfAbsent(headersObj, 'Content-Type', 'application/x-www-form-urlencoded; charset=utf-8');
  } else if (bodyMode === 'multipart') {
    const files = fileFields.length ? fileFields : payloadFields.filter((f) => f.path || f.base64 || f.filename);
    const texts = payloadFields.filter((f) => !f.path && !f.base64 && !f.filename);
    const built = buildMultipart(texts, files);
    body = built.body;
    // 用户自己写的 Content-Type 缺少 boundary 时替换成正确的
    const existing = headerValue(headersObj, 'Content-Type');
    if (!existing || !/boundary=/i.test(String(existing))) headersObj['Content-Type'] = built.contentType;
  }
  return { body, bodyMode };
}

function httpRequestOnce(urlString, options) {
  const started = process.hrtime.bigint();
  const elapsed = () => Number(process.hrtime.bigint() - started) / 1e6;
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(urlString); } catch { reject(new Error('URL 格式不正确')); return; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') { reject(new Error('只支持 http:// 或 https:// 地址')); return; }
    const transport = url.protocol === 'https:' ? https : http;
    const headers = options.headers || {};
    const timeout = clamp(Number(options.timeout) || 30000, 100, 300000);
    const maxBytes = clamp(Math.floor(Number(options.maxBytes) || 4 * 1024 * 1024), 1, 64 * 1024 * 1024);
    const body = options.body || null;
    const signal = options.signal || null;
    if (signal && signal.aborted) { reject(new Error('查询已停止')); return; }
    let aborted = false;
    const reqHeaders = { ...headers };
    if (body && !headerValue(reqHeaders, 'content-length')) reqHeaders['Content-Length'] = String(body.length);
    if (!headerValue(reqHeaders, 'User-Agent')) reqHeaders['User-Agent'] = 'SeraphimTools/1.0';
    if (!headerValue(reqHeaders, 'Accept')) reqHeaders['Accept'] = '*/*';
    if (!headerValue(reqHeaders, 'Accept-Encoding')) reqHeaders['Accept-Encoding'] = 'identity';
    const reqOptions = {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: String(options.method || 'GET').toUpperCase(),
      headers: reqHeaders,
      agent: false
    };
    if (url.protocol === 'https:' && options.insecure) reqOptions.rejectUnauthorized = false;
    const timings = { dns: null, connect: null, tls: null, send: null, waiting: null, ttfb: null, download: null, total: null };
    let timedOut = false;
    let sentAt = null;
    const req = transport.request(reqOptions, (res) => {
      timings.ttfb = elapsed();
      const chunks = [];
      let stored = 0;
      let total = 0;
      let truncated = false;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (stored < maxBytes) {
          const slice = chunk.length > maxBytes - stored ? chunk.subarray(0, maxBytes - stored) : chunk;
          chunks.push(slice);
          stored += slice.length;
        }
        if (total > maxBytes) truncated = true;
      });
      res.on('end', () => {
        clearTimeout(timer);
        cleanupAbort();
        timings.total = elapsed();
        timings.download = Math.max(0, timings.total - (timings.ttfb || 0));
        const connectedAt = timings.tls ?? timings.connect ?? timings.dns ?? 0;
        const sentPoint = sentAt ?? timings.ttfb;
        timings.send = Math.max(0, sentPoint - connectedAt);
        timings.waiting = Math.max(0, timings.ttfb - sentPoint);
        const buffer = Buffer.concat(chunks);
        const rawHeaders = [];
        for (let i = 0; i < res.rawHeaders.length; i += 2) rawHeaders.push({ name: res.rawHeaders[i], value: res.rawHeaders[i + 1] });
        const headersObject = {};
        for (const h of rawHeaders) {
          const key = h.name.toLowerCase();
          if (headersObject[key] === undefined) headersObject[key] = h.value;
          else headersObject[key] += `, ${h.value}`;
        }
        resolve({
          status: res.statusCode,
          statusText: res.statusMessage || '',
          ok: res.statusCode >= 200 && res.statusCode < 400,
          headers: rawHeaders,
          headersObject,
          body: decodeBuffer(buffer, headersObject['content-type']),
          base64: buffer.toString('base64'),
          bytes: total,
          truncated,
          contentType: headersObject['content-type'] || '',
          httpVersion: res.httpVersion,
          remoteAddress: res.socket?.remoteAddress || '',
          url: url.toString(),
          timings,
          ms: Math.round(timings.total)
        });
      });
      res.on('error', (error) => { clearTimeout(timer); cleanupAbort(); reject(rewriteHttpError(error, timeout)); });
    });
    const timer = setTimeout(() => {
      timedOut = true;
      req.destroy(new Error('请求超时'));
    }, timeout);
    const onAbort = () => {
      aborted = true;
      req.destroy(new Error('查询已停止'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const cleanupAbort = () => { if (signal) signal.removeEventListener('abort', onAbort); };
    req.on('socket', (socket) => {
      socket.on('lookup', () => { timings.dns = elapsed(); });
      socket.on('connect', () => { timings.connect = elapsed(); });
      socket.on('secureConnect', () => { timings.tls = elapsed(); });
    });
    req.on('error', (error) => {
      clearTimeout(timer);
      cleanupAbort();
      if (aborted) reject(new Error('查询已停止'));
      else if (timedOut) reject(new Error(`请求超时（${timeout} ms）`));
      else reject(rewriteHttpError(error, timeout));
    });
    req.on('finish', () => { sentAt = elapsed(); });
    if (body) req.write(body);
    req.end();
  });
}

function rewriteHttpError(error, timeout) {
  const code = error?.code || '';
  const message = String(error?.message || '未知错误');
  if (/SELF_SIGNED|DEPTH_ZERO|CERT_|UNABLE_TO_VERIFY|ERR_TLS_CERT/i.test(code)) {
    return new Error(`TLS 证书校验失败（${code}）：如果是自签证书，打开「信任自签证书」再试`);
  }
  if (code === 'ECONNREFUSED') return new Error(`连接被拒绝（${code}）：目标端口没有服务在监听`);
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new Error(`找不到主机（${code}）：检查一下域名拼写或 DNS`);
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') return new Error(`连接超时（${timeout} ms）`);
  if (code === 'ECONNRESET') return new Error('连接被对方重置');
  return new Error(message);
}

async function performHttpRequest(payload) {
  const url = String(payload.url || '').trim();
  if (!url) throw new Error('先填写 URL');
  let method = String(payload.method || 'GET').toUpperCase();
  if (!/^[A-Z]+$/.test(method)) throw new Error('请求方法不合法');
  const headersObj = headersToObject(payload.headers, payload.baseHeaders);
  const built = buildHttpBody(payload, headersObj);
  let body = built.body;
  if (method === 'GET' || method === 'HEAD') {
    if (body && payload.allowBodyOnGet !== true) { body = null; }
    if (body === null) {
      for (const key of Object.keys(headersObj)) if (/^content-(type|length)$/i.test(key)) delete headersObj[key];
    }
  }
  const follow = payload.followRedirects !== false;
  const maxRedirects = clamp(Number(payload.maxRedirects) || 10, 0, 20);
  const insecure = payload.insecure === true || payload.allowInsecureTLS === true;
  const timeout = clamp(Number(payload.timeout) || 30000, 100, 300000);
  const redirects = [];
  let currentUrl = url;
  let currentMethod = method;
  let currentBody = body;
  let currentHeaders = { ...headersObj };
  const started = Date.now();
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await httpRequestOnce(currentUrl, { method: currentMethod, headers: currentHeaders, body: currentBody, timeout, maxBytes: payload.maxBytes, insecure, signal: payload.signal });
    const location = response.headersObject.location;
    const isRedirect = [301, 302, 303, 307, 308].includes(response.status) && location;
    if (!isRedirect || !follow) {
      return { ...response, requestUrl: url, finalUrl: currentUrl, redirects, ms: Date.now() - started, bodyMode: built.bodyMode, requestMethod: method };
    }
    if (hop === maxRedirects) {
      return { ...response, requestUrl: url, finalUrl: currentUrl, redirects, ms: Date.now() - started, tooManyRedirects: true, bodyMode: built.bodyMode, requestMethod: method };
    }
    let nextUrl;
    try { nextUrl = new URL(location, currentUrl).toString(); } catch { return { ...response, requestUrl: url, finalUrl: currentUrl, redirects, ms: Date.now() - started }; }
    redirects.push({ status: response.status, url: currentUrl, location: nextUrl, ms: response.ms });
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
      currentMethod = 'GET';
      currentBody = null;
      for (const key of Object.keys(currentHeaders)) if (/^content-(type|length)$/i.test(key)) delete currentHeaders[key];
    }
    if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
      for (const key of Object.keys(currentHeaders)) if (/^authorization$/i.test(key)) delete currentHeaders[key];
    }
    currentUrl = nextUrl;
  }
  throw new Error('重定向次数过多');
}

// ---------------------------------------------------------------------------
// cURL 生成 / 解析
// ---------------------------------------------------------------------------

function shellQuote(text) {
  const value = String(text ?? '');
  if (value === '') return "''";
  if (/^[a-zA-Z0-9,./:@%+=_-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function normalizeCurlRequest(input = {}) {
  const base = {
    url: '', method: 'GET', headers: [], bodyMode: 'none', rawBody: '',
    dataFields: [], fileFields: [], authMode: 'none', username: '', password: '',
    bearerToken: '', cookies: '', userAgent: '', referer: '', followRedirects: false,
    insecure: false, compressed: false, includeHeaders: false, headOnly: false,
    silent: false, verbose: false, outputFile: '', connectTimeout: '', maxTime: ''
  };
  const merged = { ...base, ...(input && typeof input === 'object' ? input : {}) };
  merged.url = String(merged.url ?? '');
  merged.method = String(merged.method || 'GET').toUpperCase();
  merged.headers = normalizeHeaderInput(merged.headers).map((h) => ({ ...h, enabled: h.enabled !== false }));
  merged.bodyMode = ['none', 'json', 'raw', 'form', 'multipart'].includes(merged.bodyMode) ? merged.bodyMode : 'none';
  merged.rawBody = String(merged.rawBody ?? '');
  merged.dataFields = normalizeFields(merged.dataFields).map((f) => ({ name: f.name, value: f.value, enabled: f.enabled }));
  merged.fileFields = normalizeFields(merged.fileFields).map((f) => ({ name: f.name, value: f.path || f.value || '', contentType: f.contentType, enabled: f.enabled }));
  merged.authMode = ['none', 'basic', 'bearer'].includes(merged.authMode) ? merged.authMode : 'none';
  for (const key of ['username', 'password', 'bearerToken', 'cookies', 'userAgent', 'referer', 'outputFile', 'connectTimeout', 'maxTime']) merged[key] = String(merged[key] ?? '');
  for (const key of ['followRedirects', 'insecure', 'compressed', 'includeHeaders', 'headOnly', 'silent', 'verbose']) merged[key] = !!merged[key];
  return merged;
}

function buildCurl(input, style = 'multiLine') {
  const request = normalizeCurlRequest(input);
  const parts = ['curl'];
  const method = request.method.toUpperCase();
  const getForm = !request.headOnly && method === 'GET' && request.bodyMode === 'form';
  if (request.headOnly) parts.push('-I');
  else if (method && method !== 'GET') parts.push(`-X ${method}`);
  if (getForm) parts.push('-G');
  if (request.url) parts.push(shellQuote(request.url));

  const headerLines = [];
  for (const header of request.headers) {
    if (header.enabled === false) continue;
    const name = String(header.name || '').trim();
    if (!name) continue;
    headerLines.push([name, header.value]);
  }
  if (!request.headOnly && request.bodyMode === 'json' && !headerLines.some(([name]) => name.toLowerCase() === 'content-type')) {
    headerLines.push(['Content-Type', 'application/json']);
  }
  if (request.authMode === 'bearer' && request.bearerToken && !headerLines.some(([name]) => name.toLowerCase() === 'authorization')) {
    headerLines.push(['Authorization', `Bearer ${request.bearerToken}`]);
  }
  for (const [name, value] of headerLines) parts.push(`-H ${shellQuote(`${name}: ${value}`)}`);

  if (request.authMode === 'basic' && request.username) {
    const credential = request.password ? `${request.username}:${request.password}` : request.username;
    parts.push(`-u ${shellQuote(credential)}`);
  }
  if (request.cookies) parts.push(`-b ${shellQuote(request.cookies)}`);
  if (request.userAgent) parts.push(`-A ${shellQuote(request.userAgent)}`);
  if (request.referer) parts.push(`-e ${shellQuote(request.referer)}`);

  if (request.headOnly) {
    /* HEAD 不发送请求体 */
  } else if (request.bodyMode === 'json') {
    const text = request.rawBody.trim();
    if (text) parts.push(`-d ${shellQuote(text)}`);
  } else if (request.bodyMode === 'raw') {
    if (request.rawBody) parts.push(`--data-raw ${shellQuote(request.rawBody)}`);
  } else if (request.bodyMode === 'form') {
    for (const field of request.dataFields) {
      if (field.enabled === false || !field.name) continue;
      const payload = field.value === '' ? field.name : `${field.name}=${field.value}`;
      parts.push(`--data-urlencode ${shellQuote(payload)}`);
    }
  } else if (request.bodyMode === 'multipart') {
    for (const field of request.dataFields) {
      if (field.enabled === false || !field.name) continue;
      parts.push(`-F ${shellQuote(`${field.name}=${field.value}`)}`);
    }
    for (const field of request.fileFields) {
      if (field.enabled === false || !field.name) continue;
      const filePath = String(field.value || '').trim();
      if (!filePath) continue;
      parts.push(`-F ${shellQuote(`${field.name}=@${filePath}${field.contentType ? `;type=${field.contentType}` : ''}`)}`);
    }
  }

  const pretty = style === 'pretty';
  if (request.followRedirects) parts.push('-L');
  if (request.insecure) parts.push('-k');
  if (!pretty) {
    if (request.compressed) parts.push('--compressed');
    if (request.includeHeaders) parts.push('-i');
    if (request.verbose) parts.push('-v');
    if (request.silent) parts.push('-s');
    if (request.connectTimeout) parts.push(`--connect-timeout ${request.connectTimeout}`);
    if (request.maxTime) parts.push(`-m ${request.maxTime}`);
  }
  if (request.outputFile) parts.push(`-o ${shellQuote(request.outputFile)}`);

  if (style === 'multiLine' && parts.length > 1) {
    const head = `${parts[0]} ${parts[1]}`;
    const rest = parts.slice(2).map((part) => `  ${part}`);
    return [head, ...rest].join(' \\\n');
  }
  return parts.join(' ');
}

function tokenizeCurl(input) {
  const text = String(input || '').replace(/\\\r?\n/g, ' ');
  const tokens = [];
  let current = '';
  let quote = null;
  let active = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) { quote = null; continue; }
      if (ch === '\\' && quote === '"' && i + 1 < text.length) {
        const next = text[i + 1];
        if (next === '"' || next === '\\' || next === '$' || next === '`') { current += next; i += 1; continue; }
      }
      current += ch;
      active = true;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; active = true; continue; }
    if (/\s/.test(ch)) {
      if (active || current) { tokens.push(current); current = ''; active = false; }
      continue;
    }
    if (ch === '\\' && i + 1 < text.length) { current += text[i + 1]; i += 1; active = true; continue; }
    current += ch;
    active = true;
  }
  if (active || current) tokens.push(current);
  return tokens;
}

const CURL_VALUE_SHORT_FLAGS = new Set(['-X', '-H', '-d', '-F', '-u', '-b', '-A', '-e', '-o', '-m', '-T', '-x', '-w', '-E', '-c', '-r']);
const CURL_BOOLEAN_SHORT_FLAGS = new Set(['L', 'k', 'i', 'I', 's', 'S', 'v', 'G', 'O', 'N', 'f', 'J', 'g']);

function decodeFormPiece(text) {
  try { return decodeURIComponent(String(text).replace(/\+/g, ' ')); } catch { return String(text); }
}

function parseCurl(input) {
  const request = {
    url: '', method: '', headers: [], bodyMode: 'none', rawBody: '',
    dataFields: [], fileFields: [], authMode: 'none', username: '', password: '',
    bearerToken: '', cookies: '', userAgent: '', referer: '', followRedirects: false,
    insecure: false, compressed: false, includeHeaders: false, headOnly: false,
    silent: false, verbose: false, outputFile: '', connectTimeout: '', maxTime: ''
  };
  const warnings = [];
  const unknown = [];
  const dataParts = [];
  const urlEncodedFields = [];
  const multipartFields = [];
  let sawData = false;
  let sawCurl = false;
  let getMode = false;

  const tokens = tokenizeCurl(input);
  if (!tokens.length) {
    warnings.push('没读到内容，先粘一条 curl 命令进来');
    return { request: normalizeCurlRequest(request), warnings, unknown };
  }

  let index = 0;
  const takeValue = (inlineValue) => {
    if (inlineValue !== null && inlineValue !== undefined) return inlineValue;
    if (index < tokens.length) { const value = tokens[index]; index += 1; return value; }
    return null;
  };

  const applyBoolean = (flag) => {
    switch (flag) {
      case '-L': case '--location': request.followRedirects = true; break;
      case '-k': case '--insecure': request.insecure = true; break;
      case '--compressed': request.compressed = true; break;
      case '-i': case '--include': request.includeHeaders = true; break;
      case '-I': case '--head': request.headOnly = true; request.method = 'HEAD'; break;
      case '-s': case '--silent': request.silent = true; break;
      case '-S': case '--show-error': break;
      case '-sS': request.silent = true; break;
      case '-v': case '--verbose': request.verbose = true; break;
      case '-G': case '--get': getMode = true; break;
      default:
        if (String(flag).startsWith('-')) unknown.push(flag);
        break;
    }
  };

  const applyFlag = (flag, value) => {
    switch (flag) {
      case '-X': case '--request': request.method = String(value || '').toUpperCase(); return;
      case '-H': case '--header': {
        if (value === null) return;
        const colon = value.indexOf(':');
        if (colon > 0) request.headers.push({ name: value.slice(0, colon).trim(), value: value.slice(colon + 1).trim(), enabled: true });
        else warnings.push(`请求头「${value}」没有冒号，已跳过`);
        return;
      }
      case '-d': case '--data': case '--data-raw': case '--data-binary': {
        if (value === null) return;
        if (value.startsWith('@')) warnings.push(`--data-binary @文件 不支持，已跳过 ${value}`);
        else { dataParts.push(value); sawData = true; }
        return;
      }
      case '--data-urlencode': {
        if (value === null) return;
        const eq = value.indexOf('=');
        if (eq >= 0) urlEncodedFields.push({ name: value.slice(0, eq), value: value.slice(eq + 1) });
        else urlEncodedFields.push({ name: value, value: '' });
        sawData = true;
        return;
      }
      case '-F': case '--form': {
        if (value === null) return;
        const eq = value.indexOf('=');
        if (eq > 0) { multipartFields.push({ name: value.slice(0, eq), value: value.slice(eq + 1) }); sawData = true; }
        else warnings.push(`表单字段「${value}」没有等号，已跳过`);
        return;
      }
      case '-u': case '--user': {
        if (value === null) return;
        const colon = value.indexOf(':');
        if (colon >= 0) { request.username = value.slice(0, colon); request.password = value.slice(colon + 1); }
        else request.username = value;
        request.authMode = 'basic';
        return;
      }
      case '-b': case '--cookie': {
        if (value === null) return;
        if (value.startsWith('@')) warnings.push(`cookie 文件 ${value} 不支持，已忽略`);
        else request.cookies = request.cookies ? `${request.cookies}; ${value}` : value;
        return;
      }
      case '-A': case '--user-agent': request.userAgent = value ?? ''; return;
      case '-e': case '--referer': request.referer = value ?? ''; return;
      case '-o': case '--output': request.outputFile = value ?? ''; return;
      case '--connect-timeout': request.connectTimeout = value ?? ''; return;
      case '-m': case '--max-time': request.maxTime = value ?? ''; return;
      case '--url': request.url = value ?? ''; return;
      case '--json': {
        if (value === null) return;
        dataParts.push(value);
        sawData = true;
        request.headers.push({ name: 'Content-Type', value: 'application/json', enabled: true });
        request.headers.push({ name: 'Accept', value: 'application/json', enabled: true });
        return;
      }
      case '--data-ascii': {
        if (value === null) return;
        if (value.startsWith('@')) warnings.push(`--data-ascii @文件 不支持，已跳过 ${value}`);
        else { dataParts.push(value); sawData = true; }
        return;
      }
      default:
        if (String(flag).startsWith('-')) {
          unknown.push(flag);
          if (CURL_VALUE_SHORT_FLAGS.has(flag) && value === null && index < tokens.length) index += 1;
        }
        return;
    }
  };

  while (index < tokens.length) {
    let token = tokens[index];
    index += 1;
    if (!sawCurl && (token === 'curl' || token.endsWith('/curl'))) { sawCurl = true; continue; }
    if (!sawCurl && (token === '$' || token === '>' || token === 'PS>' || token === '~' || token === '~$')) continue;

    let inlineValue = null;
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq > 1) { inlineValue = token.slice(eq + 1); token = token.slice(0, eq); }
    } else if (token.startsWith('-') && token.length > 2) {
      const flag = token.slice(0, 2);
      const rest = token.slice(2);
      if (CURL_VALUE_SHORT_FLAGS.has(flag)) { token = flag; inlineValue = rest; }
      else if ([...token.slice(1)].every((letter) => CURL_BOOLEAN_SHORT_FLAGS.has(letter))) {
        for (const letter of token.slice(1)) applyBoolean(`-${letter}`);
        continue;
      }
    }

    if (token.startsWith('--')) {
      if (CURL_VALUE_SHORT_FLAGS.has(token) || ['--request', '--header', '--data', '--data-raw', '--data-binary', '--data-urlencode', '--data-ascii', '--form', '--user', '--cookie', '--user-agent', '--referer', '--output', '--max-time', '--connect-timeout', '--url', '--json'].includes(token)) {
        applyFlag(token, takeValue(inlineValue));
      } else {
        applyBoolean(token);
      }
      continue;
    }
    if (token.startsWith('-') && token !== '-') {
      if (CURL_VALUE_SHORT_FLAGS.has(token)) applyFlag(token, takeValue(inlineValue));
      else applyBoolean(token);
      continue;
    }
    if (!request.url) request.url = token;
    else warnings.push(`多出来的参数「${token}」已忽略`);
  }

  if (multipartFields.length) {
    request.bodyMode = 'multipart';
    for (const field of multipartFields) {
      if (field.value.startsWith('@')) {
        let spec = field.value.slice(1);
        let contentType = '';
        const semi = spec.indexOf(';');
        if (semi >= 0) {
          const meta = spec.slice(semi + 1);
          spec = spec.slice(0, semi);
          const match = meta.match(/type=([^;]+)/i);
          if (match) contentType = match[1].trim();
        }
        request.fileFields.push({ name: field.name, value: spec.trim(), contentType, enabled: true });
      } else {
        request.dataFields.push({ name: field.name, value: field.value, enabled: true });
      }
    }
  } else if (urlEncodedFields.length) {
    request.bodyMode = 'form';
    request.dataFields = urlEncodedFields.map((field) => ({ name: field.name, value: field.value, enabled: true }));
    if (urlEncodedFields.some((field) => field.value.includes('%'))) {
      warnings.push('--data-urlencode 的值里含 %，本工具按原文处理，不会被二次编码');
    }
  } else if (dataParts.length) {
    const joined = dataParts.join('&');
    const trimmed = joined.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      request.bodyMode = 'json';
      request.rawBody = joined;
    } else if (joined.includes('=') && !joined.includes('\n')) {
      request.bodyMode = 'form';
      request.dataFields = joined.split('&').map((piece) => {
        const eq = piece.indexOf('=');
        if (eq < 0) return { name: decodeFormPiece(piece), value: '', enabled: true };
        return { name: decodeFormPiece(piece.slice(0, eq)), value: decodeFormPiece(piece.slice(eq + 1)), enabled: true };
      });
    } else {
      request.bodyMode = 'raw';
      request.rawBody = joined;
    }
  } else if (sawData) {
    request.bodyMode = 'none';
  }

  if (getMode && !request.headOnly) {
    const queryParts = [];
    for (const field of urlEncodedFields) {
      queryParts.push(`${encodeURIComponent(field.name)}=${encodeURIComponent(field.value)}`);
    }
    if (dataParts.length) queryParts.push(dataParts.join('&'));
    if (queryParts.length && request.url) {
      const query = queryParts.join('&');
      request.url += (request.url.includes('?') ? '&' : '?') + query;
    }
    request.bodyMode = 'none';
    request.rawBody = '';
    request.dataFields = [];
    request.fileFields = [];
    request.method = 'GET';
    sawData = false;
  }

  if (request.headOnly) request.method = 'HEAD';
  else if (!request.method) request.method = sawData ? 'POST' : 'GET';
  else if (request.method === 'GET' && sawData) {
    warnings.push('命令里没写 -X，但带了 -d，curl 实际会按 POST 发送');
    request.method = 'POST';
  }
  if (!request.url) warnings.push('没找到 URL');
  return { request: normalizeCurlRequest(request), warnings, unknown };
}

// ---------------------------------------------------------------------------
// IP 查询
// ---------------------------------------------------------------------------

function pushField(fields, label, value, highlight = false) { if (value !== undefined && value !== null && String(value).trim() !== '') fields.push({ label, value: String(value), highlight }); }

function ipFamily(ip) { return String(ip || '').includes(':') ? 'IPv6' : 'IPv4'; }

function parsePlain(body) {
  const raw = String(body || '').trim();
  const ip = raw.split(/\s+/)[0] || '';
  if (!ip || /\s/.test(raw)) throw new Error('服务没有返回有效的 IP 地址');
  const family = ipFamily(ip);
  const fields = [];
  pushField(fields, 'IP', ip, true);
  pushField(fields, '地址族', family);
  pushField(fields, '说明', `本机 ${family} 出口地址`);
  return { ip, field: ip, family, fields };
}

function parseIpip(body) {
  const text = String(body || '').trim();
  const match = text.match(/当前\s*IP[：:]\s*([^\s]+)\s*([^\n]*)/i) || text.match(/IP[：:]\s*([^\s]+)\s*([^\n]*)/i) || text.match(/(\d+\.\d+\.\d+\.\d+|[0-9a-f:]{3,})/i);
  const ip = match ? match[1] : text;
  let location = '';
  if (match && match[2]) location = match[2].replace(/\s+/g, ' ').trim();
  else if (text.includes('当前 IP')) location = text.replace(/^.*?当前\s*IP[：:]\s*\S+\s*/, '').trim();
  if (!location && text !== ip) location = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && line !== ip).join(' ');
  location = location.replace(/^来自于[：:]\s*/, '').trim();
  let isp = '';
  const parts = location.split(/\s+/).filter(Boolean);
  if (parts.length > 1 && /(联通|电信|移动|广电|教育网|铁通|鹏博士|联通|BGP|IDC|Alibaba|Tencent|Cloud)/i.test(parts[parts.length - 1])) {
    isp = parts.pop();
    location = parts.join(' ');
  }
  const fields = [];
  pushField(fields, 'IP', ip, true);
  pushField(fields, '地址族', ipFamily(ip));
  pushField(fields, '归属地', location || '未提供', true);
  pushField(fields, '运营商', isp);
  return { ip, field: location || '未提供归属地', location, isp, family: ipFamily(ip), fields };
}

function parseIpapi(data) {
  if (data.status === 'fail') throw new Error(data.message || '查询失败');
  const location = [data.country, data.regionName, data.city].filter(Boolean).join(' ');
  const fields = [];
  pushField(fields, 'IP', data.query, true);
  pushField(fields, '地址族', ipFamily(data.query));
  pushField(fields, '归属地', location, true);
  pushField(fields, '邮编', data.zip);
  pushField(fields, 'ISP', data.isp);
  pushField(fields, '运营商', data.org || data.as);
  pushField(fields, 'ASN', data.as);
  pushField(fields, '时区', data.timezone);
  pushField(fields, '经纬度', data.lat !== undefined && data.lon !== undefined ? `${data.lat}, ${data.lon}` : '');
  const tags = [];
  if (data.proxy) tags.push('代理');
  if (data.hosting) tags.push('机房');
  if (data.mobile) tags.push('移动网络');
  pushField(fields, '标记', tags.join('、'));
  return { ip: data.query, field: location, country: data.country, region: data.regionName, city: data.city, zip: data.zip, isp: data.isp, org: data.org, asn: data.as, timezone: data.timezone, lat: data.lat, lon: data.lon, family: ipFamily(data.query), tags, fields };
}

function parseIpSb(data) {
  const location = [data.country, data.region, data.city].filter(Boolean).join(' ');
  const fields = [];
  pushField(fields, 'IP', data.ip, true);
  pushField(fields, '地址族', ipFamily(data.ip));
  pushField(fields, '归属地', location, true);
  pushField(fields, 'ISP', data.isp || data.organization);
  pushField(fields, '组织', data.organization);
  pushField(fields, 'ASN', data.asn !== undefined && data.asn !== null ? `AS${String(data.asn).replace(/^AS/i, '')}` : '');
  pushField(fields, '时区', data.timezone);
  pushField(fields, '经纬度', data.latitude !== undefined && data.longitude !== undefined ? `${data.latitude}, ${data.longitude}` : '');
  return { ip: data.ip, field: location, country: data.country, countryCode: data.country_code, region: data.region, city: data.city, isp: data.isp, org: data.organization, asn: data.asn, timezone: data.timezone, lat: data.latitude, lon: data.longitude, fields };
}

function parseIpapiis(data) {
  if (data.is_bogon) throw new Error('这是保留 / 内网地址，公网查不到归属');
  const locationData = data.location || {};
  const country = locationData.country || data.country || '';
  const region = locationData.region || locationData.state || data.region || '';
  const city = locationData.city || data.city || '';
  const location = [country, region, city].filter(Boolean).join(' ');
  const asnRaw = data.asn && typeof data.asn === 'object' ? (data.asn.asn ?? '') : (data.asn ?? '');
  const asn = asnRaw !== '' && asnRaw !== null && asnRaw !== undefined
    ? (/^AS/i.test(String(asnRaw)) || typeof asnRaw !== 'number' ? String(asnRaw) : `AS${asnRaw}`)
    : '';
  const company = data.company?.name || data.company?.org || data.company?.domain || '';
  const timezone = locationData.timezone || data.timezone || '';
  const lat = locationData.latitude ?? data.latitude;
  const lon = locationData.longitude ?? data.longitude;
  const family = ipFamily(data.ip);
  const tags = [];
  if (data.is_mobile) tags.push('移动网络');
  if (data.is_datacenter) tags.push('机房');
  if (data.is_proxy || data.is_vpn || data.is_tor) tags.push('代理/VPN');
  if (data.is_abuser) tags.push('滥用');
  const fields = [];
  pushField(fields, 'IP', data.ip, true);
  pushField(fields, '地址族', family);
  pushField(fields, '归属地', location, true);
  pushField(fields, '公司', company);
  pushField(fields, 'ASN', asn);
  pushField(fields, '时区', timezone);
  pushField(fields, '经纬度', lat !== undefined && lon !== undefined ? `${lat}, ${lon}` : '');
  pushField(fields, '类型', tags.join('、'));
  return { ip: data.ip, field: location, country, region, city, company, asn, timezone, lat, lon, family, tags, fields };
}

function parseIpwho(data) {
  if (data.success === false) throw new Error(data.message || '查询失败');
  const location = [data.country, data.region, data.city].filter(Boolean).join(' ');
  const fields = [];
  pushField(fields, 'IP', data.ip, true);
  pushField(fields, '地址族', ipFamily(data.ip));
  pushField(fields, '归属地', location, true);
  pushField(fields, 'ISP', data.connection?.isp || data.connection?.org);
  pushField(fields, '组织', data.connection?.org);
  const asnRaw = data.connection?.asn;
  pushField(fields, 'ASN', asnRaw !== undefined && asnRaw !== null && asnRaw !== '' ? `AS${String(asnRaw).replace(/^AS/i, '')}` : '');
  const tz = data.timezone?.id;
  const utc = data.timezone?.utc;
  pushField(fields, '时区', tz && utc !== undefined && utc !== null ? `${tz}（UTC${utc}）` : tz);
  pushField(fields, '经纬度', data.latitude !== undefined && data.longitude !== undefined ? `${data.latitude}, ${data.longitude}` : '');
  pushField(fields, '邮编', data.postal);
  return { ip: data.ip, field: location, country: data.country, countryCode: data.country_code, region: data.region, city: data.city, isp: data.connection?.isp || data.connection?.org, org: data.connection?.org, asn: asnRaw, timezone: tz, lat: data.latitude, lon: data.longitude, family: ipFamily(data.ip), fields };
}

function parseIpinfo(data) {
  if (data.error) throw new Error(data.error.message || data.error.title || '查询失败');
  const [lat, lon] = String(data.loc || '').split(',').map(Number);
  const location = [data.country, data.region, data.city].filter(Boolean).join(' ');
  const fields = [];
  pushField(fields, 'IP', data.ip, true);
  pushField(fields, '地址族', ipFamily(data.ip));
  pushField(fields, '归属地', location, true);
  pushField(fields, '运营商', data.org);
  pushField(fields, '反向域名', data.hostname);
  pushField(fields, '时区', data.timezone);
  pushField(fields, '经纬度', Number.isFinite(lat) && Number.isFinite(lon) ? `${lat}, ${lon}` : '');
  return { ip: data.ip, field: location, country: data.country, region: data.region, city: data.city, org: data.org, timezone: data.timezone, lat, lon, family: ipFamily(data.ip), fields };
}

const IP_PROVIDERS = {
  ipip: { label: 'ipip.net', note: '纯文本，带中文归属地', scope: 'own', format: 'text', url: () => 'https://myip.ipip.net', parser: parseIpip },
  ipapi: { label: 'ip-api.com', note: '可查本机或指定 IP 归属地', scope: 'both', format: 'json', url: (ip) => `http://ip-api.com/json/${ip ? encodeURIComponent(ip) : ''}?lang=zh-CN`, parser: parseIpapi },
  ipapiiis: { label: 'api.ipapi.is', note: '归属地 + 公司 + ASN + 类型', scope: 'both', format: 'json', url: (ip) => (ip ? `https://api.ipapi.is/?q=${encodeURIComponent(ip)}` : 'https://api.ipapi.is/'), parser: parseIpapiis },
  ipwho: { label: 'ipwho.is', note: '归属地 + 运营商 + ASN', scope: 'both', format: 'json', url: (ip) => (ip ? `https://ipwho.is/${encodeURIComponent(ip)}?lang=zh-CN` : 'https://ipwho.is/?lang=zh-CN'), parser: parseIpwho },
  ipinfo: { label: 'ipinfo.io', note: '归属地 + 运营商', scope: 'both', format: 'json', url: (ip) => (ip ? `https://ipinfo.io/${encodeURIComponent(ip)}/json` : 'https://ipinfo.io/json'), parser: parseIpinfo },
  canhazip: { label: 'ip4.icanhazip.com', note: '只回 IPv4，最快', scope: 'own', format: 'text', url: () => 'https://ip4.icanhazip.com', parser: parsePlain },
  canhazip6: { label: 'ip6.icanhazip.com', note: '只回 IPv6，线路不通会失败', scope: 'own', format: 'text', url: () => 'https://ip6.icanhazip.com', parser: parsePlain }
};

async function fetchIpProvider(providerId, ip, timeoutMs = 15000, signal = null) {
  const provider = IP_PROVIDERS[providerId];
  if (!provider) throw new Error('未知的 IP 查询服务');
  const target = String(ip || '').trim();
  if (provider.scope === 'own' && target) throw new Error(`${provider.label} 只能查本机公网 IP`);
  const url = provider.url(provider.scope === 'geo' ? target : target);
  const response = await performHttpRequest({ url, method: 'GET', headers: [{ name: 'User-Agent', value: 'curl/8.0' }], timeout: timeoutMs, followRedirects: true, signal });
  if (response.status < 200 || response.status >= 300) throw new Error(`服务返回 ${response.status}`);
  let data = response.body;
  if (provider.format === 'json') {
    try { data = JSON.parse(response.body); } catch { throw new Error('服务返回的不是 JSON'); }
  } else if (typeof data === 'string') {
    data = data.trim();
  }
  const parsed = provider.parser(data);
  if (providerId === 'canhazip' && !String(parsed.ip || '').includes('.')) throw new Error('服务没有返回 IPv4 地址');
  if (providerId === 'canhazip6' && !String(parsed.ip || '').includes(':')) throw new Error('服务没有返回 IPv6 地址');
  return { provider: providerId, label: provider.label, scope: provider.scope, ...parsed, ms: response.ms };
}

// ---------------------------------------------------------------------------
// DNS
// ---------------------------------------------------------------------------

let digAvailable = null;
function stripTrailingDot(text) { return String(text || '').replace(/\.$/, ''); }

function parseDigOutput(text) {
  const answer = [];
  const authority = [];
  const additional = [];
  let section = null;
  let lastRecord = null;
  let status = '';
  let responseFlags = [];
  let queryTime = null;
  let digServer = '';
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    const headerMatch = line.match(/^;;\s*->>HEADER<<-.*\bstatus:\s*([A-Z0-9]+)/i);
    if (headerMatch) { status = headerMatch[1].toUpperCase(); continue; }
    const flagsMatch = line.match(/^;;\s*flags:\s*([^;]+);/i);
    if (flagsMatch) { responseFlags = flagsMatch[1].trim().split(/\s+/).filter(Boolean); continue; }
    const timeMatch = line.match(/^;;\s*Query time:\s*(\d+)\s*msec/i);
    if (timeMatch) { queryTime = Number(timeMatch[1]); continue; }
    const serverMatch = line.match(/^;;\s*SERVER:\s*([^\s#]+)/i);
    if (serverMatch) digServer = serverMatch[1];
    if (/^;;\s*ANSWER SECTION/i.test(line)) { section = answer; lastRecord = null; continue; }
    if (/^;;\s*AUTHORITY SECTION/i.test(line)) { section = authority; lastRecord = null; continue; }
    if (/^;;\s*ADDITIONAL SECTION/i.test(line)) { section = additional; lastRecord = null; continue; }
    if (/^;;\s*(QUESTION|OPT PSEUDO)/i.test(line)) { section = null; lastRecord = null; continue; }
    if (!section) continue;
    if (!line || line.startsWith(';')) continue;
    const parts = line.split(/\s+/);
    if ((parts.length < 5 || !/^\d+$/.test(parts[1]) || !/^IN$/i.test(parts[2])) && lastRecord && lastRecord.type === 'TXT') {
      // 长 TXT 的续行（没有 name / TTL / class）接到上一条记录上
      lastRecord.value = `${lastRecord.value} ${line}`;
      continue;
    }
    if (parts.length < 5) continue;
    const [name, ttlRaw, cls, type, ...rest] = parts;
    if (!/^\d+$/.test(ttlRaw) || !/^IN$/i.test(cls)) continue;
    const record = { name: stripTrailingDot(name), ttl: Number(ttlRaw), type: type.toUpperCase(), value: rest.join(' ') };
    section.push(record);
    lastRecord = record;
  }
  return { answer, authority, additional, status, flags: responseFlags, queryTime, server: digServer };
}

function parseQuotedChunks(value) {
  const chunks = [];
  const re = /"((?:[^"\\]|\\.)*)"/g;
  let match;
  while ((match = re.exec(value))) chunks.push(match[1].replace(/\\(.)/g, '$1'));
  return chunks.length ? chunks : [String(value)];
}

function unquoteTxt(value) { return parseQuotedChunks(value).join(''); }

function legacyRecords(type, answer) {
  const records = Array.isArray(answer) ? answer : [];
  if (type === 'ANY') {
    const grouped = {};
    for (const record of records) {
      if (!grouped[record.type]) grouped[record.type] = [];
      grouped[record.type].push(record);
    }
    const out = {};
    for (const [subType, items] of Object.entries(grouped)) out[subType] = legacyRecords(subType, items);
    return out;
  }
  if (type === 'A' || type === 'AAAA') return records.map((r) => r.value.trim());
  if (type === 'CNAME' || type === 'NS' || type === 'PTR') return records.map((r) => stripTrailingDot(r.value.trim()));
  if (type === 'MX') return records.map((r) => {
    const parts = r.value.trim().split(/\s+/);
    return { priority: Number(parts[0]) || 0, exchange: stripTrailingDot(parts.slice(1).join(' ')) };
  });
  if (type === 'TXT') return records.map((r) => parseQuotedChunks(r.value));
  if (type === 'SOA') {
    if (!records.length) return null;
    const parts = records[0].value.trim().split(/\s+/);
    return {
      nsname: stripTrailingDot(parts[0]), hostmaster: stripTrailingDot(parts[1]),
      serial: Number(parts[2]) || 0, refresh: Number(parts[3]) || 0, retry: Number(parts[4]) || 0,
      expire: Number(parts[5]) || 0, minttl: Number(parts[6]) || 0
    };
  }
  if (type === 'SRV') return records.map((r) => {
    const parts = r.value.trim().split(/\s+/);
    return { priority: Number(parts[0]) || 0, weight: Number(parts[1]) || 0, port: Number(parts[2]) || 0, name: stripTrailingDot(parts.slice(3).join(' ')) };
  });
  if (type === 'CAA') return records.map((r) => {
    const match = r.value.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/);
    if (!match) return { flags: 0, tag: '', value: r.value.trim() };
    return { flags: Number(match[1]), tag: match[2], value: unquoteTxt(match[3]) };
  });
  return records.map((r) => r.value);
}

function runDig(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile('dig', args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && error.code === 'ENOENT') reject(Object.assign(new Error('找不到 dig 命令'), { code: 'ENOENT' }));
      else if (error) reject(Object.assign(error, { stdout: String(stdout || ''), stderr: String(stderr || '') }));
      else resolve(String(stdout || ''));
    });
  });
}

async function nodeDnsQuery(domain, type, servers, timeoutMs) {
  const resolver = new dnsPromises.Resolver();
  if (servers.length) resolver.setServers(servers);
  const map = {
    A: () => resolver.resolve4(domain),
    AAAA: () => resolver.resolve6(domain),
    CNAME: () => resolver.resolveCname(domain),
    MX: () => resolver.resolveMx(domain),
    TXT: () => resolver.resolveTxt(domain),
    NS: () => resolver.resolveNs(domain),
    SOA: () => resolver.resolveSoa(domain),
    SRV: () => resolver.resolveSrv(domain),
    PTR: () => resolver.reverse(domain),
    CAA: () => (resolver.resolveCaa ? resolver.resolveCaa(domain) : Promise.reject(Object.assign(new Error('当前 Node 不支持 CAA 查询'), { code: 'ENODATA' }))),
    ANY: async () => {
      const results = {};
      for (const key of ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'CAA']) {
        try { results[key] = await map[key](); } catch { results[key] = []; }
      }
      return results;
    }
  };
  if (!map[type]) throw new Error(`不支持的记录类型：${type}`);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { try { resolver.cancel(); } catch { /* 忽略 */ } reject(Object.assign(new Error('查询超时'), { code: 'ETIMEOUT' })); }, timeoutMs);
  });
  try { return await Promise.race([map[type](), timeout]); }
  finally { clearTimeout(timer); }
}

function readLocalHosts() {
  const hostsPath = process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')
    : '/etc/hosts';
  const hosts = [];
  try {
    const text = fs.readFileSync(hostsPath, 'utf8');
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.replace(/#.*$/, '').trim();
      if (!line) continue;
      const parts = line.split(/\s+/);
      if (parts.length < 2) continue;
      hosts.push({ ip: parts[0], names: parts.slice(1) });
    }
  } catch { /* hosts 不存在就算了 */ }
  return { hosts, hostsPath };
}

async function readLocalDnsConfig() {
  const { hosts, hostsPath } = readLocalHosts();
  let servers = [];
  let searchDomains = [];
  let resolvers = [];
  let source = 'system resolver';
  if (process.platform === 'darwin') {
    try {
      const stdout = await new Promise((resolve, reject) => {
        execFile('scutil', ['--dns'], { timeout: 4000, maxBuffer: 1024 * 1024 }, (error, out) => (error ? reject(error) : resolve(String(out || ''))));
      });
      const found = [];
      let current = null;
      for (const line of stdout.split(/\r?\n/)) {
        const resolverMatch = line.match(/^\s*resolver\s*#(\d+)/);
        if (resolverMatch) {
          current = { id: `resolver #${resolverMatch[1]}`, servers: [], domains: [], interface: '', flags: '' };
          resolvers.push(current);
          continue;
        }
        if (!current) continue;
        const nsMatch = line.match(/^\s*nameserver\[\d+\]\s*:\s*(\S+)/);
        if (nsMatch) { current.servers.push(nsMatch[1]); if (!found.includes(nsMatch[1])) found.push(nsMatch[1]); }
        const domainMatch = line.match(/^\s*(?:search domain|domain)\[\d+\]\s*:\s*(\S+)/);
        if (domainMatch) { current.domains.push(domainMatch[1]); searchDomains.push(domainMatch[1]); }
        const ifMatch = line.match(/^\s*if_index\s*:\s*(.+)$/);
        if (ifMatch) current.interface = ifMatch[1].trim();
        const flagsMatch = line.match(/^\s*flags\s*:\s*(.+)$/);
        if (flagsMatch && !current.flags) current.flags = flagsMatch[1].trim();
      }
      if (found.length) { servers = found; source = 'scutil --dns'; }
    } catch { /* 忽略，回退到 system resolver */ }
  }
  if (!servers.length) {
    try { servers = dnsPromises.getServers(); } catch { servers = []; }
  }
  searchDomains = [...new Set(searchDomains)];
  return { servers, resolvers, searchDomains, hosts, hostsPath, source };
}

// ---------------------------------------------------------------------------
// Ping
// ---------------------------------------------------------------------------

function normalizePingOptions(payload = {}) {
  const opts = {
    continuous: !!payload.continuous,
    interval: clamp(Number(payload.interval) || 1, 0.2, 60),
    packetSize: clamp(Number.isFinite(Number(payload.packetSize ?? payload.size)) ? Math.floor(Number(payload.packetSize ?? payload.size)) : 56, 0, 65500),
    wait: clamp(Math.floor(Number(payload.wait) || 3000), 100, 60000),
    ipv4: !!payload.ipv4,
    ipv6: !!payload.ipv6,
    resolveReverse: payload.resolveReverse !== false
  };
  if (opts.ipv4 && opts.ipv6) opts.ipv6 = false;
  opts.count = opts.continuous ? 0 : clamp(Math.floor(Number(payload.count) || 4), 1, 10000);
  return opts;
}

function pingCommand(host, opts) {
  const platform = process.platform;
  const target = String(host || '').replace(/^\[|\]$/g, '');
  if (platform === 'win32') {
    const args = [];
    if (opts.continuous) args.push('-t');
    else args.push('-n', String(opts.count));
    if (opts.packetSize !== 56) args.push('-l', String(opts.packetSize));
    args.push('-w', String(opts.wait));
    if (opts.ipv6) args.push('-6');
    else if (opts.ipv4) args.push('-4');
    args.push(target);
    return { binary: 'ping', args };
  }
  const binary = platform === 'darwin' && opts.ipv6 ? 'ping6' : 'ping';
  const args = [];
  if (!opts.continuous) args.push('-c', String(opts.count));
  args.push('-i', String(opts.interval), '-s', String(opts.packetSize));
  if (!(platform === 'darwin' && opts.ipv6)) {
    args.push('-W', String(platform === 'linux' ? Math.max(1, Math.ceil(opts.wait / 1000)) : opts.wait));
  }
  if (platform === 'linux') {
    if (opts.ipv6) args.push('-6');
    else if (opts.ipv4) args.push('-4');
  }
  args.push(target);
  return { binary, args };
}

function parsePingLine(line) {
  const text = String(line || '');
  if (/Request timeout for icmp_seq/i.test(text)) {
    const match = text.match(/icmp_seq[=\s:]*(\d+)/i);
    return { seq: match ? Number(match[1]) : null, timeout: true };
  }
  if (/Request timed out|请求超时/i.test(text)) return { seq: null, timeout: true };
  if (/Destination Host Unreachable|Time to live exceeded|No route to host|Host is unreachable/i.test(text) && /icmp_seq/i.test(text)) {
    const match = text.match(/icmp_seq[=:](\d+)/i);
    return { seq: match ? Number(match[1]) : null, timeout: true, note: text.trim() };
  }
  const win = text.match(/Reply from\s+([^:\s]+)(?::[^\n]*?)?\s+bytes=(\d+)\s+time[=<]?([\d.]+)ms\s+TTL=(\d+)/i);
  if (win) return { seq: null, from: win[1], bytes: Number(win[2]), time: Number(win[3]), ttl: Number(win[4]), timeout: false };
  const winZh = text.match(/来自\s+(.+?)\s+的回复[:：]\s*字节=(\d+)\s+时间[=<]?([\d.]+)ms\s+TTL=(\d+)/);
  if (winZh) return { seq: null, from: winZh[1], bytes: Number(winZh[2]), time: Number(winZh[3]), ttl: Number(winZh[4]), timeout: false };
  const match = text.match(/(\d+)\s+bytes\s+from\s+([^\s:]+|\[[^\]]+\]):?.*?icmp_seq[=:](\d+).*?(?:ttl|hlim)[=:](\d+).*?time[=<]([\d.]+)\s*ms/i);
  if (match) return { seq: Number(match[3]), from: match[2], bytes: Number(match[1]), time: Number(match[5]), ttl: Number(match[4]), timeout: false };
  const generic = text.match(/from\s+([^\s:]+).*?icmp_seq[=:](\d+).*?time[=<]([\d.]+)\s*ms/i);
  if (generic) return { seq: Number(generic[2]), from: generic[1], time: Number(generic[3]), timeout: false };
  return null;
}

function parsePingOutput(text) {
  const packets = [];
  const lines = String(text || '').split(/\r?\n/);
  let headerIp = '';
  for (const line of lines) {
    if (!headerIp) {
      const header = line.match(/^PING\s+([^\s(]+)\s+\(([^)]+)\)/);
      if (header) headerIp = header[2];
      const header6 = line.match(/^PING6\([^)]*\)\s+([^\s]+)\s+-->/);
      if (header6) headerIp = header6[1];
    }
    const packet = parsePingLine(line);
    if (packet) packets.push(packet);
  }
  let sent = null;
  let received = null;
  let loss = null;
  const summary = lines.find((line) => /packets transmitted|packets received|Packets: Sent|数据包[:：]\s*已发送/i.test(line)) || '';
  const posix = summary.match(/(\d+)\s+packets transmitted,\s*(\d+)\s+(?:packets\s+)?received/i);
  if (posix) {
    sent = Number(posix[1]);
    received = Number(posix[2]);
    const lossMatch = summary.match(/([\d.]+)%\s+packet loss/i);
    loss = lossMatch ? Number(lossMatch[1]) : (sent ? ((sent - received) / sent) * 100 : null);
  }
  const win = summary.match(/Sent\s*=\s*(\d+),\s*Received\s*=\s*(\d+),\s*Lost\s*=\s*(\d+)\s*\(([\d.]+)%\s*loss\)/i);
  if (win) {
    sent = Number(win[1]);
    received = Number(win[2]);
    loss = Number(win[4]);
  }
  const winZh = summary.match(/已发送\s*=\s*(\d+)[，,]\s*已接收\s*=\s*(\d+)[，,]\s*丢失\s*=\s*(\d+)\s*\(([\d.]+)%\s*丢失\)/);
  if (winZh) {
    sent = Number(winZh[1]);
    received = Number(winZh[2]);
    loss = Number(winZh[4]);
  }
  const times = packets.filter((p) => !p.timeout && Number.isFinite(p.time)).map((p) => p.time);
  if (sent === null) sent = packets.length;
  if (received === null) received = times.length;
  if (loss === null) loss = sent ? ((sent - received) / sent) * 100 : null;
  let min = null;
  let average = null;
  let max = null;
  let stddev = null;
  const rttLine = lines.find((line) => /(?:round-trip|rtt)[^=]*=\s*[\d.]+\/[\d.]+\/[\d.]+\/[\d.]+/i.test(line));
  if (rttLine) {
    const match = rttLine.match(/=\s*([\d.]+)\/([\d.]+)\/([\d.]+)\/([\d.]+)\s*ms/i);
    if (match) { min = Number(match[1]); average = Number(match[2]); max = Number(match[3]); stddev = Number(match[4]); }
  }
  const winStats = text.match(/(?:Minimum|最短)\s*=\s*(\d+)\s*ms[^\n]*(?:Maximum|最长)\s*=\s*(\d+)\s*ms[^\n]*(?:Average|平均)\s*=\s*(\d+)\s*ms/i);
  if (winStats && min === null) { min = Number(winStats[1]); max = Number(winStats[2]); average = Number(winStats[3]); }
  if (times.length) {
    const localMin = Math.min(...times);
    const localMax = Math.max(...times);
    const localAvg = times.reduce((sum, value) => sum + value, 0) / times.length;
    const variance = times.reduce((sum, value) => sum + (value - localAvg) ** 2, 0) / times.length;
    if (min === null) min = localMin;
    if (max === null) max = localMax;
    if (average === null) average = localAvg;
    if (stddev === null) stddev = Math.sqrt(variance);
  }
  return { packets, headerIp, sent, received, loss, min, average, max, stddev };
}

function lookupHost(host, family = 0) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; resolve(null); } }, 3000);
    try {
      dnsPromises.lookup(String(host || '').replace(/^\[|\]$/g, ''), { family }).then((result) => {
        if (done) return;
        done = true; clearTimeout(timer); resolve(result);
      }).catch(() => { if (!done) { done = true; clearTimeout(timer); resolve(null); } });
    } catch { if (!done) { done = true; clearTimeout(timer); resolve(null); } }
  });
}

async function reverseHost(address) {
  if (!address) return null;
  try {
    const result = await Promise.race([
      dnsPromises.reverse(address),
      sleep(1500).then(() => null)
    ]);
    return Array.isArray(result) && result.length ? result[0] : null;
  } catch { return null; }
}

function runPingOnce(host, opts) {
  return new Promise((resolve) => {
    const { binary, args } = pingCommand(host, opts);
    const started = Date.now();
    const chunks = [];
    const errors = [];
    let child;
    try { child = spawn(binary, args, { windowsHide: true }); }
    catch (error) { resolve({ ok: false, error: error.message, output: '', packets: [], sent: 0, received: 0, loss: null, average: null, min: null, max: null, stddev: null, ms: 0 }); return; }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* 忽略 */ } }, Math.max(8000, opts.count * opts.interval * 1000 + opts.wait + 8000));
    child.stdout?.on('data', (chunk) => chunks.push(chunk));
    child.stderr?.on('data', (chunk) => errors.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, error: error.code === 'ENOENT' ? `找不到 ${binary} 命令` : error.message, output: '', packets: [], sent: 0, received: 0, loss: null, average: null, min: null, max: null, stddev: null, ms: Date.now() - started });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const output = Buffer.concat(chunks).toString('utf8');
      const stderr = Buffer.concat(errors).toString('utf8');
      const parsed = parsePingOutput(`${output}${stderr ? `\n${stderr}` : ''}`);
      resolve({
        ok: code === 0, error: code === 0 ? null : (stderr.trim() || `ping 退出码 ${code}`),
        output: `${output}${stderr ? `\n${stderr}` : ''}`.trim(),
        packets: parsed.packets, ip: parsed.headerIp || null,
        sent: parsed.sent, received: parsed.received, loss: parsed.loss,
        min: parsed.min, average: parsed.average, max: parsed.max, stddev: parsed.stddev,
        bytes: opts.packetSize, count: opts.count, interval: opts.interval,
        ms: Date.now() - started
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Telnet
// ---------------------------------------------------------------------------

const TEL_IAC = 255;
const TEL_DONT = 254;
const TEL_DO = 253;
const TEL_WONT = 252;
const TEL_WILL = 251;
const TEL_SB = 250;
const TEL_SE = 240;
const TEL_OPTION_NAMES = { 0: 'BINARY', 1: 'ECHO', 3: 'SGA', 5: 'STATUS', 24: 'TTYPE', 31: 'NAWS', 32: 'TSPEED', 33: 'LFLOW', 34: 'LINEMODE', 35: 'X-DISPLAY', 39: 'NEW-ENVIRON' };
const TEL_VERB_NAMES = { [TEL_WILL]: 'WILL', [TEL_WONT]: 'WONT', [TEL_DO]: 'DO', [TEL_DONT]: 'DONT' };
function telOptionName(option) { return `${TEL_OPTION_NAMES[option] || 'OPT'}(${option})`; }

function telnetTest(host, port, timeout = 5000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (ok, message) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, message, ms: Date.now() - started });
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => finish(true, '连接成功'));
    socket.once('timeout', () => finish(false, '连接超时'));
    socket.once('error', (error) => finish(false, error.message));
  });
}

function createTelnetSessionFactory(ctx, sessions) {
  const sendEvent = (name, data) => { try { ctx.sendEvent(name, data); } catch { /* 窗口可能已经关了 */ } };
  const statsOf = (session) => ({ bytesIn: session.bytesIn, bytesOut: session.bytesOut, localEcho: session.localEcho, remoteEcho: session.remoteEcho });
  const emit = (session, type, data = {}) => {
    const event = { sessionId: session.id, type, ...data, stats: statsOf(session) };
    if (!session.attached) { session.pending.push(event); return; }
    sendEvent('telnet.event', event);
  };
  const writeRaw = (session, buffer) => {
    if (!session.socket || session.socket.destroyed) return;
    session.socket.write(buffer);
    session.bytesOut += buffer.length;
  };
  const writeVerb = (session, verb, option) => {
    writeRaw(session, Buffer.from([TEL_IAC, verb, option]));
    const entry = { dir: 'out', verb: TEL_VERB_NAMES[verb], option, optionName: telOptionName(option), text: `本端 ${TEL_VERB_NAMES[verb]} ${telOptionName(option)}` };
    session.log.push(entry);
    emit(session, 'negotiate', { entry });
  };
  const writeSub = (session, payload, note) => {
    const buffer = Buffer.concat([Buffer.from([TEL_IAC, TEL_SB]), payload, Buffer.from([TEL_IAC, TEL_SE])]);
    writeRaw(session, buffer);
    if (note) {
      const entry = { dir: 'out', verb: 'SB', text: note };
      session.log.push(entry);
      emit(session, 'negotiate', { entry });
    }
  };
  const sendNaws = (session) => {
    const cols = clamp(Number(session.cols) || 80, 1, 1000);
    const rows = clamp(Number(session.rows) || 24, 1, 1000);
    const payload = Buffer.from([31, (cols >> 8) & 255, cols & 255, (rows >> 8) & 255, rows & 255]);
    writeSub(session, payload, `本端 NAWS 窗口 ${cols}x${rows}`);
  };
  const emitMode = (session) => emit(session, 'mode');
  const handleNegotiation = (session, verb, option) => {
    const incoming = { dir: 'in', verb: TEL_VERB_NAMES[verb], option, optionName: telOptionName(option), text: `对端 ${TEL_VERB_NAMES[verb]} ${telOptionName(option)}` };
    session.log.push(incoming);
    emit(session, 'negotiate', { entry: incoming });
    const localSupported = new Set([3, 24, 31]);
    const remoteSupported = new Set([1, 3]);
    if (verb === TEL_WILL) {
      if (remoteSupported.has(option)) {
        writeVerb(session, TEL_DO, option);
        if (option === 1) { session.remoteEcho = true; session.localEcho = false; emitMode(session); }
      } else writeVerb(session, TEL_DONT, option);
    } else if (verb === TEL_WONT) {
      writeVerb(session, TEL_DONT, option);
      if (option === 1 && session.remoteEcho) { session.remoteEcho = false; session.localEcho = true; emitMode(session); }
    } else if (verb === TEL_DO) {
      if (option === 1) { writeVerb(session, TEL_WILL, option); session.localEcho = true; emitMode(session); }
      else if (localSupported.has(option)) {
        writeVerb(session, TEL_WILL, option);
        if (option === 31) sendNaws(session);
      } else writeVerb(session, TEL_WONT, option);
    } else if (verb === TEL_DONT) {
      writeVerb(session, TEL_WONT, option);
      if (option === 1 && session.localEcho) { session.localEcho = false; emitMode(session); }
    }
  };
  const handleSubneg = (session, payload) => {
    if (!payload.length) return;
    const option = payload[0];
    const data = payload.subarray(1);
    if (option === 24) {
      if (data[0] === 1) {
        const term = Buffer.from(session.term || 'xterm-256color', 'ascii');
        writeSub(session, Buffer.concat([Buffer.from([24, 0]), term]), `本端终端类型 ${session.term || 'xterm-256color'}`);
      } else if (data[0] === 0) {
        const entry = { dir: 'in', verb: 'SB', text: `对端终端类型 ${data.subarray(1).toString('utf8')}` };
        session.log.push(entry);
        emit(session, 'negotiate', { entry });
      }
    }
  };
  const processData = (session, chunk) => {
    session.inbuf = Buffer.concat([session.inbuf, chunk]);
    const buf = session.inbuf;
    const textBytes = [];
    let i = 0;
    while (i < buf.length) {
      if (buf[i] !== TEL_IAC) { textBytes.push(buf[i]); i += 1; continue; }
      if (i + 1 >= buf.length) break;
      const cmd = buf[i + 1];
      if (cmd === TEL_IAC) { textBytes.push(TEL_IAC); i += 2; continue; }
      if (cmd === TEL_WILL || cmd === TEL_WONT || cmd === TEL_DO || cmd === TEL_DONT) {
        if (i + 2 >= buf.length) break;
        handleNegotiation(session, cmd, buf[i + 2]);
        i += 3;
        continue;
      }
      if (cmd === TEL_SB) {
        let end = -1;
        let j = i + 2;
        while (j < buf.length) {
          if (buf[j] === TEL_IAC) {
            if (j + 1 >= buf.length) break;
            if (buf[j + 1] === TEL_SE) { end = j; break; }
            if (buf[j + 1] === TEL_IAC) { j += 2; continue; }
          }
          j += 1;
        }
        if (end === -1) break;
        const payload = [];
        for (let k = i + 2; k < end; k += 1) {
          if (buf[k] === TEL_IAC && buf[k + 1] === TEL_IAC) { payload.push(TEL_IAC); k += 1; }
          else payload.push(buf[k]);
        }
        handleSubneg(session, Buffer.from(payload));
        i = end + 2;
        continue;
      }
      i += 2;
    }
    session.inbuf = bufferFooter(buf, i);
    if (textBytes.length) {
      let text = session.decoder.write(Buffer.from(textBytes));
      text = text.replace(/\r\0/g, '\r\n');
      if (text) emit(session, 'data', { text });
    }
  };
  const bufferFooter = (buf, from) => (from >= buf.length ? Buffer.alloc(0) : Buffer.from(buf.subarray(from)));

  return {
    open({ host, port, timeout, cols, rows, term }) {
      return new Promise((resolve, reject) => {
        const id = `telnet-${randomUUID().slice(0, 8)}`;
        const started = Date.now();
        const socket = net.createConnection({ host, port });
        const session = {
          id, host, port, socket, cols: cols || 80, rows: rows || 24, term: term || 'xterm-256color',
          bytesIn: 0, bytesOut: 0, localEcho: true, remoteEcho: false, attached: false, pending: [],
          inbuf: Buffer.alloc(0), decoder: new StringDecoder('utf8'), log: [], peer: null, local: null,
          connectMs: null, connectTimer: null, closed: false
        };
        const connectTimeout = clamp(Number(timeout) || 5000, 500, 60000);
        let settled = false;
        const fail = (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(connectTimer);
          session.closed = true;
          sessions.delete(id);
          try { socket.destroy(); } catch { /* 忽略 */ }
          reject(error);
        };
        const connectTimer = setTimeout(() => fail(new Error(`连接超时（${connectTimeout} ms）`)), connectTimeout);
        session.connectTimer = connectTimer;
        socket.setNoDelay(true);
        socket.once('error', (error) => {
          if (!settled) fail(new Error(`连接失败：${error.message}`));
          else if (!session.closed) emit(session, 'error', { message: error.message });
        });
        socket.once('close', (hadError) => {
          session.closed = true;
          clearTimeout(connectTimer);
          sessions.delete(id);
          emit(session, 'close', { reason: hadError ? '连接异常关闭' : '连接已关闭', durationMs: Date.now() - started });
        });
        socket.on('data', (chunk) => {
          session.bytesIn += chunk.length;
          processData(session, chunk);
        });
        socket.once('connect', () => {
          if (settled) { socket.destroy(); return; }
          settled = true;
          clearTimeout(connectTimer);
          session.connectMs = Date.now() - started;
          session.peer = { address: socket.remoteAddress, port: socket.remotePort };
          session.local = { address: socket.localAddress, port: socket.localPort };
          sessions.set(id, session);
          resolve(session);
          // 连接信息先进入缓冲，等渲染层 attach 后一起送过去
          const info = {
            host, port, peer: session.peer, local: session.local, handshakeMs: session.connectMs,
            terminal: { cols: session.cols, rows: session.rows, term: session.term },
            stats: statsOf(session)
          };
          session.pending.push({ sessionId: id, type: 'info', ...info, stats: statsOf(session) });
        });
      });
    },
    attach(id) {
      const session = sessions.get(id);
      if (!session) throw new Error('Telnet 会话不存在');
      session.attached = true;
      for (const event of session.pending.splice(0)) sendEvent('telnet.event', event);
      return { ok: true };
    },
    send(id, data, newline = 'none') {
      const session = sessions.get(id);
      if (!session || session.closed) throw new Error('Telnet 会话未连接');
      let payload = '';
      if (data !== undefined) payload = String(data);
      else payload = `${session.pendingLine || ''}${newline === 'crlf' ? '\r\n' : newline === 'cr' ? '\r' : newline === 'lf' ? '\n' : ''}`;
      if (!payload) return { ok: true, stats: statsOf(session) };
      writeRaw(session, Buffer.from(payload, 'utf8'));
      return { ok: true, stats: statsOf(session) };
    },
    sendText(id, text, newline = 'none') {
      const session = sessions.get(id);
      if (!session || session.closed) throw new Error('Telnet 会话未连接');
      const suffix = newline === 'crlf' ? '\r\n' : newline === 'cr' ? '\r' : newline === 'lf' ? '\n' : '';
      const payload = `${String(text ?? '')}${suffix}`;
      if (payload) writeRaw(session, Buffer.from(payload, 'utf8'));
      emit(session, 'input', { text: payload });
      return { ok: true, stats: statsOf(session) };
    },
    resize(id, cols, rows) {
      const session = sessions.get(id);
      if (!session || session.closed) return { ok: false };
      session.cols = clamp(Number(cols) || 80, 1, 1000);
      session.rows = clamp(Number(rows) || 24, 1, 1000);
      sendNaws(session);
      return { ok: true, cols: session.cols, rows: session.rows };
    },
    close(id) {
      const session = sessions.get(id);
      if (!session) return { ok: false };
      session.closed = true;
      try { session.socket.end(); } catch { /* 忽略 */ }
      try { session.socket.destroy(); } catch { /* 忽略 */ }
      sessions.delete(id);
      return { ok: true };
    },
    closeAll() {
      for (const [id, session] of [...sessions]) {
        try { session.socket.destroy(); } catch { /* 忽略 */ }
        sessions.delete(id);
      }
    },
    get(id) { return sessions.get(id); }
  };
}

// ---------------------------------------------------------------------------
// 注册
// ---------------------------------------------------------------------------

module.exports = function register(ctx) {
  const webhookState = { server: null, info: null, config: null, requests: [] };
  const pingSessions = new Map();
  const ipJobs = new Map();
  const httpJobs = new Map();
  const telnetSessions = new Map();
  const telnet = createTelnetSessionFactory(ctx, telnetSessions);
  let pingSeq = 0;

  const emitWebhook = (name, data) => { try { ctx.sendEvent(name, data); } catch { /* 忽略 */ } };
  const emitPing = (sessionId, type, data = {}) => { try { ctx.sendEvent('net.ping.event', { sessionId, type, ...data }); } catch { /* 忽略 */ } };

  const closeWebhook = () => new Promise((resolve) => {
    if (!webhookState.server) { resolve(); return; }
    const server = webhookState.server;
    webhookState.server = null;
    webhookState.info = null;
    try { server.closeAllConnections?.(); } catch { /* 忽略 */ }
    server.close(() => resolve());
    setTimeout(resolve, 600);
  });

  ctx.onDispose(async () => {
    await closeWebhook();
    for (const [id, session] of [...pingSessions]) {
      try { session.child.kill('SIGKILL'); } catch { /* 忽略 */ }
      pingSessions.delete(id);
    }
    telnet.closeAll();
  });

  function normalizeWebhookConfig(payload = {}, prev = null) {
    const previous = prev || { port: 8765, status: 200, body: '{\n  "ok": true\n}', contentType: 'application/json; charset=utf-8', headers: {}, host: '0.0.0.0' };
    const port = clamp(Math.floor(Number(payload.port ?? previous.port) || 8765), 1, 65535);
    const status = clamp(Math.floor(Number(payload.status ?? previous.status) || 200), 100, 599);
    let body = payload.body !== undefined ? String(payload.body ?? '') : previous.body;
    let contentType = payload.contentType !== undefined ? String(payload.contentType || '') : previous.contentType;
    if (!contentType) contentType = /^\s*[\[{]/.test(body) ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8';
    const extraHeaders = {};
    for (const item of normalizeHeaderInput(payload.headers !== undefined ? payload.headers : previous.headers)) {
      if (item.enabled) extraHeaders[item.name] = item.value;
    }
    return { port, status, body, contentType, headers: extraHeaders, host: String(payload.host || previous.host || '0.0.0.0') };
  }

  function webhookUrls(port, host) {
    const urls = [];
    if (host === '0.0.0.0' || host === '::' || !host) {
      urls.push(`http://127.0.0.1:${port}/`, `http://localhost:${port}/`);
      try {
        for (const group of Object.values(os.networkInterfaces())) {
          for (const item of group || []) {
            if (item.family === 'IPv4' && !item.internal) urls.push(`http://${item.address}:${port}/`);
          }
        }
      } catch { /* 忽略 */ }
    } else {
      urls.push(`http://${host}:${port}/`);
      if (host === '127.0.0.1') urls.push(`http://localhost:${port}/`);
    }
    return [...new Set(urls)];
  }

  return {
    // ------------------------------ IP 查询 ------------------------------
    async 'net.providers'() {
      return {
        providers: Object.entries(IP_PROVIDERS).map(([id, item]) => ({ id, label: item.label, scope: item.scope, note: item.note, format: item.format }))
      };
    },
    async 'net.ip'(payload = {}) {
      const job = String(payload.job || '');
      let controller = null;
      if (job) {
        const previous = ipJobs.get(job);
        if (previous) previous.abort();
        controller = new AbortController();
        ipJobs.set(job, controller);
      }
      try {
        const result = await fetchIpProvider(payload.provider, payload.ip, clamp(Number(payload.timeout) || 15000, 1000, 60000), controller?.signal);
        return { result };
      } finally {
        if (controller && ipJobs.get(job) === controller) ipJobs.delete(job);
      }
    },
    async 'net.ip.cancel'(payload = {}) {
      const job = String(payload.job || '');
      if (job) {
        const controller = ipJobs.get(job);
        if (controller) { controller.abort(); ipJobs.delete(job); return { cancelled: true }; }
        return { cancelled: false };
      }
      let count = 0;
      for (const controller of ipJobs.values()) { controller.abort(); count += 1; }
      ipJobs.clear();
      return { cancelled: count > 0, count };
    },
    async 'net.ip.all'(payload = {}) {
      const ids = Array.isArray(payload.providers) && payload.providers.length ? payload.providers.map(String) : Object.keys(IP_PROVIDERS);
      const ip = String(payload.ip || '').trim();
      const timeout = clamp(Number(payload.timeout) || 15000, 1000, 60000);
      const results = await Promise.all(ids.map(async (provider) => {
        const label = IP_PROVIDERS[provider]?.label || provider;
        try {
          return { provider, label, ok: true, result: await fetchIpProvider(provider, ip, timeout) };
        } catch (error) {
          return { provider, label, ok: false, error: error.message };
        }
      }));
      return { results, ip, time: new Date().toISOString() };
    },
    async 'net.clipboard.read'() {
      const clipboard = ctx.clipboard || require('electron').clipboard;
      if (!clipboard || typeof clipboard.readText !== 'function') throw new Error('当前环境无法读取剪贴板');
      const text = await clipboard.readText();
      return { text: String(text || '') };
    },

    // ------------------------------ HTTP ------------------------------
    async 'net.http'(payload = {}) {
      const job = String(payload.job || '');
      let controller = null;
      if (job) {
        const previous = httpJobs.get(job);
        if (previous) previous.abort();
        controller = new AbortController();
        httpJobs.set(job, controller);
      }
      try {
        return { response: await performHttpRequest({ ...payload, signal: controller ? controller.signal : payload.signal }) };
      } finally {
        if (controller && httpJobs.get(job) === controller) httpJobs.delete(job);
      }
    },
    async 'net.http.cancel'(payload = {}) {
      const job = String(payload.job || '');
      if (job) {
        const controller = httpJobs.get(job);
        if (controller) { controller.abort(); httpJobs.delete(job); return { cancelled: true }; }
        return { cancelled: false };
      }
      let count = 0;
      for (const controller of httpJobs.values()) { controller.abort(); count += 1; }
      httpJobs.clear();
      return { cancelled: count > 0, count };
    },
    async 'net.http.save'(payload = {}) {
      const filename = String(payload.filename || 'response.txt').replace(/[\\/:*?"<>|]/g, '_') || 'response.txt';
      if (!ctx.dialog || typeof ctx.dialog.showSaveDialog !== 'function') throw new Error('当前环境无法打开保存对话框');
      const result = await ctx.dialog.showSaveDialog({ defaultPath: filename, properties: ['createDirectory'] });
      if (!result || result.canceled || !result.filePath) return { canceled: true };
      const data = payload.base64 ? Buffer.from(String(payload.base64), 'base64') : Buffer.from(String(payload.text ?? ''), 'utf8');
      fs.writeFileSync(result.filePath, data);
      return { saved: true, path: result.filePath, bytes: data.length };
    },
    async 'net.open'(payload = {}) {
      const target = String(payload.url || '').trim();
      let url;
      try { url = new URL(target); } catch { throw new Error('链接格式不正确'); }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('只支持打开 http/https 链接');
      if (!ctx.shell || typeof ctx.shell.openExternal !== 'function') throw new Error('当前环境无法打开外部链接');
      await ctx.shell.openExternal(url.toString());
      return { ok: true, url: url.toString() };
    },

    // ------------------------------ cURL ------------------------------
    async 'net.curl.parse'(payload = {}) {
      return parseCurl(payload.command ?? payload.text ?? '');
    },
    async 'net.curl.build'(payload = {}) {
      return { command: buildCurl(payload.request || payload, payload.style || payload.styleName || 'multiLine') };
    },

    // ------------------------------ DNS ------------------------------
    async 'net.dns'(payload = {}) {
      const domain = String(payload.domain || '').trim();
      if (!domain) throw new Error('先填写域名');
      const type = String(payload.type || 'A').toUpperCase();
      const allowed = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'SRV', 'PTR', 'CAA', 'ANY'];
      if (!allowed.includes(type)) throw new Error(`不支持的记录类型：${type}`);
      const server = String(payload.server ?? (Array.isArray(payload.servers) ? payload.servers[0] : payload.servers) ?? '').trim();
      const tcp = !!payload.tcp;
      const dnssec = !!payload.dnssec;
      const trace = !!payload.trace;
      const timeoutSec = clamp(Number(payload.timeout) || 5, 1, 30);
      const started = Date.now();
      let output = '';
      let answer = [];
      let authority = [];
      let additional = [];
      let records = null;
      let digError = null;
      let usedDig = false;
      let digMeta = { status: '', flags: [], queryTime: null, server: '' };
      if (digAvailable !== false) {
        const args = [];
        if (server && !trace) args.push(`@${server}`);
        if (type === 'PTR' && require('node:net').isIP(domain)) args.push('-x', domain);
        else args.push(domain, type);
        if (tcp) args.push('+tcp');
        if (dnssec) args.push('+dnssec');
        if (trace) args.push('+trace');
        args.push(`+time=${timeoutSec}`, '+tries=1');
        try {
          output = await runDig(args, (timeoutSec + 12) * 1000);
          digAvailable = true;
          usedDig = true;
        } catch (error) {
          if (error.code === 'ENOENT') digAvailable = false;
          else if (error.killed) throw new Error(`DNS 查询超时（${timeoutSec} 秒）`);
          else {
            output = String(error.stdout || '');
            if (output) {
              usedDig = true;
              digError = String(error.stderr || '').trim() || error.code ? `dig 退出异常：${String(error.stderr || '').trim() || error.code}` : null;
            } else if (String(error.stderr || '').trim()) {
              throw new Error(`DNS 查询失败：${String(error.stderr || '').trim().split(/\r?\n/).pop()}`);
            }
          }
        }
      }
      if (usedDig) {
        const parsed = parseDigOutput(output);
        answer = parsed.answer;
        authority = parsed.authority;
        additional = parsed.additional;
        digMeta = { status: parsed.status || '', flags: parsed.flags || [], queryTime: parsed.queryTime, server: parsed.server || '' };
        records = legacyRecords(type, answer);
        if (type === 'ANY' && !answer.length) records = {};
      } else {
        const serverList = server ? [server] : [];
        records = await nodeDnsQuery(domain, type, serverList, timeoutSec * 1000).catch((error) => {
          throw new Error(`DNS 查询失败：${error.code || error.message}`);
        });
        if (type === 'SOA' && records && !Array.isArray(records)) {
          answer = [{ name: domain, ttl: 0, type: 'SOA', value: [records.nsname, records.hostmaster, records.serial, records.refresh, records.retry, records.expire, records.minttl].join(' ') }];
        } else if (type === 'ANY' && records && typeof records === 'object') {
          for (const [subType, items] of Object.entries(records)) {
            if (Array.isArray(items)) for (const item of items) answer.push({ name: domain, ttl: 0, type: subType, value: typeof item === 'string' ? item : JSON.stringify(item) });
          }
        } else if (Array.isArray(records)) {
          for (const item of records) answer.push({ name: domain, ttl: 0, type, value: typeof item === 'string' ? item : JSON.stringify(item) });
        }
      }
      return {
        type, domain, query: domain, records, answer, authority, additional, output,
        ms: Date.now() - started, server: server || (trace ? '根服务器（+trace）' : '系统默认'),
        isTrace: trace, flags: { tcp, dnssec, trace }, timeout: timeoutSec, usedDig,
        status: digMeta.status, responseFlags: digMeta.flags, queryTime: digMeta.queryTime, digServer: digMeta.server,
        ...(digError ? { error: digError } : {})
      };
    },
    async 'net.dns.local'() {
      return await readLocalDnsConfig();
    },

    // ------------------------------ Ping ------------------------------
    async 'net.ping'(payload = {}) {
      const host = String(payload.host || '').trim();
      if (!host) throw new Error('先填写主机地址');
      const opts = normalizePingOptions({ ...payload, continuous: false });
      const lookup = await lookupHost(host, opts.ipv6 ? 6 : opts.ipv4 ? 4 : 0);
      const result = await runPingOnce(host, opts);
      const ip = result.ip || lookup?.address || null;
      const reverse = opts.resolveReverse && ip ? await reverseHost(ip) : null;
      const command = pingCommand(host, opts);
      return { result: { ...result, host, ip, reverse, family: lookup?.family || null, command: `${command.binary} ${command.args.join(' ')}` } };
    },
    async 'net.ping.start'(payload = {}) {
      const host = String(payload.host || '').trim();
      if (!host) throw new Error('先填写主机地址');
      const opts = normalizePingOptions(payload);
      const lookup = await lookupHost(host, opts.ipv6 ? 6 : opts.ipv4 ? 4 : 0);
      const command = pingCommand(host, opts);
      const sessionId = `ping-${++pingSeq}`;
      const child = spawn(command.binary, command.args, { windowsHide: true });
      const session = { id: sessionId, child, host, opts, raw: '', err: '', buffer: '', started: Date.now(), stopped: false, ip: lookup?.address || null, reverse: null, command: `${command.binary} ${command.args.join(' ')}` };
      pingSessions.set(sessionId, session);
      const emitPacket = (line) => {
        const packet = parsePingLine(line);
        if (packet) emitPing(sessionId, 'packet', { packet, line });
      };
      child.stdout?.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        session.raw += text;
        session.buffer += text;
        const lines = session.buffer.split(/\r?\n/);
        session.buffer = lines.pop() || '';
        for (const line of lines) emitPacket(line);
      });
      child.stderr?.on('data', (chunk) => { const text = chunk.toString('utf8'); session.err += text; session.raw += text; });
      child.on('error', (error) => {
        if (session.finished) return;
        session.finished = true;
        pingSessions.delete(sessionId);
        emitPing(sessionId, 'error', { message: error.code === 'ENOENT' ? `找不到 ${command.binary} 命令` : error.message });
        emitPing(sessionId, 'done', { summary: { sent: 0, received: 0, loss: null, packets: [] }, raw: session.raw, stopped: session.stopped, error: error.message });
      });
      child.on('close', (code) => {
        if (session.finished) return;
        session.finished = true;
        pingSessions.delete(sessionId);
        if (session.buffer) emitPacket(session.buffer);
        const parsed = parsePingOutput(session.raw);
        emitPing(sessionId, 'done', {
          summary: { sent: parsed.sent, received: parsed.received, loss: parsed.loss, min: parsed.min, average: parsed.average, max: parsed.max, stddev: parsed.stddev, packets: parsed.packets },
          raw: session.raw,
          stopped: session.stopped,
          code,
          ip: session.ip,
          reverse: session.reverse,
          ms: Date.now() - session.started
        });
      });
      const info = { host, ip: session.ip, family: lookup?.family || null, command: session.command, opts };
      emitPing(sessionId, 'info', { info });
      if (opts.resolveReverse && session.ip) {
        reverseHost(session.ip).then((reverse) => {
          session.reverse = reverse;
          if (!session.finished) emitPing(sessionId, 'info', { info: { ...info, reverse } });
        }).catch(() => {});
      }
      return { sessionId, ...info };
    },
    async 'net.ping.stop'(payload = {}) {
      const session = pingSessions.get(payload.sessionId);
      if (!session) return { stopped: false };
      session.stopped = true;
      try { session.child.kill('SIGINT'); } catch { /* 忽略 */ }
      setTimeout(() => { try { if (!session.finished) session.child.kill('SIGKILL'); } catch { /* 忽略 */ } }, 600);
      return { stopped: true };
    },

    // ------------------------------ Telnet ------------------------------
    async 'net.telnet'(payload = {}) {
      const host = String(payload.host || '').trim();
      const port = Number(payload.port);
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('主机或端口不合法');
      return { result: await telnetTest(host, port, Math.max(500, Number(payload.timeout) || 5000)) };
    },
    async 'net.telnet.connect'(payload = {}) {
      const host = String(payload.host || '').trim();
      const port = Number(payload.port) || 23;
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('主机或端口不合法');
      const session = await telnet.open({ host, port, timeout: payload.timeout, cols: payload.cols, rows: payload.rows, term: payload.term });
      return {
        sessionId: session.id, host, port, peer: session.peer, local: session.local,
        handshakeMs: session.connectMs, terminal: { cols: session.cols, rows: session.rows, term: session.term }
      };
    },
    async 'net.telnet.attach'(payload = {}) { return telnet.attach(payload.sessionId); },
    async 'net.telnet.send'(payload = {}) {
      if (payload.text !== undefined || payload.newline) return telnet.sendText(payload.sessionId, payload.text ?? '', payload.newline || 'none');
      return telnet.send(payload.sessionId, payload.data, payload.newline || 'none');
    },
    async 'net.telnet.resize'(payload = {}) { return telnet.resize(payload.sessionId, payload.cols, payload.rows); },
    async 'net.telnet.close'(payload = {}) { return telnet.close(payload.sessionId); },
    async 'net.telnet.status'(payload = {}) {
      const session = telnet.get(payload.sessionId);
      if (!session) return { connected: false };
      return { connected: !session.closed, sessionId: session.id, peer: session.peer, connectMs: session.connectMs, stats: { bytesIn: session.bytesIn, bytesOut: session.bytesOut, localEcho: session.localEcho, remoteEcho: session.remoteEcho }, log: session.log.slice(-100) };
    },

    // ------------------------------ Webhook ------------------------------
    async 'net.webhook.start'(payload = {}) {
      const config = normalizeWebhookConfig(payload, webhookState.config);
      if (webhookState.server) {
        webhookState.config = config;
        return { info: webhookState.info, config: webhookState.config };
      }
      const server = http.createServer((req, res) => {
        const chunks = [];
        let total = 0;
        let truncated = false;
        req.on('data', (chunk) => {
          total += chunk.length;
          if (total > 1024 * 1024) truncated = true;
          const budget = 1024 * 1024 - chunks.reduce((sum, item) => sum + item.length, 0);
          if (budget > 0) chunks.push(chunk.length > budget ? chunk.subarray(0, budget) : chunk);
        });
        req.on('end', () => {
          const active = webhookState.config || config;
          const body = Buffer.concat(chunks).toString('utf8');
          const rawHeaders = [];
          for (let i = 0; i < req.rawHeaders.length; i += 2) rawHeaders.push({ name: req.rawHeaders[i], value: req.rawHeaders[i + 1], enabled: true });
          const entry = {
            id: randomUUID(),
            method: req.method,
            url: req.url,
            headers: req.headers,
            rawHeaders,
            body,
            bytes: total,
            truncated,
            remote: req.socket.remoteAddress,
            time: new Date().toISOString(),
            port: webhookState.config?.port || config.port,
            replyStatus: active.status
          };
          webhookState.requests.push(entry);
          if (webhookState.requests.length > 200) webhookState.requests.splice(0, webhookState.requests.length - 200);
          emitWebhook('webhook.request', entry);
          const outHeaders = {
            'Content-Type': active.contentType,
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
            'Cache-Control': 'no-store',
            ...(active.headers || {})
          };
          try {
            res.writeHead(active.status, outHeaders);
            res.end(active.status === 204 ? '' : (active.body || ''));
          } catch { try { res.destroy(); } catch { /* 忽略 */ } }
        });
      });
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off('listening', onListening);
          if (error.code === 'EADDRINUSE') reject(new Error(`端口 ${config.port} 已被占用`));
          else if (error.code === 'EACCES') reject(new Error(`没有权限监听端口 ${config.port}`));
          else reject(new Error(`监听失败：${error.message}`));
        };
        const onListening = () => { server.off('error', onError); resolve(); };
        server.once('error', onError);
        server.once('listening', onListening);
        try { server.listen(config.port, config.host); } catch (error) { onError(error); }
      });
      webhookState.server = server;
      webhookState.config = config;
      webhookState.info = { port: config.port, host: config.host, urls: webhookUrls(config.port, config.host) };
      return { info: webhookState.info, config: webhookState.config };
    },
    async 'net.webhook.stop'() {
      await closeWebhook();
      return { stopped: true };
    },
    async 'net.webhook.status'() {
      return { info: webhookState.info, requests: webhookState.requests.slice(), config: webhookState.config };
    },
    async 'net.webhook.clear'() {
      webhookState.requests = [];
      return { requests: [] };
    },
    async 'net.webhook.remove'(payload = {}) {
      const id = String(payload.id || '');
      const before = webhookState.requests.length;
      webhookState.requests = webhookState.requests.filter((item) => item.id !== id);
      return { removed: before !== webhookState.requests.length, requests: webhookState.requests.slice() };
    }
  };
};

module.exports._test = {
  IP_PROVIDERS,
  parsePlain,
  parseIpip,
  parseIpapi,
  parseIpapiis,
  parseIpwho,
  parseIpinfo,
  normalizeHeaderInput,
  buildHttpBody,
  buildMultipart,
  performHttpRequest,
  shellQuote,
  tokenizeCurl,
  parseCurl,
  buildCurl,
  parseDigOutput,
  legacyRecords,
  parsePingOutput,
  parsePingLine,
  normalizePingOptions,
  pingCommand
};
module.exports.PROVIDERS = IP_PROVIDERS;
