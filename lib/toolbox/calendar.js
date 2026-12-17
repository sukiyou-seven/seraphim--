'use strict';

/**
 * 日历与日期工具。
 *
 * 纯日期运算一律走 JDN（格里高利历，无时区），农历 / 节气 / 节日由
 * lunar-javascript 提供。所有 action 都包在 try/catch 里返回可读的中文错误，
 * 方便渲染层直接展示。
 */

const { Solar, Lunar, LunarYear } = require('lunar-javascript');
const cron = require('./cron-engine');

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;
const MAX_DIFF_DAYS = 200000;
const WEEK_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const LUNAR_MONTH_NAMES = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];
const LUNAR_DAY_NAMES = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十', '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];

const SOLAR_FESTIVALS = {
  '01-01': '元旦',
  '02-14': '情人节',
  '03-08': '妇女节',
  '03-12': '植树节',
  '05-01': '劳动节',
  '05-04': '青年节',
  '06-01': '儿童节',
  '07-01': '建党节',
  '08-01': '建军节',
  '09-10': '教师节',
  '10-01': '国庆节',
  '12-24': '平安夜',
  '12-25': '圣诞节',
};

const LUNAR_FESTIVALS = {
  '1-1': '春节',
  '1-15': '元宵节',
  '2-2': '龙抬头',
  '5-5': '端午节',
  '7-7': '七夕',
  '7-15': '中元节',
  '8-15': '中秋节',
  '9-9': '重阳节',
  '12-8': '腊八节',
  '12-23': '小年',
};

function pad2(value) {
  return String(value).padStart(2, '0');
}

function isInteger(value) {
  return typeof value === 'number' && Number.isFinite(value) && Math.floor(value) === value;
}

function toInt(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || Math.floor(n) !== n) {
    throw new Error(`${label} 必须是整数`);
  }
  return n;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function julianDay(year, month, day) {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return day + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
}

function fromJulianDay(jdn) {
  const a = jdn + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const day = e - Math.floor((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * Math.floor(m / 10);
  const year = 100 * b + d - 4800 + Math.floor(m / 10);
  return { year, month, day };
}

function weekdayOf(year, month, day) {
  return ((julianDay(year, month, day) + 1) % 7) + 1; // 1=周日 … 7=周六
}

function makeDate(year, month, day) {
  const text = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
  return {
    year,
    month,
    day,
    date: text,
    cjk: `${year} 年 ${month} 月 ${day} 日`,
    weekday: weekdayOf(year, month, day),
    weekdayName: WEEK_NAMES[weekdayOf(year, month, day) - 1],
  };
}

function validateDate(year, month, day, label = '日期') {
  if (!isInteger(year) || year < 1 || year > 9999) throw new Error(`${label}年份不合法`);
  if (!isInteger(month) || month < 1 || month > 12) throw new Error(`${label}月份不合法`);
  if (!isInteger(day) || day < 1 || day > daysInMonth(year, month)) {
    throw new Error(`${label}不合法：${year} 年 ${month} 月没有 ${day} 日`);
  }
  return makeDate(year, month, day);
}

function parseDateInput(input, label = '日期') {
  if (input === undefined || input === null || input === '') throw new Error(`请填写${label}`);
  if (typeof input === 'object') {
    return validateDate(Number(input.year), Number(input.month), Number(input.day), label);
  }
  const text = String(input).trim();
  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (!match) match = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!match) throw new Error(`${label}格式不对，示例：2026-02-17`);
  return validateDate(Number(match[1]), Number(match[2]), Number(match[3]), label);
}

function assertLunarRange(year, label = '年份') {
  if (!isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    throw new Error(`${label}超出范围，仅支持 ${MIN_YEAR}–${MAX_YEAR} 年`);
  }
}

/* ------------------------------ 节日与节气 ------------------------------ */

function pushFestival(list, seen, name) {
  if (!name) return;
  const normalized = name === '元旦节' ? '元旦' : name;
  const key = normalized.replace(/节$/, '');
  if (seen.has(key)) return;
  seen.add(key);
  list.push(normalized);
}

function collectFestivals(solar, lunar) {
  const solarList = [];
  const lunarList = [];
  const solarSeen = new Set();
  const lunarSeen = new Set();
  const solarKey = `${pad2(solar.getMonth())}-${pad2(solar.getDay())}`;
  const lunarMonth = Math.abs(lunar.getMonth());
  const lunarKey = `${lunarMonth}-${lunar.getDay()}`;
  if (SOLAR_FESTIVALS[solarKey]) pushFestival(solarList, solarSeen, SOLAR_FESTIVALS[solarKey]);
  if (lunar.getMonth() > 0 && LUNAR_FESTIVALS[lunarKey]) pushFestival(lunarList, lunarSeen, LUNAR_FESTIVALS[lunarKey]);
  for (const name of solar.getFestivals() || []) pushFestival(solarList, solarSeen, name);
  for (const name of lunar.getFestivals() || []) pushFestival(lunarList, lunarSeen, name);
  const all = [];
  const allSeen = new Set();
  for (const name of solarList) pushFestival(all, allSeen, name);
  for (const name of lunarList) pushFestival(all, allSeen, name);
  return { solarList, lunarList, all };
}

function termPayload(name, dateTime, now) {
  const timestamp = Date.parse(`${dateTime.replace(' ', 'T')}+08:00`);
  const countdownMs = timestamp - now;
  return {
    name,
    date: dateTime.slice(0, 10),
    time: dateTime.slice(11, 19),
    dateTime,
    timestamp,
    countdownMs,
    countdownText: formatCountdown(countdownMs),
  };
}

function formatCountdown(ms) {
  if (!Number.isFinite(ms)) return '';
  const abs = Math.abs(ms);
  const days = Math.floor(abs / 86400000);
  const hours = Math.floor((abs % 86400000) / 3600000);
  const minutes = Math.floor((abs % 3600000) / 60000);
  const seconds = Math.floor((abs % 60000) / 1000);
  const text = days > 0 ? `${days} 天 ${hours} 小时 ${minutes} 分` : hours > 0 ? `${hours} 小时 ${minutes} 分 ${seconds} 秒` : `${minutes} 分 ${seconds} 秒`;
  return ms >= 0 ? text : `已过去 ${text}`;
}

function jieQiYear(year, now = Date.now()) {
  assertLunarRange(year);
  const map = new Map();
  for (const probe of [year, year + 1]) {
    let table;
    try {
      table = Solar.fromYmd(probe, 6, 15).getLunar().getJieQiTable();
    } catch (error) {
      continue;
    }
    for (const [key, solar] of Object.entries(table || {})) {
      if (!/^[\u4e00-\u9fff]+$/.test(key)) continue;
      if (solar.getYear() !== year) continue;
      if (!map.has(key)) map.set(key, solar.toYmdHms());
    }
  }
  const list = Array.from(map.entries())
    .map(([name, dateTime]) => termPayload(name, dateTime, now))
    .sort((left, right) => left.timestamp - right.timestamp);
  return list;
}

/* ------------------------------ 公历 ↔ 农历 ------------------------------ */

function lunarInfo(lunar, solar, now) {
  const month = lunar.getMonth();
  const festivals = collectFestivals(solar, lunar);
  const jieQi = lunar.getJieQi() || null;
  const nextRaw = lunar.getNextJieQi(true);
  const prevRaw = lunar.getPrevJieQi();
  const next = nextRaw ? termPayload(nextRaw.getName(), nextRaw.getSolar().toYmdHms(), now) : null;
  const prev = prevRaw ? termPayload(prevRaw.getName(), prevRaw.getSolar().toYmdHms(), now) : null;
  const current = jieQi ? termPayload(jieQi, solar.toYmdHms(), now) : prev;
  const tags = festivals.all.map((label) => ({ type: 'festival', label }));
  if (jieQi) tags.push({ type: 'jieqi', label: jieQi });
  return {
    lunar: {
      year: lunar.getYear(),
      month,
      monthAbs: Math.abs(month),
      day: lunar.getDay(),
      isLeap: month < 0,
      monthName: `${lunar.getMonthInChinese()}月`,
      dayName: lunar.getDayInChinese(),
      yearGanZhi: lunar.getYearInGanZhi(),
      yearGan: lunar.getYearGan(),
      yearZhi: lunar.getYearZhi(),
      shengXiao: lunar.getYearShengXiao(),
      yearInChinese: lunar.getYearInChinese(),
      shortText: `${lunar.getYearInGanZhi()}年 ${lunar.getMonthInChinese()}月${lunar.getDayInChinese()}`,
      festivals: festivals.lunarList,
    },
    solarFestivals: festivals.solarList,
    festivals: festivals.all,
    tags,
    jieQi,
    currentJieQi: current,
    nextJieQi: next,
    prevJieQi: prev,
  };
}

function solarToLunar(payload = {}) {
  const date = parseDateInput(payload.date ?? payload, '公历日期');
  if (date.year < MIN_YEAR || date.year > MAX_YEAR) {
    throw new Error(`公历转农历仅支持 ${MIN_YEAR}–${MAX_YEAR} 年`);
  }
  const now = Number.isFinite(Number(payload.now)) && payload.now !== undefined && payload.now !== null ? Number(payload.now) : Date.now();
  const solar = Solar.fromYmd(date.year, date.month, date.day);
  const lunar = solar.getLunar();
  const info = lunarInfo(lunar, solar, now);
  const roundTrip = lunar.getSolar();
  const verify = {
    ok: roundTrip.getYear() === date.year && roundTrip.getMonth() === date.month && roundTrip.getDay() === date.day,
    expected: { year: date.year, month: date.month, day: date.day },
    actual: { year: roundTrip.getYear(), month: roundTrip.getMonth(), day: roundTrip.getDay() },
    roundTripText: `${info.lunar.yearGanZhi}年 ${info.lunar.monthName}${info.lunar.dayName} → ${roundTrip.toYmd()}`,
  };
  return {
    ...info,
    solar: {
      ...date,
      xingZuo: solar.getXingZuo(),
      weekInChinese: solar.getWeekInChinese(),
      festivals: info.solarFestivals,
    },
    verify,
    yearJieQi: jieQiYear(date.year, now),
  };
}

function lunarMonths(payload = {}) {
  const year = toInt(payload.year, '农历年份');
  assertLunarRange(year);
  const lunarYear = LunarYear.fromYear(year);
  const rawMonths = lunarYear.getMonths() || [];
  const startIndex = rawMonths.findIndex((item) => Math.abs(item.getMonth()) === 1);
  const months = (startIndex >= 0 ? rawMonths.slice(startIndex) : rawMonths).map((item) => {
    const month = item.getMonth();
    const abs = Math.abs(month);
    return {
      value: month,
      month: abs,
      isLeap: month < 0,
      name: `${month < 0 ? '闰' : ''}${LUNAR_MONTH_NAMES[abs - 1]}月`,
      days: item.getDayCount(),
    };
  });
  return { year, leapMonth: lunarYear.getLeapMonth() || 0, months, dayNames: LUNAR_DAY_NAMES };
}

function lunarToSolar(payload = {}) {
  const year = toInt(payload.year, '农历年份');
  assertLunarRange(year);
  let month = toInt(payload.month, '农历月份');
  let isLeap = payload.isLeap === true || payload.leap === true;
  if (month < 0) {
    isLeap = true;
    month = -month;
  }
  if (month < 1 || month > 12) throw new Error('农历月份应在 1–12 之间');
  const day = toInt(payload.day, '农历日');
  if (day < 1 || day > 30) throw new Error('农历日应在 1–30 之间');
  const lunarYear = LunarYear.fromYear(year);
  if (isLeap && lunarYear.getLeapMonth() !== month) {
    const leap = lunarYear.getLeapMonth();
    throw new Error(leap ? `${year} 年没有闰${LUNAR_MONTH_NAMES[month - 1]}月（该年闰${LUNAR_MONTH_NAMES[leap - 1]}月）` : `${year} 年没有闰月`);
  }
  const monthObj = lunarYear.getMonth(isLeap ? -month : month);
  if (!monthObj) throw new Error(`${year} 年没有该农历月份`);
  const maxDay = monthObj.getDayCount();
  if (day > maxDay) {
    throw new Error(`${year} 年${isLeap ? '闰' : ''}${LUNAR_MONTH_NAMES[month - 1]}月只有 ${maxDay} 天`);
  }
  const lunar = Lunar.fromYmd(year, isLeap ? -month : month, day);
  const solar = lunar.getSolar();
  const now = payload.now !== undefined && payload.now !== null && Number.isFinite(Number(payload.now)) ? Number(payload.now) : Date.now();
  const date = makeDate(solar.getYear(), solar.getMonth(), solar.getDay());
  const roundTrip = solar.getLunar();
  const verify = {
    ok:
      roundTrip.getYear() === year &&
      roundTrip.getMonth() === (isLeap ? -month : month) &&
      roundTrip.getDay() === day,
    expected: { year, month: isLeap ? -month : month, day },
    actual: { year: roundTrip.getYear(), month: roundTrip.getMonth(), day: roundTrip.getDay() },
    roundTripText: `${date.date} → ${roundTrip.getYearInGanZhi()}年 ${roundTrip.getMonthInChinese()}月${roundTrip.getDayInChinese()}`,
  };
  return {
    lunarInput: { year, month, monthAbs: month, isLeap, day, monthName: `${isLeap ? '闰' : ''}${LUNAR_MONTH_NAMES[month - 1]}月`, dayName: lunar.getDayInChinese() },
    solar: {
      ...date,
      xingZuo: solar.getXingZuo(),
      weekInChinese: solar.getWeekInChinese(),
      text: solar.toYmd(),
    },
    ...lunarInfo(lunar, solar, now),
    verify,
    yearJieQi: jieQiYear(date.year, now),
  };
}

/* ------------------------------ 工作日设置 ------------------------------ */

function parseDateKey(value, label) {
  const match = String(value).trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (!match) throw new Error(`${label}格式不对：${value}（应为 YYYY-MM-DD）`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new Error(`${label}日期不合法：${value}`);
  }
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

function toDateList(input) {
  if (input === undefined || input === null) return [];
  if (Array.isArray(input)) return input;
  return String(input)
    .split(/[\s,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeSettings(input = {}) {
  const weekendInput = input.weekendDays ?? input.weekend ?? [1, 7];
  const weekendDays = [...new Set((Array.isArray(weekendInput) ? weekendInput : toDateList(weekendInput)).map(Number))];
  for (const day of weekendDays) {
    if (!Number.isInteger(day) || day < 1 || day > 7) throw new Error('周末设置应为 1–7 的整数（1=周日 … 7=周六）');
  }
  if (weekendDays.length === 7) throw new Error('周末不能占满一周七天');
  const holidays = [...new Set(toDateList(input.holidays).map((item) => parseDateKey(item, '放假日')))];
  const makeupWorkdays = [...new Set(toDateList(input.makeupWorkdays ?? input.workdays).map((item) => parseDateKey(item, '调休上班日')))];
  const weekendSet = new Set(weekendDays);
  return {
    weekendDays: weekendDays.sort((a, b) => a - b),
    holidays,
    makeupWorkdays,
    holidaySet: new Set(holidays),
    makeupSet: new Set(makeupWorkdays),
    weekendSet,
  };
}

function isRestDay(date, settings) {
  if (settings.holidaySet.has(date.date)) return true;
  if (settings.makeupSet.has(date.date)) return false;
  return settings.weekendSet.has(date.weekday);
}

function settingsPayload(settings) {
  return { weekendDays: settings.weekendDays, holidays: settings.holidays, makeupWorkdays: settings.makeupWorkdays };
}

/* ------------------------------ 日期计算 ------------------------------ */

function addDays(date, days) {
  return fromJulianDay(julianDay(date.year, date.month, date.day) + days);
}

function addMonths(date, months) {
  const total = date.year * 12 + (date.month - 1) + months;
  const year = Math.floor(total / 12);
  const month = total - year * 12 + 1;
  if (year < 1 || year > 9999) throw new Error('计算结果超出支持的年份范围');
  const day = Math.min(date.day, daysInMonth(year, month));
  return { year, month, day, clamped: day !== date.day, originalDay: date.day };
}

function addDateParts(date, { years = 0, months = 0, days = 0 }, label = '日期') {
  let cursor = { year: date.year, month: date.month, day: date.day };
  let clamped = false;
  let originalDay = date.day;
  if (days !== 0) cursor = addDays(cursor, days);
  if (years !== 0 || months !== 0) {
    const shifted = addMonths(cursor, years * 12 + months);
    cursor = { year: shifted.year, month: shifted.month, day: shifted.day };
    clamped = shifted.clamped;
    originalDay = shifted.originalDay;
  }
  const result = validateDate(cursor.year, cursor.month, cursor.day, label);
  return { result, clamped, originalDay };
}

function calendarBreakdown(from, to) {
  const months = (to.year - from.year) * 12 + (to.month - from.month);
  let anchor;
  try {
    anchor = addMonths(from, months);
  } catch (error) {
    anchor = addMonths(from, months > 0 ? months : 0);
  }
  let totalMonths = months;
  let anchorDate = { year: anchor.year, month: anchor.month, day: anchor.day };
  if (julianDay(anchorDate.year, anchorDate.month, anchorDate.day) > julianDay(to.year, to.month, to.day)) {
    totalMonths -= 1;
    const back = addMonths(from, totalMonths);
    anchorDate = { year: back.year, month: back.month, day: back.day };
  }
  if (totalMonths < 0) totalMonths = 0;
  const days = julianDay(to.year, to.month, to.day) - julianDay(anchorDate.year, anchorDate.month, anchorDate.day);
  return { years: Math.floor(totalMonths / 12), months: totalMonths % 12, days };
}

function dateDiff(payload = {}) {
  const start = parseDateInput(payload.start ?? payload.from ?? payload.a, '开始日期');
  const end = parseDateInput(payload.end ?? payload.to ?? payload.b, '结束日期');
  const settings = normalizeSettings(payload);
  const forward = julianDay(start.year, start.month, start.day) <= julianDay(end.year, end.month, end.day);
  const lower = forward ? start : end;
  const upper = forward ? end : start;
  const startJdn = julianDay(lower.year, lower.month, lower.day);
  const endJdn = julianDay(upper.year, upper.month, upper.day);
  const totalDays = endJdn - startJdn;
  if (totalDays > MAX_DIFF_DAYS) throw new Error('日期跨度太大（最多支持 20 万天）');
  let workdays = 0;
  let restDays = 0;
  for (let jdn = startJdn; jdn <= endJdn; jdn += 1) {
    const current = fromJulianDay(jdn);
    const date = makeDate(current.year, current.month, current.day);
    if (isRestDay(date, settings)) restDays += 1;
    else workdays += 1;
  }
  return {
    start,
    end,
    forward,
    totalDays,
    years: calendarBreakdown(lower, upper).years,
    months: calendarBreakdown(lower, upper).months,
    days: calendarBreakdown(lower, upper).days,
    weeks: Math.floor(totalDays / 7),
    remainderDays: totalDays % 7,
    totalHours: totalDays * 24,
    totalMinutes: totalDays * 1440,
    totalSeconds: totalDays * 86400,
    workdays,
    restDays,
    startChinese: start.cjk,
    endChinese: end.cjk,
    rangeChinese: `${start.cjk} → ${end.cjk}`,
    settings: settingsPayload(settings),
  };
}

function dateAdd(payload = {}) {
  const date = parseDateInput(payload.date ?? payload.start, '日期');
  const years = toInt(payload.years ?? 0, '年数');
  const months = toInt(payload.months ?? 0, '月数');
  const days = toInt(payload.days ?? 0, '天数');
  const { result, clamped, originalDay } = addDateParts(date, { years, months, days }, '结果日期');
  return {
    input: date,
    years,
    months,
    days,
    result,
    resultChinese: result.cjk,
    clamped,
    originalDay,
    note: clamped ? `月末修正：${originalDay} 日在该月不存在，已取当月最后一天` : '未发生月末修正',
  };
}

function addWorkdays(from, count, settings) {
  if (count === 0) {
    return { date: from, steps: 0 };
  }
  let remaining = Math.abs(count);
  const step = count > 0 ? 1 : -1;
  const startDate = makeDate(from.year, from.month, from.day);
  let cursor = julianDay(from.year, from.month, from.day);
  let steps = 0;
  if (!isRestDay(startDate, settings)) {
    remaining -= 1;
    if (remaining === 0) return { date: startDate, steps };
  }
  let guard = 0;
  while (remaining > 0) {
    cursor += step;
    steps += 1;
    const current = fromJulianDay(cursor);
    if (current.year < 1 || current.year > 9999) throw new Error('结果超出支持的日期范围');
    const date = makeDate(current.year, current.month, current.day);
    if (!isRestDay(date, settings)) remaining -= 1;
    guard += 1;
    if (guard > 40000) throw new Error('工作日推算超过 40000 步，请检查放假/调休设置');
  }
  const finalDate = fromJulianDay(cursor);
  return { date: makeDate(finalDate.year, finalDate.month, finalDate.day), steps };
}

function workday(payload = {}) {
  const date = parseDateInput(payload.date ?? payload.start, '起始日期');
  const count = toInt(payload.count ?? 0, '工作日数');
  if (count > 100000 || count < -100000) throw new Error('工作日数应在 -100000 到 100000 之间');
  const settings = normalizeSettings(payload);
  const { date: result, steps } = addWorkdays(date, count, settings);
  const low = julianDay(date.year, date.month, date.day) <= julianDay(result.year, result.month, result.day) ? date : result;
  const high = low === date ? result : date;
  let inclusiveWorkdays = 0;
  for (let cursor = julianDay(low.year, low.month, low.day); cursor <= julianDay(high.year, high.month, high.day); cursor += 1) {
    const current = fromJulianDay(cursor);
    if (!isRestDay(makeDate(current.year, current.month, current.day), settings)) inclusiveWorkdays += 1;
  }
  return {
    start: date,
    count,
    result,
    resultChinese: result.cjk,
    steps,
    inclusiveWorkdays,
    settings: settingsPayload(settings),
    rule: count >= 0 ? '向前推算：起点当天若是工作日，计为第 1 个工作日；放假日/调休日优先于周末判断' : '向后推算：起点当天若是工作日，计为第 1 个工作日；放假日/调休日优先于周末判断',
    startIsWorkday: !isRestDay(date, settings),
  };
}

/* ------------------------------ Cron ------------------------------ */

function cronRangePayload(payload = {}) {
  const zones = cron.zoneOptions();
  const presets = cron.PRESETS.map((preset) => ({ ...preset }));
  const periods = cron.PERIODS.map((period) => ({ ...period }));
  return {
    zones,
    presets,
    periods,
    macros: Object.keys(cron.MACROS).map((key) => ({ key, expression: cron.MACROS[key] })),
    weekdays: [
      { value: 0, label: '周日' },
      { value: 1, label: '周一' },
      { value: 2, label: '周二' },
      { value: 3, label: '周三' },
      { value: 4, label: '周四' },
      { value: 5, label: '周五' },
      { value: 6, label: '周六' },
    ],
    defaultTimeZone: 'local',
  };
}

function cronValidate(payload = {}) {
  const expression = String(payload.expression ?? '').trim();
  if (!expression) {
    return { valid: false, expression, error: '请填写 Cron 表达式', fieldErrors: cron.fieldErrors(''), description: '' };
  }
  try {
    const schedule = cron.parse(expression);
    const fieldErrors = cron.fieldErrors(expression);
    return {
      valid: true,
      expression: schedule.expression,
      macro: schedule.macro || null,
      hasSeconds: schedule.hasSeconds,
      description: cron.describe(schedule),
      fields: cron.breakdown(schedule),
      fieldErrors,
      error: null,
    };
  } catch (error) {
    return { valid: false, expression, error: error.message, fieldErrors: cron.fieldErrors(expression), description: '' };
  }
}

function cronNext(payload = {}) {
  const expression = String(payload.expression ?? '').trim();
  if (!expression) throw new Error('请填写 Cron 表达式');
  const schedule = cron.parse(expression);
  const timeZone = cron.resolveTimeZone(payload.timeZone);
  const count = Math.min(Math.max(Number.isFinite(Number(payload.count)) ? Math.trunc(Number(payload.count)) : 6, 1), 20);
  let from = new Date();
  if (payload.from !== undefined && payload.from !== null && payload.from !== '') {
    from = payload.from instanceof Date ? payload.from : new Date(payload.from);
    if (Number.isNaN(from.getTime())) throw new Error('起始时间不合法');
  }
  const fromMs = from.getTime();
  const runs = cron.nextRuns(schedule, from, count, timeZone.name).map((date) => ({
    local: cron.formatInZone(date, timeZone.name),
    iso: date.toISOString(),
    timestamp: date.getTime(),
    relativeMs: date.getTime() - fromMs,
    relative: cron.relativeText(date, from),
    zone: cron.offsetText(date, timeZone.name),
  }));
  return {
    expression: schedule.expression,
    macro: schedule.macro || null,
    hasSeconds: schedule.hasSeconds,
    timeZone: timeZone.name,
    timeZoneLabel: timeZone.label,
    description: cron.describe(schedule),
    fields: cron.breakdown(schedule),
    fieldErrors: cron.fieldErrors(expression),
    from: from.toISOString(),
    runs,
  };
}

function cronBuild(payload = {}) {
  const expression = cron.buildExpression(payload);
  let description = '';
  let valid = false;
  let error = null;
  try {
    description = cron.describe(cron.parse(expression));
    valid = true;
  } catch (err) {
    error = err.message;
  }
  return { expression, description, valid, error, fieldErrors: cron.fieldErrors(expression) };
}

function cronCrontab() {
  return cron.localCrontab();
}

/* ------------------------------ 注册 ------------------------------ */

module.exports = function createCalendarTool() {
  return {
    'calendar.solarToLunar': async (payload) => solarToLunar(payload || {}),
    'calendar.lunarToSolar': async (payload) => lunarToSolar(payload || {}),
    'calendar.lunarMonths': async (payload) => lunarMonths(payload || {}),
    'calendar.jieQiYear': async (payload) => {
      const year = toInt(payload && payload.year, '年份');
      const now = payload && payload.now !== undefined && payload.now !== null && Number.isFinite(Number(payload.now)) ? Number(payload.now) : Date.now();
      return { year, terms: jieQiYear(year, now) };
    },
    'calendar.dateDiff': async (payload) => dateDiff(payload || {}),
    'calendar.dateAdd': async (payload) => dateAdd(payload || {}),
    'calendar.workday': async (payload) => workday(payload || {}),
    'calendar.cron': async (payload) => cronNext(payload || {}),
    'calendar.cron.diagnose': async (payload) => cronValidate(payload || {}),
    'calendar.cron.meta': async (payload) => ({ ...cronRangePayload(payload || {}), localZone: cron.localZoneName() }),
    'calendar.cron.build': async (payload) => cronBuild(payload || {}),
    'calendar.cron.crontab': async () => cronCrontab(),
  };
};

// 供其他模块 / 测试直接调用的纯函数
module.exports.internals = {
  julianDay,
  fromJulianDay,
  weekdayOf,
  makeDate,
  parseDateInput,
  solarToLunar,
  lunarToSolar,
  lunarMonths,
  jieQiYear,
  dateDiff,
  dateAdd,
  workday,
  normalizeSettings,
  isRestDay,
  addWorkdays,
  calendarBreakdown,
  cronNext,
  cronValidate,
  cronBuild,
};
