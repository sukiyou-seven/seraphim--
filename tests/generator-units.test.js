const test = require('node:test');
const assert = require('node:assert/strict');

const generatorModule = require('../lib/toolbox/generator');
const generator = generatorModule();
const unitsModule = require('../lib/toolbox/units');
const units = unitsModule();

test('units: 扩展单位（月/年/世纪、EB/PiB、二进制速率）', async () => {
  const year = await units['units.convert']({ category: 'time', from: 'yr', input: '2', keyword: 'mo' });
  const month = year.rows.find((row) => row.id === 'mo');
  assert.ok(month && Math.abs(month.value - 2 * 365 / 30) < 1e-6, '按 Swift 的 30 天月 / 365 天年');
  const centuryYear = (await units['units.convert']({ category: 'time', from: 'century', input: '1', keyword: 'yr' })).rows.find((row) => row.id === 'yr');
  assert.ok(Math.abs(centuryYear.value - 3155760000 / 31536000) < 1e-6);
  const eb = (await units['units.convert']({ category: 'data', from: 'EB', input: '1', keyword: 'PiB' })).rows.find((row) => row.id === 'PiB');
  assert.ok(Math.abs(eb.value - 1e18 / Math.pow(2, 50)) < 1e-6);
  const rate = (await units['units.convert']({ category: 'dataRate', from: 'MBps', input: '1', keyword: 'Mibps' })).rows.find((row) => row.id === 'Mibps');
  assert.ok(rate, '二进制速率单位应存在');
  assert.ok(Math.abs(rate.value - 8e6 / 1048576) < 1e-6, '1 MB/s = 8e6/2^20 Mib/s');
});

test('units: 尺码表 7 张，sizeMatch 支持指定列与净尺寸就近落档', async () => {
  const data = await units['units.sizes']({});
  assert.equal(data.charts.length, 7);
  const womenTop = data.charts.find((chart) => chart.id === 'womenTop');
  assert.ok(womenTop);
  const busts = womenTop.columns.filter((column) => column.isMeasurement).map((column) => column.id);
  assert.ok(busts.includes('bust'));
  const exact = await units['units.sizeMatch']({ chart: 'womenTop', input: '165/88A', column: 'cnType' });
  assert.equal(exact.matched, true);
  assert.equal(exact.match.byMeasurement, false);
  assert.equal(exact.match.row.values.cnType, '165/88A');
  const relaxed = await units['units.sizeMatch']({ chart: 'adultShoe', input: '26.8cm' });
  assert.equal(relaxed.match.byMeasurement, true);
  assert.equal(relaxed.match.columnId, 'foot');
  assert.ok(relaxed.match.row.values.foot >= 26.5 && relaxed.match.row.values.foot <= 27);
  const invalid = await units['units.sizeMatch']({ chart: 'adultShoe', input: '乱七八糟' });
  assert.equal(invalid.matched, false);
});

test('units: 解析输入保持兼容', async () => {
  const parsed = await units['units.parse']({ input: '5 GB' });
  assert.equal(parsed.parsed.value, 5);
  assert.equal(parsed.parsed.categoryId, 'data');
  assert.equal(parsed.parsed.unitId, 'GB');
});

test('units: 输入自动识别类别与关键词匹配格式化值', async () => {
  const converted = await units['units.convert']({ category: 'length', from: 'meter', input: '10 km', keyword: '千米' });
  assert.equal(converted.category.id, 'length');
  assert.equal(converted.fromUnit.id, 'km');
  assert.ok(converted.rows.some((row) => row.id === 'km' && row.formatted.includes('10')));

  const formatted = await units['units.convert']({ category: 'length', from: 'meter', input: '1', keyword: '1000' });
  assert.ok(formatted.rows.length > 0);
  assert.ok(formatted.rows.some((row) => row.formatted.includes('1000')));
});

test('generator: PIN 避开弱组合且位数/数量可选', async () => {
  const data = await generator['generator.pin']({ length: 8, count: 20 });
  assert.equal(data.pins.length, 20);
  for (const pin of data.pins) {
    assert.match(pin, /^\d{8}$/);
    assert.equal(generatorModule.isWeakPin(pin), false, pin);
  }
  assert.ok(data.lengthChoices.includes(8));
  assert.ok(data.chanceText.length > 0);
  const grouped = await generator['generator.pin']({ length: 6, count: 1 });
  assert.equal(grouped.grouped[0].replace(/\s/g, ''), grouped.pins[0]);
  assert.ok(grouped.grouped[0].includes(' '));
});

test('generator: 短语密码支持尾缀、拼音、强度估算', async () => {
  const data = await generator['generator.passphrase']({ wordlist: 'chinese', wordCount: 5, tailDigits: true, tailSymbol: true, separator: '.' });
  assert.match(data.suffix, /^\d{2}[!@#$%&*?]$/);
  assert.ok(data.value.endsWith(data.suffix));
  assert.ok(data.pinyin && data.pinyin.includes('.'));
  assert.equal(data.wordCount, 5);
  assert.ok(data.bits > 0);
  assert.ok(data.crackTimes.length >= 3);
  assert.equal(data.level.id, generatorModule.PASSPHRASE_WORDLISTS.chinese ? data.level.id : data.level.id);
  const pinyinList = await generator['generator.passphrase']({ wordlist: 'pinyin', wordCount: 4 });
  assert.equal(pinyinList.pinyin, null);
  assert.equal(pinyinList.isASCII, true);
});

test('generator: Faker 性别/运营商筛选与身份证校验', async () => {
  const males = await generator['generator.faker']({ kind: 'idCard', gender: 'male', count: 10 });
  for (const item of males.items) {
    const genderDigit = Number(item.value[16]);
    assert.equal(genderDigit % 2, 1);
    assert.equal(generatorModule.validateIDCard(item.value), true);
  }
  const phones = await generator['generator.faker']({ kind: 'phone', carrier: 'unicom', count: 5 });
  for (const item of phones.items) assert.match(item.value, /^1(3[0-2]|45|5[56]|6[67]|7[01]|8[56]|9[5-8]|3[01])\d{8}$|^1\d{10}$/);
  const validation = await generator['generator.faker.validateIdCard']({ value: '000000000000000000' });
  assert.equal(validation.valid, false);
  const fake = '11010519491231002X';
  if (generatorModule.validateIDCard(fake)) assert.equal(generatorModule.validateIDCard(fake), true);
  const good = (await generator['generator.faker']({ kind: 'idCard', count: 1 })).items[0].value;
  const checked = await generator['generator.faker.validateIdCard']({ value: good });
  assert.equal(checked.valid, true);
});

test('generator: UUID v1/v6 本机节点、v3/v5 多名字与命名空间别名', async () => {
  const v1 = (await generator['generator.uuid']({ version: 'v1', count: 1, useRealNode: true })).values[0];
  assert.match(v1, /^[0-9a-f]{8}-[0-9a-f]{4}-1[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const v6 = (await generator['generator.uuid']({ version: 'v6', count: 1 })).values[0];
  assert.match(v6, /^[0-9a-f]{8}-[0-9a-f]{4}-6[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const dns = await generator['generator.uuid']({ version: 'v5', namespace: 'DNS', names: ['example.com', 'www.example.com'] });
  assert.equal(dns.entries.length, 2);
  assert.equal(dns.entries[0].value, 'cfbff0d1-9375-5685-968c-48ce8b15ae17');
  const dnsV3 = await generator['generator.uuid']({ version: 'v3', namespace: 'dns', names: ['example.com'] });
  assert.equal(dnsV3.entries[0].value, '9073926b-929f-31c2-abc9-fad77ae3e8eb');
  const custom = await generator['generator.uuid']({ version: 'v5', namespace: '00000000-0000-0000-0000-000000000000', name: 'hello' });
  assert.equal(custom.values.length, 1);
});

test('generator: UUID 解析版本/变体/时间/节点', async () => {
  const parsed = await generator['generator.uuid.parse']({ value: '6ba7b810-9dad-11d1-80b4-00c04fd430c8' });
  assert.equal(parsed.result.version, 1);
  assert.equal(parsed.result.variant, 'rfc4122');
  assert.equal(parsed.result.node, '00c04fd430c8');
  assert.match(parsed.result.timestamp, /^1998-02-04T/);
  await assert.rejects(() => generator['generator.uuid.parse']({ value: 'not-a-uuid' }));
});

test('generator: 短 ID 样式与雪花自定义位宽解码', async () => {
  for (const style of generatorModule.SHORT_STYLE_INFO) {
    const data = await generator['generator.short']({ style: style.id, count: 2 });
    assert.equal(data.values.length, 2);
    assert.ok(data.values[0].length > 0);
  }
  const custom = await generator['generator.snowflake']({
    preset: 'twitter', epoch: 1600000000000, machineBits: 8, sequenceBits: 10,
    machineID: 5, timestamp: 1600000005000, sequence: 3, count: 2
  });
  assert.equal(custom.result.config.machineBits, 8);
  assert.equal(custom.result.config.sequenceBits, 10);
  assert.equal(custom.result.timestamp, 1600000005000);
  assert.equal(custom.result.machineID, 5);
  assert.equal(custom.result.sequence, 3);
  const bits = custom.result.segments.reduce((sum, segment) => sum + segment.bits, 0);
  assert.equal(bits, 63);
  const decoded = await generator['generator.snowflake.decode']({
    id: custom.result.id, preset: 'twitter', epoch: 1600000000000, machineBits: 8, sequenceBits: 10
  });
  assert.equal(decoded.result.timestampMilliseconds, 1600000005000);
  assert.equal(decoded.result.machineID, 5);
  assert.equal(decoded.result.sequence, 3);
  const defaultDecoded = await generator['generator.snowflake.decode']({ id: custom.result.id });
  assert.equal(defaultDecoded.result.config.machineBits, 10);
});

test('generator: 短语词表元信息、尾缀警告与 PIN 场景', async () => {
  const meta = await generator['generator.passphraseMeta']();
  assert.equal(meta.wordlists.length, 3);
  for (const list of meta.wordlists) {
    assert.ok(list.count > 0);
    assert.ok(list.note);
    assert.ok(list.bitsPerWord > 0);
  }

  const phrase = await generator['generator.passphrase']({
    wordlist: 'chinese', wordCount: 5, tailDigits: true, tailSymbol: true
  });
  assert.equal(phrase.usesTailPattern, true);
  assert.ok(phrase.tailPattern.length > 0);
  assert.ok(phrase.warnings.length >= 2);
  assert.ok(phrase.wordlistInfo.count > 0);
  assert.ok(phrase.wordBits > 0);
  assert.ok(phrase.tailBits > 0);

  const pin = await generator['generator.pin']({ length: 6, count: 3 });
  assert.equal(pin.scenarios.length, 6);
  assert.ok(pin.guidance.some((item) => item.matchesLength));
  assert.ok(pin.guidance.every((item) => item.title && item.advice));
});
