// Cron 表达式引擎：5/6 段、@ 宏、Quartz 扩展、时区与下一次触发时间。
// Calendar 与 DevKit 共用。字段解析与语义尽量贴近 Vixie cron + Quartz：
// 周字段 0 和 7 都表示周日；日与周都限定时取「或」。
const { execFile } = require('node:child_process');

const MACROS = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *'
};

const MONTH_NAMES = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12
};
const WEEKDAY_NAMES = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };

const PRESETS = [
  { id: 'every-minute', title: '每分钟', expression: '* * * * *', note: '压测或本地调试常用' },
  { id: 'every-5', title: '每 5 分钟', expression: '*/5 * * * *', note: '轻量轮询' },
  { id: 'every-30', title: '每 30 分钟', expression: '*/30 * * * *', note: '半小时一次' },
  { id: 'hourly', title: '每小时', expression: '0 * * * *', note: '整点触发' },
  { id: 'daily-midnight', title: '每天 0 点', expression: '0 0 * * *', note: '日报、清缓存' },
  { id: 'daily-9', title: '每天 9 点', expression: '0 9 * * *', note: '早间任务' },
  { id: 'workday-9', title: '工作日 9 点', expression: '0 9 * * 1-5', note: '只在周一到周五' },
  { id: 'weekly-monday', title: '每周一 9 点', expression: '0 9 * * 1', note: '周会提醒' },
  { id: 'biweekly', title: '每两周一次', expression: '0 9 */14 * *', note: '按日期隔 14 天' },
  { id: 'monthly-first', title: '每月 1 日', expression: '0 0 1 * *', note: '月度结算' },
  { id: 'monthly-15', title: '每月 15 日', expression: '0 0 15 * *', note: '月中任务' },
  { id: 'quarterly', title: '每季度首日', expression: '0 0 1 1,4,7,10 *', note: '季度报表' },
  { id: 'yearly', title: '每年 1 月 1 日', expression: '0 0 1 1 *', note: '年度任务' },
  { id: 'nightly-3', title: '每天凌晨 3 点', expression: '0 3 * * *', note: '备份' }
];

const PERIODS = [
  { id: 'everyNMinutes', title: '每 N 分钟' },
  { id: 'hourly', title: '每小时' },
  { id: 'daily', title: '每天' },
  { id: 'weekly', title: '每周' },
  { id: 'monthly', title: '每月' },
  { id: 'workdays', title: '工作日' }
];

const WEEKDAY_TEXT = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const MONTH_TEXT = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];

// ---------- 时区工具 ----------
const formatterCache = new Map();
function formatterFor(timeZone) {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}
function resolveTimeZone(timeZone) {
  const name = !timeZone || timeZone === 'local' ? Intl.DateTimeFormat().resolvedOptions().timeZone : String(timeZone);
  try {
    formatterFor(name);
    return { name, label: zoneLabel(name) };
  } catch {
    throw new Error(`不认识的时区：${timeZone}`);
  }
}
function localZoneName() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}
function zoneOptions() {
  const local = localZoneName();
  return [
    { id: 'Asia/Shanghai', label: '上海（UTC+8）' },
    { id: 'UTC', label: 'UTC' },
    { id: 'Asia/Tokyo', label: '东京（UTC+9）' },
    { id: 'America/New_York', label: '纽约（含夏令时）' },
    { id: 'Europe/London', label: '伦敦（含夏令时）' },
    { id: 'local', label: `本机（${local}）` }
  ];
}
function zoneLabel(name) {
  if (name === 'Asia/Shanghai') return '上海（UTC+8）';
  if (name === 'UTC' || name === 'Etc/UTC') return 'UTC';
  if (name === 'Asia/Tokyo') return '东京（UTC+9）';
  if (name === 'America/New_York') return '纽约';
  if (name === 'Europe/London') return '伦敦';
  return `${name}（本机）`;
}
function zoneParts(date, timeZone) {
  const parts = {};
  for (const part of formatterFor(timeZone).formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return parts;
}
function zoneOffsetMs(date, timeZone) {
  const p = zoneParts(date, timeZone);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUTC - Math.floor(date.getTime() / 1000) * 1000;
}
function zonedTimeToUtc(year, month, day, hour, minute, second, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second || 0);
  let stamp = guess - zoneOffsetMs(new Date(guess), timeZone);
  const second2 = guess - zoneOffsetMs(new Date(stamp), timeZone);
  if (second2 !== stamp) stamp = second2;
  return new Date(stamp);
}
const pad = (value, length = 2) => String(value).padStart(length, '0');
function formatInZone(date, timeZone, withMs = false) {
  let zone = timeZone;
  try { zone = resolveTimeZone(timeZone).name; } catch { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; }
  const p = zoneParts(date, zone);
  const ms = withMs ? `.${pad(date.getMilliseconds(), 3)}` : '';
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${ms}`;
}
function offsetText(date, timeZone) {
  const zone = resolveTimeZone(timeZone).name;
  const minutes = Math.round(zoneOffsetMs(date, zone) / 60000);
  const sign = minutes >= 0 ? '+' : '-';
  const abs = Math.abs(minutes);
  return `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

// ---------- 字段解析 ----------
function badValue(name, token, reason) {
  return new Error(`${name}字段的「${token}」有问题：${reason}`);
}
function outOfRange(name, value, low, high) {
  return new Error(`${name}字段的 ${value} 超出范围 ${low}-${high}`);
}
function parseSpecial(text, name, low, high, normalizeWeekday) {
  const fail = (reason) => badValue(name, text, reason);
  if (normalizeWeekday) {
    const hashIndex = text.indexOf('#');
    if (hashIndex >= 0) {
      const left = text.slice(0, hashIndex);
      const right = text.slice(hashIndex + 1);
      const weekday = Number(left);
      if (!/^\d+$/.test(left) || weekday < 0 || weekday > 7) throw fail('# 前面得是 0-7 的周几');
      const nth = Number(right);
      if (!/^\d+$/.test(right) || nth < 1 || nth > 5) throw fail('# 后面得是 1-5（当月第几个）');
      return { type: 'nthWeekday', weekday: weekday === 7 ? 0 : weekday, nth };
    }
    if (text.length > 1 && text.endsWith('L')) {
      const weekday = Number(text.slice(0, -1));
      if (/^\d+$/.test(text.slice(0, -1)) && weekday >= 0 && weekday <= 7) {
        return { type: 'lastWeekdayOf', weekday: weekday === 7 ? 0 : weekday };
      }
    }
  }
  if (low < 1) return null;
  if (text === 'L') return { type: 'lastDay' };
  if (text === 'LW') return { type: 'lastWeekday' };
  if (text.startsWith('L-')) {
    const rest = text.slice(2);
    if (/^\d+$/.test(rest)) {
      const offset = Number(rest);
      if (offset < 0 || offset > 30) throw fail('L- 后面的偏移得在 0-30');
      return { type: 'lastDayMinus', offset };
    }
    return null;
  }
  if (text.endsWith('W')) {
    const dayText = text.slice(0, -1);
    if (/^\d+$/.test(dayText)) {
      const day = Number(dayText);
      if (day < 1 || day > 31) throw fail('W 前面得是 1-31 的日期');
      return { type: 'nearestWeekday', day };
    }
  }
  return null;
}
function parseField(raw, name, low, high, options = {}) {
  let text = String(raw).trim().toUpperCase();
  if (!text) throw badValue(name, raw, '空字段');
  if (text === '?') text = '*';
  const special = parseSpecial(text, name, low, high, !!options.normalizeWeekday);
  if (special) return { raw: String(raw), values: new Set(), wildcard: false, step: null, special };
  if (options.names) {
    for (const [key, value] of Object.entries(options.names)) {
      text = text.split(key).join(String(value));
    }
  }
  const wildcard = text === '*';
  const values = new Set();
  let step = null;
  for (const token of text.split(',')) {
    if (!token) throw badValue(name, raw, '有空的一段');
    let segment = token;
    let segmentStep = null;
    const slashIndex = segment.indexOf('/');
    if (slashIndex >= 0) {
      const stepText = segment.slice(slashIndex + 1);
      segment = segment.slice(0, slashIndex);
      const parsedStep = Number(stepText);
      if (!/^\d+$/.test(stepText) || parsedStep <= 0) throw badValue(name, token, '步长得是正整数');
      segmentStep = parsedStep;
      step = parsedStep;
    }
    let lower;
    let upper;
    if (segment === '*') {
      lower = low;
      upper = high === 7 ? 6 : high; // 周字段 * 本身不包含 7
    } else if (segment.includes('-') && segment.indexOf('-') > 0) {
      const dash = segment.indexOf('-');
      const lowerText = segment.slice(0, dash);
      const upperText = segment.slice(dash + 1);
      const hasSecondDash = upperText.includes('-');
      if (hasSecondDash || !/^\d+$/.test(lowerText) || !/^\d+$/.test(upperText)) throw badValue(name, token, '区间得是数字');
      lower = Number(lowerText);
      upper = Number(upperText);
    } else {
      if (!/^\d+$/.test(segment)) throw badValue(name, token, '认不出这个值');
      lower = Number(segment);
      upper = segmentStep === null ? lower : (high === 7 ? 6 : high);
    }
    if (lower < low || lower > high || upper > high || lower > upper) {
      throw outOfRange(name, lower < low ? lower : (upper > high ? upper : lower), low, high);
    }
    const stride = segmentStep ?? 1;
    for (let value = lower; value <= upper; value += stride) values.add(value);
  }
  if (!values.size) throw badValue(name, raw, '展开后没有任何取值');
  if (options.normalizeWeekday && values.has(7)) {
    values.delete(7);
    values.add(0);
  }
  return { raw: String(raw), values, wildcard, step, special: null };
}

function parse(expression) {
  const text = String(expression ?? '').trim().toLowerCase();
  if (!text) throw new Error('Cron 表达式不能为空');
  let macro = null;
  let body = text;
  if (text.startsWith('@')) {
    const key = text.split(/\s+/)[0];
    if (!MACROS[key]) throw new Error(`不认识的宏：${key}`);
    macro = key;
    body = MACROS[key];
  }
  const parts = body.split(/\s+/).filter(Boolean);
  if (parts.length !== 5 && parts.length !== 6) {
    throw new Error(`Cron 表达式需要 5 或 6 段，收到 ${parts.length} 段`);
  }
  const hasSeconds = parts.length === 6;
  let index = 0;
  let second = null;
  if (hasSeconds) {
    second = parseField(parts[index], '秒', 0, 59);
    index += 1;
  }
  const minute = parseField(parts[index], '分', 0, 59);
  const hour = parseField(parts[index + 1], '时', 0, 23);
  const day = parseField(parts[index + 2], '日', 1, 31);
  const month = parseField(parts[index + 3], '月', 1, 12, { names: MONTH_NAMES });
  const weekday = parseField(parts[index + 4], '周', 0, 7, { names: WEEKDAY_NAMES, normalizeWeekday: true });
  return { expression: text, macro, hasSeconds, second, minute, hour, day, month, weekday };
}

function fieldErrors(raw) {
  const text = String(raw ?? '').trim().toLowerCase();
  if (!text) return ['Cron 表达式不能为空'];
  let body = text;
  if (text.startsWith('@')) {
    const key = text.split(/\s+/)[0];
    if (!MACROS[key]) return [`不认识的宏：${key}`];
    body = MACROS[key];
  }
  const parts = body.split(/\s+/).filter(Boolean);
  if (parts.length !== 5 && parts.length !== 6) {
    return [`Cron 表达式需要 5 或 6 段，收到 ${parts.length} 段`];
  }
  const specs = [];
  if (parts.length === 6) specs.push({ name: '秒', low: 0, high: 59 });
  specs.push({ name: '分', low: 0, high: 59 });
  specs.push({ name: '时', low: 0, high: 23 });
  specs.push({ name: '日', low: 1, high: 31 });
  specs.push({ name: '月', low: 1, high: 12, options: { names: MONTH_NAMES } });
  specs.push({ name: '周', low: 0, high: 7, options: { names: WEEKDAY_NAMES, normalizeWeekday: true } });
  return parts
    .map((part, index) => {
      const spec = specs[index];
      try {
        parseField(part, spec.name, spec.low, spec.high, spec.options);
        return null;
      } catch (error) {
        return error.message;
      }
    })
    .filter(Boolean);
}

// ---------- 匹配 ----------
function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}
function daysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month)) return 30;
  return 31;
}
function weekdayOfDate(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}
function nearestWeekday(day, year, month) {
  const lastDay = daysInMonth(year, month);
  const weekday = weekdayOfDate(year, month, day);
  if (weekday === 0) return day + 1 <= lastDay ? day + 1 : day - 2;
  if (weekday === 6) return day - 1 >= 1 ? day - 1 : day + 2;
  return day;
}
function dayValues(field, year, month) {
  if (field.special) {
    const lastDay = daysInMonth(year, month);
    switch (field.special.type) {
      case 'lastDay': return new Set([lastDay]);
      case 'lastDayMinus': return new Set([Math.max(1, lastDay - field.special.offset)]);
      case 'lastWeekday': return new Set([nearestWeekday(lastDay, year, month)]);
      case 'nearestWeekday': {
        const day = Math.min(field.special.day, lastDay);
        return new Set([nearestWeekday(day, year, month)]);
      }
      default: return null;
    }
  }
  if (field.wildcard) return null;
  const total = daysInMonth(year, month);
  const result = new Set();
  for (const value of field.values) if (value >= 1 && value <= total) result.add(value);
  return result;
}
function weekdayValues(field, year, month) {
  if (field.special) {
    const lastDay = daysInMonth(year, month);
    if (field.special.type === 'lastWeekdayOf') {
      const weekdayOfLast = weekdayOfDate(year, month, lastDay);
      const back = (weekdayOfLast - field.special.weekday + 7) % 7;
      return new Set([lastDay - back]);
    }
    if (field.special.type === 'nthWeekday') {
      const weekdayOfFirst = weekdayOfDate(year, month, 1);
      const day = 1 + ((field.special.weekday - weekdayOfFirst + 7) % 7) + (field.special.nth - 1) * 7;
      return new Set(day <= lastDay ? [day] : []);
    }
    return null;
  }
  if (field.wildcard) return null;
  const total = daysInMonth(year, month);
  const result = new Set();
  for (let day = 1; day <= total; day += 1) {
    if (field.values.has(weekdayOfDate(year, month, day))) result.add(day);
  }
  return result;
}
function dayMatches(schedule, year, month, day) {
  const daySet = dayValues(schedule.day, year, month);
  const weekSet = weekdayValues(schedule.weekday, year, month);
  const dayOK = daySet ? daySet.has(day) : true;
  const weekOK = weekSet ? weekSet.has(day) : true;
  if (daySet && weekSet) return dayOK || weekOK;
  return dayOK && weekOK;
}

function nextRuns(schedule, after, count = 6, timeZone) {
  const zone = resolveTimeZone(timeZone).name;
  const from = after instanceof Date ? after : new Date(after);
  if (Number.isNaN(from.getTime())) throw new Error('起始时间不合法');
  const fromMs = from.getTime();
  const limit = Math.max(1, Math.min(100, Number(count) || 6));
  const seconds = schedule.hasSeconds ? [...schedule.second.values].sort((a, b) => a - b) : [0];
  const minutes = [...schedule.minute.values].sort((a, b) => a - b);
  const hours = [...schedule.hour.values].sort((a, b) => a - b);
  const start = zoneParts(from, zone);
  const base = Date.UTC(start.year, start.month - 1, start.day);
  const maxDays = 366 * 30 + 8;
  const results = [];
  const seen = new Set();
  for (let offset = 0; offset <= maxDays && results.length < limit; offset += 1) {
    const date = new Date(base + offset * 86400000);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    if (!schedule.month.values.has(month)) continue;
    if (!dayMatches(schedule, year, month, day)) continue;
    for (const hour of hours) {
      if (results.length >= limit) break;
      for (const minute of minutes) {
        if (results.length >= limit) break;
        for (const second of seconds) {
          if (results.length >= limit) break;
          const candidate = zonedTimeToUtc(year, month, day, hour, minute, second, zone);
          const stamp = candidate.getTime();
          if (stamp > fromMs && !seen.has(stamp)) {
            seen.add(stamp);
            results.push(candidate);
          }
        }
      }
    }
  }
  return results;
}

// ---------- 中文描述 ----------
function sortedValues(field) {
  return [...field.values].sort((a, b) => a - b);
}
function isFullRange(field, low, high) {
  return sortedValues(field).length === high - low + 1;
}
function describeDayField(field) {
  if (field.special) {
    switch (field.special.type) {
      case 'lastDay': return '每月最后一天';
      case 'lastDayMinus': return field.special.offset === 0 ? '每月最后一天' : `每月最后一天往前 ${field.special.offset} 天`;
      case 'lastWeekday': return '每月最后一个工作日';
      case 'nearestWeekday': return `每月离 ${field.special.day} 号最近的工作日`;
      default: return '';
    }
  }
  if (field.wildcard) return '';
  const days = sortedValues(field);
  if (days.length > 6) return `每月 ${days.slice(0, 3).join('、')} 日等 ${days.length} 天`;
  return `每月 ${days.map((day) => `${day} 日`).join('、')}`;
}
function describeWeekField(field) {
  if (field.special) {
    if (field.special.type === 'lastWeekdayOf') return `每月最后一个${WEEKDAY_TEXT[field.special.weekday]}`;
    if (field.special.type === 'nthWeekday') return `每月第 ${field.special.nth} 个${WEEKDAY_TEXT[field.special.weekday]}`;
    return '';
  }
  if (field.wildcard) return '';
  const days = sortedValues(field);
  if (days.length === 5 && days.join(',') === '1,2,3,4,5') return '周一到周五';
  if (days.length === 7) return '';
  if (days.length === 1) return `每${WEEKDAY_TEXT[days[0]]}`;
  return days.map((day) => WEEKDAY_TEXT[day]).join('、');
}
function describeTime(schedule) {
  const minute = schedule.minute;
  const hour = schedule.hour;
  const second = schedule.second;
  const minutes = sortedValues(minute);
  const hours = sortedValues(hour);
  const seconds = second ? sortedValues(second) : [0];
  const minuteStep = minute.step && minute.step > 1;
  const hourStep = hour.step && hour.step > 1;
  const secondStep = second && second.step && second.step > 1;
  if (second) {
    // 秒级表达式的描述优先看秒字段
    if (second.wildcard && minute.wildcard && hour.wildcard) return '每秒';
    if (secondStep && second.raw.startsWith('*') && minute.wildcard && hour.wildcard) return `每 ${second.step} 秒`;
    if (minute.wildcard && hour.wildcard) {
      if (second.wildcard) return '每分钟';
      if (seconds.length === 1) return `每分钟的第 ${seconds[0]} 秒`;
      return `每分钟的第 ${seconds.join('、')} 秒`;
    }
  }
  if (minute.wildcard && hour.wildcard) return '每分钟';
  if (minuteStep && minute.raw.startsWith('*') && hour.wildcard) return `每 ${minute.step} 分钟`;
  if (minute.wildcard && hourStep && hour.raw.startsWith('*')) return `每 ${hour.step} 小时`;
  if (hour.wildcard) {
    if (minuteStep && minute.raw.startsWith('*')) return `每 ${minute.step} 分钟`;
    if (minutes.length === 1) return minutes[0] === 0 ? '每小时整点' : `每小时的 ${minutes[0]} 分`;
    return `每小时的第 ${minutes.join('、')} 分`;
  }
  if (minute.wildcard) {
    return `${hours.map((h) => pad(h)).join('、')} 点的每一分钟`;
  }
  const moments = [];
  const total = hours.length * minutes.length;
  for (const h of hours) {
    for (const m of minutes) {
      const suffix = second ? `:${pad(seconds[0])}` : '';
      moments.push(`${pad(h)}:${pad(m)}${suffix}`);
      if (moments.length >= 7) break;
    }
    if (moments.length >= 7) break;
  }
  if (total <= moments.length) return moments.join('、');
  return `${moments.slice(0, 6).join('、')} 等 ${total} 个时刻`;
}
function describe(schedule) {
  const pieces = [];
  if (!schedule.month.wildcard && !isFullRange(schedule.month, 1, 12)) {
    const months = sortedValues(schedule.month);
    pieces.push(months.map((month) => `${month} 月`).join('、'));
  }
  const dayText = describeDayField(schedule.day);
  const weekText = describeWeekField(schedule.weekday);
  if (dayText && weekText) pieces.push(`${dayText}或${weekText}`);
  else if (dayText) pieces.push(dayText);
  else if (weekText) pieces.push(weekText);
  const dateText = pieces.length ? pieces.join(' ') : '每天';
  const timeText = describeTime(schedule);
  if (dateText === '每天' && /^每(秒|分钟|\s*\d+\s*(秒|分钟)|小时)/.test(timeText)) return timeText;
  if (dateText === '每天') return `每天 ${timeText}`;
  return `${dateText} ${timeText}`;
}

function specialText(special) {
  switch (special.type) {
    case 'lastDay': return '当月最后一天';
    case 'lastDayMinus': return special.offset === 0 ? '当月最后一天' : `最后一天往前 ${special.offset} 天`;
    case 'lastWeekday': return '当月最后一个工作日';
    case 'nearestWeekday': return `离 ${special.day} 号最近的工作日`;
    case 'lastWeekdayOf': return `当月最后一个${WEEKDAY_TEXT[special.weekday]}`;
    case 'nthWeekday': return `当月第 ${special.nth} 个${WEEKDAY_TEXT[special.weekday]}`;
    default: return '';
  }
}
function expandField(field, limit = 12) {
  if (field.special) return specialText(field.special);
  if (field.wildcard && field.step === null) return '全部';
  const values = sortedValues(field);
  if (values.length > limit) {
    return `${values.slice(0, limit).join(' ')} … 共 ${values.length} 个`;
  }
  return values.join(' ');
}
function breakdown(schedule) {
  const rows = [];
  if (schedule.second) rows.push({ field: '秒', raw: schedule.second.raw, expanded: expandField(schedule.second), range: '0-59' });
  rows.push({ field: '分', raw: schedule.minute.raw, expanded: expandField(schedule.minute), range: '0-59' });
  rows.push({ field: '时', raw: schedule.hour.raw, expanded: expandField(schedule.hour), range: '0-23' });
  rows.push({ field: '日', raw: schedule.day.raw, expanded: expandField(schedule.day), range: '1-31' });
  rows.push({ field: '月', raw: schedule.month.raw, expanded: expandField(schedule.month), range: '1-12' });
  rows.push({ field: '周', raw: schedule.weekday.raw, expanded: expandField(schedule.weekday), range: '0-7（0 和 7 都是周日）' });
  return rows;
}

function relativeText(date, from = new Date()) {
  const seconds = Math.round((new Date(date).getTime() - new Date(from).getTime()) / 1000);
  if (seconds < 0) return '刚刚';
  if (seconds < 60) return `${seconds} 秒后`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟后`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时 ${minutes % 60} 分钟后`;
  const days = Math.floor(hours / 24);
  if (days < 31) return `${days} 天 ${hours % 24} 小时后`;
  const months = Math.floor(days / 30);
  return `约 ${months} 个月后`;
}

// ---------- 反向生成 ----------
function buildCron(options = {}) {
  const period = String(options.period || 'everyNMinutes');
  const minute = clampInt(options.minute, 0, 59, 0);
  const hour = clampInt(options.hour, 0, 23, 9);
  const interval = clampInt(options.interval, 1, 59, 5);
  const weekday = clampInt(options.weekday, 0, 6, 0);
  const dayOfMonth = clampInt(options.dayOfMonth, 1, 31, 1);
  switch (period) {
    case 'everyNMinutes': return `*/${interval} * * * *`;
    case 'hourly': return `${minute} * * * *`;
    case 'daily': return `${minute} ${hour} * * *`;
    case 'weekly': return `${minute} ${hour} * * ${weekday}`;
    case 'monthly': return `${minute} ${hour} ${dayOfMonth} * *`;
    case 'workdays': return `${minute} ${hour} * * 1-5`;
    default: throw new Error(`不认识的周期：${period}`);
  }
}
function buildExpression(options = {}) {
  return buildCron(options);
}
function clampInt(value, low, high, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(low, Math.min(high, Math.round(number)));
}

// ---------- 本机 crontab（只读） ----------
function parseCrontab(text) {
  const entries = [];
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (/^\w+\s*=/.test(trimmed)) continue;
    const parts = trimmed.split(/\s+/).filter(Boolean);
    if (parts.length < 6) continue;
    if (parts[0].startsWith('@')) {
      entries.push({
        id: entries.length, expression: parts[0],
        command: parts.slice(1).join(' '), raw: trimmed, enabled: true
      });
      continue;
    }
    const firstFive = parts.slice(0, 5);
    const looksFive = firstFive.every((token) => /^[0-9*,\-/?LW#]+$/i.test(token));
    const take = looksFive ? 5 : 6;
    if (parts.length < take + 1) continue;
    entries.push({
      id: entries.length,
      expression: parts.slice(0, take).join(' '),
      command: parts.slice(take).join(' '),
      raw: trimmed,
      enabled: true
    });
  }
  return entries;
}
function localCrontab() {
  if (process.platform === 'win32') {
    return Promise.resolve({ entries: [], raw: '', error: 'Windows 没有 crontab，本机计划任务请用「任务计划程序」查看' });
  }
  return new Promise((resolve) => {
    execFile('/usr/bin/crontab', ['-l'], { timeout: 5000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      const raw = String(stdout || '');
      const errorText = String(stderr || '');
      if (error) {
        if (error.code === 'ENOENT') {
          resolve({ entries: [], raw, error: '这台机器上没有 crontab 命令' });
          return;
        }
        const hint = /no crontab/i.test(errorText)
          ? '这个用户还没有 crontab（很正常，macOS 上大多用 launchd）'
          : (errorText.trim() || error.message || '读取失败');
        resolve({ entries: [], raw, error: hint });
        return;
      }
      resolve({ entries: parseCrontab(raw), raw, error: null });
    });
  });
}

// ---------- 兼容旧接口 ----------
function toLegacySchedule(schedule) {
  return {
    minute: new Set(schedule.minute.values),
    hour: new Set(schedule.hour.values),
    dom: new Set(schedule.day.values),
    month: new Set(schedule.month.values),
    dow: new Set(schedule.weekday.values),
    domRestricted: !schedule.day.wildcard,
    dowRestricted: !schedule.weekday.wildcard
  };
}

module.exports = {
  MACROS, PRESETS, PERIODS,
  resolveTimeZone, zoneLabel, zoneParts, zonedTimeToUtc, formatInZone, offsetText,
  parse, parseField, fieldErrors, describe, breakdown, describeTime,
  dayValues, weekdayValues, dayMatches, nextRuns, relativeText,
  buildCron, buildExpression, parseCrontab, localCrontab, toLegacySchedule,
  zoneOptions, localZoneName,
  daysInMonth, isLeapYear, weekdayOfDate, MONTH_TEXT, WEEKDAY_TEXT
};
