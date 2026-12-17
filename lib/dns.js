const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');

const ALIYUN_ENDPOINT = 'alidns.aliyuncs.com';
const TENCENT_ENDPOINT = 'dnspod.tencentcloudapi.com';
const TENCENT_SERVICE = 'dnspod';
const TENCENT_VERSION = '2021-03-23';
const RECORD_ACTIONS = [
  'DescribeDomains', 'DescribeDomainRecords', 'AddDomainRecord', 'UpdateDomainRecord', 'DeleteDomainRecord'
];
const ACTION_PARAMS = {
  DescribeDomains: ['PageNumber', 'PageSize'],
  DescribeDomainRecords: ['DomainName', 'PageNumber', 'PageSize'],
  AddDomainRecord: ['DomainName', 'RR', 'Type', 'Value', 'TTL', 'Priority'],
  UpdateDomainRecord: ['RecordId', 'RR', 'Type', 'Value', 'TTL', 'Priority'],
  DeleteDomainRecord: ['RecordId']
};

const encode = (value) => [...Buffer.from(String(value))].map((byte) => {
  const char = String.fromCharCode(byte);
  return /[A-Za-z0-9_.~-]/.test(char) ? char : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
}).join('');
const canonical = (params) => Object.keys(params).sort().map((key) => `${encode(key)}=${encode(params[key])}`).join('&');
const stringToSign = (params) => `GET&%2F&${encode(canonical(params))}`;
const signature = (secret, params) => crypto.createHmac('sha1', `${secret}&`).update(stringToSign(params)).digest('base64');

const sha256Hex = (text) => crypto.createHash('sha256').update(text).digest('hex');
const hmacSha256 = (key, text) => crypto.createHmac('sha256', key).update(text).digest();

/** 腾讯云 API 3.0 的 TC3-HMAC-SHA256 签名（DNSPod 为 POST + JSON）。 */
function tc3Authorization({ secretId, secretKey, payload, timestamp, host = TENCENT_ENDPOINT, service = TENCENT_SERVICE }) {
  const date = new Date(Number(timestamp) * 1000).toISOString().slice(0, 10);
  const contentType = 'application/json; charset=utf-8';
  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\n`;
  const signedHeaders = 'content-type;host';
  const canonicalRequest = `POST\n/\n\n${canonicalHeaders}\n${signedHeaders}\n${sha256Hex(payload)}`;
  const scope = `${date}/${service}/tc3_request`;
  const stringToSign = `TC3-HMAC-SHA256\n${timestamp}\n${scope}\n${sha256Hex(canonicalRequest)}`;
  const secretDate = hmacSha256(Buffer.from(`TC3${secretKey}`), date);
  const secretService = hmacSha256(secretDate, service);
  const secretSigning = hmacSha256(secretService, 'tc3_request');
  const signatureHex = crypto.createHmac('sha256', secretSigning).update(stringToSign).digest('hex');
  return `TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signatureHex}`;
}

function clamp(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
}
const text = (value) => (value === undefined || value === null ? '' : String(value).trim());
const pickText = (value, keys) => {
  for (const key of keys) {
    if (value && value[key] !== undefined && value[key] !== null && value[key] !== '')
      return text(value[key]);
  }
  return '';
};
const numberOr = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

function describeAliyunError(code, message) {
  const hint = {
    'InvalidAccessKeyId.NotFound': 'AccessKey ID 不存在，检查是否复制错。',
    'InvalidAccessKeyId.Inactive': 'AccessKey ID 已禁用。',
    'SignatureDoesNotMatch': '签名不对，检查 AccessKey Secret。',
    'Forbidden.RAM': '这个 AccessKey 没有云解析权限。',
    'InvalidDomainName.NoExist': '域名不存在，检查域名拼写和账号。'
  }[code];
  return `[${code}] ${hint || message || '请求失败'}`;
}

function describeTencentError(code, message) {
  const hint = {
    'AuthFailure.SignatureFailure': '签名或 SecretId 不对，检查密钥有没有复制错。',
    'AuthFailure.SecretIdNotFound': 'SecretId 不存在，检查密钥有没有复制错。',
    'AuthFailure.UnauthorizedOperation': '这个密钥没有 DNSPod 权限，给它挂 QcloudDNSPodFullAccess（或解析管理权限）。',
    'UnauthorizedOperation': '这个密钥没有 DNSPod 权限，给它挂 QcloudDNSPodFullAccess（或解析管理权限）。',
    'ResourceNotFound.DomainNotExist': '域名或记录不存在，检查域名拼写和账号。',
    'ResourceNotFound.NoDataOfRecord': '域名或记录不存在，检查域名拼写和账号。',
    'LimitExceeded': '操作太频繁，等几秒再试。',
    'RequestLimitExceeded': '操作太频繁，等几秒再试。'
  }[code];
  return `[${code}] ${hint || `腾讯云返回：${message || '（没有附带说明）'}`}`;
}

/** 发起一次 HTTPS JSON 请求；测试可以注入同名函数替换网络层。 */
function requestJson({ url, method = 'GET', headers = {}, body, timeout = 30000, label = '云解析接口' }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const request = https.request({
      hostname: target.hostname, path: `${target.pathname}${target.search}`, method, headers, timeout
    }, (response) => {
      const chunks = [];
      let size = 0;
      let failed = false;
      response.on('data', (chunk) => {
        if (failed) return;
        size += chunk.length;
        if (size > 2 * 1024 * 1024) {
          failed = true;
          request.destroy();
          reject(new Error(`${label}响应过大`));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (failed) return;
        const raw = Buffer.concat(chunks).toString('utf8');
        try { resolve({ statusCode: response.statusCode || 0, body: JSON.parse(raw) }); }
        catch { reject(new Error(`${label}返回了无法解析的响应（HTTP ${response.statusCode || 0}）`)); }
      });
    });
    request.on('timeout', () => request.destroy(new Error(`${label}连接超时`)));
    request.on('error', reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

function normalizeLegacyProvider(dns = {}) {
  const provider = text(dns.provider).toLowerCase();
  if (provider === 'tencent' || provider === 'aliyun') return provider;
  const hasAli = Boolean(text(dns.aliKey || dns.accessKeyId) && text(dns.aliSecret || dns.secret));
  const hasTencent = Boolean(text(dns.tencentSecretId) && text(dns.tencentSecretKey));
  if (!hasAli && hasTencent) return 'tencent';
  return 'aliyun';
}

function profileFromLegacy(profile = {}) {
  const dns = profile.dns || profile;
  const acme = profile.acme || {};
  return {
    id: text(profile.id) || crypto.randomUUID(),
    name: text(profile.name) || '默认配置',
    provider: normalizeLegacyProvider(dns),
    accessKeyId: text(dns.aliKey || dns.accessKeyId),
    secret: text(dns.aliSecret || dns.secret),
    tencentSecretId: text(dns.tencentSecretId),
    tencentSecretKey: text(dns.tencentSecretKey),
    pageSize: clamp(dns.pageSize, 10, 100, 50),
    defaultTTL: clamp(dns.defaultTTL, 60, 86400, 600),
    acmeEmail: text(acme.email),
    acmeKeylength: text(acme.keylength) || 'ec-256',
    acmeBin: text(acme.bin)
  };
}

function readLegacyProfiles(legacyFile) {
  if (!legacyFile) return null;
  let settings;
  try { settings = JSON.parse(fs.readFileSync(legacyFile, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  let profiles = [];
  if (Array.isArray(settings.opsProfiles)) {
    profiles = settings.opsProfiles.map((profile) => profileFromLegacy(profile));
  } else if (settings.dns) {
    profiles = [profileFromLegacy({ id: settings.selectedOpsProfileID, name: '旧版域名配置',
      dns: settings.dns, acme: settings.acme })];
  }
  const seen = new Set();
  profiles = profiles.filter((profile) => {
    if (seen.has(profile.id)) return false;
    seen.add(profile.id);
    return profile.accessKeyId || profile.tencentSecretId;
  });
  const selectedID = profiles.some((profile) => profile.id === settings.selectedOpsProfileID)
    ? settings.selectedOpsProfileID : (profiles[0]?.id || '');
  return { selectedID, profiles, source: legacyFile };
}

function normalizeStore(value, fallbackSource = null) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  // 兼容旧 Electron 的单账号映射格式（id -> {accessKeyId, secret, ...}）。
  if (!Array.isArray(value.profiles)) {
    const profiles = Object.entries(value).filter(([, entry]) => entry && typeof entry === 'object')
      .map(([id, entry]) => ({
        id, name: entry.name || id, provider: entry.provider || 'aliyun',
        accessKeyId: text(entry.accessKeyId), secret: text(entry.secret),
        tencentSecretId: text(entry.tencentSecretId), tencentSecretKey: text(entry.tencentSecretKey),
        pageSize: clamp(entry.pageSize, 10, 100, 50), defaultTTL: clamp(entry.defaultTTL, 60, 86400, 600),
        acmeEmail: text(entry.acmeEmail), acmeKeylength: text(entry.acmeKeylength) || 'ec-256', acmeBin: text(entry.acmeBin)
      })).filter((profile) => profile.accessKeyId || profile.tencentSecretId);
    if (!profiles.length) return null;
    return { version: 1, selectedID: profiles[0].id, profiles, importedFrom: fallbackSource };
  }
  const profiles = value.profiles.filter((profile) => profile && typeof profile === 'object' && profile.id)
    .map((profile) => profileFromLegacy(profile));
  const selectedID = profiles.some((profile) => profile.id === value.selectedID)
    ? value.selectedID : (profiles[0]?.id || '');
  return {
    version: 1, selectedID, profiles,
    importedFrom: value.importedFrom || value.imported_from || fallbackSource || null
  };
}

function createDNS(file, options = {}) {
  const legacyFile = options.legacyFile || null;
  const request = options.requestJson || requestJson;

  function write(store) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(store, null, 2), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, file);
      if (process.platform !== 'win32') fs.chmodSync(file, 0o600);
    } finally { try { fs.unlinkSync(temp); } catch { /* renamed */ } }
  }

  function importLegacy() {
    const imported = readLegacyProfiles(legacyFile);
    if (!imported || !imported.profiles.length) return null;
    const store = { version: 1, selectedID: imported.selectedID,
      profiles: imported.profiles, importedFrom: imported.source };
    write(store);
    return store;
  }

  function read() {
    if (!fs.existsSync(file)) {
      return importLegacy() || { version: 1, selectedID: '', profiles: [], importedFrom: null };
    }
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const store = normalizeStore(raw);
    if (!store) return { version: 1, selectedID: '', profiles: [], importedFrom: null };
    // 如果用户把 profiles 全部删掉了，不要下次启动又偷偷回到旧版本导入。
    if (!store.profiles.length && !raw.importedFrom && !raw.profiles) return store;
    return store;
  }

  function publicProfile(profile) {
    const provider = profile.provider === 'tencent' ? 'tencent' : 'aliyun';
    const configured = provider === 'tencent'
      ? Boolean(profile.tencentSecretId && profile.tencentSecretKey)
      : Boolean(profile.accessKeyId && profile.secret);
    return {
      id: profile.id, name: profile.name, provider,
      providerLabel: provider === 'tencent' ? '腾讯云 DNSPod' : '阿里云 DNS',
      accessKeyId: profile.accessKeyId || '', hasSecret: Boolean(profile.secret),
      tencentSecretId: profile.tencentSecretId || '', hasTencentSecret: Boolean(profile.tencentSecretKey),
      pageSize: profile.pageSize || 50, defaultTTL: profile.defaultTTL || 600,
      acmeEmail: profile.acmeEmail || '', acmeKeylength: profile.acmeKeylength || 'ec-256',
      configured
    };
  }

  function listProfiles() {
    const store = read();
    return {
      version: 1, selectedID: store.selectedID || '',
      profiles: store.profiles.map(publicProfile),
      importedFrom: store.importedFrom || null
    };
  }

  function findProfile(store, id) {
    if (store.selectedID && !id) id = store.selectedID;
    return store.profiles.find((profile) => profile.id === id) || null;
  }

  function activeID() {
    const store = read();
    return findProfile(store)?.id || '';
  }

  function publicSettings(id) {
    const store = read();
    const profile = findProfile(store, id);
    if (!profile) {
      return { id: '', name: '', provider: 'aliyun', providerLabel: '阿里云 DNS',
        accessKeyId: '', hasSecret: false, tencentSecretId: '', hasTencentSecret: false,
        pageSize: 50, defaultTTL: 600, acmeEmail: '', acmeKeylength: 'ec-256',
        configured: false, hasCredentials: false };
    }
    const pub = publicProfile(profile);
    return { ...pub, hasCredentials: pub.configured };
  }

  function saveProfile(input = {}, options = {}) {
    const store = read();
    const before = input.id ? store.profiles.find((profile) => profile.id === input.id) : null;
    const id = before?.id || text(input.id) || crypto.randomUUID();
    const provider = (input.provider === 'tencent' || input.provider === 'aliyun')
      ? input.provider : (before?.provider === 'tencent' ? 'tencent' : 'aliyun');
    const pick = (key, beforeValue) => input[key] !== undefined ? text(input[key]) : text(beforeValue);
    // 编辑时密钥留空表示保持原值。
    const keepSecret = (key, beforeValue) => {
      const value = text(input[key]);
      return value || text(beforeValue);
    };
    const name = pick('name', before?.name) || '默认配置';
    const accessKeyId = pick('accessKeyId', before?.accessKeyId);
    const secret = keepSecret('secret', before?.secret);
    const tencentSecretId = pick('tencentSecretId', before?.tencentSecretId);
    const tencentSecretKey = keepSecret('tencentSecretKey', before?.tencentSecretKey);
    if (provider === 'aliyun' && (!accessKeyId || !secret))
      throw new Error('阿里云 DNS 需要填写 AccessKey ID 和 AccessKey Secret');
    if (provider === 'tencent' && (!tencentSecretId || !tencentSecretKey))
      throw new Error('腾讯云 DNSPod 需要填写 SecretId 和 SecretKey');
    const entry = {
      id, name, provider, accessKeyId, secret, tencentSecretId, tencentSecretKey,
      pageSize: clamp(input.pageSize ?? before?.pageSize, 10, 100, 50),
      defaultTTL: clamp(input.defaultTTL ?? before?.defaultTTL, 60, 86400, 600),
      acmeEmail: pick('acmeEmail', before?.acmeEmail),
      acmeKeylength: pick('acmeKeylength', before?.acmeKeylength) || 'ec-256',
      acmeBin: pick('acmeBin', before?.acmeBin)
    };
    if (before) store.profiles = store.profiles.map((profile) => profile.id === id ? entry : profile);
    else store.profiles.push(entry);
    if (!store.selectedID || !before || options.select) store.selectedID = id;
    write(store);
    return listProfiles();
  }

  function selectProfile(id) {
    const store = read();
    if (!store.profiles.some((profile) => profile.id === id)) throw new Error('域名解析配置不存在');
    store.selectedID = id;
    write(store);
    return listProfiles();
  }

  function removeProfile(id) {
    const store = read();
    store.profiles = store.profiles.filter((profile) => profile.id !== id);
    if (!store.profiles.some((profile) => profile.id === store.selectedID))
      store.selectedID = store.profiles[0]?.id || '';
    write(store);
    return listProfiles();
  }

  // 兼容原来的单账号调用：id 省略时使用当前选中的配置。
  function save(id, input) {
    const store = read();
    const profile = findProfile(store, id);
    const merged = { ...input, id: profile?.id, name: input.name || profile?.name,
      provider: input.provider || profile?.provider };
    return saveProfile(merged, { select: true }).profiles.find((item) => item.id === profile?.id);
  }

  function requireProfile(id) {
    const store = read();
    const profile = findProfile(store, id);
    if (!profile) throw new Error('请先添加域名解析配置');
    const provider = profile.provider === 'tencent' ? 'tencent' : 'aliyun';
    if (provider === 'tencent') {
      if (!profile.tencentSecretId || !profile.tencentSecretKey) throw new Error('请先填写腾讯云 SecretId 和 SecretKey');
    } else if (!profile.accessKeyId || !profile.secret) {
      throw new Error('请先填写阿里云 AccessKey ID 和 AccessKey Secret');
    }
    return { profile, provider };
  }

  async function callAliyun(profile, action, params) {
    const all = {
      Action: action, Format: 'JSON', Version: '2015-01-09', AccessKeyId: profile.accessKeyId,
      SignatureMethod: 'HMAC-SHA1', SignatureVersion: '1.0', SignatureNonce: crypto.randomUUID(),
      Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
    };
    for (const key of ACTION_PARAMS[action]) {
      if (params[key] !== undefined && params[key] !== null && params[key] !== '') all[key] = String(params[key]);
    }
    all.Signature = signature(profile.secret, all);
    const { statusCode, body } = await request({
      url: `https://${ALIYUN_ENDPOINT}/?${canonical(all)}`, method: 'GET', timeout: 30000, label: '阿里云解析接口'
    });
    if (body?.Code) throw new Error(describeAliyunError(body.Code, body.Message));
    if (statusCode !== 200) throw new Error(`阿里云返回 HTTP ${statusCode}`);
    return body;
  }

  async function callTencent(profile, action, params) {
    const secretId = text(profile.tencentSecretId), secretKey = text(profile.tencentSecretKey);
    const pageSize = clamp(params.PageSize ?? profile.pageSize, 10, 100, 50);
    const call = async (name, payload) => {
      const body = JSON.stringify(payload);
      const timestamp = Math.floor(Date.now() / 1000);
      const authorization = tc3Authorization({ secretId, secretKey, payload: body, timestamp });
      const result = await request({
        url: `https://${TENCENT_ENDPOINT}`, method: 'POST', body, timeout: 30000, label: '腾讯云解析接口',
        headers: {
          Authorization: authorization, 'Content-Type': 'application/json; charset=utf-8',
          Host: TENCENT_ENDPOINT, 'X-TC-Action': name, 'X-TC-Version': TENCENT_VERSION,
          'X-TC-Timestamp': String(timestamp), 'Content-Length': Buffer.byteLength(body)
        }
      });
      const response = result.body?.Response;
      if (!response) throw new Error(`腾讯云返回了无法识别的响应（HTTP ${result.statusCode}）`);
      if (response.Error) throw new Error(describeTencentError(response.Error.Code || '', response.Error.Message || ''));
      if (result.statusCode !== 200) throw new Error(`腾讯云返回 HTTP ${result.statusCode}`);
      return response;
    };
    if (action === 'DescribeDomains') {
      const response = await call('DescribeDomainList', { Limit: pageSize, Offset: 0 });
      return {
        RequestId: response.RequestId,
        Domains: { Domain: (response.DomainList || []).map((item) => ({
          DomainName: pickText(item, ['Name', 'DomainName']),
          RecordCount: numberOr(item.RecordCount, 0),
          VersionName: pickText(item, ['GradeTitle', 'Grade']),
          DomainId: item.DomainId !== undefined ? String(item.DomainId) : ''
        })).filter((item) => item.DomainName) }
      };
    }
    if (action === 'DescribeDomainRecords') {
      const domain = text(params.DomainName);
      if (!domain) throw new Error('缺少域名');
      const response = await call('DescribeRecordList', { Domain: domain, Limit: pageSize, Offset: 0 });
      return {
        RequestId: response.RequestId,
        DomainRecords: { Record: (response.RecordList || []).map((item) => ({
          RecordId: pickText(item, ['RecordId', 'RecordID']),
          RR: pickText(item, ['Name', 'SubDomain']),
          Type: pickText(item, ['Type', 'RecordType']),
          Value: pickText(item, ['Value']),
          TTL: numberOr(item.TTL, 600),
          Priority: pickText(item, ['MX', 'Priority']),
          Status: pickText(item, ['Status', 'Enabled']) || 'ENABLE',
          DomainName: pickText(item, ['Domain', 'DomainName']) || domain,
          Line: pickText(item, ['Line', 'RecordLine'])
        })).filter((item) => item.RecordId) }
      };
    }
    const domain = text(params.DomainName);
    const rr = text(params.RR), type = text(params.Type), value = text(params.Value);
    const ttl = clamp(params.TTL, 60, 86400, 600);
    const priority = text(params.Priority);
    if (action === 'AddDomainRecord') {
      if (!domain) throw new Error('缺少域名');
      const payload = { Domain: domain, SubDomain: rr, RecordType: type, RecordLine: '默认',
        Value: value, TTL: ttl };
      if (['MX', 'SRV'].includes(type.toUpperCase()) && priority)
        payload.MX = /^\d+$/.test(priority) ? Number(priority) : priority;
      const response = await call('CreateRecord', payload);
      return { RequestId: response.RequestId, RecordId: pickText(response, ['RecordId', 'RecordID']) };
    }
    if (action === 'UpdateDomainRecord') {
      const recordId = text(params.RecordId);
      if (!domain || !recordId) throw new Error('腾讯云修改记录需要域名和 RecordId');
      const payload = { Domain: domain, RecordId: /^\d+$/.test(recordId) ? Number(recordId) : recordId,
        SubDomain: rr, RecordType: type, RecordLine: '默认', Value: value, TTL: ttl };
      if (['MX', 'SRV'].includes(type.toUpperCase()) && priority)
        payload.MX = /^\d+$/.test(priority) ? Number(priority) : priority;
      const response = await call('UpdateRecord', payload);
      return { RequestId: response.RequestId };
    }
    if (action === 'DeleteDomainRecord') {
      const recordId = text(params.RecordId);
      if (!domain || !recordId) throw new Error('缺少域名，无法删除腾讯云解析记录');
      const response = await call('DeleteRecord', {
        Domain: domain, RecordId: /^\d+$/.test(recordId) ? Number(recordId) : recordId
      });
      return { RequestId: response.RequestId };
    }
    throw new Error('不支持的域名解析操作');
  }

  async function call(id, action, params = {}) {
    if (!RECORD_ACTIONS.includes(action)) throw new Error('不支持的域名解析操作');
    const { profile, provider } = requireProfile(id);
    for (const key of Object.keys(params)) {
      if (!ACTION_PARAMS[action].includes(key) && key !== 'DomainName' && key !== 'RecordId')
        throw new Error('域名解析参数无效');
    }
    return provider === 'tencent' ? callTencent(profile, action, params) : callAliyun(profile, action, params);
  }

  return {
    listProfiles, saveProfile, selectProfile, removeProfile, activeID,
    publicProfile, publicSettings, save, call
  };
}

module.exports = {
  createDNS, encode, canonical, stringToSign, signature, tc3Authorization,
  readLegacyProfiles, normalizeStore
};
