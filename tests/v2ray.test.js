const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const v2ray = require('../lib/toolbox/v2ray');

const UUID = '11111111-1111-4111-8111-111111111111';

test('v2ray: 解析 VMess Base64 链接', () => {
  const payload = {
    v: '2', ps: '香港节点', add: 'hk.example.com', port: '443', id: UUID, aid: '0',
    scy: 'auto', net: 'ws', type: 'none', host: 'cdn.example.com', path: '/ws', tls: 'tls', sni: 'cdn.example.com'
  };
  const node = v2ray.parseUri(`vmess://${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}`);
  assert.equal(node.protocol, 'vmess');
  assert.equal(node.name, '香港节点');
  assert.equal(node.address, 'hk.example.com');
  assert.equal(node.port, 443);
  assert.equal(node.uuid, UUID);
  assert.equal(node.network, 'ws');
  assert.equal(node.path, '/ws');
  assert.equal(node.security, 'tls');
  assert.equal(node.sni, 'cdn.example.com');
});

test('v2ray: 解析 VLESS+REALITY、Trojan、Shadowsocks、SOCKS 与 HTTPS', () => {
  const vless = v2ray.parseUri(
    `vless://${UUID}@example.com:443?encryption=none&security=reality&sni=www.apple.com&fp=chrome&pbk=PUBKEY&sid=ab12&type=tcp&flow=xtls-rprx-vision#%E6%B5%8B%E8%AF%95`
  );
  assert.equal(vless.protocol, 'vless');
  assert.equal(vless.name, '测试');
  assert.equal(vless.security, 'reality');
  assert.equal(vless.publicKey, 'PUBKEY');
  assert.equal(vless.shortId, 'ab12');
  assert.equal(vless.flow, 'xtls-rprx-vision');

  const trojan = v2ray.parseUri('trojan://secret@t.example.com:443?security=tls&type=ws&path=%2Fws&host=cdn.example.com#T');
  assert.equal(trojan.protocol, 'trojan');
  assert.equal(trojan.password, 'secret');
  assert.equal(trojan.network, 'ws');
  assert.equal(trojan.path, '/ws');
  assert.equal(trojan.host, 'cdn.example.com');

  const ssBody = Buffer.from('aes-256-gcm:pw@1.2.3.4:8388', 'utf8').toString('base64');
  const ss = v2ray.parseUri(`ss://${ssBody}#SS`);
  assert.equal(ss.protocol, 'shadowsocks');
  assert.equal(ss.address, '1.2.3.4');
  assert.equal(ss.port, 8388);
  assert.equal(ss.method, 'aes-256-gcm');
  assert.equal(ss.password, 'pw');
  assert.equal(ss.name, 'SS');

  const socks = v2ray.parseUri('socks5://user:pass@127.0.0.1:1080#S');
  assert.equal(socks.protocol, 'socks');
  assert.equal(socks.uuid, 'user');
  assert.equal(socks.password, 'pass');
  assert.equal(socks.port, 1080);

  const https = v2ray.parseUri('https://user:pass@h.example.com:8443#H');
  assert.equal(https.protocol, 'http');
  assert.equal(https.security, 'tls');
  assert.equal(https.port, 8443);

  assert.throws(() => v2ray.parseUri('not a uri'), /无法识别/);
  assert.throws(() => v2ray.parseUri(''), /请粘贴节点链接/);
});

test('v2ray: 分享链接可往返解析', () => {
  const samples = [
    { protocol: 'vless', name: 'VLESS 节点', address: 'v.example.com', port: 443, uuid: UUID, network: 'ws', security: 'tls', sni: 'v.example.com', host: 'cdn.example.com', path: '/ws' },
    { protocol: 'vmess', name: 'VMess 节点', address: 'm.example.com', port: 8443, uuid: UUID, alterId: 0, cipher: 'auto', network: 'tcp', security: 'tls', sni: 'm.example.com' },
    { protocol: 'trojan', name: 'Trojan 节点', address: 't.example.com', port: 443, password: 'pw', network: 'tcp', security: 'tls', sni: 't.example.com' },
    { protocol: 'shadowsocks', name: 'SS 节点', address: '1.2.3.4', port: 8388, password: 'pw', method: 'aes-256-gcm', network: 'tcp', security: 'none' },
    { protocol: 'socks', name: 'SOCKS 节点', address: '127.0.0.1', port: 1080, uuid: 'user', password: 'pass', network: 'tcp', security: 'none' },
    { protocol: 'http', name: 'HTTPS 节点', address: 'h.example.com', port: 443, uuid: 'user', password: 'pass', network: 'tcp', security: 'tls' }
  ];
  for (const sample of samples) {
    const link = v2ray.linkFor(sample);
    const parsed = v2ray.parseUri(link);
    assert.equal(parsed.protocol, sample.protocol, sample.protocol);
    assert.equal(parsed.address, sample.address, sample.protocol);
    assert.equal(parsed.port, sample.port, sample.protocol);
    assert.equal(parsed.name, sample.name, sample.protocol);
    if (sample.protocol === 'vless' || sample.protocol === 'vmess') assert.equal(parsed.uuid, sample.uuid);
    if (sample.protocol === 'trojan' || sample.protocol === 'shadowsocks') assert.equal(parsed.password, sample.password);
    if (sample.protocol === 'http') assert.equal(parsed.security, 'tls');
  }
});

test('v2ray: 配置优先 geosite:geolocation-!cn 并阻断 BT、直连私有网段', () => {
  const config = v2ray.buildConfig(
    { id: 'n1', protocol: 'vless', address: 'example.com', port: 443, uuid: UUID, network: 'tcp', security: 'tls', sni: 'example.com' },
    { socksPort: 10808, httpPort: 10809, bypassChina: true, bypassLAN: true, sniffing: true }
  );
  const rules = config.routing.rules;
  const nonCn = rules.findIndex((rule) => (rule.domain || []).includes('geosite:geolocation-!cn'));
  const cn = rules.findIndex((rule) => (rule.domain || []).includes('geosite:cn'));
  assert.ok(nonCn >= 0 && cn > nonCn, 'geolocation-!cn 应排在 geosite:cn 前');
  assert.equal(rules.find((rule) => rule.domain && rule.domain.includes('geosite:geolocation-!cn')).outboundTag, 'proxy');
  assert.equal(rules.find((rule) => rule.protocol && rule.protocol.includes('bittorrent')).outboundTag, 'block');
  const lan = rules.find((rule) => Array.isArray(rule.ip) && rule.ip.includes('127.0.0.0/8'));
  assert.ok(lan, '应有私有网段规则');
  assert.ok(lan.ip.includes('10.0.0.0/8'));
  assert.ok(lan.ip.includes('192.168.0.0/16'));
  assert.ok(lan.ip.includes('::1/128'));
  assert.ok(rules.some((rule) => (rule.domain || []).includes('localhost') && rule.outboundTag === 'direct'));
  for (const inbound of config.inbounds) {
    assert.equal(inbound.sniffing.enabled, true);
    assert.deepEqual(inbound.sniffing.destOverride, ['http', 'tls', 'quic']);
  }
  assert.equal(config.inbounds[1].protocol, 'http');
  assert.equal(config.inbounds[1].port, 10809);
});

test('v2ray: 配置支持 httpupgrade、socks5 与 https 出站', () => {
  const up = v2ray.buildConfig(
    { protocol: 'vless', address: 'e.com', port: 443, uuid: UUID, network: 'httpupgrade', security: 'tls', sni: 'e.com', host: 'cdn.e.com', path: '/up' },
    { socksPort: 10808, httpPort: 10809 }
  );
  const upOut = up.outbounds.find((item) => item.tag === 'proxy');
  assert.equal(upOut.streamSettings.network, 'httpupgrade');
  assert.deepEqual(upOut.streamSettings.httpupgradeSettings, { path: '/up', host: 'cdn.e.com' });

  const socks = v2ray.buildConfig(
    { protocol: 'socks', address: '127.0.0.1', port: 1080, uuid: 'u', password: 'p' },
    { socksPort: 10808, httpPort: 10809 }
  );
  const socksOut = socks.outbounds.find((item) => item.tag === 'proxy');
  assert.equal(socksOut.protocol, 'socks');
  assert.deepEqual(socksOut.settings.servers[0].users, [{ user: 'u', pass: 'p', level: 0 }]);
  assert.equal(socksOut.streamSettings, undefined);

  const https = v2ray.buildConfig(
    { protocol: 'http', address: 'h.e.com', port: 8443, uuid: 'u', password: 'p', security: 'tls', sni: 'h.e.com' },
    { socksPort: 10808, httpPort: 10809 }
  );
  const httpOut = https.outbounds.find((item) => item.tag === 'proxy');
  assert.equal(httpOut.protocol, 'http');
  assert.equal(httpOut.streamSettings.security, 'tls');
  assert.equal(httpOut.settings.servers[0].users[0].user, 'u');

  const noGeo = v2ray.buildConfig(
    { protocol: 'vless', address: 'e.com', port: 443, uuid: UUID },
    { socksPort: 10808, httpPort: 10809, bypassChina: true, geoAvailable: false }
  );
  assert.ok(!noGeo.routing.rules.some((rule) => (rule.domain || []).some((item) => item.startsWith('geosite:'))));
});

test('v2ray: 云端服务端配置三种模式', () => {
  const plan = { mode: 'vlessReality', port: 443, serverName: 'www.microsoft.com', effectivePath: '/ws' };
  const reality = v2ray.buildCloudServerConfig(plan, UUID, 'PRIVATEKEY', 'abcd');
  assert.equal(reality.inbounds[0].protocol, 'vless');
  assert.equal(reality.inbounds[0].listen, '0.0.0.0');
  assert.equal(reality.inbounds[0].port, 443);
  assert.equal(reality.inbounds[0].streamSettings.security, 'reality');
  assert.equal(reality.inbounds[0].streamSettings.realitySettings.privateKey, 'PRIVATEKEY');
  assert.deepEqual(reality.inbounds[0].streamSettings.realitySettings.shortIds, ['abcd']);
  assert.deepEqual(reality.inbounds[0].streamSettings.realitySettings.serverNames, ['www.microsoft.com']);
  assert.equal(reality.inbounds[0].settings.clients[0].flow, 'xtls-rprx-vision');
  assert.ok(reality.routing.rules.some((rule) => (rule.protocol || []).includes('bittorrent')));

  const vlessWs = v2ray.buildCloudServerConfig({ ...plan, mode: 'vlessWebSocket' }, UUID, '', '');
  assert.equal(vlessWs.inbounds[0].protocol, 'vless');
  assert.equal(vlessWs.inbounds[0].streamSettings.network, 'ws');
  assert.equal(vlessWs.inbounds[0].streamSettings.wsSettings.path, '/ws');

  const vmessWs = v2ray.buildCloudServerConfig({ ...plan, mode: 'vmessWebSocket' }, UUID, '', '');
  assert.equal(vmessWs.inbounds[0].protocol, 'vmess');
  assert.equal(vmessWs.inbounds[0].settings.clients[0].id, UUID);
  assert.equal(vmessWs.inbounds[0].settings.clients[0].alterId, 0);
});

test('v2ray: 云端安装与探针脚本关键步骤', () => {
  const install = v2ray.installScript();
  assert.match(install, /releases\/latest\/download/);
  assert.match(install, /Xray-linux-64\.zip/);
  assert.match(install, /Xray-linux-arm64-v8a\.zip/);
  assert.match(install, /__INSTALLED__/);
  assert.match(install, /mkdir -p \/usr\/local\/bin/);
  const configJSON = JSON.stringify({ inbounds: [{ port: 443 }] });
  const configure = v2ray.configureScript(configJSON);
  assert.match(configure, /base64 -d > \/usr\/local\/etc\/xray\/config\.json/);
  assert.match(configure, /systemctl enable xray/);
  assert.match(configure, /__ACTIVE__/);
  const encoded = configure.match(/echo "([A-Za-z0-9+/=]+)" \| base64 -d/);
  assert.ok(encoded);
  assert.equal(Buffer.from(encoded[1], 'base64').toString('utf8'), configJSON);
  const firewall = v2ray.firewallScript(8443);
  assert.match(firewall, /ufw allow 8443\/tcp/);
  assert.match(firewall, /firewall-cmd --permanent --add-port=8443\/tcp/);
  assert.match(firewall, /iptables -I INPUT -p tcp --dport 8443/);
  assert.match(firewall, /__LISTENING__/);
});

test('v2ray: 会话日志格式与上次会话错误提取', () => {
  const date = new Date(2026, 0, 2, 3, 4, 5);
  assert.equal(v2ray.formatSessionLine('启动完成', false, date), '[01-02 03:04:05] 启动完成\n');
  assert.equal(v2ray.formatSessionLine('核心错误', true, date), '[01-02 03:04:05] !! 核心错误\n');
  const all = [
    '── 会话 a',
    v2ray.formatSessionLine('启动完成', false, date),
    v2ray.formatSessionLine('端口占用', true, date),
    '不相关的行',
    '── 会话 b',
    v2ray.formatSessionLine('当前错误', true, date)
  ].join('');
  const errors = v2ray.previousSessionErrors(all);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /端口占用/);
  assert.ok(!errors.join('\n').includes('当前错误'));
  assert.deepEqual(v2ray.previousSessionErrors('没有分隔符的日志'), []);
});

test('v2ray: macOS 系统代理解析、识别与备份清理', () => {
  const state = v2ray.parseNetworksetupOutput(
    'Wi-Fi',
    'Enabled: Yes\nServer: 127.0.0.1\nPort: 10809\nAuthenticated Proxy Enabled: 0\n',
    'Enabled: No\nServer: \nPort: 0\n',
    'Enabled: Yes\nServer: 127.0.0.1\nPort: 10808\n',
    '*.local\n169.254.0.0/16\nThere aren\'t any bypass domains set on Wi-Fi.\n'
  );
  assert.equal(state.http.enabled, true);
  assert.equal(state.http.port, 10809);
  assert.equal(state.socks.enabled, true);
  assert.deepEqual(state.bypass, ['*.local', '169.254.0.0/16']);
  assert.deepEqual(v2ray.parseNetworkServices('An asterisk (*) denotes that a network service is disabled.\n*Wi-Fi\nThunderbolt Ethernet\n'), ['Thunderbolt Ethernet']);

  const ports = new Set([10808, 10809]);
  assert.equal(v2ray.isOurEndpoint(state.http, ports), true);
  assert.equal(v2ray.isOurEndpoint({ enabled: true, server: 'proxy.corp', port: 8080 }, ports), false);
  assert.deepEqual(v2ray.proxyPointingServices([state], ports), ['Wi-Fi']);

  const external = { service: 'Ethernet', http: { enabled: true, server: 'proxy.corp', port: 8080 }, https: { enabled: false, server: '', port: 0 }, socks: { enabled: false, server: '', port: 0 }, bypass: [] };
  const cleaned = v2ray.sanitizeProxyStates([state, external], ports);
  assert.equal(cleaned[0].http.enabled, false);
  assert.equal(cleaned[1].http.enabled, true);
  assert.equal(cleaned[1].http.server, 'proxy.corp');
  assert.match(v2ray.proxySummaryText([state, external]), /Ethernet：HTTP proxy\.corp:8080/);
  assert.equal(v2ray.coreAssetNames('xray', 'darwin', 'arm64')[0], 'Xray-macos-arm64-v8a.zip');
  assert.equal(v2ray.coreAssetNames('v2ray', 'win32', 'x64')[0], 'v2ray-windows-64.zip');
});

test('v2ray: 工厂动作支持导入、读取分享链接与保存选项', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v2ray-test-'));
  let saved = null;
  const events = [];
  const disposes = [];
  const ctx = {
    platform: 'darwin',
    dataDir: dir,
    home: dir,
    storage: () => ({ read: () => saved, write: (value) => { saved = value; } }),
    sendEvent: (name, data) => events.push({ name, data }),
    onDispose: (fn) => disposes.push(fn),
    clipboard: { readText: () => '' }
  };
  try {
    const actions = v2ray(ctx);
    const link = `vless://${UUID}@example.com:443?security=tls&type=ws&sni=example.com&path=%2Fws#%E6%B5%8B%E8%AF%95`;
    const imported = await actions['v2ray.import']({ uri: `${link}\nbad-link` });
    assert.equal(imported.imported, 1);
    assert.equal(imported.errors.length, 1);
    assert.equal(imported.errors[0].error.includes('无法识别'), true);
    const node = imported.nodes[0];
    const again = await actions['v2ray.link']({ id: node.id });
    assert.equal(v2ray.parseUri(again.link).address, 'example.com');
    const options = await actions['v2ray.options']({ socksPort: 20808, httpPort: 20809, autoConnect: true });
    assert.equal(options.options.socksPort, 20808);
    assert.equal(saved.options.autoConnect, true);
    assert.equal(saved.nodes.length, 1);
    const listed = await actions['v2ray.nodes']();
    assert.equal(listed.nodes.length, 1);
    assert.equal(listed.selectedId, '');
  } finally {
    for (const dispose of disposes) await dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v2ray: 内核环境变量注入与导入去重更新备注', async () => {
  const env = { PATH: '/usr/bin' };
  assert.equal(v2ray.withCoreEnvironment(env, '/tmp/geo'), env);
  assert.equal(env.XRAY_LOCATION_ASSET, '/tmp/geo');
  assert.equal(env.V2RAY_LOCATION_ASSET, '/tmp/geo');
  const missing = v2ray.withCoreEnvironment({}, '');
  assert.equal('XRAY_LOCATION_ASSET' in missing, false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seraphim-v2ray-test-'));
  let saved = { nodes: [], options: {} };
  const ctx = {
    platform: 'darwin',
    dataDir: dir,
    home: dir,
    storage: () => ({ read: () => saved, write: (value) => { saved = value; } }),
    sendEvent: () => {},
    onDispose: () => {},
    clipboard: { readText: async () => '' }
  };
  const actions = v2ray(ctx);
  const base = `vless://${UUID}@example.com:443?security=tls&type=ws&sni=example.com&path=%2Fws`;
  try {
    const first = await actions['v2ray.import']({ uri: `${base}#first` });
    assert.equal(first.imported, 1);
    assert.equal(first.nodes[0].name, 'first');
    const duplicate = await actions['v2ray.import']({ uri: `${base}#%E6%9B%B4%E6%96%B0` });
    assert.equal(duplicate.imported, 0);
    assert.equal(duplicate.updated, 1);
    assert.equal(duplicate.duplicates, 1);
    assert.equal(duplicate.nodes.length, 1);
    assert.equal(duplicate.nodes[0].name, '更新');

    ctx.clipboard.readText = async () => `not-a-uri\n${base}#clipboard`;
    const pasted = await actions['v2ray.importClipboard']();
    assert.equal(pasted.imported, 0);
    assert.equal(pasted.duplicates, 1);
    assert.equal(pasted.updated, 1);
    assert.equal(pasted.errors.length, 1);

    ctx.clipboard.readText = async () => '';
    await assert.rejects(() => actions['v2ray.importClipboard'](), /剪贴板里没有文本/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
