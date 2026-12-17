const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const registerBalance = require('../lib/toolbox/balance');
const { PROVIDERS, _test } = registerBalance;

function makeContext() {
  let store = { accounts: [], customProviders: [] };
  let encryption = false;
  const calls = { opened: [], events: [] };
  const ctx = {
    platform: process.platform,
    home: '/tmp',
    userData: '/tmp',
    dataDir: '/tmp/seraphim-balance-test',
    safeStorage: {
      isEncryptionAvailable: () => encryption,
      encryptString: (text) => Buffer.from(`enc:${text}`, 'utf8'),
      decryptString: (buffer) => buffer.toString('utf8').replace(/^enc:/, '')
    },
    storage: (name) => {
      assert.equal(name, 'balance');
      return {
        read: () => JSON.parse(JSON.stringify(store)),
        write: (value) => { store = JSON.parse(JSON.stringify(value)); }
      };
    },
    shell: { openExternal: async (url) => { calls.opened.push(url); return { ok: true }; } },
    sendEvent: (name, data) => calls.events.push({ name, data }),
    onDispose: () => {},
    setEncryption: (value) => { encryption = value; }
  };
  const actions = registerBalance(ctx);
  return {
    actions, calls, ctx,
    getRaw: () => JSON.parse(JSON.stringify(store)),
    setEncryption: (value) => { encryption = value; }
  };
}

function providerOf(id) {
  return PROVIDERS.find((item) => item.id === id);
}

// ---------------------------------------------------------------------------
// 厂商表
// ---------------------------------------------------------------------------

test('余额：内置厂商表补齐 9 个厂商并恢复智谱余额查询', async () => {
  const { actions } = makeContext();
  const { providers } = await actions['balance.providers']();
  const byId = new Map(providers.map((item) => [item.id, item]));
  assert.equal(providers.length, PROVIDERS.length);
  assert.ok(providers.length >= 25);

  for (const id of ['volcengine', 'baidu', 'tencent', 'stepfun', 'baichuan', 'xfyun', 'ppio', 'infini', 'sensenova']) {
    assert.ok(byId.has(id), `缺少厂商 ${id}`);
    const item = byId.get(id);
    assert.ok(item.keyPageUrl, `${id} 缺少申请 Key 链接`);
    assert.ok(item.consoleUrl, `${id} 缺少控制台链接`);
    assert.ok(item.note, `${id} 缺少说明`);
    assert.ok(item.keyPlaceholder, `${id} 缺少 Key 占位提示`);
    assert.equal(item.baseUrl.startsWith('https://'), true, `${id} baseUrl`);
  }
  // 智谱与火山方舟提供余额查询（标注为未证实）
  assert.equal(byId.get('zhipu').capability, 'balance');
  assert.equal(byId.get('zhipu').balancePath, '/api/paas/v4/users/me/balance');
  assert.equal(byId.get('zhipu').confidence, 'unverified');
  assert.equal(byId.get('volcengine').capability, 'balance');
  assert.equal(byId.get('volcengine').balancePath, '/api/v3/users/me/balance');
  // 其余 7 家仅探活
  for (const id of ['baidu', 'tencent', 'stepfun', 'baichuan', 'xfyun', 'ppio', 'infini', 'sensenova']) {
    assert.equal(byId.get(id).capability, 'probe', id);
  }
  assert.equal(byId.get('ppio').probeVerifiesKey, false);
  assert.equal(byId.get('deepseek').parser, 'deepseek');
  assert.equal(byId.get('moonshot').parser, 'moonshot');
  assert.equal(byId.get('siliconflow').parser, 'siliconflow');
  assert.equal(byId.get('openrouter').parser, 'openrouter');
  assert.ok(providers.every((item) => item.id && item.name && item.keyPlaceholder !== undefined));
  // 公开清单不泄露任何密钥字段
  assert.equal(providers.some((item) => 'key' in item || 'apiKey' in item), false);
});

// ---------------------------------------------------------------------------
// 账号与 Key 生命周期
// ---------------------------------------------------------------------------

test('余额：保存、编辑（保留原 Key）、删除账号与 safeStorage 加密', async () => {
  const { actions, getRaw, setEncryption } = makeContext();

  await assert.rejects(() => actions['balance.save']({ provider: 'deepseek', key: '' }), /请填写 API Key/);
  await assert.rejects(() => actions['balance.save']({ provider: 'no-such', key: 'k' }), /不认识的 API 服务/);
  await assert.rejects(() => actions['balance.save']({ provider: 'opengraph', key: 'k' }), /需要填写接口地址/);

  setEncryption(true);
  const created = await actions['balance.save']({ provider: 'deepseek', key: 'sk-1234567890abcdef', name: '主力账号' });
  assert.equal(created.accounts.length, 1);
  const account = created.accounts[0];
  assert.equal(account.provider, 'deepseek');
  assert.equal(account.name, '主力账号');
  assert.equal(account.kind, 'balance');
  assert.equal(account.keyMasked, 'sk-1••••••••cdef');
  assert.equal(account.keyPageUrl, 'https://platform.deepseek.com/api_keys');
  assert.equal(account.consoleUrl, 'https://platform.deepseek.com/usage');
  assert.ok(account.id);
  const raw = getRaw();
  assert.equal(raw.accounts[0].key.encrypted, true);
  assert.ok(raw.accounts[0].key.value);
  assert.equal(JSON.stringify(raw).includes('sk-1234567890abcdef'), false);

  // 编辑账号但不填 Key：保留原 Key
  const edited = await actions['balance.save']({ id: account.id, provider: 'deepseek', name: '改名后', key: '' });
  assert.equal(edited.accounts.length, 1);
  assert.equal(edited.accounts[0].name, '改名后');
  assert.equal(edited.accounts[0].keyMasked, account.keyMasked);
  assert.equal(getRaw().accounts[0].key.value, raw.accounts[0].key.value);

  // 编辑时填新 Key：替换
  const rekeyed = await actions['balance.save']({ id: account.id, provider: 'deepseek', name: '改名后', key: 'sk-new-key-999999' });
  assert.equal(rekeyed.accounts[0].keyMasked, 'sk-n••••••••9999');

  // 自定义接口地址覆盖
  const customBase = await actions['balance.save']({ provider: 'opengraph', name: '中转', baseUrl: 'https://relay.example/v1', key: 'sk-relay-key' });
  assert.equal(customBase.accounts.length, 2);
  assert.equal(customBase.accounts[1].baseUrl, 'https://relay.example/v1');

  const removed = await actions['balance.remove']({ id: account.id });
  assert.equal(removed.accounts.length, 1);
  assert.equal(removed.accounts[0].name, '中转');
});

test('余额：safeStorage 不可用时回退明文保存且仍能读取', async () => {
  const { actions, getRaw, setEncryption } = makeContext();
  setEncryption(false);
  const saved = await actions['balance.save']({ provider: 'moonshot', key: 'sk-plain-123456' });
  assert.equal(saved.accounts[0].keyMasked, 'sk-p••••••••3456');
  const raw = getRaw();
  assert.equal(raw.accounts[0].key.encrypted, false);
  assert.equal(raw.accounts[0].key.value, 'sk-plain-123456');
});

// ---------------------------------------------------------------------------
// 自定义厂商
// ---------------------------------------------------------------------------

test('余额：自定义厂商保存校验、解析字段、编辑与删除', async () => {
  const { actions } = makeContext();
  await assert.rejects(() => actions['balance.custom.save']({ name: '空' }), /至少填写接口地址或余额查询地址/);

  const saved = await actions['balance.custom.save']({
    name: '中转站',
    baseUrl: 'https://relay.example.com/',
    balanceUrl: '/api/user/balance',
    method: 'post',
    auth: 'xApiKey',
    parser: 'one-api',
    currency: 'CNY',
    note: '站内余额',
    headers: 'X-Org: org-1\n# 注释\nX-Region = cn\n坏的头部',
    extraHeaders: 'ignored-because-headers-present'
  });
  const custom = saved.provider;
  assert.equal(custom.id.startsWith('custom:'), true);
  assert.equal(custom.isCustom, true);
  assert.equal(custom.capability, 'balance');
  assert.equal(custom.name, '中转站');
  assert.equal(custom.path, '/api/user/balance');
  assert.equal(custom.method, 'POST');
  assert.equal(custom.auth, 'x-api-key');
  assert.equal(custom.parser, 'oneapi');
  assert.equal(custom.currency, 'CNY');
  assert.equal(custom.customBase, false);
  assert.equal(custom.probeVerifiesKey, true);
  assert.deepEqual(custom.extraHeaders, { 'X-Org': 'org-1', 'X-Region': 'cn' });
  assert.ok(saved.providers.some((item) => item.id === custom.id && item.name === '中转站'));
  assert.equal(saved.customProviders.length, 1);
  assert.equal(saved.customProviders[0].balanceUrl, '/api/user/balance');
  assert.equal(saved.customProviders[0].auth, 'x-api-key');
  assert.equal(saved.customProviders[0].headersText, 'X-Org: org-1\nX-Region: cn');

  const customList = await actions['balance.custom.list']();
  assert.equal(customList.customProviders.length, 1);
  assert.ok(customList.providers.some((item) => item.id === custom.id));

  // 更新（同 id 保留 createdAt）
  const createdAt = customList.customProviders[0].createdAt;
  const updated = await actions['balance.custom.save']({
    id: custom.id, name: '改名中转站', baseUrl: 'https://relay2.example.com', balanceUrl: 'https://billing.example.com/me',
    method: 'GET', auth: 'header', authHeader: 'X-Custom-Key', authPrefix: '', parser: 'generic', currency: 'USD',
    headers: { 'X-Trace': 'yes' }
  });
  assert.equal(updated.customProviders.length, 1);
  assert.equal(updated.customProviders[0].id, custom.id.replace(/^custom:/, ''));
  assert.equal(updated.customProviders[0].name, '改名中转站');
  assert.equal(updated.customProviders[0].authHeader, 'X-Custom-Key');
  assert.equal(updated.customProviders[0].authPrefix, '');
  assert.equal(updated.customProviders[0].createdAt, createdAt);
  assert.equal(updated.provider.method, 'GET');
  assert.equal(updated.provider.path, 'https://billing.example.com/me');
  assert.equal(updated.provider.auth, 'header');
  assert.deepEqual(updated.provider.extraHeaders, { 'X-Trace': 'yes' });

  const boundAccount = await actions['balance.save']({ provider: custom.id, name: '中转账号', key: 'sk-bound-12345678' });
  const boundId = boundAccount.accounts.find((item) => item.provider === custom.id).id;
  const removed = await actions['balance.custom.remove']({ id: custom.id });
  assert.equal(removed.customProviders.length, 0);
  assert.equal(removed.providers.some((item) => item.id === custom.id), false);
  assert.deepEqual(removed.removedAccounts, [boundId]);
  assert.equal(removed.accounts.some((item) => item.id === boundId), false);
});

test('余额：并发池限制 4 与异步剪贴板读取', async () => {
  const ordered = await _test.runLimited([1, 2, 3, 4, 5, 6, 7], 4, async (item) => {
    await new Promise((resolve) => setTimeout(resolve, item === 1 ? 20 : 5));
    return item * 2;
  });
  assert.deepEqual(ordered, [2, 4, 6, 8, 10, 12, 14]);

  let active = 0;
  let peak = 0;
  await _test.runLimited(Array.from({ length: 10 }, (_, index) => index), 4, async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 6));
    active -= 1;
  });
  assert.equal(peak, 4);

  const { actions, ctx } = makeContext();
  ctx.clipboard = { readText: async () => 'sk-clipboard-paste' };
  assert.deepEqual(await actions['balance.clipboard.read'](), { text: 'sk-clipboard-paste' });
  ctx.clipboard = { readText: async () => 12345 };
  assert.deepEqual(await actions['balance.clipboard.read'](), { text: '' });
});

test('余额：自定义厂商头部解析工具', () => {
  assert.deepEqual(_test.parseHeaderText('A: 1\nB=2\nC：三\n# 忽略\n无分隔'), { A: '1', B: '2', C: '三' });
  assert.equal(_test.formatHeaderText({ B: '2', A: '1' }), 'A: 1\nB: 2');
  assert.deepEqual(_test.joinUrl('https://a.test/', '/b'), 'https://a.test/b');
  assert.equal(_test.joinUrl('https://a.test/', ''), 'https://a.test');
  assert.equal(_test.joinUrl('https://a.test', 'https://x.test/y'), 'https://x.test/y');
  // 自定义 provider：金额接口直接接入 generic/one-api 解析
  const provider = _test.customToProvider({ id: 'x', name: 'X', baseUrl: 'https://a.test', balanceUrl: '/me', parser: 'oneapi', currency: 'USD' });
  const oneapi = _test.interpret(provider, JSON.stringify({ data: { quota: 500000, used_quota: 100000 } }), 200, false);
  assert.equal(oneapi.status, 'ok');
  assert.equal(oneapi.headline, '$1.00');
  assert.equal(oneapi.amounts.some((item) => item.value === 1 && item.isPrimary), true);
  assert.equal(oneapi.amounts.some((item) => item.kind === 'used' && item.value === 0.2), true);
});

// ---------------------------------------------------------------------------
// 解析引擎
// ---------------------------------------------------------------------------

test('余额：已知厂商解析（DeepSeek、月之暗面、硅基流动、OpenRouter）', () => {
  const deepseek = _test.interpret(providerOf('deepseek'), JSON.stringify({
    is_available: true,
    balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }]
  }), 200, false);
  assert.equal(deepseek.status, 'ok');
  assert.equal(deepseek.headline, '¥110.00');
  assert.equal(deepseek.available, true);
  assert.equal(deepseek.needsAttention, false);
  assert.deepEqual(deepseek.amounts.map((a) => [a.kind, a.value, a.isPrimary]), [
    ['available', 110, true], ['granted', 10, false], ['recharge', 100, false]
  ]);
  assert.ok(deepseek.fields.some((field) => field.value === '110.00'));

  const moonshot = _test.interpret(providerOf('moonshot'), JSON.stringify({
    data: { available_balance: 12.5, voucher_balance: 2, cash_balance: 10.5 }
  }), 200, false);
  assert.equal(moonshot.headline, '¥12.50');
  assert.deepEqual(moonshot.amounts.map((a) => [a.kind, a.value]), [['available', 12.5], ['granted', 2], ['recharge', 10.5]]);

  const siliconflow = _test.interpret(providerOf('siliconflow'), JSON.stringify({
    status: 200, data: { balance: '88.8', chargeBalance: '80', totalBalance: '88.8' }
  }), 200, false);
  assert.equal(siliconflow.headline, '¥88.80');
  assert.ok(siliconflow.amounts.length >= 2);

  const openrouter = _test.interpret(providerOf('openrouter'), JSON.stringify({
    data: { total_credits: 10.5, total_usage: 1.2 }
  }), 200, false);
  assert.equal(openrouter.headline, '$9.30');
  assert.deepEqual(openrouter.amounts.map((a) => [a.kind, a.value, a.isPrimary]), [
    ['remaining', 9.3, true], ['total', 10.5, false], ['used', 1.2, false]
  ]);
});

test('余额：one-api quota÷500000 与 generic 深度扫描、多金额分项', () => {
  const oneapi = _test.interpret(
    { id: 'custom:1', capability: 'balance', parser: 'oneapi', currency: 'CNY', note: '' },
    JSON.stringify({ data: { quota: 500000, used_quota: 100000 } }), 200, false);
  assert.equal(oneapi.status, 'ok');
  assert.equal(oneapi.headline, '$1.00');
  assert.deepEqual(oneapi.amounts.map((a) => [a.kind, a.value, a.currency]), [
    ['available', 1, 'USD'], ['used', 0.2, 'USD']
  ]);

  const generic = _test.interpret(
    { id: 'zhipu', capability: 'balance', parser: 'generic', currency: 'CNY', note: '' },
    JSON.stringify({
      data: {
        balance: 7.5, used: 2.5, currency: 'USD',
        nested: { credit: 3, frozen: 0 },
        list: [{ amount: 1.2, kind: 'balance' }],
        ignored_usage: 99
      }
    }), 200, false);
  assert.equal(generic.status, 'ok');
  assert.ok(generic.amounts.length >= 3);
  assert.ok(generic.amounts.length >= 3);
  assert.equal(generic.amounts.filter((a) => a.isPrimary).length, 1);
  assert.equal(generic.amounts.find((a) => a.label === 'data.balance').isPrimary, true);
  // 使用量类字段不会被当成余额
  assert.equal(generic.amounts.some((a) => a.label === 'data.used'), false);
  assert.equal(generic.amounts.some((a) => a.label === 'data.ignored_usage'), false);
  // 子级币种被识别，其它金额回退默认币种
  assert.equal(generic.amounts.find((a) => a.label === 'data.balance').currency, 'USD');
  assert.equal(generic.amounts.find((a) => a.label === 'data.nested.credit').currency, 'CNY');
  assert.equal(generic.detail.includes('没匹配到已知的字段结构'), true);

  const noMoney = _test.interpret(
    { id: 'x', capability: 'balance', parser: 'generic', currency: 'CNY', note: '' },
    JSON.stringify({ ok: true, data: { models: ['a', 'b'] } }), 200, false);
  assert.equal(noMoney.status, 'parseFailed');
  assert.equal(noMoney.headline, '没找到余额字段');
});

test('余额：状态判断（402/欠费/is_available/探活验证 Key/非 JSON）', () => {
  const baseProvider = { id: 'custom:x', capability: 'balance', parser: 'generic', currency: 'CNY', note: '' };

  const insufficient = _test.interpret(baseProvider, JSON.stringify({ error: { message: 'Insufficient Balance' } }), 402, false);
  assert.equal(insufficient.status, 'exhausted');
  assert.equal(insufficient.headline, '余额已耗尽');
  assert.equal(insufficient.needsAttention, true);

  const zero = _test.interpret(baseProvider, JSON.stringify({ balance: 0 }), 200, false);
  assert.equal(zero.status, 'exhausted');
  assert.equal(zero.headline, '余额已用完');

  const negative = _test.interpret(baseProvider, JSON.stringify({ balance: -5 }), 200, false);
  assert.equal(negative.status, 'exhausted');
  assert.equal(negative.headline, '¥-5.00');
  assert.ok(negative.detail.includes('欠费') || negative.detail.includes('负数'));

  const unavailable = _test.interpret(baseProvider, JSON.stringify({ balance: 5, is_available: false }), 200, false);
  assert.equal(unavailable.status, 'ok');
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.needsAttention, true);
  assert.ok(unavailable.detail.includes('is_available'));

  const available = _test.interpret(baseProvider, JSON.stringify({ balance: 5, is_available: true }), 200, false);
  assert.equal(available.available, true);
  assert.equal(available.needsAttention, false);

  const probe = { id: 'baidu', capability: 'probe', parser: 'probe', currency: 'CNY', note: '备注' };
  const probeOk = _test.interpret(probe, JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }), 200, true);
  assert.equal(probeOk.status, 'ok');
  assert.equal(probeOk.headline, 'Key 有效');
  assert.equal(probeOk.detail.includes('备注'), true);

  const noVerify = _test.interpret({ ...probe, probeVerifiesKey: false }, '{"data":[]}', 200, true);
  assert.equal(noVerify.status, 'ok');
  assert.equal(noVerify.headline, '接口可达（没能验证 Key）');
  assert.ok(noVerify.detail.includes('证明不了 Key 有效'));

  const probeText = _test.interpret(probe, '<html>ok</html>', 200, true);
  assert.equal(probeText.status, 'ok');
  assert.equal(probeText.headline, 'Key 有效');

  const malformed = _test.interpret(baseProvider, '<html>oops</html>', 500, false);
  assert.equal(malformed.status, 'serverError');
  const badJson = _test.interpret(baseProvider, '<html>oops</html>', 200, false);
  assert.equal(badJson.status, 'malformed');
  assert.equal(badJson.headline, '返回的不是 JSON');
});

test('余额：HTTP 错误映射与解析工具', () => {
  const baseProvider = { id: 'x', capability: 'balance', parser: 'generic', currency: 'CNY', note: '' };
  assert.equal(_test.interpret(baseProvider, '', 401, false).status, 'unauthorized');
  assert.equal(_test.interpret(baseProvider, '', 403, false).status, 'unauthorized');
  assert.equal(_test.interpret(baseProvider, '', 404, false).status, 'notFound');
  assert.equal(_test.interpret(baseProvider, '', 429, false).status, 'rateLimited');
  assert.equal(_test.interpret(baseProvider, '', 503, false).status, 'serverError');
  assert.equal(_test.looksExhausted('{"message":"Insufficient Balance"}'), true);
  assert.equal(_test.looksExhausted('{"balance":10}'), false);
  assert.equal(_test.formatMoney(1234567.891, 'CNY'), '¥1,234,567.89');
  assert.equal(_test.formatMoney(0.0012, 'USD'), '$0.0012');
  assert.equal(_test.maskKey('sk-1234567890'), 'sk-1••••••••7890');
  assert.equal(_test.maskKey('abc'), '•••');
  assert.deepEqual(_test.extractModels({ data: [{ id: 'a' }, { id: 'b' }] }), [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(_test.extractModels([{ name: 'c' }]), [{ name: 'c' }]);
});

// ---------------------------------------------------------------------------
// 与本地 HTTP 服务的集成
// ---------------------------------------------------------------------------

test('余额：检测自定义接口（认证头/额外头/超时/全部检测）并打开链接', async (t) => {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      seen.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      if (req.url === '/api/slow') {
        setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"balance":1}'); }, 500);
        return;
      }
      if (req.url === '/api/empty') {
        res.writeHead(402, { 'Content-Type': 'application/json' });
        res.end('{"error":"Insufficient Balance"}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"balance":42.5,"used":7.5,"currency":"CNY"}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const { actions, calls } = makeContext();

  const custom = (await actions['balance.custom.save']({
    name: '本地接口', baseUrl: base, balanceUrl: '/api/balance', method: 'POST', auth: 'header',
    authHeader: 'X-Api-Key', authPrefix: 'Token ', parser: 'generic', currency: 'CNY',
    headers: [{ name: 'X-Extra', value: 'yes', enabled: true }, { name: 'X-Off', value: 'no', enabled: false }]
  })).provider;

  const account = (await actions['balance.save']({
    provider: custom.id, name: '本地账号', key: 'sk-local-12345678'
  })).accounts[0];

  const checked = await actions['balance.check']({ id: account.id, timeout: 4000 });
  const result = checked.result;
  assert.equal(result.ok, true);
  assert.equal(result.status, 'ok');
  assert.equal(result.capability, 'balance');
  assert.equal(result.headline, '¥42.50');
  assert.equal(result.amount, 42.5);
  assert.equal(result.currency, 'CNY');
  assert.equal(result.needsAttention, false);
  assert.equal(result.id, account.id);
  assert.equal(result.accountName, '本地账号');
  const hit = seen.at(-1);
  assert.equal(hit.url, '/api/balance');
  assert.equal(hit.method, 'POST');
  assert.equal(hit.headers['x-api-key'], 'Token sk-local-12345678');
  assert.equal(hit.headers['x-extra'], 'yes');
  assert.equal(hit.headers['x-off'], undefined);
  assert.equal(hit.headers.authorization, undefined);

  // 余额不足接口
  const emptyCustom = (await actions['balance.custom.save']({
    name: '空余额', baseUrl: base, balanceUrl: '/api/empty', method: 'GET', auth: 'bearer'
  })).provider;
  const emptyAccount = (await actions['balance.save']({ provider: emptyCustom.id, name: '空账号', key: 'sk-empty-123456' })).accounts.at(-1);
  const emptyResult = (await actions['balance.check']({ id: emptyAccount.id })).result;
  assert.equal(emptyResult.status, 'exhausted');
  assert.equal(emptyResult.needsAttention, true);
  assert.equal(emptyResult.available, false);

  // 超时 → networkError
  const slowCustom = (await actions['balance.custom.save']({
    name: '慢接口', baseUrl: base, balanceUrl: '/api/slow', method: 'GET', auth: 'bearer'
  })).provider;
  const slowAccount = (await actions['balance.save']({ provider: slowCustom.id, name: '慢账号', key: 'sk-slow-123456' })).accounts.at(-1);
  const slowResult = (await actions['balance.check']({ id: slowAccount.id, timeout: 150 })).result;
  assert.equal(slowResult.status, 'networkError');
  assert.equal(slowResult.ok, false);
  assert.equal(slowResult.needsAttention, true);

  // 全部检测返回每个账号
  const all = await actions['balance.all']();
  assert.equal(all.results.length, 3);
  // balance.all 使用默认 15 秒超时，慢接口 500ms 后返回，因此全部检测得到两个 ok
  assert.deepEqual(all.results.map((item) => item.status).sort(), ['exhausted', 'ok', 'ok']);
  assert.ok(all.results.every((item) => item.id && item.accountName));

  await assert.rejects(() => actions['balance.check']({ id: 'missing' }), /找不到这条账号/);

  // 打开链接只允许 http/https
  const opened = await actions['balance.open']({ url: 'https://console.example/keys' });
  assert.equal(opened.ok, true);
  assert.deepEqual(calls.opened, ['https://console.example/keys']);
  await assert.rejects(() => actions['balance.open']({ url: 'file:///etc/passwd' }), /只支持打开 http\/https/);
  await assert.rejects(() => actions['balance.open']({ url: 'bad url' }), /链接格式不正确/);
  await assert.rejects(() => actions['balance.open']({ url: 'javascript:alert(1)' }), /只支持打开 http\/https/);
});
