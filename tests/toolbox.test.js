const test = require('node:test');
const assert = require('node:assert/strict');

const totp = require('../lib/toolbox/totp');
const codec = require('../lib/toolbox/codec')();
const cryptoActions = require('../lib/toolbox/crypto')();
const units = require('../lib/toolbox/units')();
const generator = require('../lib/toolbox/generator')();
const devkit = require('../lib/toolbox/devkit')();
const v2ray = require('../lib/toolbox/v2ray');

test('toolbox: TOTP 符合 RFC 6238 测试向量', () => {
  const code = totp.codeFor({ secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', digits: 8, period: 30, algorithm: 'sha1' }, 59);
  assert.equal(code.code, '94287082');
});

test('toolbox: Codec 编码后可还原中文文本', async () => {
  const text = '你好 Seraphim 工具箱';
  for (const algorithm of ['base64', 'base32', 'hex', 'url', 'html', 'unicode']) {
    const encoded = (await codec['codec.encode']({ algorithm, text, options: {} })).value;
    const decoded = (await codec['codec.decode']({ algorithm, text: encoded, options: {} })).value;
    assert.equal(decoded, text, algorithm);
  }
});

test('toolbox: 对称加密信封可以解密且篡改会失败', async () => {
  const encrypted = (await cryptoActions['crypto.encrypt']({ text: 'secret 消息', secret: 'pass-123', algorithm: 'aesGCM' })).value;
  assert.match(encrypted, /^STM1\.aesGCM\./);
  const decrypted = (await cryptoActions['crypto.decrypt']({ text: encrypted, secret: 'pass-123' })).value;
  assert.equal(decrypted, 'secret 消息');
  await assert.rejects(() => cryptoActions['crypto.decrypt']({ text: encrypted, secret: 'wrong' }));
});

test('toolbox: 哈希、CRC 与 JWT 基础功能', async () => {
  const sha256 = (await cryptoActions['crypto.digest']({ text: 'abc', algorithm: 'sha256' })).hex;
  assert.equal(sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const crc = (await cryptoActions['crypto.checksum']({ preset: 'CRC-32/ISO-HDLC', text: '123456789' })).hex;
  assert.equal(crc, 'CBF43926');
  const token = (await cryptoActions['crypto.jwt.sign']({ payload: '{"sub":"1"}', algorithm: 'HS256', key: 'topsecret', keyFormat: 'text' })).token;
  const decoded = await cryptoActions['crypto.jwt.decode']({ token });
  assert.equal(decoded.payloadObject.sub, '1');
  const verified = await cryptoActions['crypto.jwt.verify']({ token, key: 'topsecret', keyFormat: 'text' });
  assert.equal(verified.valid, true);
});

test('toolbox: 单位换算', async () => {
  const result = await units['units.convert']({ category: 'length', input: '1 m', keyword: 'cm' });
  assert.equal(result.value, 1);
  assert.equal(result.rows.find((row) => row.id === 'cm').value, 100);
});

test('toolbox: UUID 与身份证生成', async () => {
  const v4 = (await generator['generator.uuid']({ version: 'v4', count: 3 })).values;
  assert.equal(v4.length, 3);
  for (const id of v4) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const items = (await generator['generator.faker']({ kind: 'idCard', count: 1 })).items;
  assert.match(items[0].value, /^\d{17}[\dX]$/);
});

test('toolbox: 开发小工具解析时间戳、颜色与 Cron', async () => {
  const timestamp = await devkit['dev.timestamp']({ input: '1700000000' });
  assert.equal(timestamp.result.unit, 'seconds');
  assert.equal(timestamp.result.date.getUTCFullYear(), 2023);
  const color = (await devkit['dev.color']({ input: '#ff0000' })).color;
  assert.equal(color.hex, '#FF0000');
  const runs = await devkit['dev.cron']({ expression: '*/5 * * * *', count: 2 });
  assert.equal(runs.runs.length, 2);
});

test('toolbox: V2Ray 生成 Xray 配置包含 SOCKS 与 HTTP 入站', () => {
  const config = v2ray.buildConfig(
    { id: 'n1', protocol: 'vless', name: '测试', address: 'example.com', port: 443, uuid: '11111111-1111-4111-8111-111111111111', network: 'tcp', security: 'tls', sni: 'example.com' },
    { socksPort: 10808, httpPort: 10809, bypassChina: true }
  );
  assert.ok(Array.isArray(config.inbounds));
  assert.equal(config.inbounds.length, 2);
  assert.equal(config.inbounds[0].port, 10808);
  assert.equal(config.inbounds[1].port, 10809);
  assert.ok(config.outbounds.some((item) => item.protocol === 'vless'));
});
