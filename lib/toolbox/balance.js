const crypto = require('node:crypto');

// ---------------------------------------------------------------------------
// 内置厂商表（字段按 Swift 版 BalanceProviders.swift 核对）
// ---------------------------------------------------------------------------

const BUILTIN_PROVIDERS = [
  {
    id: 'deepseek', name: 'DeepSeek', subtitle: '深度求索',
    baseUrl: 'https://api.deepseek.com', capability: 'balance', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['sk-'], keyPlaceholder: 'sk-…',
    keyPageUrl: 'https://platform.deepseek.com/api_keys', consoleUrl: 'https://platform.deepseek.com/usage',
    balance: { path: '/user/balance', method: 'GET' }, probe: { path: '/models', method: 'GET' },
    parser: 'deepseek', currency: 'CNY',
    note: '官方接口 GET /user/balance。返回总余额（含赠金+充值）、赠金、充值三档，字段已按官方文档核对。is_available 是 false 就说明余额已经不够调用了。'
  },
  {
    id: 'moonshot', name: '月之暗面 Kimi', subtitle: 'Moonshot AI',
    baseUrl: 'https://api.moonshot.cn', capability: 'balance', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['sk-'], keyPlaceholder: 'sk-…',
    keyPageUrl: 'https://platform.moonshot.cn/console/api-keys', consoleUrl: 'https://platform.moonshot.cn/console/account',
    balance: { path: '/v1/users/me/balance', method: 'GET' }, probe: { path: '/v1/models', method: 'GET' },
    parser: 'moonshot', currency: 'CNY',
    note: '官方接口 GET /v1/users/me/balance，字段按官方文档示例核对。返回可用余额、代金券、现金三档，都是人民币。'
  },
  {
    id: 'siliconflow', name: '硅基流动', subtitle: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn', capability: 'balance', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['sk-'], keyPlaceholder: 'sk-…',
    keyPageUrl: 'https://cloud.siliconflow.cn/account/ak', consoleUrl: 'https://cloud.siliconflow.cn/account/charge',
    balance: { path: '/v1/user/info', method: 'GET' }, probe: { path: '/v1/models', method: 'GET' },
    parser: 'siliconflow', currency: 'CNY',
    note: '走账户信息接口 GET /v1/user/info，余额在里面。实测确认过：不存在的路径返回 404，这条返回 401，说明接口真实存在。'
  },
  {
    id: 'openrouter', name: 'OpenRouter', subtitle: '聚合网关',
    baseUrl: 'https://openrouter.ai', capability: 'balance', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['sk-or-'], keyPlaceholder: 'sk-or-v1-…',
    keyPageUrl: 'https://openrouter.ai/settings/keys', consoleUrl: 'https://openrouter.ai/credits',
    balance: { path: '/api/v1/credits', method: 'GET' }, probe: { path: '/api/v1/models', method: 'GET' },
    parser: 'openrouter', currency: 'USD',
    note: 'GET /api/v1/credits 返回「总充值」和「已用」，剩余是两者相减——它不直接给剩余值，这里替你算了。接口实测确认存在。'
  },
  {
    id: 'zhipu', name: '智谱 GLM', subtitle: 'BigModel',
    baseUrl: 'https://open.bigmodel.cn', capability: 'balance', confidence: 'unverified',
    auth: 'bearer', keyPrefixes: [], keyPlaceholder: 'id.secret 形式',
    keyPageUrl: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys', consoleUrl: 'https://bigmodel.cn/usercenter/proj-mgmt/finance',
    balance: { path: '/api/paas/v4/users/me/balance', method: 'GET' }, probe: { path: '/api/paas/v4/models', method: 'GET' },
    parser: 'generic', currency: 'CNY',
    note: '接口路径按同类厂商的形态推测，没能证实：智谱的网关在路由之前就统一返回鉴权错，真路径和瞎编的路径响应一模一样。如果返回 404，就说明它确实没提供这个接口，去控制台看余额。'
  },
  {
    id: 'volcengine', name: '火山方舟', subtitle: '字节跳动',
    baseUrl: 'https://ark.cn-beijing.volces.com', capability: 'balance', confidence: 'unverified',
    auth: 'bearer', keyPrefixes: [], keyPlaceholder: '火山方舟的 API Key',
    keyPageUrl: 'https://console.volcengine.com/ark', consoleUrl: 'https://console.volcengine.com/ark',
    balance: { path: '/api/v3/users/me/balance', method: 'GET' }, probe: { path: '/api/v3/models', method: 'GET' },
    parser: 'generic', currency: 'CNY',
    note: '同智谱，端点未经证实（网关统一拦截，真假路径都返回 401）。另外方舟的账单要云账号 AK/SK 才能查，API Key 不一定有这个权限。返回 404 就是没有。'
  },
  {
    id: 'openai', name: 'OpenAI', subtitle: '',
    baseUrl: 'https://api.openai.com', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['sk-proj-', 'sk-'], keyPlaceholder: 'sk-proj-…',
    keyPageUrl: 'https://platform.openai.com/api-keys', consoleUrl: 'https://platform.openai.com/usage',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'USD',
    note: 'OpenAI 早就下线了 credit_grants 余额接口，现在只能拿 Admin key 拉花费报表（是花掉多少，不是还剩多少），普通 key 查不到余额。所以这里只确认 key 还有效，余额去控制台看。'
  },
  {
    id: 'anthropic', name: 'Anthropic', subtitle: 'Claude',
    baseUrl: 'https://api.anthropic.com', capability: 'probe', confidence: 'verified',
    auth: 'x-api-key', keyPrefixes: ['sk-ant-'], keyPlaceholder: 'sk-ant-…',
    keyPageUrl: 'https://console.anthropic.com/settings/keys', consoleUrl: 'https://console.anthropic.com/settings/billing',
    balance: null, probe: { path: '/v1/models', method: 'GET', headers: { 'anthropic-version': '2023-06-01' } }, parser: 'probe', currency: 'USD',
    note: '没有余额接口。花费要用 Admin key 调 /v1/organizations/cost_report。探活接口实测存在（403 是地区限制，不是路径不存在）。'
  },
  {
    id: 'gemini', name: 'Google Gemini', subtitle: '',
    baseUrl: 'https://generativelanguage.googleapis.com', capability: 'probe', confidence: 'verified',
    auth: 'query', keyPrefixes: ['AIza'], keyPlaceholder: 'AIza…',
    keyPageUrl: 'https://aistudio.google.com/apikey', consoleUrl: 'https://aistudio.google.com/apikey',
    balance: null, probe: { path: '/v1beta/models', method: 'GET' }, parser: 'probe', currency: 'USD',
    note: 'Gemini 的 key 是拼在 URL 参数里的（?key=…），这里已经处理。没有余额接口——免费额度用完就是限额，付费结算在 Google Cloud 账单里。'
  },
  {
    id: 'xai', name: 'xAI', subtitle: '',
    baseUrl: 'https://api.x.ai', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['xai-'], keyPlaceholder: 'xai-…',
    keyPageUrl: 'https://console.x.ai', consoleUrl: 'https://console.x.ai',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'USD',
    note: '没有公开的余额接口，只能探活。这家在国内直连不通，需要走代理。'
  },
  {
    id: 'mistral', name: 'Mistral', subtitle: '',
    baseUrl: 'https://api.mistral.ai', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: [], keyPlaceholder: 'API Key',
    keyPageUrl: 'https://console.mistral.ai/api-keys', consoleUrl: 'https://console.mistral.ai/billing',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'EUR',
    note: '没有余额接口，只能探活。国内直连不通，需要走代理。'
  },
  {
    id: 'groq', name: 'Groq', subtitle: '',
    baseUrl: 'https://api.groq.com/openai', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['gsk_'], keyPlaceholder: 'gsk_…',
    keyPageUrl: 'https://console.groq.com/keys', consoleUrl: 'https://console.groq.com/settings/billing',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'USD',
    note: '没有余额接口，只能探活。'
  },
  {
    id: 'together', name: 'Together', subtitle: '',
    baseUrl: 'https://api.together.xyz', capability: 'probe', confidence: 'unverified',
    auth: 'bearer', keyPrefixes: [], keyPlaceholder: 'API Key',
    keyPageUrl: 'https://api.together.xyz/settings/api-keys', consoleUrl: 'https://api.together.xyz/settings/billing',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'USD',
    note: '没有用 API Key 查余额的接口，只能探活。余额在控制台看。'
  },
  {
    id: 'deepinfra', name: 'DeepInfra', subtitle: '',
    baseUrl: 'https://api.deepinfra.com', capability: 'probe', confidence: 'unverified',
    auth: 'bearer', keyPrefixes: [], keyPlaceholder: 'API Key',
    keyPageUrl: 'https://deepinfra.com/dash/api_keys', consoleUrl: 'https://deepinfra.com/dash',
    balance: null, probe: { path: '/v1/openai/models', method: 'GET' }, parser: 'probe', currency: 'USD',
    note: '没有用 API Key 查余额的接口，只能探活。'
  },
  {
    id: 'dashscope', name: '阿里云百炼', subtitle: 'Bailian',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['sk-'], keyPlaceholder: 'sk-…',
    keyPageUrl: 'https://bailian.console.aliyun.com', consoleUrl: 'https://usercenter2.aliyun.com/finance/fund-management/overview',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'CNY',
    note: '百炼的 key 查不到余额，只能探活。真实余额是整个阿里云账户的钱，要用云账号 AK/SK 调 BSS OpenAPI 才知道——这里给的是阿里云费用中心的入口。'
  },
  {
    id: 'baidu', name: '百度千帆', subtitle: 'Qianfan',
    baseUrl: 'https://qianfan.baidubce.com', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['bce-v3/'], keyPlaceholder: 'bce-v3/ALTAK-…',
    keyPageUrl: 'https://console.bce.baidu.com/iam/', consoleUrl: 'https://console.bce.baidu.com/finance/',
    balance: null, probe: { path: '/v2/models', method: 'GET' }, parser: 'probe', currency: 'CNY',
    note: '没有用 key 查余额的接口（余额是百度云账户层面的，要 AK/SK 签名）。只能确认 key 有效。'
  },
  {
    id: 'tencent', name: '腾讯混元', subtitle: 'Hunyuan',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['sk-'], keyPlaceholder: '混元 API Key',
    keyPageUrl: 'https://console.cloud.tencent.com/cam/capi', consoleUrl: 'https://console.cloud.tencent.com/expense/overview',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'CNY',
    note: '余额要走腾讯云 API 的 TC3 签名，key 换不来。只能探活。'
  },
  {
    id: 'minimax', name: 'MiniMax', subtitle: '',
    baseUrl: 'https://api.minimaxi.com', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: [], keyPlaceholder: 'MiniMax API Key',
    keyPageUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key', consoleUrl: 'https://platform.minimaxi.com/user-center/payment/balance',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'CNY',
    note: '没有余额接口（试过几个常见路径都是 404），只能探活。'
  },
  {
    id: 'stepfun', name: '阶跃星辰', subtitle: 'StepFun',
    baseUrl: 'https://api.stepfun.com', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['sk-'], keyPlaceholder: 'sk-…',
    keyPageUrl: 'https://platform.stepfun.com', consoleUrl: 'https://platform.stepfun.com',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'CNY',
    note: '没有余额接口，只能探活。'
  },
  {
    id: 'baichuan', name: '百川智能', subtitle: 'Baichuan',
    baseUrl: 'https://api.baichuan-ai.com', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['sk-'], keyPlaceholder: 'sk-…',
    keyPageUrl: 'https://platform.baichuan-ai.com/console/apikey', consoleUrl: 'https://platform.baichuan-ai.com/console/finance',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'CNY',
    note: '没有余额接口，只能探活。'
  },
  {
    id: 'xfyun', name: '讯飞星火', subtitle: 'iFlytek Spark',
    baseUrl: 'https://spark-api-open.xf-yun.com', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: [], keyPlaceholder: 'APIPassword',
    keyPageUrl: 'https://console.xfyun.cn/app/myapp', consoleUrl: 'https://console.xfyun.cn/finance/statistics',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'CNY',
    note: '没有余额接口，只能探活。'
  },
  {
    id: 'ppio', name: 'PPIO 派欧云', subtitle: '聚合推理',
    baseUrl: 'https://api.ppinfra.com/v3/openai', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: [], keyPlaceholder: 'PPIO API Key',
    keyPageUrl: 'https://ppinfra.com/settings/key-management', consoleUrl: 'https://ppinfra.com',
    balance: null, probe: { path: '/models', method: 'GET' }, probeVerifiesKey: false, parser: 'probe', currency: 'CNY',
    note: '余额去控制台看。它的推理接口是 OpenAI 兼容的，填上 Key 之后也能拿去当普通 OpenAI 端点用。'
  },
  {
    id: 'infini', name: '无问芯穹', subtitle: 'Infini-AI',
    baseUrl: 'https://cloud.infini-ai.com/maas', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: ['sk-'], keyPlaceholder: 'sk-…',
    keyPageUrl: 'https://cloud.infini-ai.com/genstudio/keys', consoleUrl: 'https://cloud.infini-ai.com/genstudio/keys',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'CNY',
    note: '没有余额接口，只能探活。'
  },
  {
    id: 'sensenova', name: '商汤日日新', subtitle: 'SenseNova',
    baseUrl: 'https://api.sensenova.cn', capability: 'probe', confidence: 'verified',
    auth: 'bearer', keyPrefixes: [], keyPlaceholder: '商汤 API Key',
    keyPageUrl: 'https://console.sensecore.cn', consoleUrl: 'https://console.sensecore.cn',
    balance: null, probe: { path: '/v1/llm/models', method: 'GET' }, parser: 'probe', currency: 'CNY',
    note: '没有余额接口，只能探活。'
  },
  {
    id: 'opengraph', name: '自定义兼容接口', subtitle: 'OpenAI 兼容',
    baseUrl: '', capability: 'probe', confidence: 'unverified',
    auth: 'bearer', keyPrefixes: [], keyPlaceholder: 'API Key',
    keyPageUrl: '', consoleUrl: '',
    balance: null, probe: { path: '/v1/models', method: 'GET' }, parser: 'probe', currency: 'CNY',
    customBase: true,
    note: '任意 OpenAI 兼容端点，填上接口地址和 Key 之后探测 /v1/models 是否可用。'
  }
];

const BUILTIN_IDS = new Set(BUILTIN_PROVIDERS.map((item) => item.id));

// ---------------------------------------------------------------------------
// 解析引擎（纯函数，可单测）
// ---------------------------------------------------------------------------

const MONEY_KEYS = new Set([
  'balance', 'balances', 'availablebalance', 'totalbalance', 'remainingbalance',
  'rechargebalance', 'chargebalance', 'cashbalance', 'voucherbalance', 'grantedbalance',
  'toppedupbalance', 'credit', 'credits', 'totalcredits', 'remainingcredits',
  'remaining', 'available', 'availableamount', 'totalamount', 'amount',
  'money', 'fund', 'wallet', 'left', 'surplus', 'quota', 'remainingquota',
  'accountbalance', 'userbalance', 'softlimit'
]);
const USAGE_KEYS = new Set([
  'usage', 'used', 'totalusage', 'usedquota', 'cost', 'totalcost',
  'spend', 'spent', 'consumption', 'consumed', 'expense',
  'deduction', 'totalconsumption', 'requestcount', 'requestcounttotal'
]);
const LIMIT_KEYS = new Set(['limit', 'totallimit', 'hardlimit', 'maxquota', 'totalquota']);
const MONEY_NOUNS = ['balance', 'credit', 'quota', 'amount', 'wallet', 'fund', 'money'];
const CURRENCY_SUFFIXES = ['usd', 'cny', 'rmb', 'eur', 'hkd', 'jpy'];
const MONEY_WORDS = ['balance', 'credit', 'quota', 'amount', 'limit', 'money', 'fund', 'wallet', 'remain', 'available', 'usage', 'used', 'cost', 'spend'];
const KNOWN_CURRENCIES = ['CNY', 'USD', 'EUR', 'HKD', 'JPY'];
const EXHAUSTED_SIGNALS = [
  'insufficient balance', 'insufficient_quota', 'insufficient quota',
  'insufficient user quota', 'exceeded your current quota', 'credit balance is too low',
  'no credit', 'out of credits', 'billing hard limit',
  '余额不足', '欠费', '余额已用完', '账户余额不足', '配额不足', '已超额度'
];
const AMOUNT_KIND_ORDER = { available: 0, remaining: 1, total: 2, granted: 3, recharge: 4, other: 5, used: 6, limit: 7 };

function normalizeName(name) { return String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); }

function doubleValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/,/g, '').replace(/[¥$€]/g, '').trim();
  if (!cleaned) return undefined;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cleaned)) return undefined;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : undefined;
}

function stringValue(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
    return String(value);
  }
  if (value === null || value === undefined) return '';
  return String(value);
}

function isMoneyKey(name) {
  const normalized = normalizeName(name);
  if (MONEY_KEYS.has(normalized)) return true;
  if (USAGE_KEYS.has(normalized)) return true;
  if (LIMIT_KEYS.has(normalized)) return true;
  if (normalized.endsWith('balance') || normalized.endsWith('credit')) return true;
  if (MONEY_NOUNS.some((noun) => normalized.includes(noun))) return true;
  if (CURRENCY_SUFFIXES.some((suffix) => normalized.endsWith(suffix)) && MONEY_WORDS.some((word) => normalized.includes(word))) return true;
  return false;
}

function flatten(node, maxDepth = 5) {
  const out = [];
  const walk = (value, fieldPath, depth) => {
    if (depth > maxDepth) return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${fieldPath}[${index}]`, depth + 1));
      return;
    }
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value).sort()) {
        walk(value[key], fieldPath ? `${fieldPath}.${key}` : key, depth + 1);
      }
      return;
    }
    const parts = fieldPath.split('.');
    const name = parts[parts.length - 1] || fieldPath;
    out.push({
      path: fieldPath, name, value: stringValue(value),
      isMoney: isMoneyKey(name) && doubleValue(value) !== undefined
    });
  };
  walk(node, '', 0);
  return out;
}

function amount(kind, label, value, currency, isPrimary = false) {
  return { kind, label, value, currency, isPrimary, id: `${kind}:${label}:${currency}` };
}

function deepseekAmounts(object) {
  if (!object || typeof object !== 'object') return [];
  const infos = Array.isArray(object.balance_infos) ? object.balance_infos : [];
  const out = [];
  infos.forEach((info, index) => {
    if (!info || typeof info !== 'object') return;
    const currency = typeof info.currency === 'string' ? info.currency : 'CNY';
    const primary = index === 0;
    const add = (rawKey, kind, label, isPrimary) => {
      const value = doubleValue(info[rawKey]);
      if (value !== undefined) out.push(amount(kind, label, value, currency, isPrimary));
    };
    add('total_balance', 'available', '总余额（含赠金+充值）', primary);
    add('granted_balance', 'granted', '赠金余额', false);
    add('topped_up_balance', 'recharge', '充值余额', false);
  });
  return out;
}

function moonshotAmounts(object) {
  const data = object && typeof object === 'object' ? object.data : null;
  if (!data || typeof data !== 'object') return [];
  const out = [];
  const add = (rawKey, kind, label, isPrimary) => {
    const value = doubleValue(data[rawKey]);
    if (value !== undefined) out.push(amount(kind, label, value, 'CNY', isPrimary));
  };
  add('available_balance', 'available', '可用余额', true);
  add('voucher_balance', 'granted', '代金券余额', false);
  add('cash_balance', 'recharge', '现金余额', false);
  return out;
}

function siliconflowAmounts(object) {
  const data = object && typeof object === 'object' ? object.data : null;
  if (!data || typeof data !== 'object') return [];
  const out = [];
  const available = doubleValue(data.balance);
  const total = doubleValue(data.totalBalance);
  const charge = doubleValue(data.chargeBalance);
  if (available !== undefined) out.push(amount('available', '可用余额', available, 'CNY', true));
  if (total !== undefined && total !== available) out.push(amount('total', '总余额', total, 'CNY', false));
  if (charge !== undefined && charge !== available && charge !== total) out.push(amount('recharge', '充值余额', charge, 'CNY', false));
  return out;
}

function openrouterAmounts(object) {
  const data = object && typeof object === 'object' ? object.data : null;
  if (!data || typeof data !== 'object') return [];
  const credits = doubleValue(data.total_credits);
  const usage = doubleValue(data.total_usage);
  if (credits === undefined && usage === undefined) return [];
  const out = [];
  if (credits !== undefined) out.push(amount('total', '总充值', credits, 'USD', false));
  if (usage !== undefined) out.push(amount('used', '已用', usage, 'USD', false));
  if (credits !== undefined && usage !== undefined) out.unshift(amount('remaining', '剩余（总充值 − 已用）', credits - usage, 'USD', true));
  else if (credits !== undefined) out.unshift(amount('remaining', '剩余', credits, 'USD', true));
  return out;
}

function oneApiAmounts(object) {
  if (!object || typeof object !== 'object') return [];
  const data = object.data && typeof object.data === 'object' ? object.data : object;
  const perUnit = 500000;
  const out = [];
  const quota = doubleValue(data.quota);
  if (quota !== undefined) out.push(amount('available', '剩余额度', quota / perUnit, 'USD', true));
  const used = doubleValue(data.used_quota);
  if (used !== undefined) out.push(amount('used', '已用', used / perUnit, 'USD', false));
  return out;
}

function kindFor(normalized) {
  if (['used', 'usage', 'cost', 'spend', 'consum', 'expense', 'deduct'].some((word) => normalized.includes(word))) return 'used';
  if (normalized.includes('limit') || normalized === 'quota' || normalized.includes('maxquota')) return 'limit';
  if (['grant', 'voucher', 'bonus', 'gift'].some((word) => normalized.includes(word))) return 'granted';
  if (['recharge', 'charge', 'cash', 'topup', 'toppedup'].some((word) => normalized.includes(word))) return 'recharge';
  if (['remain', 'left', 'surplus'].some((word) => normalized.includes(word))) return 'remaining';
  if (normalized.includes('total')) return 'total';
  return 'available';
}

function currencyFor(field, fields) {
  const dot = field.path.lastIndexOf('.');
  if (dot < 0) {
    const top = fields.find((item) => !item.path.includes('.') && ['currency', 'unit'].includes(normalizeName(item.name)));
    if (top) {
      const value = String(top.value).toUpperCase();
      if (KNOWN_CURRENCIES.includes(value)) return value;
    }
    return null;
  }
  const parent = field.path.slice(0, dot);
  const sibling = fields.find((item) => item.path === `${parent}.currency`);
  if (sibling) {
    const value = String(sibling.value).toUpperCase();
    if (KNOWN_CURRENCIES.includes(value)) return value;
  }
  return null;
}

function genericAmounts(fields, defaultCurrency) {
  const out = [];
  const seen = new Set();
  for (const field of fields) {
    if (!field.isMoney) continue;
    const value = doubleValue(field.value);
    if (value === undefined) continue;
    const normalized = normalizeName(field.name);
    if (USAGE_KEYS.has(normalized)) continue;
    const key = `${field.path}=${field.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(amount(kindFor(normalized), field.path, value, currencyFor(field, fields) || defaultCurrency, false));
  }
  out.sort((a, b) => {
    const diff = (AMOUNT_KIND_ORDER[a.kind] ?? 5) - (AMOUNT_KIND_ORDER[b.kind] ?? 5);
    return diff !== 0 ? diff : a.label.localeCompare(b.label);
  });
  const primaryIndex = out.findIndex((item) => item.kind !== 'used');
  if (primaryIndex >= 0) out[primaryIndex].isPrimary = true;
  else if (out.length) out[0].isPrimary = true;
  return out;
}

function parseAmounts(parser, object, fields, defaultCurrency) {
  switch (parser) {
    case 'deepseek': return deepseekAmounts(object);
    case 'moonshot': return moonshotAmounts(object);
    case 'siliconflow': return siliconflowAmounts(object);
    case 'openrouter': return openrouterAmounts(object);
    case 'oneapi': return oneApiAmounts(object);
    case 'generic': return genericAmounts(fields, defaultCurrency);
    default: return genericAmounts(fields, defaultCurrency);
  }
}

function looksExhausted(body) {
  const lowered = String(body || '').toLowerCase();
  return EXHAUSTED_SIGNALS.some((signal) => lowered.includes(signal.toLowerCase()));
}

function snippet(body, limit = 200) {
  const squashed = String(body || '').split(/\s+/).filter(Boolean).join(' ');
  if (!squashed) return '（空响应）';
  if (squashed.length <= limit) return squashed;
  return `${squashed.slice(0, limit)}…`;
}

function boolValue(object, key) {
  if (!object || typeof object !== 'object') return undefined;
  const value = object[key];
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true') return true;
    if (value.toLowerCase() === 'false') return false;
  }
  return undefined;
}

function symbol(currency) {
  switch (String(currency || '').toUpperCase()) {
    case 'CNY': case 'RMB': case '¥': case '元': return '¥';
    case 'USD': case '$': return '$';
    case 'EUR': case '€': return '€';
    case 'HKD': return 'HK$';
    case 'JPY': case 'JP¥': return '¥';
    case '': return '';
    default: return `${String(currency).toUpperCase()} `;
  }
}

function formatNumber(value, decimals = 2) {
  const text = Number(value).toFixed(decimals);
  const negative = text.startsWith('-');
  const body = negative ? text.slice(1) : text;
  const [integerPart, fractionPart = ''] = body.split('.');
  let grouped = '';
  for (let i = 0; i < integerPart.length; i += 1) {
    if (i > 0 && (integerPart.length - i) % 3 === 0) grouped += ',';
    grouped += integerPart[i];
  }
  const result = fractionPart ? `${grouped}.${fractionPart}` : grouped;
  return negative ? `-${result}` : result;
}

function formatMoney(value, currency) {
  const decimals = (value !== 0 && Math.abs(value) < 0.01) ? 4 : 2;
  return `${symbol(currency)}${formatNumber(value, decimals)}`;
}

function interpret(provider, body, httpStatus, usedProbe) {
  const base = {
    providerID: provider.id,
    status: 'parseFailed',
    httpStatus,
    latencyMS: 0,
    headline: '',
    detail: '',
    amounts: [],
    fields: [],
    rawBody: String(body ?? ''),
    usedProbe: !!usedProbe,
    available: false,
    isAvailable: undefined,
    needsAttention: true
  };
  const finish = (patch) => ({ ...base, ...patch });

  if (httpStatus === 401 || httpStatus === 403) {
    return finish({
      status: 'unauthorized',
      headline: 'Key 无效或没有权限',
      detail: `对方返回 ${httpStatus}。检查一下 key 有没有复制全（前后别带空格）、是不是这个平台的、有没有被停用。要是确认 key 没问题，可能是这个 key 没开通查询权限。`
    });
  }
  if (httpStatus === 404) {
    return finish({
      status: 'notFound',
      headline: '这家没有这个接口',
      detail: `对方返回 404。${provider.capability === 'balance' ? '说明它确实没提供用 key 查余额的接口（不是你的问题），余额只能去控制台看。' : '探活地址可能变了。'}`
    });
  }
  if (httpStatus === 429) {
    return finish({ status: 'rateLimited', headline: '请求太频繁', detail: '对方返回 429。等一会儿再试，或者别开「全部检测」连点。' });
  }
  if (httpStatus >= 500 && httpStatus <= 599) {
    return finish({ status: 'serverError', headline: '对方服务出错', detail: `返回 ${httpStatus}，这是平台侧的问题，跟你无关，过一会儿再试。` });
  }
  if (httpStatus === 402 || looksExhausted(body)) {
    return finish({
      status: 'exhausted',
      headline: '余额已耗尽',
      detail: `对方明确说钱不够了。原话：${snippet(body)}`,
      fields: (() => { try { return flatten(JSON.parse(body)); } catch { return []; } })()
    });
  }

  let object;
  let parsedJson = false;
  try { object = JSON.parse(body); parsedJson = true; } catch { parsedJson = false; }
  if (!parsedJson) {
    if (httpStatus >= 200 && httpStatus < 300 && usedProbe) {
      return finish({ status: 'ok', headline: 'Key 有效', detail: '探活通过（这家没有余额接口，查不到具体金额）。', available: true, needsAttention: false });
    }
    return finish({
      status: 'malformed',
      headline: '返回的不是 JSON',
      detail: `状态码 ${httpStatus}，但正文解析不出 JSON。原样：${snippet(body)}`
    });
  }

  const fields = flatten(object);
  const amounts = parseAmounts(provider.parser, object, fields, provider.currency || 'CNY');
  const namedParser = provider.parser !== 'generic' && provider.parser !== 'probe' && provider.parser !== 'oneapi';

  if (usedProbe) {
    const verified = provider.probeVerifiesKey !== false;
    return finish({
      status: 'ok', fields, amounts: [],
      headline: verified ? 'Key 有效' : '接口可达（没能验证 Key）',
      detail: verified
        ? `探活通过，这把 Key 对方认。${provider.note || ''}`
        : `这个探活地址不带 Key 也返回 200，所以只能说明网络通，证明不了 Key 有效。${provider.note || ''}`,
      available: true, needsAttention: false
    });
  }

  let resolvedAmounts = amounts;
  let detail = '';
  if (!resolvedAmounts.length) resolvedAmounts = genericAmounts(fields, provider.currency || 'CNY');
  if (resolvedAmounts.length && !namedParser) {
    detail = '没匹配到已知的字段结构，从返回里自动挑出了看起来像金额的字段——数值应该是对的，但名字是原文，自己核对一下。';
  }
  if (!resolvedAmounts.length) {
    return finish({
      status: 'parseFailed', fields, amounts: [],
      headline: '没找到余额字段',
      detail: '请求成功了，但响应里没有认出金额。展开原始返回看看——可能是这家改了字段名，或者这个 key 没有查余额的权限。'
    });
  }
  const primary = resolvedAmounts.find((item) => item.isPrimary) || resolvedAmounts[0];
  const spent = primary.value <= 0.0000001 && primary.kind !== 'used';
  const inArrears = primary.value < -0.0000001;
  const headline = (spent && !inArrears) ? '余额已用完' : formatMoney(primary.value, primary.currency);
  if (!detail) {
    if (inArrears) detail = `${primary.label} 是负数，说明已经欠费了，再调用会被直接拒绝。`;
    else if (spent) detail = `${primary.label} 已经是 0，再去调用会直接报余额不足。`;
    else detail = `${primary.label} ${formatMoney(primary.value, primary.currency)}`;
  } else if (inArrears && !detail.includes('欠费')) {
    detail += ` ${primary.label} 是负数，说明已经欠费了，再调用会被直接拒绝。`;
  }
  const availableFlag = boolValue(object, 'is_available') ?? boolValue(object.data, 'is_available');
  if (availableFlag === false && !spent) {
    detail += ' 接口里 is_available 是 false，意思是当前余额已经不足以发起调用了。';
  }
  return finish({
    status: spent ? 'exhausted' : 'ok',
    fields, amounts: resolvedAmounts, headline, detail,
    isAvailable: availableFlag,
    available: !spent && availableFlag !== false,
    needsAttention: spent ? true : availableFlag === false
  });
}

// ---------------------------------------------------------------------------
// 厂商工具
// ---------------------------------------------------------------------------

function maskKey(key) {
  const text = String(key || '').trim();
  if (!text) return '';
  if (text.length <= 8) return '•'.repeat(text.length);
  return `${text.slice(0, 4)}••••••••${text.slice(-4)}`;
}

function joinUrl(base, endpointPath) {
  const raw = String(endpointPath || '');
  if (/^https?:\/\//i.test(raw)) return raw;
  const trimmedBase = String(base || '').replace(/\/+$/, '');
  if (!trimmedBase) return '';
  if (!raw) return trimmedBase;
  const trimmedPath = raw.startsWith('/') ? raw : `/${raw}`;
  return `${trimmedBase}${trimmedPath}`;
}

function parseHeaderText(text) {
  const out = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([^:=：]+)[:=：]\s*(.*)$/);
    if (!match) continue;
    const name = match[1].trim();
    if (!name) continue;
    out[name] = match[2].trim();
  }
  return out;
}

function normalizeHeadersInput(input) {
  if (!input) return {};
  if (typeof input === 'string') return parseHeaderText(input);
  if (Array.isArray(input)) {
    if (input.every((item) => item && typeof item === 'object')) {
      const out = {};
      for (const item of input) {
        if (item.enabled === false) continue;
        const key = String(item.name ?? item.key ?? '').trim();
        if (!key) continue;
        out[key] = String(item.value ?? '');
      }
      return out;
    }
    return parseHeaderText(input.join('\n'));
  }
  if (typeof input === 'object') {
    const out = {};
    for (const [name, value] of Object.entries(input)) {
      const key = String(name || '').trim();
      if (!key) continue;
      out[key] = String(value ?? '');
    }
    return out;
  }
  return {};
}

function formatHeaderText(headers) {
  return Object.keys(headers || {}).sort().map((name) => `${name}: ${headers[name]}`).join('\n');
}

function extractModels(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.models)) return data.models;
  if (Array.isArray(data?.data?.models)) return data.data.models;
  return [];
}

function extractJson(body) {
  try { return JSON.parse(body); } catch { return undefined; }
}

async function runLimited(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const count = Math.max(1, Math.min(Math.floor(Number(limit)) || 1, items.length || 1));
  const next = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: count }, () => next()));
  return results;
}

// ---------------------------------------------------------------------------
// 注册
// ---------------------------------------------------------------------------

module.exports = function register(ctx) {
  const store = ctx.storage('balance');
  const loadRaw = () => {
    const data = store.read();
    return {
      accounts: Array.isArray(data?.accounts) ? data.accounts : [],
      customProviders: Array.isArray(data?.customProviders) ? data.customProviders : []
    };
  };
  const saveRaw = (data) => store.write({ accounts: data.accounts, customProviders: data.customProviders });
  const encrypt = (plain) => {
    try {
      if (ctx.safeStorage?.isEncryptionAvailable()) return { value: ctx.safeStorage.encryptString(plain).toString('base64'), encrypted: true };
    } catch { /* 回退明文 */ }
    return { value: plain, encrypted: false };
  };
  const decrypt = (entry) => {
    if (!entry?.value) return '';
    if (!entry.encrypted) return entry.value;
    try { return ctx.safeStorage.decryptString(Buffer.from(entry.value, 'base64')); } catch { return ''; }
  };

  function customToProvider(raw) {
    const auth = ['bearer', 'x-api-key', 'query', 'header'].includes(raw.auth) ? raw.auth : 'bearer';
    const parser = raw.parser === 'oneapi' ? 'oneapi' : 'generic';
    const baseUrl = String(raw.baseUrl || '');
    const balanceUrl = String(raw.balanceUrl || '');
    const fullUrl = /^https?:\/\//i.test(balanceUrl) ? balanceUrl : joinUrl(baseUrl, balanceUrl);
    return {
      id: `custom:${raw.id}`, customId: raw.id, name: raw.name || '未命名', subtitle: '自定义',
      baseUrl, capability: 'balance', confidence: 'unverified', auth,
      authHeader: raw.authHeader || 'Authorization', authPrefix: raw.authPrefix !== undefined ? raw.authPrefix : 'Bearer ',
      keyPrefixes: [], keyPlaceholder: '这个站点给你的密钥',
      keyPageUrl: baseUrl || fullUrl, consoleUrl: baseUrl || fullUrl,
      balance: { path: balanceUrl || fullUrl, method: String(raw.method || 'GET').toUpperCase() },
      probe: null, parser, currency: raw.currency || 'CNY',
      note: raw.note || '自定义厂商：按你填的地址请求，返回的 JSON 会被自动识别金额字段。',
      extraHeaders: raw.extraHeaders || {},
      isCustom: true, custom: true, customBase: false
    };
  }

  function allProviders(data = loadRaw()) {
    return [...BUILTIN_PROVIDERS, ...data.customProviders.map(customToProvider)];
  }

  function findProvider(id, data = loadRaw()) {
    return allProviders(data).find((item) => item.id === id) || null;
  }

  function publicProvider(provider) {
    const path = provider.capability === 'balance' ? provider.balance?.path || '' : provider.probe?.path || '';
    return {
      id: provider.id, name: provider.name, subtitle: provider.subtitle || '',
      kind: provider.capability, capability: provider.capability,
      baseUrl: provider.baseUrl, path, auth: provider.auth,
      confidence: provider.confidence,
      keyPrefixes: provider.keyPrefixes || [], keyPlaceholder: provider.keyPlaceholder || '',
      keyPageUrl: provider.keyPageUrl || '', consoleUrl: provider.consoleUrl || '',
      balancePath: provider.balance?.path || '', probePath: provider.probe?.path || '',
      parser: provider.parser, currency: provider.currency || 'CNY',
      note: provider.note || '', probeVerifiesKey: provider.probeVerifiesKey !== false,
      customBase: !!provider.customBase, isCustom: !!provider.isCustom,
      extraHeaders: provider.extraHeaders || {},
      method: provider.capability === 'balance' ? (provider.balance?.method || 'GET') : (provider.probe?.method || 'GET')
    };
  }

  function publicCustom(raw) {
    return {
      id: raw.id, name: raw.name || '', baseUrl: raw.baseUrl || '', balanceUrl: raw.balanceUrl || '',
      method: raw.method || 'GET', auth: raw.auth || 'bearer', authHeader: raw.authHeader || 'Authorization',
      authPrefix: raw.authPrefix !== undefined ? raw.authPrefix : 'Bearer ',
      parser: raw.parser || 'generic', currency: raw.currency || 'CNY', note: raw.note || '',
      extraHeaders: raw.extraHeaders || {}, createdAt: raw.createdAt,
      headersText: formatHeaderText(raw.extraHeaders || {})
    };
  }

  function accountProvider(entry, data) {
    return findProvider(entry.provider, data) || {
      id: entry.provider, name: entry.provider, subtitle: '', baseUrl: entry.baseUrl || '',
      capability: 'probe', confidence: 'unverified', auth: 'bearer', parser: 'probe', currency: 'CNY', note: '',
      keyPageUrl: '', consoleUrl: '', probe: { path: '/v1/models', method: 'GET' }, balance: null
    };
  }

  function publicView(entry, data = loadRaw()) {
    const provider = accountProvider(entry, data);
    return {
      id: entry.id, name: entry.name, provider: entry.provider, providerId: entry.provider,
      providerName: provider.name, kind: provider.capability, capability: provider.capability,
      baseUrl: entry.baseUrl || provider.baseUrl || '',
      keyMasked: maskKey(decrypt(entry.key)),
      createdAt: entry.createdAt,
      currency: provider.currency || 'CNY',
      consoleUrl: provider.consoleUrl || '', keyPageUrl: provider.keyPageUrl || '',
      keyPlaceholder: provider.keyPlaceholder || '', note: provider.note || '',
      isCustom: !!provider.isCustom, customBase: !!provider.customBase
    };
  }

  function buildUrl(provider, baseUrl, key) {
    const endpoint = provider.capability === 'balance' ? provider.balance : provider.probe;
    if (!endpoint) return null;
    const full = joinUrl(baseUrl || provider.baseUrl || '', endpoint.path || '');
    if (!full) return null;
    if (provider.auth === 'query') {
      const separator = full.includes('?') ? '&' : '?';
      return `${full}${separator}key=${encodeURIComponent(key)}`;
    }
    return full;
  }

  function endpointHeaders(provider, endpoint, key) {
    const headers = { Accept: 'application/json', 'User-Agent': 'SeraphimTools/1.0' };
    if (provider.auth === 'bearer') headers.Authorization = `Bearer ${key}`;
    else if (provider.auth === 'x-api-key' || provider.auth === 'anthropic') headers['x-api-key'] = key;
    else if (provider.auth === 'header') {
      const name = String(provider.authHeader || 'Authorization').trim() || 'Authorization';
      headers[name] = `${provider.authPrefix !== undefined ? provider.authPrefix : 'Bearer '}${key}`;
    }
    for (const [name, value] of Object.entries(endpoint?.headers || {})) headers[name] = value;
    for (const [name, value] of Object.entries(provider.extraHeaders || {})) headers[name] = value;
    return headers;
  }

  function failureReport(provider, status, headline, detail, httpStatus = 0, usedProbe = false) {
    return {
      providerID: provider.id, kind: provider.capability, capability: provider.capability,
      name: provider.name, ok: false, status, statusLabel: statusLabel(status),
      httpStatus, latencyMS: 0, ms: 0, headline, detail, error: detail,
      amounts: [], fields: [], rawBody: '', usedProbe: !!usedProbe,
      available: false, needsAttention: true, currency: provider.currency || 'CNY',
      queriedAt: new Date().toISOString(), probeVerifiesKey: provider.probeVerifiesKey !== false
    };
  }

  const STATUS_LABELS = {
    ok: '正常', unconfigured: '未配置', unauthorized: 'Key 无效', notFound: '无此接口',
    exhausted: '余额不足', rateLimited: '请求过频', serverError: '平台异常',
    networkError: '网络错误', parseFailed: '解析失败', malformed: '返回异常'
  };
  function statusLabel(status) { return STATUS_LABELS[status] || status; }

  async function fetchProvider(provider, key, baseUrl, timeoutMs = 15000) {
    const usedProbe = provider.capability !== 'balance';
    const endpoint = usedProbe ? provider.probe : provider.balance;
    const started = Date.now();
    const url = buildUrl(provider, baseUrl, key);
    if (!url) return failureReport(provider, 'malformed', '接口地址为空', '请先在账号里填写接口地址，或者在自定义厂商里补上余额查询地址。', 0, usedProbe);
    const headers = endpointHeaders(provider, endpoint, key);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetch(url, {
        method: String(endpoint.method || 'GET').toUpperCase(),
        headers,
        signal: controller.signal,
        redirect: 'follow'
      });
    } catch (error) {
      clearTimeout(timer);
      const aborted = error?.name === 'AbortError';
      const cause = error?.cause?.code || error?.code || '';
      const message = aborted ? `请求超时（${Math.round(timeoutMs / 1000)} 秒）` : (cause ? `网络请求失败（${cause}）` : `网络请求失败：${error?.message || error}`);
      return failureReport(provider, 'networkError', '请求没发出去或没收到回包', aborted ? '等了很久没有回包，检查网络或代理，或者过一会儿再试。' : `检查网络、代理，或者这家域名能不能直连。原始错误：${message}`, 0, usedProbe);
    }
    clearTimeout(timer);
    const body = await response.text();
    const report = interpret(provider, body, response.status, usedProbe);
    const parsed = extractJson(body);
    const models = usedProbe ? extractModels(parsed) : [];
    const primary = report.amounts.find((item) => item.isPrimary) || report.amounts[0];
    const ms = Date.now() - started;
    const ok = report.status === 'ok';
    const available = ok && (primary ? (primary.value > 0) : true) && report.isAvailable !== false;
    return {
      ...report,
      providerID: provider.id, kind: provider.capability, capability: provider.capability,
      name: provider.name, ok,
      statusLabel: statusLabel(report.status),
      amount: primary ? primary.value : undefined,
      currency: primary?.currency || provider.currency || 'CNY',
      available,
      error: ok ? undefined : report.detail,
      ms, latencyMS: ms, httpStatus: response.status,
      modelCount: usedProbe ? models.length : undefined,
      models: usedProbe ? models.slice(0, 20).map((item) => item?.id || item?.name || String(item)) : undefined,
      probeVerifiesKey: provider.probeVerifiesKey !== false,
      queriedAt: new Date().toISOString(),
      needsAttention: report.needsAttention === true || !ok || available === false
    };
  }

  return {
    async 'balance.providers'() {
      const data = loadRaw();
      return { providers: allProviders(data).map(publicProvider) };
    },
    async 'balance.list'() {
      const data = loadRaw();
      return { accounts: data.accounts.map((entry) => publicView(entry, data)) };
    },
    async 'balance.save'(payload = {}) {
      const data = loadRaw();
      const provider = findProvider(payload.provider, data);
      if (!provider) throw new Error('不认识的 API 服务');
      const key = String(payload.key || '').trim();
      const accounts = data.accounts;
      const existing = payload.id ? accounts.find((item) => item.id === payload.id) : null;
      if (!key && !existing) throw new Error('请填写 API Key');
      const baseUrl = String(payload.baseUrl || '').trim() || provider.baseUrl || '';
      if (provider.customBase && !baseUrl) throw new Error('自定义接口需要填写接口地址');
      if (provider.isCustom && !baseUrl && !provider.balance?.path) throw new Error('自定义厂商需要填写接口地址');
      if (existing) {
        existing.name = String(payload.name || provider.name).trim() || provider.name;
        existing.provider = provider.id;
        existing.baseUrl = baseUrl;
        if (key) existing.key = encrypt(key);
      } else {
        accounts.push({
          id: crypto.randomUUID(), name: String(payload.name || provider.name).trim() || provider.name,
          provider: provider.id, baseUrl, key: encrypt(key), createdAt: new Date().toISOString()
        });
      }
      saveRaw(data);
      return { accounts: accounts.map((entry) => publicView(entry, data)) };
    },
    async 'balance.remove'(payload = {}) {
      const data = loadRaw();
      data.accounts = data.accounts.filter((item) => item.id !== payload.id);
      saveRaw(data);
      return { accounts: data.accounts.map((entry) => publicView(entry, data)) };
    },
    async 'balance.check'(payload = {}) {
      const data = loadRaw();
      const entry = data.accounts.find((item) => item.id === payload.id);
      if (!entry) throw new Error('找不到这条账号');
      const provider = accountProvider(entry, data);
      const report = await fetchProvider(provider, decrypt(entry.key), entry.baseUrl, payload.timeout);
      return { result: { ...report, id: entry.id, accountName: entry.name } };
    },
    async 'balance.all'() {
      const data = loadRaw();
      const entries = data.accounts;
      const checkOne = async (entry) => {
        const provider = accountProvider(entry, data);
        try {
          const report = await fetchProvider(provider, decrypt(entry.key), entry.baseUrl);
          return { ...report, id: entry.id, accountName: entry.name };
        } catch (error) {
          return {
            id: entry.id, accountName: entry.name, name: entry.name, providerID: provider.id,
            kind: provider.capability, capability: provider.capability, ok: false,
            status: 'networkError', statusLabel: statusLabel('networkError'),
            headline: '检测出错', detail: error.message, error: error.message,
            amounts: [], fields: [], needsAttention: true, available: false,
            httpStatus: 0, ms: 0, currency: provider.currency || 'CNY',
            queriedAt: new Date().toISOString()
          };
        }
      };
      const results = await runLimited(entries, 4, checkOne);
      return { results };
    },
    async 'balance.custom.list'() {
      const data = loadRaw();
      return {
        customProviders: data.customProviders.map(publicCustom),
        providers: allProviders(data).map(publicProvider)
      };
    },
    async 'balance.custom.save'(payload = {}) {
      const data = loadRaw();
      const name = String(payload.name || '').trim() || '未命名';
      const baseUrl = String(payload.baseUrl || '').trim().replace(/\/+$/, '');
      const balanceUrl = String(payload.balanceUrl ?? payload.balanceURL ?? payload.path ?? '').trim();
      if (!balanceUrl && !baseUrl) throw new Error('至少填写接口地址或余额查询地址');
      const method = String(payload.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
      const authInput = String(payload.auth || 'bearer');
      const auth = authInput === 'xApiKey' || authInput === 'x-api-key' ? 'x-api-key' : ['bearer', 'query', 'header'].includes(authInput) ? authInput : 'bearer';
      const parser = (payload.parser === 'oneapi' || payload.parser === 'one-api') ? 'oneapi' : 'generic';
      const currency = String(payload.currency || 'CNY').trim() || 'CNY';
      const note = String(payload.note || '').trim();
      const extraHeaders = normalizeHeadersInput(payload.headers !== undefined ? payload.headers : payload.extraHeaders);
      const id = String(payload.id || '').replace(/^custom:/, '') || crypto.randomUUID();
      const existingIndex = data.customProviders.findIndex((item) => item.id === id);
      const record = {
        id, name, baseUrl, balanceUrl, method, auth,
        authHeader: String(payload.authHeader || 'Authorization').trim() || 'Authorization',
        authPrefix: payload.authPrefix !== undefined ? String(payload.authPrefix) : 'Bearer ',
        parser, currency, note, extraHeaders,
        createdAt: existingIndex >= 0 ? data.customProviders[existingIndex].createdAt : new Date().toISOString()
      };
      if (existingIndex >= 0) data.customProviders[existingIndex] = record;
      else data.customProviders.push(record);
      saveRaw(data);
      return {
        provider: publicProvider(customToProvider(record)),
        customProviders: data.customProviders.map(publicCustom),
        providers: allProviders(data).map(publicProvider)
      };
    },
    async 'balance.custom.remove'(payload = {}) {
      const data = loadRaw();
      const id = String(payload.id || '').replace(/^custom:/, '');
      data.customProviders = data.customProviders.filter((item) => item.id !== id);
      const removedAccounts = data.accounts.filter((item) => item.provider === `custom:${id}` || item.provider === id);
      data.accounts = data.accounts.filter((item) => item.provider !== `custom:${id}` && item.provider !== id);
      saveRaw(data);
      return {
        accounts: data.accounts.map((entry) => publicView(entry, data)),
        removedAccounts: removedAccounts.map((entry) => entry.id),
        customProviders: data.customProviders.map(publicCustom),
        providers: allProviders(data).map(publicProvider)
      };
    },
    async 'balance.clipboard.read'() {
      if (!ctx.clipboard || typeof ctx.clipboard.readText !== 'function') throw new Error('当前环境无法读取剪贴板');
      const text = await ctx.clipboard.readText();
      return { text: typeof text === 'string' ? text : '' };
    },
    async 'balance.open'(payload = {}) {
      const target = String(payload.url || '').trim();
      let url;
      try { url = new URL(target); } catch { throw new Error('链接格式不正确'); }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('只支持打开 http/https 链接');
      if (!ctx.shell || typeof ctx.shell.openExternal !== 'function') throw new Error('当前环境无法打开外部链接');
      await ctx.shell.openExternal(url.toString());
      return { ok: true, url: url.toString() };
    }
  };
};

module.exports.PROVIDERS = BUILTIN_PROVIDERS;
module.exports._test = {
  BUILTIN_PROVIDERS,
  interpret,
  parseAmounts,
  genericAmounts,
  flatten,
  flattenBody: flatten,
  isMoneyKey,
  normalizeName,
  doubleValue,
  looksExhausted,
  formatMoney,
  maskKey,
  joinUrl,
  parseHeaderText,
  formatHeaderText,
  extractModels,
  runLimited,
  customToProvider: (raw) => {
    const baseUrl = String(raw.baseUrl || '');
    const balanceUrl = String(raw.balanceUrl || '');
    const fullUrl = /^https?:\/\//i.test(balanceUrl) ? balanceUrl : joinUrl(baseUrl, balanceUrl);
    return {
      id: `custom:${raw.id}`, name: raw.name, capability: 'balance', parser: raw.parser || 'generic',
      currency: raw.currency || 'CNY', auth: raw.auth || 'bearer', baseUrl,
      balance: { path: balanceUrl || fullUrl, method: String(raw.method || 'GET').toUpperCase() },
      probe: null, extraHeaders: raw.extraHeaders || {}, note: raw.note || ''
    };
  }
};
