const test = require('node:test');
const assert = require('node:assert/strict');

const cryptoModule = require('../lib/toolbox/crypto');
const cryptoActions = cryptoModule();
const codec = require('../lib/toolbox/codec')();
const qrcode = require('../lib/toolbox/qrcode')();
const totpModule = require('../lib/toolbox/totp');

test('toolbox: CRC 预设覆盖 Swift 版本的全部校验算法', async () => {
  const expected = {
    'CRC-16/EN-13757': 'c2b7',
    'CRC-16/T10-DIF': 'd0db',
    'CRC-16/DECT-R': '007e',
    'CRC-16/TELEDISK': '0fb3',
    'CRC-32/AUTOSAR': '1697d06a',
    'CRC-32/CD-ROM-EDC': '6ec2edc4',
    'CRC-32/XFER': 'bd0be338'
  };
  const check = Buffer.from('123456789');
  for (const [name, hex] of Object.entries(expected)) {
    const preset = cryptoModule.CRC_PRESETS.find((item) => item.name === name);
    assert.ok(preset, `缺少预设 ${name}`);
    const result = await cryptoActions['crypto.checksum']({ preset: name, text: check.toString('utf8') });
    assert.equal(result.hex.toLowerCase(), hex, name);
  }
});

test('toolbox: CRC 文件计算与预期值比对', async () => {
  const base64 = Buffer.from('123456789').toString('base64');
  const matched = await cryptoActions['crypto.checksumFile']({
    base64, preset: 'CRC-32/ISO-HDLC', expected: 'CBF43926'
  });
  assert.equal(matched.hex, 'CBF43926');
  assert.equal(matched.matches, true);
  assert.equal(matched.diff, '0');
  assert.equal(matched.inputBytes, 9);

  const mismatch = await cryptoActions['crypto.checksum']({
    preset: 'CRC-32/ISO-HDLC', text: '123456789', expected: 'CBF43927'
  });
  assert.equal(mismatch.matches, false);
  assert.equal(mismatch.diff, '-1');

  await assert.rejects(
    () => cryptoActions['crypto.checksumFile']({ base64, preset: 'custom', poly: 'not-a-number' }),
    /不合法的数字/
  );
});

test('toolbox: CRC 大小端字节序与小端预期值匹配', async () => {
  const result = await cryptoActions['crypto.checksum']({
    preset: 'CRC-32/ISO-HDLC', text: '123456789', expected: '2639F4CB'
  });
  assert.equal(result.hex, 'CBF43926');
  assert.equal(result.matches, false);
  assert.equal(result.matchSwapped, true);
  assert.equal(result.bytesBigEndian, 'CB F4 39 26');
  assert.equal(result.bytesLittleEndian, '26 39 F4 CB');
  assert.equal(result.expectedSwapped, 'CBF43926');

  const plain = await cryptoActions['crypto.checksum']({
    preset: 'CRC-16/MODBUS', text: '123456789'
  });
  assert.equal(plain.matches, null);
  assert.equal(plain.matchSwapped, false);
  assert.match(plain.bytesBigEndian, /^[0-9A-F]{2} [0-9A-F]{2}$/);
  assert.equal(plain.bytesBigEndian.split(' ').reverse().join(' '), plain.bytesLittleEndian);

  const short = await cryptoActions['crypto.checksum']({
    preset: 'CRC-8/SMBUS', text: '123456789', expected: 'F4'
  });
  assert.equal(short.matches, true);
  assert.equal(short.bytesBigEndian, 'F4');
  assert.equal(short.bytesLittleEndian, 'F4');
});

test('toolbox: Codec 编码选项（Base64/Hex/HTML/Unicode/JSON/URL）', async () => {
  const encode = async (algorithm, text, options) => (await codec['codec.encode']({ algorithm, text, options })).value;
  const decode = async (algorithm, text, options) => (await codec['codec.decode']({ algorithm, text, options })).value;

  assert.equal(await encode('base64', 'a', { keepPadding: false }), 'YQ');
  assert.equal(await encode('base64', '???', { urlSafe: true }), 'Pz8_');
  assert.equal(await decode('base64', 'Pz8_'), '???');

  assert.equal(await encode('hex', '«', { uppercase: true, separator: 'dash' }), 'C2-AB');
  assert.equal(await encode('hex', '«', { uppercase: true, separator: 'space', wrapEvery: 1 }), 'C2\nAB');

  assert.equal(await encode('html', '©', { numericOnly: true }), '&#169;');
  assert.equal(await encode('html', '©', {}), '&copy;');
  assert.equal(await decode('html', '&#169;'), '©');

  assert.equal(await encode('unicode', 'A中', { braced: true, escapeASCII: true }), '\\u{41}\\u{4E2D}');
  assert.equal(await decode('unicode', '\\u{41}\\u{4E2D}'), 'A中');
  assert.equal(await decode('unicode', '\\u0041\\u4E2D'), 'A中');

  assert.equal(await encode('jsonString', '中', { escapeUnicode: true }), '"\\u4E2D"');
  assert.equal(await encode('jsonString', '中', {}), '"中"');

  assert.equal(await encode('url', "a!'()*", { urlStrict: true }), 'a%21%27%28%29%2A');
  assert.equal(await encode('url', "a!'()*", {}), "a!'()*");
  assert.equal(await decode('url', 'a+b', { urlPlusAsSpace: true }), 'a b');
  assert.equal(await decode('url', 'a+b', {}), 'a+b');

  const sample = '你好🐟';
  for (const algorithm of ['base64', 'base32', 'hex', 'binary', 'octal', 'decimal', 'url', 'html', 'unicode', 'jsonString']) {
    const encoded = await encode(algorithm, sample, {});
    assert.equal(await decode(algorithm, encoded, {}), sample, algorithm);
  }
});

test('toolbox: Codec 字符集转换与 hex dump', async () => {
  const mojibake = await codec['codec.charset']({ text: '浣犲ソ', from: 'gb18030', to: 'utf8', inputKind: 'text' });
  assert.equal(mojibake.text, '你好');
  assert.equal(mojibake.bytes, 6);
  assert.match(mojibake.dump, /E4 BD A0 E5 A5 BD/);

  const fromHex = await codec['codec.charset']({ text: 'E4BDA0E5A5BD', from: 'utf8', to: 'utf8', inputKind: 'hex' });
  assert.equal(fromHex.text, '你好');
  assert.equal(fromHex.hex, 'e4bda0e5a5bd');

  const listed = (await codec['codec.charsets']()).charsets;
  assert.ok(listed.some((item) => item.id === 'gb18030'));
  assert.ok(listed.some((item) => item.id === 'utf16-le'));
});

test('toolbox: TOTP 条目视图、最短 secret 与更新', async () => {
  const store = { value: null };
  const ctx = {
    storage: () => ({
      read: () => store.value,
      write: (data) => { store.value = data; }
    })
  };
  const actions = totpModule(ctx);

  await assert.rejects(
    () => actions['totp.add']({ issuer: '测试', account: 'a', secret: 'ABC' }),
    /至少 8 位/
  );

  const list = await actions['totp.add']({ issuer: '测试', account: 'a@b.c', secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30 });
  assert.equal(list.length, 1);
  const entry = list[0];
  assert.equal(typeof entry.code, 'string');
  assert.match(entry.code, /^\d{6}$/);
  assert.equal(entry.codeInfo.code, entry.code);
  assert.ok(entry.codeInfo.remaining >= 1);
  assert.equal(entry.codeInfo.period, 30);

  const period45 = await actions['totp.add']({ issuer: '周期', account: 'p45', secret: 'JBSWY3DPEHPK3PXP', period: 45 });
  assert.equal(period45[1].period, 45);
  assert.equal(period45[1].codeInfo.period, 45);
  const periodLong = await actions['totp.add']({ issuer: '周期', account: 'p3600', secret: 'JBSWY3DPEHPK3PXP', period: 3600 });
  assert.equal(periodLong[2].period, 3600);
  const periodClamped = await actions['totp.add']({ issuer: '周期', account: 'clamp', secret: 'JBSWY3DPEHPK3PXP', period: 9 });
  assert.equal(periodClamped[3].period, 10);
  const periodClampedHigh = await actions['totp.add']({ issuer: '周期', account: 'clamp2', secret: 'JBSWY3DPEHPK3PXP', period: 4000 });
  assert.equal(periodClampedHigh[4].period, 3600);
  for (const item of periodClampedHigh) {
    if (['p45', 'p3600', 'clamp', 'clamp2'].includes(item.account)) await actions['totp.remove']({ id: item.id });
  }

  const updated = await actions['totp.update']({ id: entry.id, issuer: '新发行方', account: 'x@y.z', algorithm: 'sha256', digits: 8, period: 60 });
  assert.equal(updated[0].issuer, '新发行方');
  assert.equal(updated[0].algorithm, 'sha256');
  assert.equal(updated[0].digits, 8);
  assert.equal(updated[0].period, 60);
  assert.equal(typeof updated[0].code, 'string');

  const imported = await actions['totp.importUri']({ uri: 'otpauth://totp/Issuer:user?secret=JBSWY3DPEHPK3PXP&algorithm=SHA1&digits=6&period=30' });
  assert.equal(imported.length, 2);
  assert.equal(imported[1].issuer, 'Issuer');

  const afterRemove = await actions['totp.remove']({ id: entry.id });
  assert.equal(afterRemove.length, 1);
});

test('toolbox: QRCode 生成元数据与空内容报错', async () => {
  const generated = await qrcode['qrcode.generate']({ text: '你好，Seraphim', size: 512, margin: 4, level: 'M' });
  assert.match(generated.dataUrl, /^data:image\/png;base64,/);
  assert.match(generated.svg, /^<svg/);
  assert.ok(generated.modules > 0);
  assert.equal(generated.width, generated.actualSize);
  assert.equal(generated.pixelsPerModule * (generated.modules + 8), generated.actualSize);
  assert.equal(generated.length, 11);
  await assert.rejects(() => qrcode['qrcode.generate']({ text: '   ' }), /内容是空的/);
});
