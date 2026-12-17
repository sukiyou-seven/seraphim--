// V2Ray / Xray 代理节点工具（主进程）。
//
// 负责节点链接解析与分享链接导出、Xray 配置生成、内核扫描/下载/选择、进程管理、
// 延迟测速与连通性自检、系统代理设置与还原、会话日志落盘、SSH 云端一键安装。
// 渲染层只通过 ctx.call(action, payload) 调用本模块，所有网络与进程操作都在主进程。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { app } = require('electron');
const iconv = require('iconv-lite');
const { Client } = require('ssh2');

const SESSION_SEPARATOR_PREFIX = '── 会话';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0', 'localhost.localdomain']);
const PRIVATE_CIDRS = [
  '127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16',
  '169.254.0.0/16', '100.64.0.0/10', '224.0.0.0/4',
  '::1/128', 'fc00::/7', 'fe80::/10'
];
const CORE_MIRRORS = ['https://gh-proxy.com/', 'https://ghfast.top/', 'https://ghproxy.net/'];
const CLIENT_MIRRORS = ['', ...CORE_MIRRORS];
const CLOUD_STEP_TITLES = ['检查服务器', '生成密钥', '安装内核', '写配置并启动', '开放端口', '整理节点链接'];
const CLOUD_MODES = ['vlessReality', 'vlessWebSocket', 'vmessWebSocket'];

function clampPort(value, fallback) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number) || number < 1 || number > 65535) return fallback;
  return number;
}

function decodeSafe(text) {
  try { return decodeURIComponent(text); } catch { return String(text || ''); }
}

function flexDecode(text) {
  let work = String(text || '').trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  while (work.endsWith('=')) work = work.slice(0, -1);
  const remainder = work.length % 4;
  if (remainder) work += '='.repeat(4 - remainder);
  return Buffer.from(work, 'base64');
}

function flexEncode(text) {
  return Buffer.from(String(text), 'utf8').toString('base64').replace(/=+$/g, '');
}

function parseQuery(text) {
  const result = {};
  for (const pair of String(text || '').split('&').filter(Boolean)) {
    const index = pair.indexOf('=');
    if (index < 0) result[decodeSafe(pair.replace(/\+/g, ' '))] = '';
    else result[decodeSafe(pair.slice(0, index).replace(/\+/g, ' '))] = decodeSafe(pair.slice(index + 1).replace(/\+/g, ' '));
  }
  return result;
}

function normalizeNetwork(value) {
  const raw = String(value || 'tcp').trim().toLowerCase();
  const map = {
    websocket: 'ws', 'http/2': 'http', h2: 'http', gun: 'grpc', mkcp: 'kcp',
    splithttp: 'xhttp', raw: 'tcp', tcp: 'tcp'
  };
  return map[raw] || raw || 'tcp';
}

function normalizeSecurity(value) {
  const raw = String(value || 'none').trim().toLowerCase();
  if (raw === 'tls' || raw === 'xtls') return 'tls';
  if (raw === 'reality') return 'reality';
  return 'none';
}

function normalizeProtocol(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'vless+reality') return 'vless';
  if (raw === 'trojan-go') return 'trojan';
  if (raw === 'socks5' || raw === 'socks') return 'socks';
  if (raw === 'https' || raw === 'http') return 'http';
  if (raw === 'ss' || raw === 'shadowsocks') return 'shadowsocks';
  return raw;
}

function splitHostPort(text, defaultPort) {
  let work = String(text || '').trim();
  if (work.includes('/')) work = work.slice(0, work.indexOf('/'));
  if (!work) return null;
  if (work.startsWith('[')) {
    const close = work.indexOf(']');
    if (close < 0) return null;
    const host = work.slice(1, close);
    const rest = work.slice(close + 1).replace(/^:/, '');
    const port = rest ? Number(rest) : defaultPort;
    if (!host || !Number.isFinite(port) || port <= 0 || port > 65535) return null;
    return { host, port };
  }
  const colon = work.lastIndexOf(':');
  if (colon > 0) {
    const hostPart = work.slice(0, colon);
    const portText = work.slice(colon + 1);
    if (/^\d+$/.test(portText)) {
      const port = Number(portText);
      if (port > 0 && port <= 65535) return { host: hostPart, port };
    }
  }
  if (defaultPort) return { host: work, port: defaultPort };
  return null;
}

function defaultPortFor(protocol, scheme) {
  if (scheme === 'https') return 443;
  if (protocol === 'http') return scheme === 'https' ? 443 : 80;
  if (protocol === 'socks') return 1080;
  return 443;
}

function parseUri(uri) {
  const text = String(uri || '').trim();
  if (!text) throw new Error('请粘贴节点链接');
  const schemeIndex = text.indexOf('://');
  if (schemeIndex < 0) throw new Error('无法识别的节点链接（没有找到 ://）');
  const scheme = text.slice(0, schemeIndex).toLowerCase();
  let body = text.slice(schemeIndex + 3);

  // 先拆 #备注
  let remark = '';
  const hashIndex = body.indexOf('#');
  if (hashIndex >= 0) {
    remark = decodeSafe(body.slice(hashIndex + 1));
    body = body.slice(0, hashIndex);
  }

  if (scheme === 'vmess') {
    const trimmed = body.trim();
    const looksUrlLike = trimmed.includes('@') && !trimmed.startsWith('ey') && (() => {
      const at = trimmed.indexOf('@');
      const head = trimmed.slice(0, at);
      return head.length >= 32 && !head.includes(':');
    })();
    if (looksUrlLike) return parseUrlStyle('vmess', trimmed, remark, 'vmess');
    let data;
    try { data = JSON.parse(flexDecode(trimmed).toString('utf8')); }
    catch { throw new Error('VMess 链接主体不是合法的 Base64 JSON'); }
    if (!data || typeof data !== 'object') throw new Error('VMess 链接主体不是合法的 Base64 JSON');
    const str = (key) => {
      const value = data[key];
      if (value === undefined || value === null) return '';
      return String(value);
    };
    const address = str('add').trim();
    const port = clampPort(str('port'), 443);
    const uuid = str('id');
    if (!address) throw new Error('缺少必要字段：add');
    if (!uuid) throw new Error('缺少必要字段：id');
    const tlsValue = str('tls').toLowerCase();
    const security = tlsValue === 'tls' ? 'tls' : (tlsValue === 'reality' ? 'reality' : 'none');
    const host = str('host');
    const pathValue = str('path');
    return {
      name: str('ps') || str('remarks') || `${address}:${port}`,
      protocol: 'vmess',
      address,
      port,
      uuid,
      password: '',
      method: '',
      alterId: Number(str('aid')) || 0,
      cipher: str('scy') || 'auto',
      flow: str('flow'),
      network: normalizeNetwork(str('net') || 'tcp'),
      headerType: str('type') || 'none',
      host,
      path: pathValue,
      serviceName: pathValue || str('serviceName'),
      security,
      sni: str('sni') || str('peer') || (security !== 'none' ? host : ''),
      alpn: str('alpn'),
      fingerprint: str('fp'),
      publicKey: str('pbk'),
      shortId: str('sid'),
      spiderX: str('spx'),
      allowInsecure: str('allowInsecure') === '1' || str('allowInsecure').toLowerCase() === 'true'
    };
  }

  if (scheme === 'ss' || scheme === 'shadowsocks') {
    let work = body;
    let query = '';
    const markIndex = work.indexOf('?');
    if (markIndex >= 0) {
      query = work.slice(markIndex + 1);
      work = work.slice(0, markIndex);
    }
    void query;
    let address = '';
    let port = 443;
    let method = '';
    let password = '';
    const at = work.lastIndexOf('@');
    if (at >= 0) {
      const userPart = work.slice(0, at);
      const hostPart = work.slice(at + 1);
      const parsed = splitHostPort(hostPart, 443);
      if (!parsed) throw new Error('主机端口解不出来');
      address = parsed.host;
      port = parsed.port;
      let decodedUser = userPart;
      if (!userPart.includes(':')) decodedUser = flexDecode(userPart).toString('utf8');
      const colon = decodedUser.indexOf(':');
      if (colon < 0) throw new Error('用户名里没有冒号');
      method = decodedUser.slice(0, colon);
      password = decodedUser.slice(colon + 1);
    } else {
      const decoded = flexDecode(work).toString('utf8');
      const insideAt = decoded.lastIndexOf('@');
      if (insideAt < 0) throw new Error('正文里没有 @');
      const userPart = decoded.slice(0, insideAt);
      const hostPart = decoded.slice(insideAt + 1);
      const parsed = splitHostPort(hostPart, 443);
      if (!parsed) throw new Error('主机端口解不出来');
      const colon = userPart.indexOf(':');
      if (colon < 0) throw new Error('字段拆不开');
      method = userPart.slice(0, colon);
      password = userPart.slice(colon + 1);
      address = parsed.host;
      port = parsed.port;
    }
    if (!method) throw new Error('缺少必要字段：加密方式');
    if (!password) throw new Error('缺少必要字段：密码');
    return {
      name: remark || `${address}:${port}`,
      protocol: 'shadowsocks',
      address,
      port,
      uuid: '',
      password,
      method,
      network: 'tcp',
      security: 'none',
      sni: '',
      host: '',
      path: ''
    };
  }

  return parseUrlStyle(normalizeProtocol(scheme), body, remark, scheme);
}

function parseUrlStyle(protocol, body, remark, scheme) {
  const queryIndex = body.indexOf('?');
  const query = parseQuery(queryIndex >= 0 ? body.slice(queryIndex + 1) : '');
  let authority = queryIndex >= 0 ? body.slice(0, queryIndex) : body;
  const slashIndex = authority.indexOf('/');
  if (slashIndex >= 0) authority = authority.slice(0, slashIndex);

  let credentials = '';
  let hostPart = authority;
  const at = authority.lastIndexOf('@');
  if (at >= 0) {
    credentials = authority.slice(0, at);
    hostPart = authority.slice(at + 1);
  }
  if ((protocol === 'http') && at < 0) {
    throw new Error('http 链接不带 用户名@主机 时不当节点处理');
  }
  const parsed = splitHostPort(hostPart, defaultPortFor(protocol, scheme));
  if (!parsed) throw new Error('主机端口解不出来');
  const address = parsed.host;
  let port = parsed.port;
  if (scheme === 'https') port = parsed.port;

  const decodedCredential = decodeSafe(credentials);
  let uuid = '';
  let password = '';
  if (protocol === 'trojan') password = decodedCredential;
  else if (protocol === 'socks' || protocol === 'http') {
    let auth = decodedCredential;
    if (auth && !auth.includes(':')) {
      const attempt = flexDecode(auth).toString('utf8');
      if (attempt.includes(':')) auth = attempt;
    }
    const colon = auth.indexOf(':');
    if (colon >= 0) { uuid = auth.slice(0, colon); password = auth.slice(colon + 1); }
    else uuid = auth;
  } else uuid = decodedCredential;

  const security = query.security
    ? normalizeSecurity(query.security)
    : (scheme === 'https' ? 'tls' : normalizeSecurity(query.tls || 'none'));
  const network = normalizeNetwork(query.type || 'tcp');
  const host = query.host || '';
  const pathValue = query.path || '';
  const serviceName = query.serviceName || query.servicename || (network === 'grpc' ? pathValue : '');
  let sni = query.sni || query.peer || '';
  if (!sni && security !== 'none') sni = host || address;
  const node = {
    name: remark || `${address}:${port}`,
    protocol,
    address,
    port,
    uuid,
    password,
    method: query.method || '',
    alterId: Number(query.aid) || 0,
    cipher: query.scy || 'auto',
    flow: query.flow || '',
    network,
    headerType: query.headerType || query.headertype || 'none',
    host,
    path: pathValue,
    serviceName,
    security,
    sni,
    alpn: query.alpn || '',
    fingerprint: query.fp || '',
    publicKey: query.pbk || '',
    shortId: query.sid || '',
    spiderX: query.spx || '',
    allowInsecure: query.allowInsecure === '1' || String(query.allowInsecure).toLowerCase() === 'true' || query.insecure === '1'
  };
  if (protocol === 'vmess' && !node.uuid) throw new Error('缺少必要字段：uuid');
  if (protocol === 'trojan' && !node.password) throw new Error('缺少必要字段：密码');
  if ((protocol === 'vless') && !node.uuid) throw new Error('缺少必要字段：uuid');
  return node;
}

function endpointOf(node) {
  const address = String(node.address || '');
  return address.includes(':') ? `[${address}]:${node.port}` : `${address}:${node.port}`;
}

function linkFor(node) {
  const endpoint = endpointOf(node);
  const remark = node.name || '';
  const fragment = remark ? `#${encodeURIComponent(remark)}` : '';
  const protocol = normalizeProtocol(node.protocol);
  if (protocol === 'vmess') {
    const payload = {
      v: '2',
      ps: remark,
      add: node.address,
      port: String(node.port),
      id: node.uuid || '',
      aid: String(Number(node.alterId) || 0),
      scy: node.cipher || 'auto',
      net: normalizeNetwork(node.network),
      type: node.headerType || 'none',
      host: node.host || '',
      path: node.path || ''
    };
    if (node.security && node.security !== 'none') payload.tls = node.security === 'reality' ? 'reality' : 'tls';
    if (node.sni) payload.sni = node.sni;
    if (node.alpn) payload.alpn = node.alpn;
    if (node.fingerprint) payload.fp = node.fingerprint;
    if (node.publicKey) payload.pbk = node.publicKey;
    if (node.shortId) payload.sid = node.shortId;
    if (node.spiderX) payload.spx = node.spiderX;
    if (node.allowInsecure) payload.allowInsecure = '1';
    return `vmess://${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}`;
  }
  if (protocol === 'vless' || protocol === 'trojan') {
    const items = [];
    if (protocol === 'vless') {
      items.push('encryption=none');
      if (node.flow) items.push(`flow=${encodeURIComponent(node.flow)}`);
    }
    items.push(`security=${node.security && node.security !== 'none' ? node.security : 'none'}`);
    items.push(`type=${normalizeNetwork(node.network)}`);
    if (node.sni) items.push(`sni=${encodeURIComponent(node.sni)}`);
    if (node.host) items.push(`host=${encodeURIComponent(node.host)}`);
    if (normalizeNetwork(node.network) === 'grpc') {
      if (node.serviceName) items.push(`serviceName=${encodeURIComponent(node.serviceName)}`);
    } else if (node.path) items.push(`path=${encodeURIComponent(node.path)}`);
    if (node.alpn) items.push(`alpn=${encodeURIComponent(node.alpn)}`);
    if (node.fingerprint) items.push(`fp=${encodeURIComponent(node.fingerprint)}`);
    if (node.publicKey) items.push(`pbk=${encodeURIComponent(node.publicKey)}`);
    if (node.shortId) items.push(`sid=${encodeURIComponent(node.shortId)}`);
    if (node.spiderX) items.push(`spx=${encodeURIComponent(node.spiderX)}`);
    if (node.headerType && node.headerType !== 'none') items.push(`headerType=${encodeURIComponent(node.headerType)}`);
    if (node.allowInsecure) items.push('allowInsecure=1');
    const credential = protocol === 'vless' ? (node.uuid || '') : (node.password || '');
    return `${protocol}://${encodeURIComponent(credential)}@${endpoint}?${items.join('&')}${fragment}`;
  }
  if (protocol === 'shadowsocks') {
    const encoded = flexEncode(`${node.method || 'aes-256-gcm'}:${node.password || ''}`);
    return `ss://${encoded}@${endpoint}${fragment}`;
  }
  if (protocol === 'socks' || protocol === 'http') {
    let auth = '';
    if (node.password || node.uuid) auth = `${flexEncode(`${node.uuid || ''}:${node.password || ''}`)}@`;
    const scheme = protocol === 'http' && node.security === 'tls' ? 'https' : protocol;
    return `${scheme}://${auth}${endpoint}${fragment}`;
  }
  throw new Error(`不支持的节点协议：${node.protocol}`);
}

function fingerprintKey(node) {
  return `${node.protocol}|${node.address}|${node.port}|${node.uuid || ''}${node.password || ''}`;
}

function withCoreEnvironment(env, geoDir) {
  if (geoDir) {
    env.XRAY_LOCATION_ASSET = geoDir;
    env.V2RAY_LOCATION_ASSET = geoDir;
  }
  return env;
}

// MARK: - Xray 配置生成

function buildOutbound(node) {
  const protocol = normalizeProtocol(node.protocol);
  const outbound = { tag: 'proxy' };
  if (protocol === 'vmess') {
    outbound.protocol = 'vmess';
    outbound.settings = {
      vnext: [{
        address: node.address,
        port: Number(node.port),
        users: [{ id: node.uuid, alterId: Number(node.alterId) || 0, security: node.cipher || 'auto', level: 0 }]
      }]
    };
  } else if (protocol === 'vless') {
    outbound.protocol = 'vless';
    const user = { id: node.uuid, encryption: 'none', level: 0 };
    if (node.flow) user.flow = node.flow;
    outbound.settings = { vnext: [{ address: node.address, port: Number(node.port), users: [user] }] };
  } else if (protocol === 'trojan') {
    outbound.protocol = 'trojan';
    outbound.settings = { servers: [{ address: node.address, port: Number(node.port), password: node.password || '', level: 0 }] };
  } else if (protocol === 'shadowsocks') {
    outbound.protocol = 'shadowsocks';
    outbound.settings = { servers: [{ address: node.address, port: Number(node.port), method: node.method || 'aes-256-gcm', password: node.password || '', uot: false, level: 0 }] };
  } else if (protocol === 'socks') {
    outbound.protocol = 'socks';
    const server = { address: node.address, port: Number(node.port) };
    if (node.uuid || node.password) server.users = [{ user: node.uuid || '', pass: node.password || '', level: 0 }];
    outbound.settings = { servers: [server] };
  } else if (protocol === 'http') {
    outbound.protocol = 'http';
    const server = { address: node.address, port: Number(node.port) };
    if (node.uuid || node.password) server.users = [{ user: node.uuid || '', pass: node.password || '', level: 0 }];
    outbound.settings = { servers: [server] };
  } else {
    throw new Error(`不支持的节点协议：${node.protocol}`);
  }
  const stream = buildStream(node);
  const needsStream = ['vmess', 'vless', 'trojan'].includes(protocol)
    || (['socks', 'http'].includes(protocol) && node.security === 'tls');
  if (needsStream) outbound.streamSettings = stream;
  return outbound;
}

function buildStream(node) {
  const network = normalizeNetwork(node.network || 'tcp');
  const security = normalizeSecurity(node.security);
  const stream = { network };
  const serverName = node.sni || node.host || node.address;
  if (security === 'reality') {
    stream.security = 'reality';
    stream.realitySettings = {
      show: false,
      serverName,
      fingerprint: node.fingerprint || 'chrome',
      publicKey: node.publicKey || '',
      shortId: node.shortId || '',
      spiderX: node.spiderX || '/'
    };
  } else if (security === 'tls') {
    stream.security = 'tls';
    const tls = {
      serverName,
      allowInsecure: !!node.allowInsecure
    };
    if (node.fingerprint) tls.fingerprint = node.fingerprint;
    if (node.alpn) tls.alpn = String(node.alpn).split(',').map((item) => item.trim()).filter(Boolean);
    stream.tlsSettings = tls;
  } else {
    stream.security = 'none';
  }
  const host = node.host || '';
  const pathValue = node.path || '';
  if (network === 'ws') {
    const ws = { path: pathValue || '/' };
    if (host) ws.headers = { Host: host };
    stream.wsSettings = ws;
  } else if (network === 'grpc') {
    stream.grpcSettings = { serviceName: node.serviceName || pathValue || '', multiMode: false };
  } else if (network === 'tcp' && String(node.headerType || '').toLowerCase() === 'http') {
    stream.tcpSettings = {
      header: {
        type: 'http',
        request: {
          path: [pathValue || '/'],
          headers: host ? { Host: [host] } : {}
        }
      }
    };
  } else if (network === 'http' || network === 'h2') {
    stream.network = 'http';
    const httpSettings = { path: pathValue || '/' };
    if (host) httpSettings.host = [host];
    stream.httpSettings = httpSettings;
  } else if (network === 'httpupgrade') {
    const httpupgrade = { path: pathValue || '/' };
    if (host) httpupgrade.host = host;
    stream.httpupgradeSettings = httpupgrade;
  } else if (network === 'xhttp') {
    const xhttp = { path: pathValue || '/', mode: 'auto' };
    if (host) xhttp.host = host;
    stream.xhttpSettings = xhttp;
  } else if (network === 'kcp') {
    stream.kcpSettings = {
      mtu: 1350, tti: 50, uplinkCapacity: 12, downlinkCapacity: 100,
      congestion: false, readBufferSize: 2, writeBufferSize: 2,
      header: { type: node.headerType || 'none' }
    };
  } else if (network === 'quic') {
    stream.quicSettings = { security: 'none', key: '', header: { type: node.headerType || 'none' } };
  }
  return stream;
}

function buildConfig(node, options = {}) {
  const socksPort = clampPort(options.socksPort, 10808);
  const httpPort = clampPort(options.httpPort, 10809);
  const sniffingEnabled = options.sniffing !== false;
  const sniffing = { enabled: sniffingEnabled, destOverride: ['http', 'tls', 'quic'], routeOnly: false };
  const allowUDP = options.allowUDP !== false;
  const geoAvailable = options.geoAvailable !== false;
  const rules = [];
  const bypassChina = !!options.bypassChina;
  if (bypassChina && geoAvailable) {
    // 先匹配 geosite:geolocation-!cn，再让 geosite:cn 走直连：
    // geosite:cn 里混着 Google CDN 等域名，先判“非中国域名”可以避免误直连。
    rules.push({ type: 'field', domain: ['geosite:geolocation-!cn'], outboundTag: 'proxy' });
    rules.push({ type: 'field', domain: ['geosite:cn', 'geosite:private'], outboundTag: 'direct' });
  }
  if (options.bypassLAN !== false) {
    rules.push({ type: 'field', ip: PRIVATE_CIDRS.slice(), outboundTag: 'direct' });
    rules.push({ type: 'field', domain: ['localhost'], outboundTag: 'direct' });
  }
  rules.push({ type: 'field', protocol: ['bittorrent'], outboundTag: 'block' });
  return {
    log: { loglevel: options.logLevel || 'warning' },
    inbounds: [
      {
        tag: 'socks-in', listen: '127.0.0.1', port: socksPort, protocol: 'socks',
        settings: { auth: 'noauth', udp: allowUDP, userLevel: 0 },
        sniffing
      },
      {
        tag: 'http-in', listen: '127.0.0.1', port: httpPort, protocol: 'http',
        settings: { userLevel: 0, allowTransparent: false },
        sniffing
      }
    ],
    outbounds: [
      buildOutbound(node),
      { tag: 'direct', protocol: 'freedom', settings: { domainStrategy: 'UseIP' } },
      { tag: 'block', protocol: 'blackhole', settings: {} }
    ],
    routing: { domainStrategy: 'AsIs', rules }
  };
}

// MARK: - 云端安装脚本

function installScript() {
  return [
    'set -e',
    'ARCH=$(uname -m)',
    'case "$ARCH" in',
    '  x86_64|amd64) PKG=Xray-linux-64.zip ;;',
    '  aarch64|arm64) PKG=Xray-linux-arm64-v8a.zip ;;',
    '  *) echo "__UNSUPPORTED_ARCH__ $ARCH"; exit 1 ;;',
    'esac',
    'BASE="https://github.com/XTLS/Xray-core/releases/latest/download/$PKG"',
    'cd /tmp',
    'rm -f "$PKG"',
    'OK=0',
    'for PREFIX in "https://gh-proxy.com/" "https://ghfast.top/" "https://ghproxy.net/" ""; do',
    '  echo "下载尝试：${PREFIX}${BASE}"',
    '  if curl -fsSL --max-time 150 -o "$PKG" "${PREFIX}${BASE}"; then OK=1; break; fi',
    'done',
    'if [ "$OK" != "1" ]; then echo "__DOWNLOAD_FAIL__"; exit 2; fi',
    'rm -rf /tmp/xray-pkg && mkdir -p /tmp/xray-pkg',
    'if command -v unzip >/dev/null 2>&1; then',
    '  unzip -o "$PKG" -d /tmp/xray-pkg >/dev/null',
    'elif command -v python3 >/dev/null 2>&1; then',
    '  python3 -m zipfile -e "$PKG" /tmp/xray-pkg',
    'else',
    '  echo "__NO_UNZIP__"; exit 3',
    'fi',
    'mkdir -p /usr/local/bin',
    'install -m 755 /tmp/xray-pkg/xray /usr/local/bin/xray',
    'mkdir -p /usr/local/etc/xray /usr/local/share/xray',
    'cp -f /tmp/xray-pkg/geoip.dat /usr/local/share/xray/ 2>/dev/null || true',
    'cp -f /tmp/xray-pkg/geosite.dat /usr/local/share/xray/ 2>/dev/null || true',
    'rm -rf /tmp/xray-pkg "$PKG"',
    'echo "__INSTALLED__"',
    '/usr/local/bin/xray version | head -2'
  ].join('\n');
}

function buildCloudServerConfig(plan, uuid, privateKey, shortId) {
  const mode = CLOUD_MODES.includes(plan.mode) ? plan.mode : 'vlessReality';
  let inboundStream;
  let inboundSettings;
  let protocol;
  if (mode === 'vlessReality') {
    protocol = 'vless';
    inboundStream = {
      network: 'tcp',
      security: 'reality',
      realitySettings: {
        show: false,
        dest: `${plan.serverName}:443`,
        xver: 0,
        serverNames: [plan.serverName],
        privateKey,
        shortIds: [shortId]
      }
    };
    inboundSettings = {
      clients: [{ id: uuid, flow: 'xtls-rprx-vision', email: 'seraphim' }],
      decryption: 'none'
    };
  } else {
    protocol = mode === 'vmessWebSocket' ? 'vmess' : 'vless';
    inboundStream = {
      network: 'ws',
      security: 'none',
      wsSettings: { path: plan.effectivePath, heartbeatPeriod: 0 }
    };
    if (mode === 'vmessWebSocket') {
      inboundSettings = { clients: [{ id: uuid, alterId: 0, email: 'seraphim' }] };
    } else {
      inboundSettings = { clients: [{ id: uuid, flow: '', email: 'seraphim' }], decryption: 'none' };
    }
  }
  return {
    log: { loglevel: 'warning' },
    inbounds: [{
      listen: '0.0.0.0',
      port: Number(plan.port),
      protocol,
      settings: inboundSettings,
      streamSettings: inboundStream,
      sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'] }
    }],
    outbounds: [
      { protocol: 'freedom', tag: 'direct' },
      { protocol: 'blackhole', tag: 'block' }
    ],
    routing: {
      rules: [{ type: 'field', outboundTag: 'block', protocol: ['bittorrent'] }]
    }
  };
}

function configureScript(configJSON) {
  const encoded = Buffer.from(configJSON, 'utf8').toString('base64');
  return [
    'set -e',
    'mkdir -p /usr/local/etc/xray',
    `echo "${encoded}" | base64 -d > /usr/local/etc/xray/config.json`,
    "cat > /etc/systemd/system/xray.service <<'UNIT'",
    '[Unit]',
    'Description=Xray Service',
    'After=network.target nss-lookup.target',
    '',
    '[Service]',
    'User=nobody',
    'CapabilityBoundingSet=CAP_NET_ADMIN CAP_NET_BIND_SERVICE',
    'AmbientCapabilities=CAP_NET_ADMIN CAP_NET_BIND_SERVICE',
    'NoNewPrivileges=true',
    'ExecStart=/usr/local/bin/xray run -config /usr/local/etc/xray/config.json',
    'Restart=on-failure',
    'RestartPreventExitStatus=23',
    'LimitNPROC=10000',
    'LimitNOFILE=1000000',
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    'UNIT',
    'if command -v systemctl >/dev/null 2>&1; then',
    '  systemctl daemon-reload',
    '  systemctl enable xray >/dev/null 2>&1 || true',
    '  systemctl restart xray',
    '  sleep 2',
    '  if systemctl is-active --quiet xray; then',
    '    echo "__ACTIVE__"',
    '  else',
    '    echo "systemctl 状态：$(systemctl is-active xray 2>&1)"',
    '    journalctl -u xray -n 15 --no-pager 2>/dev/null || true',
    '  fi',
    'else',
    '  pkill -f "xray run" 2>/dev/null || true',
    '  nohup /usr/local/bin/xray run -config /usr/local/etc/xray/config.json >/var/log/xray.log 2>&1 &',
    '  sleep 2',
    '  if pgrep -f "xray run" >/dev/null; then echo "__ACTIVE__"; else echo "没有 systemd，后台启动也没成功"; fi',
    'fi'
  ].join('\n');
}

function firewallScript(port) {
  const p = String(port);
  return [
    'if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi active; then',
    `  ufw allow ${p}/tcp >/dev/null 2>&1 || true`,
    `  echo "已放行 ufw ${p}/tcp"`,
    'fi',
    'if command -v firewall-cmd >/dev/null 2>&1; then',
    `  firewall-cmd --permanent --add-port=${p}/tcp >/dev/null 2>&1 || true`,
    '  firewall-cmd --reload >/dev/null 2>&1 || true',
    `  echo "已放行 firewalld ${p}/tcp"`,
    'fi',
    `iptables -I INPUT -p tcp --dport ${p} -j ACCEPT 2>/dev/null || true`,
    `if ss -tln 2>/dev/null | grep -q ":${p} "; then echo "__LISTENING__"; fi`,
    `ss -tln 2>/dev/null | grep ":${p} " || true`
  ].join('\n');
}

function checkProbeScript() {
  return [
    'echo __SERAPHIM_OK__',
    'echo "arch=$(uname -m)"',
    'echo "os=$( (cat /etc/os-release 2>/dev/null | head -1) || uname -s )"',
    'echo "uid=$(id -u)"',
    'echo "systemd=$(command -v systemctl >/dev/null 2>&1 && echo yes || echo no)"',
    'echo "unzip=$(command -v unzip >/dev/null 2>&1 && echo yes || echo no)"',
    'echo "curl=$(command -v curl >/dev/null 2>&1 && echo yes || echo no)"',
    'command -v xray >/dev/null 2>&1 && echo "xray=$(xray version 2>/dev/null | head -1)" || echo "xray=none"'
  ].join('\n');
}

function installProbeScript() {
  return [
    'echo __SERAPHIM_OK__',
    'echo "arch=$(uname -m)"',
    'echo "uid=$(id -u)"',
    'echo "unzip=$(command -v unzip >/dev/null 2>&1 && echo yes || echo no)"',
    'echo "python3=$(command -v python3 >/dev/null 2>&1 && echo yes || echo no)"',
    'echo "systemd=$(command -v systemctl >/dev/null 2>&1 && echo yes || echo no)"'
  ].join('\n');
}

// MARK: - 会话日志

function formatSessionLine(text, isError, date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  const stamp = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `[${stamp}] ${isError ? '!! ' : ''}${text}\n`;
}

function previousSessionErrorsText(all) {
  const segments = String(all || '').split(SESSION_SEPARATOR_PREFIX);
  if (segments.length < 2) return [];
  const previous = segments[segments.length - 2];
  return previous
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('[') && line.includes('!! '));
}

// MARK: - 系统代理解析（纯函数，便于测试）

function parseProxyKV(text) {
  const result = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const index = line.indexOf(':');
    if (index < 0) continue;
    result[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim();
  }
  return result;
}

function endpointFromKV(kv) {
  return {
    enabled: String(kv.enabled || '').toLowerCase() === 'yes',
    server: kv.server || '',
    port: Number(kv.port) || 0
  };
}

function parseNetworksetupOutput(service, webText, secureText, socksText, bypassText) {
  const bypass = String(bypassText || '').split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^there aren't any/i.test(line));
  return {
    service,
    http: endpointFromKV(parseProxyKV(webText)),
    https: endpointFromKV(parseProxyKV(secureText)),
    socks: endpointFromKV(parseProxyKV(socksText)),
    bypass
  };
}

function parseNetworkServices(text) {
  return String(text || '').split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('*') && !/^an asterisk/i.test(line));
}

function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, ''));
}

function isOurEndpoint(endpoint, ports) {
  if (!endpoint || !endpoint.enabled) return false;
  const port = Number(endpoint.port);
  if (!(port > 0)) return false;
  return isLoopbackHost(endpoint.server) && ports.has(port);
}

function sanitizeProxyStates(states, ports) {
  return (Array.isArray(states) ? states : []).map((state) => {
    const next = { ...state, bypass: Array.isArray(state.bypass) ? state.bypass.slice() : [] };
    for (const key of ['http', 'https', 'socks']) {
      if (isOurEndpoint(state[key], ports)) next[key] = { enabled: false, server: '', port: 0 };
    }
    return next;
  });
}

function proxyPointingServices(states, ports) {
  return (Array.isArray(states) ? states : [])
    .filter((state) => ['http', 'https', 'socks'].some((key) => isOurEndpoint(state[key], ports)))
    .map((state) => state.service);
}

function proxySummaryText(states) {
  const lines = [];
  for (const state of Array.isArray(states) ? states : []) {
    const parts = [];
    const label = { http: 'HTTP', https: 'HTTPS', socks: 'SOCKS' };
    for (const key of ['http', 'https', 'socks']) {
      const endpoint = state[key];
      if (endpoint && endpoint.enabled) parts.push(`${label[key]} ${endpoint.server}:${endpoint.port}`);
    }
    lines.push(`${state.service}：${parts.length ? parts.join(' · ') : '未开启'}`);
  }
  return lines.join('\n');
}

function coreAssetNames(kind, platform, arch) {
  const arm = arch === 'arm64' || arch === 'aarch64';
  if (kind === 'v2ray') {
    if (platform === 'darwin') return arm ? ['v2ray-macos-arm64-v8a.zip', 'v2ray-macos-64.zip'] : ['v2ray-macos-64.zip'];
    if (platform === 'win32') return arm ? ['v2ray-windows-arm64-v8a.zip', 'v2ray-windows-64.zip'] : ['v2ray-windows-64.zip'];
    return arm ? ['v2ray-linux-arm64-v8a.zip', 'v2ray-linux-64.zip'] : ['v2ray-linux-64.zip'];
  }
  if (platform === 'darwin') return arm ? ['Xray-macos-arm64-v8a.zip', 'Xray-macos-arm64.zip', 'Xray-macos-64.zip'] : ['Xray-macos-64.zip'];
  if (platform === 'win32') return arm ? ['Xray-windows-arm64-v8a.zip', 'Xray-windows-64.zip'] : ['Xray-windows-64.zip'];
  return arm ? ['Xray-linux-arm64-v8a.zip', 'Xray-linux-64.zip'] : ['Xray-linux-64.zip'];
}

function walkFiles(dir, depth = 4) {
  const out = [];
  const walk = (current, remaining) => {
    if (remaining < 0) return;
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) walk(file, remaining - 1);
      else if (entry.isFile()) out.push(file);
    }
  };
  walk(dir, depth);
  return out;
}

module.exports = function register(ctx) {
  const platform = ctx.platform || process.platform;
  const dataDir = ctx.dataDir;
  const home = ctx.home || os.homedir();
  const store = ctx.storage('v2ray');
  const runtimeDir = dataDir;
  const coresDir = path.join(dataDir, 'cores');
  const configPath = path.join(runtimeDir, 'v2ray-config.json');
  const logPath = path.join(runtimeDir, 'proxy-session.log');
  const exeName = (name) => (platform === 'win32' ? `${name}.exe` : name);
  const emit = (name, data) => ctx.sendEvent('v2ray.event', { name, data });

  const DEFAULT_OPTIONS = {
    socksPort: 10808, httpPort: 10809,
    bypassLAN: true, bypassChina: true, sniffing: true,
    systemProxy: false, autoConnect: false
  };
  const DEFAULT_CLOUD = {
    host: '', sshPort: 22, user: 'root', authMode: 'key', keyPath: '~/.ssh/id_rsa',
    mode: 'vlessReality', port: 443, serverName: 'www.microsoft.com',
    wsPath: '/seraphim', remark: '云端节点'
  };

  function loadState() {
    const raw = store.read();
    const doc = raw && typeof raw === 'object' ? raw : {};
    return {
      nodes: Array.isArray(doc.nodes) ? doc.nodes : [],
      selectedId: typeof doc.selectedId === 'string' ? doc.selectedId : '',
      latency: doc.latency && typeof doc.latency === 'object' ? doc.latency : {},
      options: { ...DEFAULT_OPTIONS, ...(doc.options && typeof doc.options === 'object' ? doc.options : {}) },
      core: { selectedPath: '', ...(doc.core && typeof doc.core === 'object' ? doc.core : {}) },
      cloud: { ...DEFAULT_CLOUD, ...(doc.cloud && typeof doc.cloud === 'object' ? doc.cloud : {}) },
      useSystemProxy: !!doc.useSystemProxy,
      proxyBackup: typeof doc.proxyBackup === 'string' ? doc.proxyBackup : ''
    };
  }

  const state = loadState();
  const saveState = () => store.write(state);

  function expandHome(input) {
    const text = String(input || '').trim();
    if (!text) return '';
    if (text === '~') return home;
    if (text.startsWith('~/') || text.startsWith('~\\')) return path.join(home, text.slice(2));
    return text;
  }

  function isExec(file) {
    if (!file) return false;
    try {
      if (!fs.statSync(file).isFile()) return false;
      fs.accessSync(file, platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
      return true;
    } catch { return false; }
  }

  function run(command, args, options = {}) {
    return new Promise((resolve, reject) => {
      execFile(command, args, {
        timeout: options.timeout || 30000,
        maxBuffer: options.maxBuffer || 8 * 1024 * 1024,
        env: options.env || process.env,
        windowsHide: true
      }, (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || error.message || '').trim();
          const wrapped = new Error(detail || error.message || '命令执行失败');
          wrapped.code = error.code;
          wrapped.stdout = String(stdout || '');
          wrapped.stderr = String(stderr || '');
          reject(wrapped);
        } else resolve(String(stdout || ''));
      });
    });
  }

  async function runSafe(command, args, options = {}) {
    try { return { ok: true, out: await run(command, args, options), err: '' }; }
    catch (error) { return { ok: false, out: error.stdout || '', err: error.message }; }
  }

  function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

  // MARK: - 内核

  const versionCache = new Map();
  const bundledArchive = () => {
    const packaged = typeof app === 'object' && app && app.isPackaged;
    const base = packaged ? process.resourcesPath : path.join(__dirname, '..', '..');
    return path.join(base, 'Resources', 'xray-core-macos-arm64.zip');
  };
  const detectKind = (file) => (/v2ray/i.test(path.basename(String(file || ''))) ? 'v2ray' : 'xray');

  function coreCandidatePaths() {
    const list = [];
    const add = (file, source, kind) => {
      if (!file) return;
      list.push({ path: file, source, kind: kind || detectKind(file) });
    };
    if (state.core.manualPath) add(expandHome(state.core.manualPath), '手动指定');
    add(path.join(coresDir, exeName('xray')), '内置 / 下载', 'xray');
    add(path.join(coresDir, exeName('v2ray')), '内置 / 下载', 'v2ray');
    if (platform === 'darwin') {
      const v2rayN = path.join(home, 'Library', 'Application Support', 'v2rayN', 'bin');
      add(path.join(v2rayN, 'xray', 'xray'), 'v2rayN');
      add(path.join(v2rayN, 'v2ray', 'v2ray'), 'v2rayN');
      add(path.join(v2rayN, 'v2fly', 'v2ray'), 'v2rayN');
      add(path.join(v2rayN, 'v2fly_v5', 'v2ray'), 'v2rayN');
      for (const bin of ['/usr/local/bin/xray', '/opt/homebrew/bin/xray', '/usr/local/bin/v2ray', '/opt/homebrew/bin/v2ray']) add(bin, '系统路径');
    } else if (platform === 'win32') {
      const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
      const v2rayN = path.join(appData, 'v2rayN', 'bin');
      add(path.join(v2rayN, 'xray', 'xray.exe'), 'v2rayN');
      add(path.join(v2rayN, 'v2ray', 'v2ray.exe'), 'v2rayN');
      add(path.join(v2rayN, 'v2fly', 'v2ray.exe'), 'v2rayN');
      add(path.join(v2rayN, 'v2fly_v5', 'v2ray.exe'), 'v2rayN');
      for (const bin of ['C:\\Program Files\\v2rayN\\bin\\xray\\xray.exe', 'C:\\Program Files\\v2rayN\\bin\\v2ray\\v2ray.exe']) add(bin, '系统路径');
    } else {
      for (const bin of ['/usr/local/bin/xray', '/usr/bin/xray', '/opt/xray/xray', '/usr/local/bin/v2ray', '/usr/bin/v2ray']) add(bin, '系统路径');
    }
    const seen = new Set();
    return list.filter((item) => {
      const key = item.path.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  async function coreVersion(file) {
    if (versionCache.has(file)) return versionCache.get(file);
    let version = '';
    try {
      const out = await run(file, ['version'], { timeout: 8000 });
      const lines = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      version = lines.find((line) => /^(xray|v2ray)/i.test(line)) || lines[0] || '';
      if (version.length > 160) version = `${version.slice(0, 157)}...`;
    } catch { version = ''; }
    versionCache.set(file, version);
    return version;
  }

  function findGeoAsset(nearPath) {
    const candidates = [];
    if (nearPath) candidates.push(path.dirname(nearPath));
    candidates.push(coresDir);
    if (platform === 'darwin') candidates.push(path.join(home, 'Library', 'Application Support', 'v2rayN', 'bin'));
    for (const dir of candidates) {
      try {
        if (fs.existsSync(path.join(dir, 'geosite.dat'))) return dir;
        // 有些发行版把资源放在 bin 下的子目录里
        const found = walkFiles(dir, 1).find((file) => path.basename(file) === 'geosite.dat');
        if (found) return path.dirname(found);
      } catch { /* 忽略 */ }
    }
    return '';
  }

  async function extractZip(zipFile, dest) {
    fs.mkdirSync(dest, { recursive: true });
    if (platform === 'win32') {
      const quote = (value) => String(value).replace(/'/g, "''");
      await run('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${quote(zipFile)}' -DestinationPath '${quote(dest)}' -Force`], { timeout: 180000 });
      return;
    }
    if (platform === 'darwin') {
      try { await run('/usr/bin/ditto', ['-xk', zipFile, dest], { timeout: 180000 }); return; } catch { /* 退回 unzip */ }
    }
    await run('unzip', ['-o', zipFile, '-d', dest], { timeout: 180000 });
  }

  async function clearQuarantine(target) {
    if (platform !== 'darwin') return;
    await runSafe('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', target], { timeout: 8000 });
  }

  async function unpackBundled() {
    if (platform !== 'darwin' || process.arch !== 'arm64') throw new Error('当前平台没有内置内核包，请下载或选择已有内核');
    const archive = bundledArchive();
    if (!fs.existsSync(archive)) throw new Error('未找到内置 Xray 核心资源');
    fs.mkdirSync(coresDir, { recursive: true });
    const temp = path.join(coresDir, `.unpack-${Date.now()}`);
    try {
      await extractZip(archive, temp);
      const files = walkFiles(temp, 4);
      const bin = files.find((file) => ['xray', 'xray.exe'].includes(path.basename(file)))
        || files.find((file) => ['v2ray', 'v2ray.exe'].includes(path.basename(file)));
      if (!bin) throw new Error('核心解压失败');
      const kind = detectKind(bin);
      const target = path.join(coresDir, exeName(kind === 'v2ray' ? 'v2ray' : 'xray'));
      fs.copyFileSync(bin, target);
      if (platform !== 'win32') fs.chmodSync(target, 0o755);
      for (const name of ['geosite.dat', 'geoip.dat']) {
        const source = files.find((file) => path.basename(file) === name);
        if (source) fs.copyFileSync(source, path.join(coresDir, name));
      }
      await clearQuarantine(target);
      versionCache.delete(target);
      return target;
    } finally {
      try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* 忽略 */ }
    }
  }

  async function ensureBundledReady() {
    if (platform !== 'darwin' || process.arch !== 'arm64') {
      return { ok: false, error: '当前平台没有内置内核包，请下载或选择已有内核' };
    }
    const managed = [path.join(coresDir, exeName('xray')), path.join(coresDir, exeName('v2ray'))].find(isExec);
    if (managed) return { ok: true, path: managed };
    try {
      return { ok: true, path: await unpackBundled() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  async function scanCores() {
    if (platform === 'darwin' && process.arch === 'arm64') {
      const managed = [path.join(coresDir, exeName('xray')), path.join(coresDir, exeName('v2ray'))].some(isExec);
      if (!managed) {
        try { await unpackBundled(); } catch { /* 解包失败时继续扫描其它候选内核 */ }
      }
    }
    const cores = [];
    for (const item of coreCandidatePaths()) {
      const exists = isExec(item.path);
      if (item.source !== '手动指定' && !exists) continue;
      cores.push({
        path: item.path, kind: item.kind, source: item.source, exists,
        version: exists ? await coreVersion(item.path) : '',
        geo: exists ? !!findGeoAsset(item.path) : false
      });
    }
    return cores;
  }

  async function ensureCore() {
    const cores = await scanCores();
    let chosen = cores.find((item) => item.exists && item.path === state.core.selectedPath);
    if (!chosen) chosen = cores.find((item) => item.exists && item.path === path.join(coresDir, exeName('xray')));
    if (!chosen) chosen = cores.find((item) => item.exists && item.path === path.join(coresDir, exeName('v2ray')));
    if (!chosen && platform === 'darwin' && process.arch === 'arm64') {
      try {
        const target = await unpackBundled();
        chosen = { path: target, kind: 'xray', source: '内置', exists: true, version: await coreVersion(target), geo: !!findGeoAsset(target) };
      } catch { /* 下面统一报错 */ }
    }
    if (!chosen) chosen = cores.find((item) => item.exists);
    if (!chosen) throw new Error('没有可用内核：请先在“内核”里扫描、选择已有内核或下载一个');
    state.core.selectedPath = chosen.path;
    saveState();
    return chosen;
  }

  async function currentCoreInfo() {
    let file = state.core.selectedPath;
    if (!file) {
      const managed = [path.join(coresDir, exeName('xray')), path.join(coresDir, exeName('v2ray'))].find(isExec);
      file = managed || '';
    }
    if (!file) return { path: '', kind: 'xray', exists: false, version: '', geo: false };
    const exists = isExec(file);
    return {
      path: file, kind: detectKind(file), exists,
      version: exists ? await coreVersion(file) : '',
      geo: exists ? !!findGeoAsset(file) : false
    };
  }

  function fetchWithTimeout(url, options = {}, timeout = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    if (timer.unref) timer.unref();
    return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
  }

  async function downloadCore(kind) {
    const coreKind = kind === 'v2ray' ? 'v2ray' : 'xray';
    const repo = coreKind === 'v2ray' ? 'v2fly/v2ray-core' : 'XTLS/Xray-core';
    fs.mkdirSync(coresDir, { recursive: true });
    emit('core', { type: 'progress', kind: coreKind, stage: 'resolve', percent: 0, message: '查询最新版本…' });
    let tag = 'latest';
    try {
      const response = await fetchWithTimeout(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { 'User-Agent': 'Seraphim-Toolbox', Accept: 'application/vnd.github+json' }
      }, 12000);
      if (response.ok) {
        const info = await response.json();
        if (info && info.tag_name) tag = String(info.tag_name);
      }
    } catch { /* 用 latest 直链 */ }
    const assets = coreAssetNames(coreKind, platform, process.arch);
    const urls = [];
    for (const asset of assets) {
      const base = tag === 'latest'
        ? `https://github.com/${repo}/releases/latest/download/${asset}`
        : `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${asset}`;
      for (const prefix of CLIENT_MIRRORS) urls.push(`${prefix}${base}`);
    }
    let buffer = null;
    let usedUrl = '';
    for (const url of urls) {
      try {
        emit('core', { type: 'progress', kind: coreKind, stage: 'download', percent: 0, message: `下载尝试：${url}` });
        const response = await fetchWithTimeout(url, { headers: { 'User-Agent': 'Seraphim-Toolbox' } }, 180000);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const total = Number(response.headers.get('content-length')) || 0;
        const chunks = [];
        let loaded = 0;
        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(Buffer.from(value));
            loaded += value.length;
            const percent = total ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
            emit('core', { type: 'progress', kind: coreKind, stage: 'download', percent, loaded, total, message: total ? `已下载 ${Math.round(loaded / 1024)} / ${Math.round(total / 1024)} KB` : `已下载 ${Math.round(loaded / 1024)} KB` });
          }
        } else {
          const data = Buffer.from(await response.arrayBuffer());
          chunks.push(data);
          loaded = data.length;
        }
        const data = Buffer.concat(chunks);
        if (data.length < 1024 * 1024) throw new Error('下载内容不完整');
        buffer = data;
        usedUrl = url;
        break;
      } catch (error) {
        emit('core', { type: 'progress', kind: coreKind, stage: 'retry', percent: 0, message: `失败：${error.message}` });
      }
    }
    if (!buffer) throw new Error('下载失败（GitHub 和镜像都不通），可以手动下载内核后在“选择文件”里指定');
    const stamp = Date.now();
    const zipFile = path.join(coresDir, `.download-${coreKind}-${stamp}.zip`);
    const temp = path.join(coresDir, `.extract-${coreKind}-${stamp}`);
    try {
      fs.writeFileSync(zipFile, buffer, { mode: 0o600 });
      emit('core', { type: 'progress', kind: coreKind, stage: 'extract', percent: 99, message: '解压内核…' });
      await extractZip(zipFile, temp);
      const files = walkFiles(temp, 4);
      const binName = coreKind === 'v2ray' ? 'v2ray' : 'xray';
      const bin = files.find((file) => path.basename(file) === binName || path.basename(file) === `${binName}.exe`);
      if (!bin) throw new Error('压缩包里没有找到内核可执行文件');
      const target = path.join(coresDir, exeName(binName));
      fs.copyFileSync(bin, target);
      if (platform !== 'win32') fs.chmodSync(target, 0o755);
      for (const name of ['geosite.dat', 'geoip.dat']) {
        const source = files.find((file) => path.basename(file) === name);
        if (source) fs.copyFileSync(source, path.join(coresDir, name));
      }
      await clearQuarantine(target);
      versionCache.delete(target);
      state.core.selectedPath = target;
      saveState();
      const version = await coreVersion(target);
      emit('core', { type: 'done', kind: coreKind, path: target, version, source: usedUrl });
      return { path: target, kind: coreKind, version, source: '下载' };
    } finally {
      try { fs.rmSync(zipFile, { force: true }); } catch { /* 忽略 */ }
      try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* 忽略 */ }
    }
  }

  // MARK: - 进程与日志

  let processHandle = null;
  let currentConfig = null;
  let stopping = false;
  let lastSpawnError = '';
  let health = null;
  let streamBuffers = { out: '', err: '' };
  let disposing = false;

  function appendSession(text, isError) {
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      try {
        const stat = fs.statSync(logPath);
        if (stat.size > 512 * 1024) {
          const all = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);
          fs.writeFileSync(logPath, all.slice(-300).join('\n'), { mode: 0o600 });
        }
      } catch { /* 文件不存在 */ }
      fs.appendFileSync(logPath, formatSessionLine(text, isError), { mode: 0o600 });
    } catch { /* 日志落盘失败不影响代理 */ }
  }

  function beginSession(nodeName, corePath) {
    appendSession(`${SESSION_SEPARATOR_PREFIX}：${nodeName} · ${corePath} ──`, false);
  }

  function readPreviousErrors() {
    try { return previousSessionErrorsText(fs.readFileSync(logPath, 'utf8')); }
    catch { return []; }
  }

  function errorLike(line) {
    return /(error|failed|failure|fatal|panic|refused|cannot|denied|invalid|exception|timeout|timed out)/i.test(String(line || ''));
  }

  function handleProcessLine(rawLine, streamIsError) {
    const line = String(rawLine || '').replace(/\u001b\[[0-9;]*m/g, '').trim();
    if (!line) return;
    const isError = streamIsError || errorLike(line);
    appendSession(line, isError);
    emit('logline', { text: line, isError, time: Date.now() });
    emit('log', `${line}\n`);
  }

  function attachProcessStream(stream, which) {
    const isErrorStream = which === 'err';
    stream.on('data', (chunk) => {
      let text;
      try {
        text = chunk.toString('utf8');
        if (text.includes('\uFFFD')) text = iconv.decode(chunk, 'gb18030');
      } catch { text = chunk.toString('utf8'); }
      const combined = streamBuffers[which] + text;
      const lines = combined.split(/\r?\n/);
      streamBuffers[which] = lines.pop() || '';
      for (const line of lines) handleProcessLine(line, isErrorStream);
    });
    stream.on('end', () => {
      if (streamBuffers[which]) {
        handleProcessLine(streamBuffers[which], isErrorStream);
        streamBuffers[which] = '';
      }
    });
  }

  function isPortListening(port, host = '127.0.0.1', timeout = 400) {
    return new Promise((resolve) => {
      const socket = net.createConnection({ host, port });
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        try { socket.destroy(); } catch { /* 忽略 */ }
        resolve(value);
      };
      socket.setTimeout(timeout, () => done(false));
      socket.once('connect', () => done(true));
      socket.once('error', () => done(false));
    });
  }

  function checkPortFree(port) {
    return new Promise((resolve) => {
      const server = net.createServer();
      let settled = false;
      const done = (free, error) => {
        if (settled) return;
        settled = true;
        try { server.close(); } catch { /* 忽略 */ }
        resolve({ port, free, error: error || '' });
      };
      server.once('error', (error) => done(false, error.code || error.message));
      server.once('listening', () => done(true));
      server.listen({ port, host: '127.0.0.1', exclusive: true });
    });
  }

  function terminateChild(child, graceMs = 1600) {
    return new Promise((resolve) => {
      if (!child || child.exitCode !== null || child.killed) { resolve(); return; }
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(killTimer);
        resolve();
      };
      child.once('exit', finish);
      try { child.kill('SIGTERM'); } catch { /* 忽略 */ }
      const killTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
        setTimeout(finish, 300);
      }, graceMs);
      const timer = setTimeout(finish, graceMs + 800);
      if (timer.unref) timer.unref();
      if (killTimer.unref) killTimer.unref();
    });
  }

  async function listPortListeners(port) {
    if (platform === 'win32') return [];
    const args = ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'];
    let result = await runSafe('lsof', args, { timeout: 5000 });
    if (!result.ok || !result.out.trim()) result = await runSafe('/usr/sbin/lsof', args, { timeout: 5000 });
    if (!result.ok || !result.out.trim()) return [];
    const entries = [];
    let pid = '';
    let command = '';
    const flush = () => {
      if (!pid) return;
      const number = Number(pid);
      if (Number.isInteger(number) && number > 0) entries.push({ pid: number, command: command || '未知进程', path: '' });
      pid = '';
      command = '';
    };
    for (const line of result.out.split(/\r?\n/)) {
      if (line.startsWith('p')) { flush(); pid = line.slice(1).trim(); }
      else if (line.startsWith('c')) command = line.slice(1).trim();
    }
    flush();
    for (const entry of entries) {
      const ps = await runSafe('ps', ['-p', String(entry.pid), '-o', 'comm='], { timeout: 4000 });
      if (ps.ok) entry.path = ps.out.trim();
      entry.name = path.basename(entry.path || entry.command || '未知进程');
    }
    return entries;
  }

  function isOwnCoreProcess(entry) {
    if (!entry || !entry.pid || entry.pid === process.pid) return false;
    const executable = String(entry.path || entry.command || '');
    if (!executable) return false;
    const resolved = path.resolve(executable);
    const managedRoot = path.resolve(coresDir);
    const underManaged = resolved === managedRoot || resolved.startsWith(`${managedRoot}${path.sep}`);
    const selected = state.core.selectedPath ? path.resolve(expandHome(state.core.selectedPath)) : '';
    const current = currentConfig && currentConfig.core ? path.resolve(currentConfig.core) : '';
    const sameCore = (selected && resolved === selected) || (current && resolved === current);
    const looksLikeCore = /(^|[\\/])(xray|v2ray)(\.exe)?$/i.test(executable) || /(^|[\\/])(xray|v2ray)(\.exe)?$/i.test(resolved);
    return (underManaged || sameCore) && looksLikeCore;
  }

  function describeOccupants(listeners) {
    const list = Array.isArray(listeners) ? listeners : [];
    if (!list.length) return '';
    const parts = list.slice(0, 4).map((item) => `${item.name || path.basename(item.path || item.command || '未知进程')}${item.pid ? ` pid ${item.pid}` : ''}`);
    return `（占用进程：${parts.join('、')}${list.length > 4 ? ` 等 ${list.length} 个` : ''}）`;
  }

  async function reclaimOrphanCore(port) {
    const listeners = await listPortListeners(port);
    const own = listeners.filter((item) => isOwnCoreProcess(item));
    if (!own.length) return { reclaimed: false, listeners };
    for (const item of own) {
      appendSession(`端口 ${port} 被上次留下的内核进程占着（pid ${item.pid}，${item.path || item.name}），先收掉再启动`, false);
      try { process.kill(item.pid, 'SIGTERM'); } catch { /* 进程已不在 */ }
      const deadline = Date.now() + 1600;
      while (Date.now() < deadline) {
        if ((await checkPortFree(port)).free) break;
        await sleep(120);
      }
      if (!(await checkPortFree(port)).free) {
        try { process.kill(item.pid, 'SIGKILL'); } catch { /* 忽略 */ }
        await sleep(260);
      }
    }
    return { reclaimed: true, listeners: await listPortListeners(port) };
  }

  const cleanEnv = () => {
    const env = { ...process.env };
    for (const key of ['http_proxy', 'https_proxy', 'all_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) env[key] = '';
    return env;
  };

  function curlProbe(extraArgs, url) {
    const curl = platform === 'win32' ? 'curl.exe' : 'curl';
    return new Promise((resolve) => {
      execFile(curl, [
        '-s', '-o', platform === 'win32' ? 'NUL' : '/dev/null', '-w', '%{http_code} %{time_total}',
        '--max-time', '8', '--connect-timeout', '6', ...extraArgs, url
      ], { timeout: 14000, env: cleanEnv(), windowsHide: true }, (error, stdout) => {
        if (error) { resolve(null); return; }
        const parts = String(stdout || '').trim().split(/\s+/);
        const code = Number(parts[0]);
        const seconds = Number(parts[1]);
        if (!Number.isFinite(code) || code < 200 || code >= 400 || !Number.isFinite(seconds)) { resolve(null); return; }
        resolve(Math.round(seconds * 1000));
      });
    });
  }

  const PROBE_TARGETS = ['https://www.gstatic.com/generate_204', 'https://cp.cloudflare.com/generate_204'];

  async function measureViaSocks(port) {
    for (const target of PROBE_TARGETS) {
      const ms = await curlProbe(['--socks5-hostname', `127.0.0.1:${port}`], target);
      if (ms != null) return ms;
    }
    return null;
  }

  async function measureViaHttp(port) {
    for (const target of PROBE_TARGETS) {
      const ms = await curlProbe(['-x', `http://127.0.0.1:${port}`], target);
      if (ms != null) return ms;
    }
    return null;
  }

  async function verifyConnectivity(socksPort, httpPort) {
    if (!(socksPort > 0) || !(httpPort > 0)) {
      health = { ok: false, socksMs: null, httpMs: null, detail: '代理还没有运行', at: Date.now() };
      emit('health', health);
      return health;
    }
    health = { testing: true, socksMs: null, httpMs: null, detail: '正在检测…', at: Date.now() };
    emit('health', health);
    const [socksMs, httpMs] = await Promise.all([measureViaSocks(socksPort), measureViaHttp(httpPort)]);
    let ok = false;
    let detail;
    if (socksMs != null && httpMs != null) {
      ok = true;
      detail = `已连通 · SOCKS ${socksMs} ms · HTTP ${httpMs} ms`;
      emit('logline', { text: `自检通过：SOCKS ${socksMs} ms · HTTP ${httpMs} ms`, isError: false, time: Date.now() });
      appendSession(`自检通过：SOCKS ${socksMs} ms · HTTP ${httpMs} ms`, false);
    } else if (socksMs != null) {
      detail = `部分不通：HTTP 端口 ${httpPort} 没响应`;
      emit('logline', { text: `SOCKS 能出去（${socksMs} ms），但 HTTP 端口 ${httpPort} 没反应`, isError: true, time: Date.now() });
      appendSession(`SOCKS 能出去（${socksMs} ms），但 HTTP 端口 ${httpPort} 没反应`, true);
    } else if (httpMs != null) {
      detail = `部分不通：SOCKS 端口 ${socksPort} 没响应`;
      emit('logline', { text: `HTTP 能出去（${httpMs} ms），但 SOCKS 端口 ${socksPort} 没反应`, isError: true, time: Date.now() });
      appendSession(`HTTP 能出去（${httpMs} ms），但 SOCKS 端口 ${socksPort} 没反应`, true);
    } else {
      detail = '流量没能从节点出去';
      emit('logline', { text: '自检失败：两个本地端口都出不去。多半是节点已失效，或者链接参数不对。', isError: true, time: Date.now() });
      appendSession('自检失败：两个本地端口都出不去。多半是节点已失效，或者链接参数不对。', true);
    }
    health = { ok, socksMs, httpMs, detail, at: Date.now() };
    emit('health', health);
    return health;
  }

  // MARK: - 系统代理

  const proxyPorts = () => {
    if (currentConfig) return new Set([Number(currentConfig.socksPort), Number(currentConfig.httpPort)]);
    return new Set([Number(state.options.socksPort), Number(state.options.httpPort)]);
  };

  function decodeProxyBackup() {
    if (!state.proxyBackup) return null;
    try {
      const parsed = JSON.parse(state.proxyBackup);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch { return null; }
  }

  const WIN_INET_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
  const macNetworkSetup = '/usr/sbin/networksetup';

  async function macListServices() {
    if (!fs.existsSync(macNetworkSetup)) throw new Error('找不到 networksetup，无法自动设置系统代理');
    const out = await run(macNetworkSetup, ['-listallnetworkservices'], { timeout: 8000 });
    return parseNetworkServices(out);
  }

  async function macReadStates() {
    const services = await macListServices();
    const states = [];
    for (const service of services) {
      const [web, secure, socks, bypass] = await Promise.all([
        runSafe(macNetworkSetup, ['-getwebproxy', service], { timeout: 8000 }),
        runSafe(macNetworkSetup, ['-getsecurewebproxy', service], { timeout: 8000 }),
        runSafe(macNetworkSetup, ['-getsocksfirewallproxy', service], { timeout: 8000 }),
        runSafe(macNetworkSetup, ['-getproxybypassdomains', service], { timeout: 8000 })
      ]);
      states.push(parseNetworksetupOutput(service, web.out, secure.out, socks.out, bypass.out));
    }
    return states;
  }

  async function macEnableService(service, httpPort, socksPort) {
    await run(macNetworkSetup, ['-setwebproxy', service, '127.0.0.1', String(httpPort)], { timeout: 8000 });
    await run(macNetworkSetup, ['-setwebproxystate', service, 'on'], { timeout: 8000 });
    await run(macNetworkSetup, ['-setsecurewebproxy', service, '127.0.0.1', String(httpPort)], { timeout: 8000 });
    await run(macNetworkSetup, ['-setsecurewebproxystate', service, 'on'], { timeout: 8000 });
    await run(macNetworkSetup, ['-setsocksfirewallproxy', service, '127.0.0.1', String(socksPort)], { timeout: 8000 });
    await run(macNetworkSetup, ['-setsocksfirewallproxystate', service, 'on'], { timeout: 8000 });
    const existing = await runSafe(macNetworkSetup, ['-getproxybypassdomains', service], { timeout: 8000 });
    const current = String(existing.out || '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !/^there aren't any/i.test(line));
    const merged = Array.from(new Set(['127.0.0.1', 'localhost', '*.local', '169.254/16', ...current]));
    await runSafe(macNetworkSetup, ['-setproxybypassdomains', service, ...merged], { timeout: 8000 });
  }

  async function macApplyProxy(httpPort, socksPort, onlyService) {
    const services = onlyService ? [onlyService] : await macListServices();
    const touched = [];
    const failed = [];
    for (const service of services) {
      try { await macEnableService(service, httpPort, socksPort); touched.push(service); }
      catch (error) { failed.push({ service, error: error.message }); }
    }
    return { touched, failed };
  }

  async function macRestoreState(service, endpoint, hostKey, portKey, proxyCmd, stateCmd) {
    if (endpoint && endpoint.enabled && endpoint.server && Number(endpoint.port) > 0) {
      await run(macNetworkSetup, [proxyCmd, service, endpoint.server, String(endpoint.port)], { timeout: 8000 });
      await run(macNetworkSetup, [stateCmd, service, 'on'], { timeout: 8000 });
    } else {
      await run(macNetworkSetup, [stateCmd, service, 'off'], { timeout: 8000 });
    }
  }

  async function macRestoreStates(states) {
    const sanitized = sanitizeProxyStates(states, proxyPorts());
    for (const st of sanitized) {
      try {
        await macRestoreState(st.service, st.http, 'server', 'port', '-setwebproxy', '-setwebproxystate');
        await macRestoreState(st.service, st.https, 'server', 'port', '-setsecurewebproxy', '-setsecurewebproxystate');
        await macRestoreState(st.service, st.socks, 'server', 'port', '-setsocksfirewallproxy', '-setsocksfirewallproxystate');
        if (Array.isArray(st.bypass) && st.bypass.length) {
          await runSafe(macNetworkSetup, ['-setproxybypassdomains', st.service, ...st.bypass], { timeout: 8000 });
        }
      } catch { /* 单个服务还原失败继续 */ }
    }
    // 兜底：备份里没覆盖到、但仍指向本机端口的服务，直接关掉
    await macDisableOurs();
  }

  async function macDisableOurs(targets) {
    const services = targets || proxyPointingServices(await macReadStates(), proxyPorts());
    for (const service of services) {
      await runSafe(macNetworkSetup, ['-setwebproxystate', service, 'off'], { timeout: 8000 });
      await runSafe(macNetworkSetup, ['-setsecurewebproxystate', service, 'off'], { timeout: 8000 });
      await runSafe(macNetworkSetup, ['-setsocksfirewallproxystate', service, 'off'], { timeout: 8000 });
    }
    return services;
  }

  async function winRegGet() {
    const read = async (name, type) => {
      const result = await runSafe('reg', ['query', WIN_INET_KEY, '/v', name], { timeout: 6000 });
      if (!result.ok) return '';
      const line = result.out.split(/\r?\n/).find((item) => item.includes('REG_'));
      if (!line) return '';
      const match = line.match(/REG_\w+\s+(.*)$/);
      if (!match) return '';
      const value = match[1].trim();
      return type === 'dword' ? String(Number(value) || 0) : value;
    };
    return {
      enabled: Number(await read('ProxyEnable', 'dword')) === 1,
      server: await read('ProxyServer', 'sz'),
      override: await read('ProxyOverride', 'sz')
    };
  }

  async function winApplyProxy(httpPort, socksPort) {
    const server = `http=${httpPort};https=${httpPort};socks=${socksPort}`;
    await run('reg', ['add', WIN_INET_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f'], { timeout: 8000 });
    await run('reg', ['add', WIN_INET_KEY, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', server, '/f'], { timeout: 8000 });
    await run('reg', ['add', WIN_INET_KEY, '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', '<local>;127.0.0.1;localhost;*.local;169.254/16', '/f'], { timeout: 8000 });
    return { touched: ['系统代理（注册表）'], failed: [] };
  }

  async function winRestoreBackup(backup) {
    if (backup && backup.platform === 'win32') {
      await runSafe('reg', ['add', WIN_INET_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', backup.enabled ? '1' : '0', '/f'], { timeout: 8000 });
      await runSafe('reg', ['add', WIN_INET_KEY, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', backup.server || '', '/f'], { timeout: 8000 });
      if (backup.override) await runSafe('reg', ['add', WIN_INET_KEY, '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', backup.override, '/f'], { timeout: 8000 });
    }
  }

  async function winDisableOurs() {
    const current = await winRegGet().catch(() => null);
    if (!current || !current.enabled) return;
    const ports = proxyPorts();
    const points = Array.from(ports).some((port) => String(current.server || '').includes(`127.0.0.1:${port}`) || String(current.server || '').includes(`socks=${port}`));
    if (points) await runSafe('reg', ['add', WIN_INET_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '0', '/f'], { timeout: 8000 });
  }

  function parseGSettingsValue(raw) {
    const text = String(raw || '').trim();
    if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1);
    return text;
  }

  async function linuxGsettingsGet(key) {
    const parts = key.split(' ');
    const result = await runSafe('gsettings', ['get', 'org.gnome.system.proxy', ...parts], { timeout: 6000 });
    if (!result.ok) throw new Error('系统没有 gsettings（非 GNOME 桌面），无法自动设置系统代理');
    return result.out.trim();
  }

  async function linuxProxyValues() {
    const raw = {
      'mode': await linuxGsettingsGet('mode'),
      'http host': await linuxGsettingsGet('http host'),
      'http port': await linuxGsettingsGet('http port'),
      'https host': await linuxGsettingsGet('https host'),
      'https port': await linuxGsettingsGet('https port'),
      'socks host': await linuxGsettingsGet('socks host'),
      'socks port': await linuxGsettingsGet('socks port')
    };
    return {
      raw,
      mode: parseGSettingsValue(raw.mode),
      http: { host: parseGSettingsValue(raw['http host']), port: Number(parseGSettingsValue(raw['http port'])) || 0 },
      https: { host: parseGSettingsValue(raw['https host']), port: Number(parseGSettingsValue(raw['https port'])) || 0 },
      socks: { host: parseGSettingsValue(raw['socks host']), port: Number(parseGSettingsValue(raw['socks port'])) || 0 }
    };
  }

  async function linuxApplyProxy(httpPort, socksPort) {
    const set = (key, value) => run('gsettings', ['set', 'org.gnome.system.proxy', ...key.split(' '), String(value)], { timeout: 6000 });
    await set('mode', 'manual');
    await set('http host', '127.0.0.1'); await set('http port', String(httpPort));
    await set('https host', '127.0.0.1'); await set('https port', String(httpPort));
    await set('socks host', '127.0.0.1'); await set('socks port', String(socksPort));
    return { touched: ['GNOME 系统代理（gsettings）'], failed: [] };
  }

  async function linuxRestoreBackup(backup) {
    if (backup && backup.platform === 'linux' && backup.raw) {
      for (const [key, value] of Object.entries(backup.raw)) {
        await runSafe('gsettings', ['set', 'org.gnome.system.proxy', ...key.split(' '), value], { timeout: 6000 });
      }
    }
  }

  async function linuxDisableOurs() {
    let values;
    try { values = await linuxProxyValues(); } catch { return; }
    if (values.mode !== 'manual') return;
    const ports = proxyPorts();
    const ours = (endpoint) => isLoopbackHost(endpoint.host) && ports.has(endpoint.port);
    if (ours(values.http) || ours(values.https) || ours(values.socks)) {
      await runSafe('gsettings', ['set', 'org.gnome.system.proxy', 'mode', 'none'], { timeout: 6000 });
    }
  }

  async function systemProxyStatus() {
    const ports = proxyPorts();
    if (platform === 'darwin') {
      let states;
      try { states = await macReadStates(); }
      catch (error) {
        return { supported: false, platform, enabled: state.useSystemProxy, anyEnabled: false, pointingAtUs: [], services: [], text: error.message, raw: null };
      }
      const pointingAtUs = proxyPointingServices(states, ports);
      const anyEnabled = states.some((st) => ['http', 'https', 'socks'].some((key) => st[key] && st[key].enabled));
      return {
        supported: true, platform, enabled: state.useSystemProxy, anyEnabled, pointingAtUs, services: states,
        httpPort: currentConfig ? currentConfig.httpPort : state.options.httpPort,
        socksPort: currentConfig ? currentConfig.socksPort : state.options.socksPort,
        text: proxySummaryText(states) || '没有读到网络服务'
      };
    }
    if (platform === 'win32') {
      try {
        const current = await winRegGet();
        const pointingAtUs = [];
        const portsArr = Array.from(ports);
        const points = current.enabled && portsArr.some((port) => String(current.server || '').includes(`127.0.0.1:${port}`));
        if (points) pointingAtUs.push('系统代理（注册表）');
        return {
          supported: true, platform, enabled: state.useSystemProxy, anyEnabled: current.enabled, pointingAtUs, services: [current],
          text: current.enabled ? `系统代理：${current.server || '已开启'}` : '系统代理未开启',
          raw: current
        };
      } catch (error) {
        return { supported: false, platform, enabled: state.useSystemProxy, anyEnabled: false, pointingAtUs: [], services: [], text: error.message, raw: null };
      }
    }
    if (platform === 'linux') {
      try {
        const values = await linuxProxyValues();
        const portsArr = Array.from(ports);
        const ours = (endpoint) => isLoopbackHost(endpoint.host) && portsArr.includes(endpoint.port);
        const pointing = values.mode === 'manual' && (ours(values.http) || ours(values.https) || ours(values.socks));
        return {
          supported: true, platform, enabled: state.useSystemProxy, anyEnabled: values.mode !== 'none', pointingAtUs: pointing ? ['GNOME 系统代理（gsettings）'] : [], services: [values],
          text: values.mode === 'manual' ? `系统代理：HTTP ${values.http.host}:${values.http.port} · HTTPS ${values.https.host}:${values.https.port} · SOCKS ${values.socks.host}:${values.socks.port}` : `系统代理模式：${values.mode}`,
          raw: values.raw
        };
      } catch (error) {
        return { supported: false, platform, enabled: state.useSystemProxy, anyEnabled: false, pointingAtUs: [], services: [], text: error.message, raw: null };
      }
    }
    return { supported: false, platform, enabled: state.useSystemProxy, anyEnabled: false, pointingAtUs: [], services: [], text: `当前平台（${platform}）不支持自动设置系统代理，请手动指向 127.0.0.1:${state.options.httpPort}`, raw: null };
  }

  async function enableSystemProxy(httpPort, socksPort) {
    const ports = new Set([Number(httpPort), Number(socksPort)]);
    let backup;
    if (platform === 'darwin') {
      const states = await macReadStates();
      backup = { platform: 'darwin', states: sanitizeProxyStates(states, ports) };
    } else if (platform === 'win32') {
      backup = { platform: 'win32', ...(await winRegGet()) };
    } else if (platform === 'linux') {
      const values = await linuxProxyValues();
      backup = { platform: 'linux', raw: values.raw };
    } else {
      throw new Error(`当前平台（${platform}）不支持自动设置系统代理`);
    }
    state.proxyBackup = JSON.stringify(backup);
    let result;
    try {
      if (platform === 'darwin') result = await macApplyProxy(httpPort, socksPort);
      else if (platform === 'win32') result = await winApplyProxy(httpPort, socksPort);
      else result = await linuxApplyProxy(httpPort, socksPort);
    } catch (error) {
      state.useSystemProxy = false;
      try {
        if (platform === 'darwin' && backup.states && backup.states.length) await macRestoreStates(backup.states);
        else if (platform === 'win32') await winRestoreBackup(backup);
        else if (platform === 'linux') await linuxRestoreBackup(backup);
      } catch { /* 回滚尽力而为 */ }
      saveState();
      throw error;
    }
    state.useSystemProxy = true;
    saveState();
    const touched = result.touched || [];
    let message;
    if (platform === 'darwin') message = touched.length ? `系统代理已开：${touched.join('、')}` : '没找到能设置的网络服务';
    else if (platform === 'win32') message = 'Windows 系统代理已开启（注册表，浏览器新开窗口生效）';
    else message = 'GNOME 系统代理已开启（gsettings）';
    if (result.failed && result.failed.length) message += `；有 ${result.failed.length} 个服务设置失败`;
    return { ok: true, enabled: true, message, backup: state.proxyBackup };
  }

  async function disableSystemProxy(options = {}) {
    if (!state.useSystemProxy && !options.force) {
      // 即使开关是关的，也可能有上次残留：只在 force/reconcile 时检查
      return { ok: true, enabled: false, message: '系统代理未开启' };
    }
    state.useSystemProxy = false;
    const backup = decodeProxyBackup();
    const ports = proxyPorts();
    if (platform === 'darwin') {
      if (backup && backup.platform === 'darwin' && Array.isArray(backup.states) && backup.states.length) {
        await macRestoreStates(backup.states);
      } else {
        await macDisableOurs();
      }
    } else if (platform === 'win32') {
      if (backup && backup.platform === 'win32') await winRestoreBackup(backup);
      else await winDisableOurs();
      await winDisableOurs();
    } else if (platform === 'linux') {
      if (backup && backup.platform === 'linux') await linuxRestoreBackup(backup);
      else await linuxDisableOurs();
      await linuxDisableOurs();
    }
    void ports;
    saveState();
    const message = options.quiet ? '系统代理已还原' : '系统代理已还原';
    return { ok: true, enabled: false, message };
  }

  async function reconcileSystemProxy() {
    try {
      const current = await systemProxyStatus();
      const ports = proxyPorts();
      const backup = decodeProxyBackup();
      // 顺手洗一遍旧备份里指向本机的残留
      if (backup && backup.platform === 'darwin' && Array.isArray(backup.states)) {
        const clean = sanitizeProxyStates(backup.states, ports);
        const encoded = JSON.stringify({ ...backup, states: clean });
        if (state.proxyBackup && encoded !== state.proxyBackup) {
          state.proxyBackup = encoded;
          saveState();
        }
      }
      if (!current.supported || !current.pointingAtUs || !current.pointingAtUs.length) {
        if (!processHandle && state.useSystemProxy) {
          state.useSystemProxy = false;
          saveState();
        }
        return { ok: true, message: '' };
      }
      if (processHandle) {
        state.useSystemProxy = true;
        saveState();
        return { ok: true, message: '系统代理已指向本机代理端口' };
      }
      state.useSystemProxy = true;
      await disableSystemProxy({ force: true, quiet: true });
      const message = `上次退出时系统代理没还原干净，已自动关掉（${current.pointingAtUs.join('、')}）`;
      emit('notice', message);
      return { ok: true, message };
    } catch (error) {
      return { ok: false, message: error.message };
    }
  }

  // MARK: - SSH 云端安装

  const sshClients = new Set();
  const cloud = {
    running: false, checking: false, steps: [], log: [], node: null, failure: '', checkNote: ''
  };
  let cloudCancelled = false;

  function cloudSnapshot() {
    return {
      running: cloud.running, checking: cloud.checking,
      steps: cloud.steps.map((step) => ({ ...step })),
      log: cloud.log.slice(), node: cloud.node, failure: cloud.failure, checkNote: cloud.checkNote
    };
  }
  function cloudEmit(type, data) { emit('cloud', { type, ...data }); }
  function cloudEmitState() {
    cloudEmit('state', {
      running: cloud.running, checking: cloud.checking,
      failure: cloud.failure, checkNote: cloud.checkNote
    });
  }
  function prepareSteps() {
    cloud.steps = CLOUD_STEP_TITLES.map((title, index) => ({ id: `${index}-${title}`, title, state: 'pending', detail: '' }));
    cloud.log = [];
    cloud.node = null;
    cloud.failure = '';
  }
  function cloudSetStep(index, stepState, detail) {
    const step = cloud.steps[index];
    if (!step) return;
    step.state = stepState;
    if (detail !== undefined) step.detail = detail;
    cloudEmit('steps', { steps: cloud.steps.map((item) => ({ ...item })) });
  }
  function cloudAppend(text) {
    for (const line of String(text).split(/\r?\n/)) {
      if (!line.trim()) continue;
      cloud.log.push(line);
      if (cloud.log.length > 400) cloud.log.shift();
      cloudEmit('log', { line });
    }
  }
  function cloudFailError(step, message) {
    const error = new Error(message);
    error.step = step;
    return error;
  }
  function throwIfCancelled() {
    if (cloudCancelled) {
      const error = new Error('已取消');
      error.cancelled = true;
      throw error;
    }
  }
  function translateSshError(error) {
    const message = String(error && error.message ? error.message : error || '');
    const lower = message.toLowerCase();
    if (lower.includes('all configured authentication methods failed') || lower.includes('authentication')) {
      return '认证被拒：确认用户名和密码/私钥，以及公钥是否已加入服务器 authorized_keys';
    }
    if (lower.includes('encrypted') || lower.includes('passphrase')) {
      return '私钥带口令，请在“私钥口令”里填写，或换一个无口令的私钥';
    }
    if (lower.includes('econnrefused') || lower.includes('connection refused')) return '端口拒绝连接';
    if (lower.includes('timed out') || lower.includes('etimedout')) return '连接超时，检查 IP、端口和云安全组';
    if (lower.includes('enotfound') || lower.includes('getaddrinfo')) return '服务器地址解析失败';
    return message || 'SSH 连接失败';
  }
  function normalizeHostConfig(payload = {}) {
    return {
      host: String(payload.host || '').trim(),
      port: clampPort(payload.sshPort !== undefined ? payload.sshPort : payload.port, 22),
      user: String(payload.user || 'root').trim() || 'root',
      authMode: payload.authMode === 'password' ? 'password' : 'key',
      password: String(payload.password || ''),
      keyPath: String(payload.keyPath || '~/.ssh/id_rsa').trim(),
      passphrase: String(payload.passphrase || '')
    };
  }
  function normalizePlan(payload = {}) {
    const mode = CLOUD_MODES.includes(payload.mode) ? payload.mode : 'vlessReality';
    const defaultPort = mode === 'vlessReality' ? 443 : 8080;
    const rawPath = String(payload.wsPath || '/seraphim').trim() || '/seraphim';
    return {
      mode,
      port: clampPort(payload.port !== undefined ? payload.port : payload.servicePort, defaultPort),
      serverName: String(payload.serverName || 'www.microsoft.com').trim() || 'www.microsoft.com',
      wsPath: rawPath.startsWith('/') ? rawPath : `/${rawPath}`,
      effectivePath: rawPath.startsWith('/') ? rawPath : `/${rawPath}`,
      remark: String(payload.remark || '云端节点').trim() || '云端节点'
    };
  }
  function persistCloudSettings(hostCfg, plan) {
    if (hostCfg) {
      Object.assign(state.cloud, {
        host: hostCfg.host, sshPort: hostCfg.port, user: hostCfg.user,
        authMode: hostCfg.authMode, keyPath: hostCfg.keyPath
      });
    }
    if (plan) {
      Object.assign(state.cloud, {
        mode: plan.mode, port: plan.port, serverName: plan.serverName,
        wsPath: plan.wsPath, remark: plan.remark
      });
    }
    saveState();
  }

  function sshRun(hostCfg, script, options = {}) {
    return new Promise((resolve, reject) => {
      const host = String(hostCfg.host || '').trim();
      if (!host) { reject(new Error('服务器地址是空的')); return; }
      const port = clampPort(hostCfg.port, 22);
      if (!(port > 0 && port <= 65535)) { reject(new Error('SSH 端口不合法')); return; }
      const user = String(hostCfg.user || 'root').trim() || 'root';
      const authMode = hostCfg.authMode === 'password' ? 'password' : 'key';
      const connectOptions = {
        host, port, username: user, readyTimeout: 20000, keepaliveInterval: 10000
      };
      const onLine = typeof options.onLine === 'function' ? options.onLine : () => {};
      if (authMode === 'password') {
        if (!hostCfg.password) { reject(new Error('没有填写登录密码')); return; }
        connectOptions.password = String(hostCfg.password);
      } else {
        const keyPath = expandHome(hostCfg.keyPath);
        if (!keyPath) { reject(new Error('没有填写私钥路径')); return; }
        let key;
        try { key = fs.readFileSync(keyPath); }
        catch { reject(new Error(`找不到私钥文件：${keyPath}`)); return; }
        const head = key.toString('utf8', 0, 80);
        if (/^(ssh-rsa |ssh-ed25519 |ecdsa-sha2-|ssh-dss )/.test(head) || head.includes('BEGIN PUBLIC KEY')) {
          reject(new Error(`选到的是公钥文件：${keyPath}，请改选对应的私钥（没有 .pub 后缀的那个）`));
          return;
        }
        try {
          const stat = fs.statSync(keyPath);
          const mode = stat.mode & 0o777;
          if (mode & 0o077) {
            onLine(`私钥权限 ${mode.toString(8).padStart(3, '0')} 过宽，已自动收紧为 600`);
            try { fs.chmodSync(keyPath, 0o600); }
            catch { reject(new Error(`私钥权限 ${mode.toString(8).padStart(3, '0')} 过宽，SSH 会拒绝使用；请先执行：chmod 600 "${keyPath}"`)); return; }
          }
        } catch { /* stat 失败交给 readFile 报错 */ }
        connectOptions.privateKey = key;
        if (hostCfg.passphrase) connectOptions.passphrase = String(hostCfg.passphrase);
      }
      const client = new Client();
      sshClients.add(client);
      let settled = false;
      let out = '';
      let timer = null;
      const finish = (error, code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sshClients.delete(client);
        try { client.end(); } catch { /* 忽略 */ }
        if (error) reject(error);
        else resolve({ out, code: typeof code === 'number' ? code : -1 });
      };
      timer = setTimeout(() => {
        finish(new Error(`SSH 操作超时（${Math.round(options.timeout || 300)} 秒）`));
        try { client.destroy(); } catch { /* 忽略 */ }
      }, (options.timeout || 300) * 1000);
      if (timer.unref) timer.unref();
      client.on('ready', () => {
        const encoded = Buffer.from(String(script), 'utf8').toString('base64');
        const remote = `echo ${encoded} | base64 -d | bash`;
        client.exec(remote, (error, stream) => {
          if (error) { finish(new Error(`执行远程脚本失败：${error.message}`)); return; }
          let pending = '';
          const handle = (chunk) => {
            let text;
            try {
              text = chunk.toString('utf8');
              if (text.includes('\uFFFD')) text = iconv.decode(chunk, 'gb18030');
            } catch { text = chunk.toString('utf8'); }
            out += text;
            if (out.length > 2 * 1024 * 1024) out = out.slice(-1024 * 1024);
            pending += text;
            const lines = pending.split(/\r?\n/);
            pending = lines.pop() || '';
            for (const line of lines) {
              if (line.trim()) onLine(line);
            }
          };
          stream.on('data', handle);
          stream.stderr.on('data', handle);
          stream.on('close', (code) => {
            if (pending.trim()) onLine(pending);
            finish(null, typeof code === 'number' ? code : -1);
          });
        });
      });
      client.on('error', (error) => {
        finish(new Error(translateSshError(error)));
      });
    });
  }

  function summarizeProbe(output) {
    const parts = [];
    for (const line of String(output || '').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith('arch=')) parts.push(`架构 ${trimmed.slice(5)}`);
      if (trimmed.startsWith('os=')) parts.push(trimmed.slice(3));
      if (trimmed === 'systemd=no') parts.push('没有 systemd');
      if (trimmed.startsWith('xray=') && trimmed !== 'xray=none') parts.push('已装过内核');
    }
    return parts.join(' · ') || '连接正常';
  }

  function probeFailureHint(errorMessage) {
    const lower = String(errorMessage || '').toLowerCase();
    if (lower.includes('bad permissions') || lower.includes('unprotected private key')) {
      return '私钥权限太开放，SSH 拒绝使用：先执行 chmod 600 <私钥路径>';
    }
    if (lower.includes('permission denied') || lower.includes('认证被拒')) {
      return '密钥认证被拒：确认用户名，以及公钥是否已加入服务器 authorized_keys';
    }
    if (lower.includes('端口拒绝连接')) return '端口拒绝连接';
    if (lower.includes('超时')) return '连接超时，检查 IP、端口和云安全组';
    return errorMessage || '连不上，检查地址与网络';
  }

  async function coreUuid(corePath) {
    if (corePath && isExec(corePath)) {
      const result = await runSafe(corePath, ['uuid'], { timeout: 8000 });
      const text = String(result.out || '').trim();
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) return text.toLowerCase();
    }
    return crypto.randomUUID();
  }

  async function coreRealityKeys(corePath) {
    if (!corePath || !isExec(corePath)) return null;
    const result = await runSafe(corePath, ['x25519'], { timeout: 10000 });
    let privateKey = '';
    let publicKey = '';
    for (const line of `${result.out}\n${result.err}`.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith('Private key:') || trimmed.startsWith('PrivateKey:')) {
        privateKey = trimmed.split(':').slice(1).join(':').trim();
      }
      if (trimmed.startsWith('Public key:') || trimmed.startsWith('Password (PublicKey):') || trimmed.startsWith('Password:')) {
        publicKey = trimmed.split(':').slice(1).join(':').trim();
      }
    }
    if (!privateKey || !publicKey) return null;
    return { private: privateKey, public: publicKey };
  }

  async function performInstall(hostCfg, plan, corePath) {
    // 1 探活
    cloudSetStep(0, 'running');
    throwIfCancelled();
    const probe = await sshRun(hostCfg, installProbeScript(), { timeout: 40, onLine: cloudAppend });
    throwIfCancelled();
    cloudAppend(probe.out);
    if (!probe.out.includes('__SERAPHIM_OK__')) throw cloudFailError(0, probeFailureHint('连不上服务器'));
    const isRoot = probe.out.includes('uid=0');
    const hasUnzip = probe.out.includes('unzip=yes');
    const hasPython = probe.out.includes('python3=yes');
    if (!isRoot) throw cloudFailError(0, '需要 root 账号（或能 sudo 的账号）');
    if (!hasUnzip && !hasPython) throw cloudFailError(0, '服务器上没有 unzip，也没有 python3，解不开压缩包');
    const archLine = probe.out.split(/\r?\n/).find((line) => line.startsWith('arch='));
    cloudSetStep(0, 'done', `${archLine ? archLine.slice(5) : ''} · root`);

    // 2 本地生成密钥
    cloudSetStep(1, 'running');
    throwIfCancelled();
    const uuid = await coreUuid(corePath);
    let privateKey = '';
    let publicKey = '';
    let shortId = '';
    if (plan.mode === 'vlessReality') {
      const keys = await coreRealityKeys(corePath);
      if (!keys) throw cloudFailError(1, '生成 REALITY 密钥失败，检查本机内核能不能跑');
      privateKey = keys.private;
      publicKey = keys.public;
      shortId = crypto.randomBytes(8).toString('hex');
    }
    cloudSetStep(1, 'done', plan.mode === 'vlessReality' ? '已生成 UUID 与 REALITY 密钥' : '已生成 UUID');

    // 3 装内核
    cloudSetStep(2, 'running');
    throwIfCancelled();
    const install = await sshRun(hostCfg, installScript(), { timeout: 420, onLine: cloudAppend });
    cloudAppend(install.out);
    throwIfCancelled();
    if (install.out.includes('__UNSUPPORTED_ARCH__')) throw cloudFailError(2, '服务器架构不支持');
    if (install.out.includes('__DOWNLOAD_FAIL__')) throw cloudFailError(2, '服务器下不动安装包（GitHub 和镜像都不通），换个方式或手动上传');
    if (install.out.includes('__NO_UNZIP__')) throw cloudFailError(2, '服务器上解压工具缺失');
    if (!install.out.includes('__INSTALLED__')) throw cloudFailError(2, '安装没走完，看下面的日志');
    const versionLine = install.out.split(/\r?\n/).find((line) => line.includes('Xray') || line.includes('v2ray'));
    cloudSetStep(2, 'done', versionLine ? versionLine.trim() : '已安装');

    // 4 写配置并启动
    cloudSetStep(3, 'running');
    throwIfCancelled();
    const serverConfigJSON = JSON.stringify(buildCloudServerConfig(plan, uuid, privateKey, shortId));
    const configure = await sshRun(hostCfg, configureScript(serverConfigJSON), { timeout: 120, onLine: cloudAppend });
    cloudAppend(configure.out);
    throwIfCancelled();
    if (!configure.out.includes('__ACTIVE__')) throw cloudFailError(3, '服务没起来，看日志里的 systemctl 报错');
    cloudSetStep(3, 'done', '服务已在运行');

    // 5 防火墙
    cloudSetStep(4, 'running');
    throwIfCancelled();
    const firewall = await sshRun(hostCfg, firewallScript(plan.port), { timeout: 90, onLine: cloudAppend });
    cloudAppend(firewall.out);
    throwIfCancelled();
    const listening = firewall.out.includes('__LISTENING__');
    cloudSetStep(4, 'done', listening ? '端口在监听' : '规则已加，端口状态没读到');

    // 6 出节点链接
    cloudSetStep(5, 'running');
    const node = {
      id: crypto.randomUUID(),
      name: plan.remark,
      protocol: plan.mode === 'vmessWebSocket' ? 'vmess' : 'vless',
      address: hostCfg.host,
      port: plan.port,
      uuid,
      password: '',
      createdAt: new Date().toISOString()
    };
    if (plan.mode === 'vlessReality') {
      Object.assign(node, {
        network: 'tcp', security: 'reality', flow: 'xtls-rprx-vision',
        sni: plan.serverName, host: '', path: '',
        publicKey, shortId, fingerprint: 'chrome'
      });
    } else {
      Object.assign(node, {
        network: 'ws', security: 'none', path: plan.effectivePath, host: plan.address,
        ...(plan.mode === 'vmessWebSocket' ? { alterId: 0, cipher: 'auto' } : {})
      });
    }
    const link = linkFor(node);
    throwIfCancelled();
    const key = fingerprintKey(node);
    const existingIndex = state.nodes.findIndex((item) => fingerprintKey(item) === key);
    if (existingIndex >= 0) {
      node.id = state.nodes[existingIndex].id;
      node.createdAt = state.nodes[existingIndex].createdAt;
      state.nodes[existingIndex] = node;
    } else {
      state.nodes.push(node);
    }
    state.selectedId = node.id;
    saveState();
    cloud.node = node;
    cloudSetStep(5, 'done', link);
    cloudAppend(`节点链接：${link}`);
    cloudAppend(`如果连不上，记得去云服务商控制台的安全组里也放行 ${plan.port} 端口`);
    cloudEmit('node', { node });
    return node;
  }

  let autoTimer = null;
  let autoTried = false;

  async function autoStart() {
    if (autoTried || disposing) return;
    autoTried = true;
    try {
      await reconcileSystemProxy();
      if (!state.options.autoConnect) return;
      if (processHandle) return;
      if (!state.nodes.length) return;
      // 没存过选中项（旧数据/首次）时退回第一个节点，与 Swift 的 store.selectedNode 行为一致
      const node = state.nodes.find((item) => item.id === state.selectedId) || state.nodes[0];
      if (!node) return;
      if (node.id !== state.selectedId) {
        state.selectedId = node.id;
        saveState();
      }
      await startProxy({
        id: node.id,
        socksPort: state.options.socksPort,
        httpPort: state.options.httpPort,
        bypassLAN: state.options.bypassLAN,
        bypassChina: state.options.bypassChina,
        sniffing: state.options.sniffing,
        systemProxy: state.options.systemProxy
      });
      appendSession(`自动连接：${node.name}`, false);
    } catch (error) {
      appendSession(`自动连接失败：${error.message}`, true);
    }
  }

  // MARK: - 启动/停止

  async function startProxy(payload = {}) {
    if (processHandle) throw new Error('代理已经在运行');
    const node = state.nodes.find((item) => item.id === payload.id);
    if (!node) throw new Error('找不到这个节点');
    const socksPort = clampPort(payload.socksPort !== undefined ? payload.socksPort : state.options.socksPort, 10808);
    const httpPort = clampPort(payload.httpPort !== undefined ? payload.httpPort : state.options.httpPort, 10809);
    if (socksPort === httpPort) throw new Error('SOCKS 端口和 HTTP 端口不能相同');
    const busy = [];
    for (const port of [socksPort, httpPort]) {
      let check = await checkPortFree(port);
      if (check.free) continue;
      let listeners = [];
      try {
        const reclaim = await reclaimOrphanCore(port);
        listeners = reclaim.listeners || [];
        if (reclaim.reclaimed) check = await checkPortFree(port);
      } catch {
        try { listeners = await listPortListeners(port); } catch { listeners = []; }
      }
      if (!check.free) busy.push({ port, listeners });
    }
    if (busy.length) {
      const detail = busy.map((item) => `${item.port}${describeOccupants(item.listeners)}`).join('、');
      throw new Error(`本地端口 ${detail} 已被占用，换一个端口再试`);
    }
    const core = await ensureCore();
    const geoDir = findGeoAsset(core.path);
    const geoAvailable = !!geoDir;
    const options = {
      socksPort,
      httpPort,
      bypassLAN: payload.bypassLAN !== undefined ? !!payload.bypassLAN : state.options.bypassLAN !== false,
      bypassChina: payload.bypassChina !== undefined ? !!payload.bypassChina : !!state.options.bypassChina,
      sniffing: payload.sniffing !== undefined ? !!payload.sniffing : state.options.sniffing !== false,
      geoAvailable
    };
    const config = buildConfig(node, options);
    try {
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2), { mode: 0o600 });
    } catch (error) {
      appendSession(`配置写入失败：${error.message}`, true);
      throw new Error(`配置写入失败：${error.message}`);
    }
    state.selectedId = node.id;
    Object.assign(state.options, {
      socksPort, httpPort,
      bypassLAN: options.bypassLAN, bypassChina: options.bypassChina, sniffing: options.sniffing
    });
    if (payload.systemProxy !== undefined) state.options.systemProxy = !!payload.systemProxy;
    saveState();

    beginSession(node.name, core.path);
    streamBuffers = { out: '', err: '' };
    lastSpawnError = '';
    stopping = false;
    let child;
    try {
      const childEnv = cleanEnv();
      withCoreEnvironment(childEnv, geoDir);
      child = spawn(core.path, ['run', '-c', configPath], { stdio: ['ignore', 'pipe', 'pipe'], env: childEnv, windowsHide: true });
    } catch (error) {
      throw new Error(`启动内核失败：${error.message}`);
    }
    processHandle = child;
    currentConfig = {
      nodeId: node.id, nodeName: node.name, socksPort, httpPort,
      configPath, core: core.path, coreKind: core.kind, startedAt: Date.now()
    };
    attachProcessStream(child.stdout, 'out');
    attachProcessStream(child.stderr, 'err');
    child.on('error', (error) => {
      lastSpawnError = error.message;
      appendSession(`内核错误：${error.message}`, true);
      emit('error', error.message);
      emit('logline', { text: `内核启动失败：${error.message}`, isError: true, time: Date.now() });
    });
    child.on('exit', (code, signal) => {
      if (processHandle !== child) return;
      const expected = stopping;
      processHandle = null;
      currentConfig = null;
      const detail = `核心已退出（代码 ${code}${signal ? ` · 信号 ${signal}` : ''}）`;
      appendSession(detail, !expected || code !== 0);
      emit('logline', { text: detail, isError: !expected || code !== 0, time: Date.now() });
      emit('exit', { code, signal, expected });
      emit('log', `\n${detail}\n`);
      if (state.useSystemProxy && !expected) {
        disableSystemProxy({ quiet: true, force: true }).then(() => {
          emit('notice', '内核意外退出了，已经顺手关掉系统代理，免得整个网都不通');
        }).catch(() => {});
      }
    });

    // 等本地端口就绪（最多 6 秒）
    const deadline = Date.now() + 6000;
    let ready = false;
    while (Date.now() < deadline) {
      if (lastSpawnError) {
        const dying = processHandle;
        stopping = true;
        if (dying) { try { await terminateChild(dying); } catch { /* 忽略 */ } }
        processHandle = null;
        currentConfig = null;
        stopping = false;
        throw new Error(`核心启动失败：${lastSpawnError}`);
      }
      if (!processHandle) throw new Error('核心启动后立即退出，请检查节点配置');
      if (await isPortListening(socksPort) || await isPortListening(httpPort)) { ready = true; break; }
      await sleep(220);
    }
    if (!ready) {
      const dying = processHandle;
      stopping = true;
      if (dying) await terminateChild(dying);
      processHandle = null;
      currentConfig = null;
      stopping = false;
      const error = new Error('等了 6 秒端口还没监听，看内核日志');
      appendSession(error.message, true);
      emit('logline', { text: error.message, isError: true, time: Date.now() });
      throw error;
    }
    const readyLine = `启动完成，本地端口已就绪：SOCKS ${socksPort} · HTTP ${httpPort}`;
    appendSession(readyLine, false);
    emit('logline', { text: readyLine, isError: false, time: Date.now() });
    emit('log', `${readyLine}\n`);

    let systemProxyError = '';
    if (state.options.systemProxy) {
      try { await enableSystemProxy(httpPort, socksPort); }
      catch (error) {
        systemProxyError = error.message;
        appendSession(`系统代理设置失败：${error.message}`, true);
        emit('logline', { text: `系统代理设置失败：${error.message}`, isError: true, time: Date.now() });
      }
    }
    // 自检不阻塞启动
    verifyConnectivity(socksPort, httpPort).catch(() => {});
    return {
      status: {
        running: true, socksPort, httpPort, configPath,
        core: core.path, coreKind: core.kind, coreVersion: core.version || '',
        nodeId: node.id, nodeName: node.name, startedAt: currentConfig ? currentConfig.startedAt : Date.now()
      },
      systemProxyError
    };
  }

  async function stopProxy() {
    if (state.useSystemProxy) {
      try { await disableSystemProxy({ quiet: true, force: true }); } catch { /* 继续停内核 */ }
    }
    const child = processHandle;
    if (!child) {
      processHandle = null;
      currentConfig = null;
      return { running: false };
    }
    stopping = true;
    try { await terminateChild(child); } catch { /* 忽略 */ }
    processHandle = null;
    currentConfig = null;
    stopping = false;
    appendSession('代理已停止', false);
    return { running: false };
  }

  function latencyFor(node) {
    return new Promise((resolve) => {
      const started = process.hrtime.bigint();
      let settled = false;
      let timer = null;
      const socket = net.createConnection({ host: String(node.address || ''), port: Number(node.port) || 0 });
      const done = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { socket.destroy(); } catch { /* 忽略 */ }
        resolve(value);
      };
      socket.setTimeout(3000, () => done(-1));
      socket.once('connect', () => {
        const ms = Math.max(1, Math.round(Number(process.hrtime.bigint() - started) / 1e6));
        done(ms);
      });
      socket.once('error', () => done(-1));
      timer = setTimeout(() => done(-1), 3200);
      if (timer.unref) timer.unref();
    });
  }

  // MARK: - 生命周期

  const dispose = async () => {
    if (disposing) return;
    disposing = true;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    for (const client of sshClients) { try { client.destroy(); } catch { /* 忽略 */ } }
    cloudCancelled = true;
    try {
      if (state.useSystemProxy) await disableSystemProxy({ quiet: true, force: true });
    } catch { /* 忽略 */ }
    if (processHandle) {
      const child = processHandle;
      stopping = true;
      try { await terminateChild(child); } catch { /* 忽略 */ }
      processHandle = null;
      currentConfig = null;
    }
  };
  ctx.onDispose(dispose);

  autoTimer = setTimeout(() => { autoStart(); }, 1200);
  if (autoTimer.unref) autoTimer.unref();

  function importNodeLines(lines) {
    const added = [];
    const updated = [];
    const errors = [];
    let duplicates = 0;
    for (const raw of lines.map((item) => String(item).trim()).filter(Boolean)) {
      try {
        const node = parseUri(raw);
        const key = fingerprintKey(node);
        const existingIndex = state.nodes.findIndex((item) => fingerprintKey(item) === key);
        if (existingIndex >= 0) {
          duplicates += 1;
          const existing = state.nodes[existingIndex];
          const explicitName = node.name && node.name !== `${node.address}:${node.port}`;
          if (explicitName && existing.name !== node.name) {
            existing.name = node.name;
            updated.push(existing);
          }
          continue;
        }
        node.id = crypto.randomUUID();
        node.createdAt = new Date().toISOString();
        state.nodes.push(node);
        added.push(node);
      } catch (error) {
        errors.push({ uri: raw.slice(0, 80), error: error.message });
      }
    }
    if (added.length || updated.length) saveState();
    return { nodes: state.nodes, imported: added.length, updated: updated.length, duplicates, errors };
  }

  // MARK: - 动作表

  return {
    async 'v2ray.nodes'() {
      return {
        nodes: state.nodes,
        platform,
        selectedId: state.selectedId,
        latency: state.latency,
        options: state.options,
        cloud: state.cloud
      };
    },
    async 'v2ray.import'(payload = {}) {
      const lines = Array.isArray(payload.uris) ? payload.uris : String(payload.uri || '').split(/\r?\n/);
      return importNodeLines(lines);
    },
    async 'v2ray.importClipboard'() {
      let text = '';
      try { text = String((await ctx.clipboard.readText()) || ''); } catch { text = ''; }
      if (!text.trim()) throw new Error('剪贴板里没有文本');
      return importNodeLines(text.split(/\r?\n/));
    },
    async 'v2ray.remove'(payload = {}) {
      state.nodes = state.nodes.filter((item) => item.id !== payload.id);
      if (state.selectedId === payload.id) state.selectedId = '';
      if (state.latency && payload.id in state.latency) delete state.latency[payload.id];
      saveState();
      return { nodes: state.nodes };
    },
    async 'v2ray.link'(payload = {}) {
      const node = state.nodes.find((item) => item.id === payload.id);
      if (!node) throw new Error('找不到这个节点');
      return { link: linkFor(node), node };
    },
    async 'v2ray.options'(payload = {}) {
      const options = state.options;
      if ('socksPort' in payload) options.socksPort = clampPort(payload.socksPort, options.socksPort);
      if ('httpPort' in payload) options.httpPort = clampPort(payload.httpPort, options.httpPort);
      for (const key of ['bypassLAN', 'bypassChina', 'sniffing', 'systemProxy', 'autoConnect']) {
        if (key in payload) options[key] = !!payload[key];
      }
      if ('selectedId' in payload) state.selectedId = String(payload.selectedId || '');
      saveState();
      return { options: state.options, selectedId: state.selectedId };
    },
    async 'v2ray.status'() {
      const core = await currentCoreInfo();
      const systemProxy = await systemProxyStatus().catch((error) => ({ supported: false, text: error.message }));
      return {
        running: !!processHandle,
        config: currentConfig,
        core: core.path,
        coreKind: core.kind,
        coreVersion: core.version,
        coreExists: core.exists,
        coreInfo: core,
        configPath,
        logPath,
        previousErrors: readPreviousErrors(),
        health,
        latency: state.latency,
        selectedId: state.selectedId,
        options: state.options,
        systemProxy: {
          enabled: state.useSystemProxy,
          supported: systemProxy.supported,
          pointingAtUs: systemProxy.pointingAtUs || [],
          anyEnabled: !!systemProxy.anyEnabled,
          text: systemProxy.text || ''
        },
        cloud: cloudSnapshot(),
        cloudSettings: state.cloud
      };
    },
    async 'v2ray.start'(payload = {}) {
      return startProxy(payload);
    },
    async 'v2ray.stop'() {
      return stopProxy();
    },
    async 'v2ray.restart'(payload = {}) {
      const wasRunning = !!processHandle;
      const wasProxy = state.useSystemProxy;
      const nodeId = payload.id || (currentConfig && currentConfig.nodeId) || state.selectedId;
      if (!nodeId) throw new Error('还没有选中节点');
      if (wasRunning) {
        await stopProxy();
        await sleep(250);
      }
      const startPayload = { ...payload, id: nodeId };
      if (startPayload.systemProxy === undefined) startPayload.systemProxy = wasProxy || !!state.options.systemProxy;
      return startProxy(startPayload);
    },
    async 'v2ray.latency'(payload = {}) {
      let targets;
      if (payload.all) targets = state.nodes.slice();
      else {
        const node = state.nodes.find((item) => item.id === payload.id);
        if (!node) throw new Error('找不到这个节点');
        targets = [node];
      }
      const results = await Promise.all(targets.map(async (node) => [node.id, await latencyFor(node)]));
      state.latency = state.latency || {};
      for (const [id, ms] of results) state.latency[id] = ms;
      saveState();
      return { latency: state.latency, tested: results.length };
    },
    async 'v2ray.portCheck'(payload = {}) {
      const raw = Array.isArray(payload.ports) ? payload.ports : [payload.port, payload.socksPort, payload.httpPort];
      const ports = Array.from(new Set(raw.map((item) => clampPort(item, 0)).filter((item) => item > 0)));
      if (!ports.length) throw new Error('没有要检查的端口');
      const results = await Promise.all(ports.map((port) => checkPortFree(port)));
      return {
        busy: results.filter((item) => !item.free).map((item) => item.port),
        free: results.filter((item) => item.free).map((item) => item.port),
        results
      };
    },
    async 'v2ray.verify'(payload = {}) {
      const rawSocks = payload.socksPort !== undefined ? clampPort(payload.socksPort, 0) : (currentConfig ? currentConfig.socksPort : 0);
      const rawHttp = payload.httpPort !== undefined ? clampPort(payload.httpPort, 0) : (currentConfig ? currentConfig.httpPort : 0);
      const socksPort = rawSocks || (state.options.socksPort || 0);
      const httpPort = rawHttp || (state.options.httpPort || 0);
      return verifyConnectivity(socksPort, httpPort);
    },
    async 'v2ray.logs'(payload = {}) {
      if (payload.clear) {
        try { fs.writeFileSync(logPath, '', { mode: 0o600 }); } catch { /* 忽略 */ }
        health = null;
        return { cleared: true, path: logPath, lines: [], previousErrors: [] };
      }
      let text = '';
      try { text = fs.readFileSync(logPath, 'utf8'); } catch { text = ''; }
      const lines = text.split(/\r?\n/).filter(Boolean).slice(-300);
      return { path: logPath, lines, previousErrors: previousErrorsTextSafe(text) };
    },
    async 'v2ray.cores'() {
      let bundledError = '';
      if (platform === 'darwin' && process.arch === 'arm64') {
        const ready = await ensureBundledReady();
        if (!ready.ok) bundledError = ready.error || '内置内核释放失败';
      }
      const cores = await scanCores();
      const selected = state.core.selectedPath || '';
      const selectedCore = cores.find((item) => item.path === selected)
        || (selected ? { path: selected, kind: detectKind(selected), source: selected === state.core.manualPath ? '手动指定' : '内置 / 下载', exists: isExec(selected), version: isExec(selected) ? await coreVersion(selected) : '', geo: !!findGeoAsset(selected) } : null);
      return {
        cores,
        selected,
        selectedCore,
        managedDir: coresDir,
        platform,
        arch: process.arch,
        bundled: fs.existsSync(bundledArchive()),
        bundledHint: platform === 'darwin' && process.arch === 'arm64' ? '内置 Xray（macOS arm64）' : '当前平台没有内置内核包',
        bundledError
      };
    },
    async 'v2ray.core.select'(payload = {}) {
      const file = String(payload.path || '').trim();
      if (!file) {
        state.core.selectedPath = '';
        saveState();
        return { selected: '' };
      }
      const resolved = expandHome(file);
      if (!fs.existsSync(resolved)) throw new Error(`找不到内核文件：${resolved}`);
      if (!isExec(resolved)) {
        try { if (platform !== 'win32') fs.chmodSync(resolved, 0o755); } catch { /* 忽略 */ }
      }
      if (!isExec(resolved)) throw new Error(`内核文件不可执行：${resolved}`);
      state.core.selectedPath = resolved;
      if (payload.manual) state.core.manualPath = resolved;
      saveState();
      return { selected: resolved, kind: detectKind(resolved), version: await coreVersion(resolved) };
    },
    async 'v2ray.core.manual'(payload = {}) {
      let file = String(payload.path || '').trim();
      let canceled = false;
      if (!file && ctx.dialog && typeof ctx.dialog.showOpenDialog === 'function') {
        const result = await ctx.dialog.showOpenDialog({
          title: '选择 Xray / V2Ray 内核', properties: ['openFile']
        });
        if (!result || result.canceled || !result.filePaths || !result.filePaths[0]) canceled = true;
        else file = result.filePaths[0];
      }
      if (canceled) return { canceled: true, selected: state.core.selectedPath || '' };
      if (!file) throw new Error('请填写内核路径');
      const resolved = expandHome(file);
      if (!fs.existsSync(resolved)) throw new Error(`找不到内核文件：${resolved}`);
      if (!isExec(resolved)) {
        try { if (platform !== 'win32') fs.chmodSync(resolved, 0o755); } catch { /* 忽略 */ }
      }
      if (!isExec(resolved)) throw new Error(`内核文件不可执行：${resolved}`);
      state.core.manualPath = resolved;
      state.core.selectedPath = resolved;
      saveState();
      versionCache.delete(resolved);
      return { canceled: false, selected: resolved, kind: detectKind(resolved), version: await coreVersion(resolved) };
    },
    async 'v2ray.core.download'(payload = {}) {
      const kind = payload.kind === 'v2ray' ? 'v2ray' : 'xray';
      return downloadCore(kind);
    },
    async 'v2ray.systemProxy'(payload = {}) {
      const action = String(payload.action || 'status');
      if (action === 'status') {
        const status = await systemProxyStatus();
        return { ok: true, ...status, enabled: !!state.useSystemProxy, message: status.text };
      }
      if (action === 'reconcile') {
        const result = await reconcileSystemProxy();
        const status = await systemProxyStatus();
        return { ok: result.ok, ...status, enabled: !!state.useSystemProxy, message: result.message || status.text };
      }
      if (action === 'enable') {
        if (!processHandle) throw new Error('代理还没启动，先把内核跑起来再开系统代理');
        const httpPort = currentConfig.httpPort;
        const socksPort = currentConfig.socksPort;
        let result;
        try { result = await enableSystemProxy(httpPort, socksPort); }
        catch (error) { throw error; }
        const status = await systemProxyStatus();
        return { ok: true, ...status, enabled: true, message: result.message };
      }
      if (action === 'disable' || action === 'restore') {
        const result = await disableSystemProxy({ force: true });
        const status = await systemProxyStatus();
        return { ok: true, ...status, enabled: false, message: result.message };
      }
      throw new Error(`未知的系统代理操作：${action}`);
    },
    async 'v2ray.cloud.status'() {
      return { cloud: cloudSnapshot(), settings: state.cloud };
    },
    async 'v2ray.cloud.check'(payload = {}) {
      if (cloud.running) throw new Error('正在安装，不能同时测试连接');
      if (cloud.checking) throw new Error('正在测试连接');
      const hostCfg = normalizeHostConfig(payload);
      const plan = normalizePlan(payload);
      persistCloudSettings(hostCfg, plan);
      cloud.checking = true;
      cloud.failure = '';
      cloud.checkNote = '';
      prepareSteps();
      cloudAppend('开始测试连接…');
      cloudSetStep(0, 'running');
      cloudEmitState();
      try {
        let result;
        try {
          result = await sshRun(hostCfg, checkProbeScript(), { timeout: 40, onLine: cloudAppend });
        } catch (error) {
          cloudAppend(error.message);
          const hint = probeFailureHint(error.message);
          cloudSetStep(0, 'failed', hint);
          cloud.failure = hint;
          cloud.checking = false;
          cloudEmitState();
          return { ok: false, detail: hint, cancelled: false };
        }
        cloudAppend(result.out);
        if (result.out.includes('__SERAPHIM_OK__')) {
          const summary = summarizeProbe(result.out);
          cloudSetStep(0, 'done', '连上了');
          cloud.checkNote = `连上了：${summary}`;
          cloud.failure = '';
          cloud.checking = false;
          cloudEmitState();
          return { ok: true, detail: summary };
        }
        const hint = probeFailureHint(result.out.includes('__AUTH_FAILED__') ? '认证被拒' : '');
        cloudSetStep(0, 'failed', hint);
        cloud.failure = hint;
        cloud.checking = false;
        cloudEmitState();
        return { ok: false, detail: hint };
      } finally {
        cloud.checking = false;
      }
    },
    async 'v2ray.cloud.install'(payload = {}) {
      if (cloud.running) throw new Error('正在安装，请等一等');
      if (cloud.checking) throw new Error('正在测试连接，请稍候');
      const hostCfg = normalizeHostConfig(payload);
      const plan = normalizePlan(payload);
      const corePath = expandHome(String(payload.corePath || state.core.selectedPath || ''));
      if (plan.mode === 'vlessReality' && !isExec(corePath)) {
        throw new Error('需要先有本地内核（用它生成 REALITY 密钥）');
      }
      persistCloudSettings(hostCfg, plan);
      cloudCancelled = false;
      cloud.running = true;
      cloud.checking = false;
      cloud.failure = '';
      cloud.checkNote = '';
      prepareSteps();
      cloudEmit('logClear', {});
      cloudEmit('steps', { steps: cloud.steps.map((step) => ({ ...step })) });
      cloudEmitState();
      cloudAppend('开始安装，第一次装大概要一两分钟');
      try {
        const node = await performInstall(hostCfg, plan, corePath);
        cloud.failure = '';
        cloud.running = false;
        cloudEmitState();
        return { ok: true, node, steps: cloud.steps.map((step) => ({ ...step })) };
      } catch (error) {
        const cancelled = !!error.cancelled || cloudCancelled;
        if (cancelled) {
          cloud.failure = '已取消';
          cloudAppend('已取消');
          const runningIndex = cloud.steps.findIndex((step) => step.state === 'running');
          if (runningIndex >= 0) cloudSetStep(runningIndex, 'failed', '已取消');
          cloud.running = false;
          cloudEmitState();
          return { ok: false, cancelled: true, failure: '已取消', steps: cloud.steps.map((step) => ({ ...step })) };
        }
        const stepIndex = Number.isInteger(error.step) ? error.step : cloud.steps.findIndex((step) => step.state === 'running');
        cloud.failure = error.message;
        cloudAppend(`失败：${error.message}`);
        if (stepIndex >= 0) cloudSetStep(stepIndex, 'failed', error.message);
        cloud.running = false;
        cloudEmitState();
        return { ok: false, failure: error.message, cancelled: false, steps: cloud.steps.map((step) => ({ ...step })) };
      } finally {
        cloud.running = false;
        cloud.checking = false;
        cloudEmitState();
      }
    },
    async 'v2ray.cloud.cancel'() {
      cloudCancelled = true;
      cloudAppend('已取消');
      for (const client of sshClients) { try { client.destroy(); } catch { /* 忽略 */ } }
      return { cancelled: true, cloud: cloudSnapshot() };
    }
  };
};

function previousErrorsTextSafe(text) {
  return previousSessionErrorsText(text);
}

module.exports.parseUri = parseUri;
module.exports.linkFor = linkFor;
module.exports.buildConfig = buildConfig;
module.exports.buildCloudServerConfig = buildCloudServerConfig;
module.exports.installScript = installScript;
module.exports.configureScript = configureScript;
module.exports.firewallScript = firewallScript;
module.exports.previousSessionErrors = previousSessionErrorsText;
module.exports.formatSessionLine = formatSessionLine;
module.exports.parseNetworksetupOutput = parseNetworksetupOutput;
module.exports.parseNetworkServices = parseNetworkServices;
module.exports.parseProxyKV = parseProxyKV;
module.exports.sanitizeProxyStates = sanitizeProxyStates;
module.exports.proxyPointingServices = proxyPointingServices;
module.exports.isOurEndpoint = isOurEndpoint;
module.exports.proxySummaryText = proxySummaryText;
module.exports.coreAssetNames = coreAssetNames;
module.exports.fingerprintKey = fingerprintKey;
module.exports.withCoreEnvironment = withCoreEnvironment;
