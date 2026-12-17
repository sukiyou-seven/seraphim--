const test = require('node:test');
const assert = require('node:assert/strict');

const calendar = require('../lib/toolbox/calendar')();
const cron = require('../lib/toolbox/cron-engine');
const devkit = require('../lib/toolbox/devkit')();

test('calendar: 2024 春节公历与农历互转并回验', async () => {
  const info = await calendar['calendar.solarToLunar']({ date: '2024-02-10' });
  assert.equal(info.lunar.year, 2024);
  assert.equal(info.lunar.month, 1);
  assert.equal(info.lunar.day, 1);
  assert.equal(info.lunar.yearGanZhi, '甲辰');
  assert.equal(info.lunar.shengXiao, '龙');
  assert.equal(info.lunar.isLeap, false);
  assert.ok(info.tags.some((tag) => tag.label === '春节'));
  assert.equal(info.verify.ok, true);
  assert.equal(info.yearJieQi.length, 24);
  assert.equal(info.nextJieQi && typeof info.nextJieQi.countdownText, 'string');

  const back = await calendar['calendar.lunarToSolar']({ year: 2024, month: 1, day: 1 });
  assert.equal(back.solar.date, '2024-02-10');
  assert.equal(back.verify.ok, true);
});

test('calendar: 闰月列表与非法闰月诊断', async () => {
  const months = await calendar['calendar.lunarMonths']({ year: 2025 });
  assert.equal(months.leapMonth, 6);
  const leap = months.months.find((item) => item.isLeap);
  assert.ok(leap);
  assert.equal(leap.name, '闰六月');
  assert.equal(leap.value, -6);

  const leapToSolar = await calendar['calendar.lunarToSolar']({ year: 2025, month: 6, day: 1, isLeap: true });
  assert.equal(leapToSolar.verify.ok, true);
  // 非闰月但传入 2024 年闰月应报错（2024 无闰月）
  await assert.rejects(() => calendar['calendar.lunarToSolar']({ year: 2024, month: 6, day: 1, isLeap: true }), /闰月/);
});

test('calendar: 全年二十四节气与日期差/工作日设置', async () => {
  const terms = await calendar['calendar.jieQiYear']({ year: 2026 });
  assert.equal(terms.terms.length, 24);
  assert.equal(terms.terms[0].name, '小寒');
  assert.match(terms.terms[0].date, /^2026-01-0[5-6]$/);

  const diff = await calendar['calendar.dateDiff']({
    start: '2026-01-01', end: '2026-01-10',
    holidays: ['2026-01-05', '2026-01-06'], makeupWorkdays: ['2026-01-03']
  });
  assert.equal(diff.forward, true);
  assert.equal(diff.totalDays, 9);
  assert.equal(diff.workdays, 6);
  assert.equal(diff.restDays, 4);
  assert.deepEqual(diff.settings.weekendDays, [1, 7]);
  assert.equal(diff.weeks, 1);
  assert.equal(diff.remainderDays, 2);
  assert.equal(diff.totalHours, 9 * 24);

  const custom = await calendar['calendar.dateDiff']({ start: '2026-01-05', end: '2026-01-11', weekendDays: [6, 7] });
  assert.deepEqual(custom.settings.weekendDays, [6, 7]);
});

test('calendar: 日期加减月末修正与工作日正负推算', async () => {
  const monthEnd = await calendar['calendar.dateAdd']({ date: '2024-01-31', months: 1 });
  assert.equal(monthEnd.result.date, '2024-02-29');
  assert.equal(monthEnd.clamped, true);

  const plus = await calendar['calendar.workday']({ date: '2026-01-02', count: 3 });
  assert.equal(plus.result.date, '2026-01-06');
  assert.equal(plus.startIsWorkday, true);

  const minus = await calendar['calendar.workday']({ date: '2026-01-06', count: -3, holidays: ['2026-01-05'] });
  // 起点 2026-01-06 计为第 1 个工作日，向前跳过 01-05 假日与周末后，第 3 个工作日为 01-01
  assert.equal(minus.result.date, '2026-01-01');
  assert.equal(minus.rule.includes('向后推算'), true);
});

test('cron-engine: 宏、Quartz 扩展、时区与未来 N 次', () => {
  assert.equal(cron.parse('*/5 * * * *').hasSeconds, false);
  assert.equal(cron.parse('0 0 12 * * ?').hasSeconds, true);
  assert.equal(cron.parse('@daily').macro, '@daily');
  assert.equal(cron.MACROS['@daily'], '0 0 * * *');
  const legacy = cron.toLegacySchedule(cron.parse('*/5 * * * *'));
  assert.equal(legacy.minute.has(5), true);
  assert.equal(legacy.minute.has(7), false);

  const from = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
  const local = (expr, count = 1) => cron.nextRuns(cron.parse(expr), from, count, 'UTC').map((date) => date.toISOString().slice(0, 19));

  assert.deepEqual(local('0 0 9 L * ?'), ['2026-01-31T09:00:00']);
  assert.deepEqual(local('0 0 9 L-3 * ?'), ['2026-01-28T09:00:00']);
  assert.deepEqual(local('0 0 9 15W * ?'), ['2026-01-15T09:00:00']);
  assert.deepEqual(local('0 0 9 ? * 5L'), ['2026-01-30T09:00:00']);
  assert.deepEqual(local('0 0 9 ? * 3#2'), ['2026-01-14T09:00:00']);
  assert.deepEqual(local('0 0 9 ? * MON-FRI'), ['2026-01-01T09:00:00', '2026-01-02T09:00:00', '2026-01-05T09:00:00'].slice(0, 1));
  assert.equal(local('0 0 9 ? * 1-5', 3).length, 3);

  assert.equal(cron.buildExpression({ period: 'workdays', hour: 9, minute: 30 }), '30 9 * * 1-5');
  assert.equal(cron.buildExpression({ period: 'everyNMinutes', interval: 15 }), '*/15 * * * *');
  assert.equal(cron.zoneLabel('Asia/Shanghai').includes('上海'), true);
  assert.equal(cron.zoneOptions().length, 6);
  assert.equal(cron.fieldErrors('61 * * * *').length > 0, true);

  const next = cron.nextRuns(cron.parse('30 9 * * 1-5'), from, 5, 'Asia/Shanghai');
  assert.equal(next.length, 5);
  assert.equal(cron.formatInZone(next[0], 'Asia/Shanghai').endsWith('09:30:00'), true);
});

test('calendar: Cron 时区与 DevKit 共享引擎结果一致', async () => {
  const from = '2026-01-01T00:00:00.000Z';
  const calendarResult = await calendar['calendar.cron']({ expression: '0 9 * * 1-5', timeZone: 'Asia/Shanghai', count: 3, from });
  const devResult = await devkit['dev.cron']({ expression: '0 9 * * 1-5', timeZone: 'Asia/Shanghai', count: 3, from });
  assert.equal(calendarResult.runs.length, 3);
  assert.equal(devResult.runs.length, 3);
  assert.deepEqual(calendarResult.runs.map((run) => run.local), devResult.runs.map((run) => run.local));
  for (const run of calendarResult.runs) {
    assert.match(run.local, /09:00:00$/);
    const weekday = new Date(run.iso).getUTCDay();
    assert.ok(weekday >= 1 && weekday <= 5);
  }
  // Quartz L 与 5 段宏也走同一引擎
  const quartz = await devkit['dev.cron']({ expression: '0 0 9 L * ?', timeZone: 'UTC', count: 1, from: '2026-01-01T00:00:00.000Z' });
  assert.equal(quartz.valid, true);
  assert.equal(quartz.runs[0].local, '2026-01-31 09:00:00');
  const macro = await devkit['dev.cron']({ expression: '@daily', timeZone: 'UTC', count: 1, from: '2026-01-01T00:00:00.000Z' });
  assert.equal(macro.runs[0].local, '2026-01-02 00:00:00');
  // 错误诊断返回 valid:false 而不是抛错
  const bad = await devkit['dev.cron']({ expression: '61 * * * *' });
  assert.equal(bad.valid, false);
  assert.ok(bad.error);
  assert.ok(bad.fieldErrors.length > 0);
});

test('devkit: 中国色 526 色与色系完整', async () => {
  const data = await devkit['dev.chineseColors']();
  assert.equal(data.count, 526);
  assert.equal(data.colors.length, 526);
  assert.equal(data.families.reduce((sum, family) => sum + family.count, 0), 526);
  assert.equal(new Set(data.colors.map((color) => color.name)).size, 526);
  assert.ok(data.colors.some((color) => color.family === 'red'));
  assert.ok(data.families.every((family) => family.title && family.note));
  const named = await devkit['dev.color']({ input: '胭脂' });
  assert.equal(named.color.hex, '#9D2933');
});

test('devkit: 颜色 14 格式、WCAG 与最近命名色', async () => {
  const { color } = await devkit['dev.color']({ input: '#e3a45c' });
  assert.equal(color.hex, '#E3A45C');
  assert.equal(color.formats.length, 14);
  const titles = color.formats.map((item) => item.title);
  for (const title of ['HEX', 'RGB', 'HSL', 'HSV', 'CMYK', 'SwiftUI', 'Android', 'Flutter', 'CSS']) {
    assert.ok(titles.some((item) => item.includes(title)), `缺少格式 ${title}`);
  }
  assert.ok(color.contrastWhite > 0 && color.contrastBlack > 0);
  assert.ok(Array.isArray(color.chineseList) && color.chineseList.length > 0);
  assert.ok(Array.isArray(color.nearestNamedList) && color.nearestNamedList.length > 0);
  assert.equal(typeof color.wcag, 'object');
  const red = (await devkit['dev.color']({ input: '#ff0000' })).color;
  assert.equal(red.contrastWhite, 4);
});

test('devkit: 时间戳 Meta / 时区 / 双端差值', async () => {
  const meta = await devkit['dev.timestamp.meta']();
  assert.equal(meta.units.length, 5);
  assert.equal(meta.zones.length, 22);
  assert.ok(meta.units.some((unit) => unit.id === 'nanoseconds'));

  const result = (await devkit['dev.timestamp']({ input: '1700000000', unit: 'auto', timeZone: 'Asia/Shanghai' })).result;
  assert.equal(result.unit, 'seconds');
  assert.equal(result.zone.time, '2023-11-15 06:13:20.000');
  assert.equal(result.zone.offset, 'UTC+08:00');
  assert.equal(result.zones.length, 14);
  assert.ok(result.zones.some((zone) => zone.id === 'Asia/Tokyo' && zone.offset === 'UTC+09:00'));

  const span = await devkit['dev.timestamp.span']({
    start: '2026-01-01T00:00:00Z', end: '2026-01-02T12:00:00Z', timeZone: 'UTC'
  });
  assert.equal(span.diff.days, 1);
  assert.equal(span.diff.hours, 36);
  assert.equal(span.diff.breakdown.hours, 12);
  const reverse = await devkit['dev.timestamp.span']({ start: '2026-01-02T00:00:00Z', end: '2026-01-01T00:00:00Z', timeZone: 'UTC' });
  assert.equal(reverse.diff.negative, true);
  assert.equal(reverse.diff.seconds, 86400);
});

test('devkit: 正则命名分组、替换、分割与 31 条分类库', async () => {
  const lib = await devkit['dev.regexLibrary']();
  assert.equal(lib.library.length, 31);
  assert.equal(lib.categories.length, 5);
  assert.equal(lib.tokens.length, 29);
  assert.equal(lib.templateTokens.length, 4);
  assert.equal(lib.flags.length, 7);
  assert.ok(lib.flags.some((flag) => flag.flag === 'i' && flag.title));

  const match = await devkit['dev.regex']({ pattern: '(?<word>[A-Za-z]+)', flags: 'i', mode: 'match', text: 'abc DEF' });
  assert.equal(match.count, 2);
  assert.equal(match.matches[0].namedEntries[0].name, 'word');
  assert.equal(match.matches[1].value, 'DEF');
  assert.equal(match.patternInfo.named, 1);

  const replace = await devkit['dev.regex']({ pattern: '(\\d+)', flags: '', mode: 'replace', replacement: '[$1]', text: 'a1 b22' });
  assert.equal(replace.output, 'a[1] b[22]');
  assert.equal(replace.count, 2);

  const split = await devkit['dev.regex']({ pattern: '[,;]', flags: '', mode: 'split', text: 'a,b;c' });
  assert.deepEqual(split.parts, ['a', 'b', 'c']);

  await assert.rejects(() => devkit['dev.regex']({ pattern: '(abc', flags: '', mode: 'match', text: 'x' }), /正则|括号|Invalid|Unterminated/);
});

test('devkit: Cron 元数据、按周期生成与 Port 预设', async () => {
  const meta = await devkit['dev.cron.meta']();
  assert.equal(meta.presets.length, 14);
  assert.equal(meta.periods.length, 6);
  assert.equal(meta.zones.length, 6);
  assert.ok(meta.localZone);

  const built = await devkit['dev.cron.build']({ period: 'weekly', weekday: 5, hour: 9, minute: 0 });
  assert.equal(built.expression, '0 9 * * 5');
  const monthly = await devkit['dev.cron.build']({ period: 'monthly', dayOfMonth: 15, hour: 8, minute: 30 });
  assert.equal(monthly.expression, '30 8 15 * *');

  const groups = await devkit['dev.port.groups']();
  assert.equal(groups.groups.length, 6);
  assert.ok(groups.groups.every((group) => group.ports.length > 0 && group.title));
  assert.ok(Object.keys(groups.services).length > 50);
  assert.ok(groups.groups.some((group) => group.id === 'web' && group.ports.includes(443)));
});

test('devkit: 时间戳中文/仅时间/字面量解析与结果字段', async () => {
  const meta = await devkit['dev.timestamp.meta']();
  assert.equal(meta.zones.length, 22);
  assert.equal(meta.cities.length, 14);

  const chinese = (await devkit['dev.timestamp']({
    input: '2026年12月17日 18:00', unit: 'auto', timeZone: 'Asia/Shanghai'
  })).result;
  assert.equal(chinese.display.isoOffset, '2026-12-17T18:00:00.000+08:00');
  assert.match(chinese.display.chinese, /^2026年12月17日/);
  assert.match(chinese.display.rfc2822, /\+0800$/);
  assert.match(chinese.display.http, /GMT$/);
  assert.equal(chinese.display.sql, '2026-12-17 10:00:00.000');
  assert.match(chinese.display.calendar, /闰年|平年/);
  assert.equal(chinese.zone.id, 'Asia/Shanghai');

  const timeOnly = (await devkit['dev.timestamp']({
    input: '18:30', unit: 'auto', timeZone: 'Asia/Shanghai'
  })).result;
  assert.match(timeOnly.zone.time, / 18:30:00\.000$/);

  const now = (await devkit['dev.timestamp']({ input: 'now', unit: 'auto', timeZone: 'UTC' })).result;
  assert.equal(now.display.selectedZone, 'UTC');

  const span = await devkit['dev.timestamp.span']({
    start: '2026-01-02T00:00:00Z', end: '2026-01-01T00:00:00Z', timeZone: 'UTC'
  });
  assert.equal(span.diff.signed.seconds, -86400);
  assert.equal(span.diff.decimalText, '-86400.000 秒');
});

test('devkit: 正则 x/w 标志与 \\1/\\n/\\t 替换模板', async () => {
  const lib = await devkit['dev.regexLibrary']();
  assert.ok(lib.flags.some((flag) => flag.flag === 'x'));
  assert.ok(lib.flags.some((flag) => flag.flag === 'w'));

  const extended = await devkit['dev.regex']({
    pattern: 'a b # 行内注释\n c', flags: 'x', mode: 'match', text: 'abc'
  });
  assert.equal(extended.count, 1);

  const unicodeWord = await devkit['dev.regex']({
    pattern: '\\b猫\\b', flags: 'w', mode: 'match', text: '猫 猫咪'
  });
  assert.equal(unicodeWord.count, 1);
  assert.equal(unicodeWord.matches[0].value, '猫');

  const replace = await devkit['dev.regex']({
    pattern: '(\\d+)', flags: '', mode: 'replace', replacement: '[$1]\\n\\t', text: 'a1 b22'
  });
  assert.equal(replace.output, 'a[1]\n\t b[22]\n\t');
});

test('calendar: 中文公历写法与含起点工作日计数', async () => {
  const info = await calendar['calendar.solarToLunar']({ date: '2026-12-17' });
  assert.equal(info.solar.cjk, '2026 年 12 月 17 日');
  assert.ok(info.currentJieQi && info.currentJieQi.name);

  const result = await calendar['calendar.workday']({ date: '2026-01-02', count: 3 });
  assert.equal(result.result.date, '2026-01-06');
  assert.equal(result.inclusiveWorkdays, 3);
  const reversed = await calendar['calendar.workday']({ date: '2026-01-06', count: -3 });
  assert.equal(reversed.inclusiveWorkdays, 3);
});
