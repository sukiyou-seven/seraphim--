'use strict';

const net = require('node:net');
const os = require('node:os');
const { execFile } = require('node:child_process');
const cron = require('./cron-engine');

const pad = (value, length = 2) => String(value).padStart(length, '0');

// ==================== 时间戳 ====================
// Swift 版 commonTimeZones 的 21 个常用时区，外加「本机」入口。
const COMMON_ZONES = [
  { city: '上海', id: 'Asia/Shanghai' },
  { city: '香港', id: 'Asia/Hong_Kong' },
  { city: '台北', id: 'Asia/Taipei' },
  { city: '东京', id: 'Asia/Tokyo' },
  { city: '首尔', id: 'Asia/Seoul' },
  { city: '新加坡', id: 'Asia/Singapore' },
  { city: '曼谷', id: 'Asia/Bangkok' },
  { city: '加尔各答', id: 'Asia/Kolkata' },
  { city: '迪拜', id: 'Asia/Dubai' },
  { city: '伦敦', id: 'Europe/London' },
  { city: '巴黎', id: 'Europe/Paris' },
  { city: '柏林', id: 'Europe/Berlin' },
  { city: '莫斯科', id: 'Europe/Moscow' },
  { city: '纽约', id: 'America/New_York' },
  { city: '芝加哥', id: 'America/Chicago' },
  { city: '丹佛', id: 'America/Denver' },
  { city: '洛杉矶', id: 'America/Los_Angeles' },
  { city: '圣保罗', id: 'America/Sao_Paulo' },
  { city: '悉尼', id: 'Australia/Sydney' },
  { city: '奥克兰', id: 'Pacific/Auckland' },
  { city: 'UTC', id: 'UTC' }
];
const ZONES = [{ city: '本机', id: 'local' }, ...COMMON_ZONES];
// Swift 版 cityZones：多时区对照表固定展示这些城市。
const CITY_ZONES = [
  { city: '北京', id: 'Asia/Shanghai' },
  { city: '东京', id: 'Asia/Tokyo' },
  { city: '新加坡', id: 'Asia/Singapore' },
  { city: '迪拜', id: 'Asia/Dubai' },
  { city: '伦敦', id: 'Europe/London' },
  { city: '巴黎', id: 'Europe/Paris' },
  { city: '莫斯科', id: 'Europe/Moscow' },
  { city: '纽约', id: 'America/New_York' },
  { city: '芝加哥', id: 'America/Chicago' },
  { city: '洛杉矶', id: 'America/Los_Angeles' },
  { city: '圣保罗', id: 'America/Sao_Paulo' },
  { city: '悉尼', id: 'Australia/Sydney' },
  { city: '奥克兰', id: 'Pacific/Auckland' },
  { city: 'UTC', id: 'UTC' }
];
const TIMESTAMP_UNITS = [
  { id: 'auto', title: '自动', digitHint: '10 / 13 / 16 / 19 位都认' },
  { id: 'seconds', title: '秒', digitHint: '10 位' },
  { id: 'milliseconds', title: '毫秒', digitHint: '13 位' },
  { id: 'microseconds', title: '微秒', digitHint: '16 位' },
  { id: 'nanoseconds', title: '纳秒', digitHint: '19 位' }
];
const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function formatLocal(date, withMs = false) {
  const ms = withMs ? `.${pad(date.getMilliseconds(), 3)}` : '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${ms}`;
}

function zoneMeta(id) {
  let resolved;
  try { resolved = cron.resolveTimeZone(id || 'local'); }
  catch (error) { throw new Error(error.message); }
  const known = ZONES.find((zone) => zone.id === id);
  return {
    id: id || 'local',
    name: resolved.name,
    city: known ? known.city : id,
    label: known ? `${known.city}（${resolved.name}）` : resolved.name
  };
}

function weekdayInZone(date, zoneName) {
  const parts = cron.zoneParts(date, zoneName);
  return WEEKDAYS[new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()];
}

function zoneRows(date) {
  const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const systemParts = cron.zoneParts(date, systemZone);
  const baseDay = Date.UTC(systemParts.year, systemParts.month - 1, systemParts.day);
  return CITY_ZONES.map((zone) => {
    const meta = zoneMeta(zone.id);
    const parts = cron.zoneParts(date, meta.name);
    const day = Date.UTC(parts.year, parts.month - 1, parts.day);
    return {
      id: zone.id,
      city: zone.city,
      name: meta.name,
      label: meta.label,
      time: cron.formatInZone(date, zone.id, true),
      offset: cron.offsetText(date, zone.id),
      weekday: WEEKDAYS[new Date(day).getUTCDay()],
      dayShift: Math.round((day - baseDay) / 86400000),
      isLocal: zone.id === 'local'
    };
  });
}

function zonedDate(parts, zoneName) {
  return cron.zonedTimeToUtc(
    Number(parts.year), Number(parts.month), Number(parts.day),
    Number(parts.hour || 0), Number(parts.minute || 0), Number(parts.second || 0),
    zoneName
  );
}

function todayPartsInZone(zoneName) {
  return cron.zoneParts(new Date(), zoneName);
}

function parseDateText(text, options = {}) {
  const zoneName = cron.resolveTimeZone(options.timeZone || 'local').name;
  const raw = String(text ?? '').trim();
  if (!raw) return new Date(NaN);
  const lower = raw.toLowerCase();
  // 「字面量」快捷词：now / 现在 / 今天。
  if (['now', '现在', '此刻'].includes(lower)) return new Date();
  if (['today', '今天'].includes(lower)) {
    const p = todayPartsInZone(zoneName);
    return zonedDate({ year: p.year, month: p.month, day: p.day, hour: 0, minute: 0, second: 0 }, zoneName);
  }

  // 带明确时区偏移或 Z 的 ISO / RFC 文本交给 Date。
  if (/^\d{4}-\d{1,2}-\d{1,2}[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?\s*(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    return new Date(raw.replace(' ', 'T').replace(/\s+/, ''));
  }
  if (/^[A-Za-z]{3},/.test(raw) || /^[A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}/.test(raw)) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  // 仅时间：补选中时区的今天。
  const timeOnly = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/);
  if (timeOnly) {
    const p = todayPartsInZone(zoneName);
    const base = zonedDate({
      year: p.year, month: p.month, day: p.day,
      hour: Number(timeOnly[1]), minute: Number(timeOnly[2]), second: Number(timeOnly[3] || 0)
    }, zoneName);
    return new Date(base.getTime() + Number((timeOnly[4] || '0').padEnd(3, '0')));
  }

  // 中文日期：2026年12月17日 [18:00(:00)]
  const chinese = raw.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (chinese) {
    return zonedDate({
      year: chinese[1], month: chinese[2], day: chinese[3],
      hour: chinese[4] || 0, minute: chinese[5] || 0, second: chinese[6] || 0
    }, zoneName);
  }

  // 紧凑数字：20261217180000 / 20261217
  const compact = raw.match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?$/);
  if (compact) {
    return zonedDate({
      year: compact[1], month: compact[2], day: compact[3],
      hour: compact[4] || 0, minute: compact[5] || 0, second: compact[6] || 0
    }, zoneName);
  }

  // 年月日 + 时间（- / . 分隔）。
  const ymd = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/);
  if (ymd) {
    const date = zonedDate({
      year: ymd[1], month: ymd[2], day: ymd[3],
      hour: ymd[4] || 0, minute: ymd[5] || 0, second: ymd[6] || 0
    }, zoneName);
    return new Date(date.getTime() + Number((ymd[7] || '0').padEnd(3, '0')));
  }

  // 斜杠日期：先按美式，月超出 12 再按欧式。
  const slash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (slash) {
    const first = Number(slash[1]);
    const second = Number(slash[2]);
    let year = Number(slash[3]);
    let month;
    let day;
    if (first >= 1 && first <= 12) { month = first; day = second; }
    else if (second >= 1 && second <= 12) { month = second; day = first; }
    else return new Date(NaN);
    const isUS = first <= 12;
    if (!isUS) { year = Number(slash[3]); }
    return zonedDate({
      year, month, day,
      hour: slash[4] || 0, minute: slash[5] || 0, second: slash[6] || 0
    }, zoneName);
  }

  // 回退：交给 V8 的 Date 解析器（例如英文月份名）。
  return new Date(raw);
}

function parseTimestamp(input, options = {}) {
  const text = String(input ?? '').trim();
  if (!text) throw new Error('先输入时间戳或日期');
  const unitOption = String(options.unit || 'auto');
  if (!['auto', 'seconds', 'milliseconds', 'microseconds', 'nanoseconds'].includes(unitOption)) {
    throw new Error('时间戳单位不认识');
  }
  const meta = zoneMeta(options.timeZone || 'local');
  let date;
  let unit = null;
  if (/^-?\d+(\.\d+)?$/.test(text)) {
    const numeric = Number(text);
    const abs = Math.abs(numeric);
    let milliseconds;
    if (unitOption !== 'auto') {
      unit = unitOption;
    } else if (abs < 1e11) unit = 'seconds';
    else if (abs < 1e14) unit = 'milliseconds';
    else if (abs < 1e17) unit = 'microseconds';
    else unit = 'nanoseconds';
    if (unit === 'seconds') milliseconds = numeric * 1000;
    else if (unit === 'milliseconds') milliseconds = numeric;
    else if (unit === 'microseconds') milliseconds = numeric / 1000;
    else milliseconds = numeric / 1e6;
    date = new Date(milliseconds);
  } else {
    date = parseDateText(text, { timeZone: meta.id });
  }
  if (Number.isNaN(date.getTime())) throw new Error('认不出这个时间格式');
  const zoneParts = cron.zoneParts(date, meta.name);
  const zoneDay = Date.UTC(zoneParts.year, zoneParts.month - 1, zoneParts.day);
  const weekday = WEEKDAYS[new Date(zoneDay).getUTCDay()];
  const relative = date.getTime() - Date.now();
  const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const zoneDate = zonedDate(zoneParts, meta.name);
  const zoneYear = zoneParts.year;
  const dayOfYear = Math.floor((Date.UTC(zoneYear, zoneParts.month - 1, zoneParts.day) - Date.UTC(zoneYear, 0, 1)) / 86400000) + 1;
  const jan1Weekday = new Date(Date.UTC(zoneYear, 0, 1)).getUTCDay();
  const weekNumber = Math.ceil((dayOfYear + jan1Weekday) / 7);
  const quarter = Math.floor((zoneParts.month - 1) / 3) + 1;
  const leap = (zoneYear % 4 === 0 && zoneYear % 100 !== 0) || zoneYear % 400 === 0;
  const offsetLabel = cron.offsetText(date, meta.id);
  const offsetIso = offsetLabel.replace('UTC', '') || '+00:00';
  const isoOffsetText = `${pad(zoneParts.year, 4)}-${pad(zoneParts.month)}-${pad(zoneParts.day)}T${pad(zoneParts.hour)}:${pad(zoneParts.minute)}:${pad(zoneParts.second)}.${pad(date.getMilliseconds(), 3)}${offsetIso}`;
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const zoneWeekdayIndex = new Date(zoneDay).getUTCDay();
  const offsetCompact = offsetIso.replace(':', '');
  const rfc2822 = `${dayNames[zoneWeekdayIndex]}, ${pad(zoneParts.day)} ${monthNames[zoneParts.month - 1]} ${pad(zoneParts.year, 4)} ${pad(zoneParts.hour)}:${pad(zoneParts.minute)}:${pad(zoneParts.second)} ${offsetCompact}`;
  const sqlUtc = date.toISOString().slice(0, 23).replace('T', ' ');
  const display = {
    local: cron.formatInZone(date, meta.id, true),
    chinese: `${zoneParts.year}年${zoneParts.month}月${zoneParts.day}日 ${WEEKDAYS[zoneWeekdayIndex]} ${pad(zoneParts.hour)}:${pad(zoneParts.minute)}:${pad(zoneParts.second)}`,
    iso: date.toISOString(),
    isoOffset: isoOffsetText,
    utc: date.toUTCString(),
    http: date.toUTCString(),
    rfc2822,
    sql: sqlUtc,
    calendar: `第 ${dayOfYear} 天 · 第 ${weekNumber} 周 · 第 ${quarter} 季度 · ${leap ? '闰年' : '平年'}`,
    weekday: WEEKDAYS[zoneWeekdayIndex],
    offset: -date.getTimezoneOffset() / 60,
    offsetText: offsetLabel,
    zone: systemZone,
    seconds: Math.floor(date.getTime() / 1000),
    milliseconds: date.getTime(),
    microseconds: date.getTime() * 1000,
    nanoseconds: date.getTime() * 1e6,
    relative: `${Math.abs(relative) > 1000 * 60 * 60 * 24 ? `${(relative / 86400000).toFixed(1)} 天` : `${Math.round(relative / 60000)} 分钟`}${relative >= 0 ? '后' : '前'}`,
    selectedTime: cron.formatInZone(date, meta.id, true),
    selectedZone: meta.id,
    selectedLabel: meta.label,
    selectedOffset: offsetLabel,
    selectedWeekday: weekday
  };
  return {
    unit,
    date,
    display,
    zone: {
      id: meta.id, name: meta.name, city: meta.city, label: meta.label,
      time: display.selectedTime, offset: display.selectedOffset, weekday
    },
    zones: zoneRows(date),
    units: TIMESTAMP_UNITS,
    zoneChoices: ZONES
  };
}

function timestampSpan(payload = {}) {
  const timeZone = payload.timeZone || 'local';
  const start = parseTimestamp(payload.start, { unit: payload.unit || 'auto', timeZone });
  const end = parseTimestamp(payload.end, { unit: payload.unit || 'auto', timeZone });
  const diffMs = end.date.getTime() - start.date.getTime();
  const absolute = Math.abs(diffMs);
  const days = Math.floor(absolute / 86400000);
  const hours = Math.floor((absolute % 86400000) / 3600000);
  const minutes = Math.floor((absolute % 3600000) / 60000);
  const seconds = Math.floor((absolute % 60000) / 1000);
  const pieces = [];
  if (days) pieces.push(`${days} 天`);
  if (hours) pieces.push(`${hours} 小时`);
  if (minutes) pieces.push(`${minutes} 分钟`);
  if (seconds || !pieces.length) pieces.push(`${seconds} 秒`);
  return {
    start: { input: String(payload.start ?? ''), time: start.zone.time, iso: start.date.toISOString(), timestamp: start.date.getTime(), zone: start.zone, display: start.display, unit: start.unit },
    end: { input: String(payload.end ?? ''), time: end.zone.time, iso: end.date.toISOString(), timestamp: end.date.getTime(), zone: end.zone, display: end.display, unit: end.unit },
    diff: {
      ms: diffMs,
      absoluteMs: absolute,
      negative: diffMs < 0,
      seconds: Math.floor(absolute / 1000),
      minutes: Math.floor(absolute / 60000),
      hours: Math.floor(absolute / 3600000),
      days,
      weeks: Math.floor(absolute / (7 * 86400000)),
      breakdown: { days, hours, minutes, seconds },
      text: `${diffMs < 0 ? '-' : ''}${pieces.join(' ')}`,
      signed: {
        milliseconds: diffMs,
        seconds: Number((diffMs / 1000).toFixed(3)),
        minutes: Number((diffMs / 60000).toFixed(3)),
        hours: Number((diffMs / 3600000).toFixed(3)),
        days: Number((diffMs / 86400000).toFixed(3)),
        weeks: Number((diffMs / (7 * 86400000)).toFixed(3))
      },
      decimalSeconds: Number((diffMs / 1000).toFixed(3)),
      decimalText: `${diffMs < 0 ? '-' : ''}${(absolute / 1000).toFixed(3)} 秒`
    }
  };
}

// ==================== 正则 ====================
const REGEX_LIBRARY = [
  { id: 'url', name: 'URL', category: '网络', pattern: 'https?://[^\\s"\'<>()]+', note: '匹配 http/https 链接，遇到空白或引号收尾', sample: '文档在 https://example.com/docs/api?v=2 里，图片是 http://cdn.test/a.png?w=200' },
  { id: 'email', name: '邮箱', category: '网络', pattern: '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}', note: '包含常见用户名与域名部分', sample: '联系 dev@seraphim.tools 或 backup.2026@mail.example.co.uk 均可' },
  { id: 'ipv4', name: 'IPv4 地址', category: '网络', pattern: '\\b(?:(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\b', note: '每段 0–255，不会把 999.1.1.1 也算进来', sample: '网关 192.168.1.1，公网 8.8.8.8，非法值 256.100.1.1 不会被命中' },
  { id: 'domain', name: '域名', category: '网络', pattern: '\\b(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z]{2,}\\b', note: '不含协议头，纯主机名', sample: '访问 api.example.com 和 static.cdn.test.org 都能命中' },
  { id: 'mac', name: 'MAC 地址', category: '网络', pattern: '\\b[0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5}\\b', note: '冒号分隔的六段十六进制', sample: '网卡 3C:22:FB:1A:9E:07 已启用' },
  { id: 'port', name: '端口号', category: '网络', pattern: '\\b(?:6553[0-5]|655[0-2]\\d|65[0-4]\\d{2}|6[0-4]\\d{3}|[1-5]\\d{4}|[1-9]\\d{0,3})\\b', note: '限定 1–65535，排除 0 和越界值', sample: '监听 80、443、8080，错误配置 70000 不会命中' },
  { id: 'uuid', name: 'UUID', category: '网络', pattern: '\\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\b', note: '标准 8-4-4-4-12 结构', sample: 'trace=9f1c2b3a-7d44-4e11-8c2a-5b6e7f8a9b0c 已完成' },
  { id: 'integer', name: '整数', category: '数字', pattern: '-?\\d+', note: '可带负号', sample: '温度 -12 度，库存 340 件，编号 7' },
  { id: 'float', name: '浮点数', category: '数字', pattern: '-?\\d+(?:\\.\\d+)?', note: '整数部分 + 可选小数部分', sample: '单价 19.99，折扣 -3.5，数量 12' },
  { id: 'money', name: '金额（千分位）', category: '数字', pattern: '\\d{1,3}(?:,\\d{3})*(?:\\.\\d{1,2})?', note: '带千分位分隔的金额写法', sample: '合同金额 1,250,000.50 元，运费 3,200 元' },
  { id: 'percent', name: '百分比', category: '数字', pattern: '-?\\d+(?:\\.\\d+)?%', note: '带百分号', sample: '增长 12.5%，下跌 -3%，持平 0%' },
  { id: 'hex', name: '十六进制数', category: '数字', pattern: '\\b0[xX][0-9A-Fa-f]+\\b', note: '带 0x / 0X 前缀', sample: '掩码 0xFF00 与 0x1A2B 都要取出' },
  { id: 'sci', name: '科学计数法', category: '数字', pattern: '-?\\d+(?:\\.\\d+)?[eE][+-]?\\d+', note: '1.2e-5 这种', sample: '普朗克常数 6.626e-34，阿伏伽德罗 6.02E23' },
  { id: 'chinese', name: '中文汉字', category: '文本', pattern: '[\\u4e00-\\u9fa5]+', note: '基本汉字区，不含标点', sample: 'Hello 世界，这是 Seraphim 工具箱。' },
  { id: 'word', name: '英文单词', category: '文本', pattern: '\\b[A-Za-z]+\\b', note: '连续的英文字母', sample: 'The quick brown fox jumps over the lazy dog' },
  { id: 'whitespace', name: '连续空白', category: '文本', pattern: '[ \\t]{2,}', note: '两个以上空格或制表符，用来查出多余缩进', sample: '姓名      年龄\t\t城市' },
  { id: 'emptyline', name: '空行', category: '文本', pattern: '^\\s*$', note: '需要勾选多行模式（m）', sample: '第一行\n\n第三行\n   \n第五行' },
  { id: 'trailingspace', name: '行尾多余空白', category: '文本', pattern: '[ \\t]+$', note: '需要勾选多行模式（m）', sample: '这行末尾有空格   \n这行没有\n这行也有\t' },
  { id: 'htmltag', name: 'HTML 标签', category: '文本', pattern: '</?[A-Za-z][^>]*>', note: '整个标签，含属性', sample: '<div class="card"><span>标题</span></div>' },
  { id: 'colorhex', name: '颜色色值', category: '文本', pattern: '#[0-9A-Fa-f]{3,8}\\b', note: '3 / 4 / 6 / 8 位都认', sample: '主色 #C9A227，辅色 #FFF，透明叠加 #00000080' },
  { id: 'bracket', name: '括号内容', category: '文本', pattern: '\\(([^)]*)\\)', note: '第 1 个分组就是括号里的内容', sample: '函数 foo(alpha, beta) 与 bar(42) 都取出参数' },
  { id: 'mobile', name: '手机号', category: '中国常用', pattern: '1[3-9]\\d{9}', note: '11 位，1 开头第二位 3–9', sample: '客户 13812345678，备用 18900001111' },
  { id: 'idcard', name: '身份证号', category: '中国常用', pattern: '[1-9]\\d{5}(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])\\d{3}[\\dXx]', note: '18 位，末位可以是 X', sample: '证件号 11010119900307123X 已核验' },
  { id: 'plate', name: '车牌号', category: '中国常用', pattern: '[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼使领][A-HJ-NP-Z][A-HJ-NP-Z0-9]{4}[A-HJ-NP-Z0-9挂学警港澳]', note: '含新能源与特种车牌', sample: '京A12345 与 粤B8888D 均在列表中' },
  { id: 'postcode', name: '邮政编码', category: '中国常用', pattern: '\\b[1-9]\\d{5}\\b', note: '6 位数字，首位非 0', sample: '地址邮编 100080，旧编码 510000' },
  { id: 'logtime', name: '日志时间戳', category: '日志与代码', pattern: '\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d+)?', note: '带毫秒的 ISO 风格时间', sample: '2026-10-14 13:08:42.531 INFO  启动完成' },
  { id: 'loglevel', name: '日志级别', category: '日志与代码', pattern: '\\b(?:TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\\b', note: '常见的六档级别', sample: '12:00:01 WARN 连接超时\n12:00:02 ERROR 重试失败' },
  { id: 'jsonkey', name: 'JSON 键', category: '日志与代码', pattern: '"([^"\\\\]|\\\\.)*"\\s*:', note: '匹配键名与冒号', sample: '{"name": "工具箱", "version": 1, "items": []}' },
  { id: 'semver', name: '语义化版本', category: '日志与代码', pattern: '\\bv?\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?\\b', note: '支持预发布后缀', sample: '升级 v1.2.3 到 2.0.0-rc.1' },
  { id: 'password', name: '强密码规则', category: '日志与代码', pattern: '^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[^\\w\\s]).{12,}$', note: '至少 12 位，含大小写、数字、符号', sample: 'Str0ng#Passw0rd' },
  { id: 'camel', name: '驼峰词拆分', category: '日志与代码', pattern: '[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\\d+', note: '把 getUserID2 拆成 get / User / ID / 2', sample: 'getUserID2AndHTTPStatus' }
];

const REGEX_TOKENS = [
  { token: '.', meaning: '任意字符（默认不含换行）' },
  { token: '\\d', meaning: '数字 0–9' },
  { token: '\\D', meaning: '非数字' },
  { token: '\\w', meaning: '字母、数字、下划线' },
  { token: '\\W', meaning: '非单词字符' },
  { token: '\\s', meaning: '空白（空格、制表、换行）' },
  { token: '\\S', meaning: '非空白' },
  { token: '\\b', meaning: '单词边界' },
  { token: '^', meaning: '行首（多行模式下每行都算）' },
  { token: '$', meaning: '行尾' },
  { token: '*', meaning: '前一项 0 次或多次' },
  { token: '+', meaning: '前一项 1 次或多次' },
  { token: '?', meaning: '前一项 0 次或 1 次' },
  { token: '*?', meaning: '懒惰匹配，能少就少' },
  { token: '{2,5}', meaning: '前一项 2 到 5 次' },
  { token: '{3}', meaning: '前一项恰好 3 次' },
  { token: '[abc]', meaning: 'a、b、c 中任意一个' },
  { token: '[^abc]', meaning: '除 a、b、c 外任意字符' },
  { token: '[a-z0-9]', meaning: '范围内任意字符' },
  { token: '(…)', meaning: '捕获分组，结果里单独取' },
  { token: '(?:…)', meaning: '只分组不捕获' },
  { token: '(?<name>…)', meaning: '命名分组' },
  { token: 'a|b', meaning: 'a 或 b' },
  { token: '(?=…)', meaning: '前瞻：后面得跟着它' },
  { token: '(?!…)', meaning: '负前瞻：后面不能是它' },
  { token: '(?<=…)', meaning: '后顾：前面得是它' },
  { token: '(?<!…)', meaning: '负后顾：前面不能是它' },
  { token: '\\1', meaning: '反向引用第 1 个分组' },
  { token: '\\u4e00', meaning: '按码位匹配字符（汉字区间）' }
];
const REGEX_TEMPLATE_TOKENS = [
  { token: '$0', meaning: '整个匹配到的内容' },
  { token: '$1 $2', meaning: '第 1 / 第 2 个捕获分组' },
  { token: '$<name>', meaning: '命名分组' },
  { token: '\\n \\t', meaning: '换行、制表符' }
];
const REGEX_FLAGS = [
  { flag: 'i', title: '忽略大小写', note: 'A 与 a 视为相同（i）' },
  { flag: 'm', title: '多行', note: '^ 与 $ 按每行匹配（m）' },
  { flag: 's', title: '点匹配换行', note: '. 也匹配换行符（s）' },
  { flag: 'x', title: '忽略空白与注释', note: '空白和 # 注释不参与匹配，类似 Swift 的 x 标志' },
  { flag: 'w', title: 'Unicode 词边界', note: '\\b / \\B 按 Unicode 字母与数字判断边界（w）' },
  { flag: 'u', title: 'Unicode', note: '启用 Unicode 码位语义（u）' },
  { flag: 'v', title: 'Unicode 集合', note: '支持集合运算，与 u 互斥（v）' }
];

function analyzePattern(pattern) {
  let captures = 0;
  let named = 0;
  let lookaround = false;
  let inClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\') { i += 1; continue; }
    if (inClass) { if (ch === ']') inClass = false; continue; }
    if (ch === '[') { inClass = true; continue; }
    if (ch !== '(') continue;
    if (pattern[i + 1] !== '?') { captures += 1; continue; }
    const rest = pattern.slice(i + 2);
    if (/^[:=!]/.test(rest)) continue;
    if (/^<[=!]/.test(rest)) { lookaround = true; continue; }
    const nameMatch = rest.match(/^<([A-Za-z_$][\w$]*)>/);
    if (nameMatch) { captures += 1; named += 1; i += nameMatch[0].length + 1; continue; }
  }
  return { captures, named, lookaround };
}

function buildRegexFlags(payload) {
  let flags = 'g';
  const add = (flag) => { if (!flags.includes(flag)) flags += flag; };
  if (typeof payload.flags === 'string') {
    const custom = payload.flags.replace(/[^dgimsuvyxw]/g, '');
    for (const flag of custom) add(flag);
  }
  if (payload.ignoreCase) add('i');
  if (payload.multiline) add('m');
  if (payload.dotAll) add('s');
  if (payload.extended || payload.ignoreWhitespace) add('x');
  if (payload.unicodeWordBoundaries || payload.wordBoundaries) add('w');
  if (payload.unicode) add('u');
  if (flags.includes('u') && flags.includes('v')) throw new Error('u 与 v 两个 flag 不能同时启用');
  // x / w 是 Swift 语法层标志，不能直接交给 JS RegExp。
  flags = flags.replace(/[xw]/g, '');
  if (payload.extended || payload.ignoreWhitespace || (typeof payload.flags === 'string' && payload.flags.includes('x'))) {
    flags += 'x';
  }
  if (payload.unicodeWordBoundaries || payload.wordBoundaries || (typeof payload.flags === 'string' && payload.flags.includes('w'))) {
    flags += 'w';
  }
  return flags;
}

// 把 x 标志下的空白与 # 注释去掉（字符串/字符类内部的空白保留）。
function stripExtendedPattern(pattern) {
  let out = '';
  let inClass = false;
  let escaped = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (escaped) { out += ch; escaped = false; if (!inClass && ch === '\\') escaped = true; continue; }
    if (ch === '\\') { out += ch; escaped = true; continue; }
    if (inClass) { out += ch; if (ch === ']') inClass = false; continue; }
    if (ch === '[') { inClass = true; out += ch; continue; }
    if (ch === '#') {
      while (i + 1 < pattern.length && pattern[i + 1] !== '\n') i += 1;
      continue;
    }
    if (/\s/.test(ch)) continue;
    out += ch;
  }
  if (escaped) out += '\\';
  return out;
}

// w 标志：把 \b / \B 换成按 Unicode 字母数字判断的边界。
function transformWordBoundaries(pattern) {
  const word = '\\p{L}\\p{N}_';
  const boundary = `(?:(?<=[${word}])(?![${word}])|(?<![${word}])(?=[${word}]))`;
  const nonBoundary = `(?:(?<=[${word}])(?=[${word}])|(?<![${word}])(?![${word}]))`;
  let out = '';
  let inClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\') {
      const next = pattern[i + 1];
      if (!inClass && (next === 'b' || next === 'B')) {
        out += next === 'b' ? boundary : nonBoundary;
        i += 1;
        continue;
      }
      out += ch + (next === undefined ? '' : next);
      i += 1;
      continue;
    }
    if (inClass) { if (ch === ']') inClass = false; out += ch; continue; }
    if (ch === '[') inClass = true;
    out += ch;
  }
  return out;
}

function compileRegex(payload = {}) {
  const rawPattern = String(payload.pattern || '');
  if (!rawPattern) throw new Error('正则表达式不能为空');
  const allFlags = buildRegexFlags(payload);
  const extended = allFlags.includes('x');
  const wordBoundary = allFlags.includes('w');
  let pattern = extended ? stripExtendedPattern(rawPattern) : rawPattern;
  if (wordBoundary) pattern = transformWordBoundaries(pattern);
  let jsFlags = allFlags.replace(/[xw]/g, '');
  if (wordBoundary && !jsFlags.includes('u') && !jsFlags.includes('v')) jsFlags += 'u';
  const displayFlags = Array.from(new Set(allFlags)).join('');
  let regex;
  try { regex = new RegExp(pattern, jsFlags); }
  catch (error) { throw new Error(`正则不合法：${error.message}`); }
  return { regex, pattern, rawPattern, jsFlags, displayFlags, extended, wordBoundary };
}

// Swift 模板：\1 → $1，\n / \t / \r 转义，其余反斜杠保持原样。
function translateReplacement(template) {
  const text = String(template ?? '');
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch !== '\\') { out += ch; continue; }
    const next = text[i + 1];
    if (next === undefined) { out += '\\'; break; }
    if (/[0-9]/.test(next)) {
      let digits = next;
      while (/[0-9]/.test(text[i + 2] || '') && digits.length < 2) { digits += text[i + 2]; i += 1; }
      out += `$${digits}`;
      i += 1;
      continue;
    }
    if (next === 'n') { out += '\n'; i += 1; continue; }
    if (next === 't') { out += '\t'; i += 1; continue; }
    if (next === 'r') { out += '\r'; i += 1; continue; }
    if (next === '\\') { out += '\\'; i += 1; continue; }
    out += `\\${next}`;
    i += 1;
  }
  return out;
}

function collectMatches(regex, text, limit = 5000) {
  const matches = [];
  regex.lastIndex = 0;
  let match;
  let guard = 0;
  while ((match = regex.exec(text)) !== null) {
    if (guard > limit) throw new Error('匹配过多，已截断');
    guard += 1;
    const namedEntries = match.groups
      ? Object.entries(match.groups).map(([name, value]) => ({ name, value: value ?? null }))
      : [];
    matches.push({
      index: match.index,
      end: match.index + match[0].length,
      value: match[0],
      groups: match.slice(1).map((group) => group ?? null),
      named: match.groups || null,
      namedEntries
    });
    if (match[0] === '') regex.lastIndex += 1;
  }
  return matches;
}

function runRegex(payload = {}) {
  const compiled = compileRegex(payload);
  const { regex, pattern, jsFlags, displayFlags } = compiled;
  const flags = displayFlags;
  const text = String(payload.text || '');
  const mode = payload.mode || 'match';
  const patternInfo = analyzePattern(pattern);
  const literal = `/${compiled.rawPattern}/${displayFlags.replace(/g/g, '')}`;
  if (mode === 'replace') {
    const replacement = translateReplacement(String(payload.replacement ?? ''));
    let count = 0;
    try {
      const counter = new RegExp(pattern, jsFlags.includes('g') ? jsFlags : `${jsFlags}g`);
      counter.lastIndex = 0;
      while (counter.exec(text) !== null) { count += 1; if (counter.lastIndex > text.length + 1) break; }
    } catch { count = 0; }
    regex.lastIndex = 0;
    return { output: text.replace(regex, replacement), count, flags, jsFlags, literal, pattern: compiled.rawPattern, patternInfo, mode };
  }
  if (mode === 'split') {
    regex.lastIndex = 0;
    return { parts: text.split(regex), flags, jsFlags, literal, pattern: compiled.rawPattern, patternInfo, mode };
  }
  const matches = collectMatches(regex, text);
  return { matches, count: matches.length, flags, jsFlags, literal, pattern: compiled.rawPattern, patternInfo, mode };
}

// ==================== 颜色 ====================
const NAMED_COLORS = {
aliceblue:"#f0f8ff", antiquewhite:"#faebd7", aqua:"#00ffff", aquamarine:"#7fffd4",
  azure:"#f0ffff", beige:"#f5f5dc", bisque:"#ffe4c4", black:"#000000",
  blanchedalmond:"#ffebcd", blue:"#0000ff", blueviolet:"#8a2be2", brown:"#a52a2a",
  burlywood:"#deb887", cadetblue:"#5f9ea0", chartreuse:"#7fff00", chocolate:"#d2691e",
  coral:"#ff7f50", cornflowerblue:"#6495ed", cornsilk:"#fff8dc", crimson:"#dc143c",
  cyan:"#00ffff", darkblue:"#00008b", darkcyan:"#008b8b", darkgoldenrod:"#b8860b",
  darkgray:"#a9a9a9", darkgreen:"#006400", darkgrey:"#a9a9a9", darkkhaki:"#bdb76b",
  darkmagenta:"#8b008b", darkolivegreen:"#556b2f", darkorange:"#ff8c00", darkorchid:"#9932cc",
  darkred:"#8b0000", darksalmon:"#e9967a", darkseagreen:"#8fbc8f", darkslateblue:"#483d8b",
  darkslategray:"#2f4f4f", darkslategrey:"#2f4f4f", darkturquoise:"#00ced1", darkviolet:"#9400d3",
  deeppink:"#ff1493", deepskyblue:"#00bfff", dimgray:"#696969", dimgrey:"#696969",
  dodgerblue:"#1e90ff", firebrick:"#b22222", floralwhite:"#fffaf0", forestgreen:"#228b22",
  fuchsia:"#ff00ff", gainsboro:"#dcdcdc", ghostwhite:"#f8f8ff", gold:"#ffd700",
  goldenrod:"#daa520", gray:"#808080", green:"#008000", greenyellow:"#adff2f",
  grey:"#808080", honeydew:"#f0fff0", hotpink:"#ff69b4", indianred:"#cd5c5c",
  indigo:"#4b0082", ivory:"#fffff0", khaki:"#f0e68c", lavender:"#e6e6fa",
  lavenderblush:"#fff0f5", lawngreen:"#7cfc00", lemonchiffon:"#fffacd", lightblue:"#add8e6",
  lightcoral:"#f08080", lightcyan:"#e0ffff", lightgoldenrodyellow:"#fafad2", lightgray:"#d3d3d3",
  lightgreen:"#90ee90", lightgrey:"#d3d3d3", lightpink:"#ffb6c1", lightsalmon:"#ffa07a",
  lightseagreen:"#20b2aa", lightskyblue:"#87cefa", lightslategray:"#778899", lightslategrey:"#778899",
  lightsteelblue:"#b0c4de", lightyellow:"#ffffe0", lime:"#00ff00", limegreen:"#32cd32",
  linen:"#faf0e6", magenta:"#ff00ff", maroon:"#800000", mediumaquamarine:"#66cdaa",
  mediumblue:"#0000cd", mediumorchid:"#ba55d3", mediumpurple:"#9370db", mediumseagreen:"#3cb371",
  mediumslateblue:"#7b68ee", mediumspringgreen:"#00fa9a", mediumturquoise:"#48d1cc", mediumvioletred:"#c71585",
  midnightblue:"#191970", mintcream:"#f5fffa", mistyrose:"#ffe4e1", moccasin:"#ffe4b5",
  navajowhite:"#ffdead", navy:"#000080", oldlace:"#fdf5e6", olive:"#808000",
  olivedrab:"#6b8e23", orange:"#ffa500", orangered:"#ff4500", orchid:"#da70d6",
  palegoldenrod:"#eee8aa", palegreen:"#98fb98", paleturquoise:"#afeeee", palevioletred:"#db7093",
  papayawhip:"#ffefd5", peachpuff:"#ffdab9", peru:"#cd853f", pink:"#ffc0cb",
  plum:"#dda0dd", powderblue:"#b0e0e6", purple:"#800080", rebeccapurple:"#663399",
  red:"#ff0000", rosybrown:"#bc8f8f", royalblue:"#4169e1", saddlebrown:"#8b4513",
  salmon:"#fa8072", sandybrown:"#f4a460", seagreen:"#2e8b57", seashell:"#fff5ee",
  sienna:"#a0522d", silver:"#c0c0c0", skyblue:"#87ceeb", slateblue:"#6a5acd",
  slategray:"#708090", slategrey:"#708090", snow:"#fffafa", springgreen:"#00ff7f",
  steelblue:"#4682b4", tan:"#d2b48c", teal:"#008080", thistle:"#d8bfd8",
  tomato:"#ff6347", turquoise:"#40e0d0", violet:"#ee82ee", wheat:"#f5deb3",
  white:"#ffffff", whitesmoke:"#f5f5f5", yellow:"#ffff00", yellowgreen:"#9acd32",
};

// 中国传统色：名称|拼音|HEX，截至原始 Swift 资源的 526 条。
const CHINESE_RAW = `乳白|rubai|#f9f4dc
杏仁黄|xingrenhuang|#f7e8aa
茉莉黄|molihuang|#f8df72
麦秆黄|maiganhuang|#f8df70
油菜花黄|youcaihuahuang|#fbda41
佛手黄|foshouhuang|#fed71a
篾黄|miehuang|#f7de98
葵扇黄|kuishanhuang|#f8d86a
柠檬黄|ningmenghuang|#fcd337
金瓜黄|jinguahuang|#fcd217
藤黄|tenghuang|#ffd111
酪黄|laohuang|#f6dead
香水玫瑰黄|xiangshuimeiguihuang|#f7da94
淡密黄|danmihuang|#f9d367
大豆黄|dadouhuang|#fbcd31
素馨黄|suxinhuang|#fccb16
向日葵黄|xiangrikuihuang|#fecc11
雅梨黄|yalihuang|#fbc82f
黄连黄|huanglianhuang|#fcc515
金盏黄|jinzhanhuang|#fcc307
蛋壳黄|dankehuang|#f8c387
肉色|rouse|#f7c173
鹅掌黄|ezhanghuang|#fbb929
鸡蛋黄|jidanhuang|#fbb612
鼬黄|youhuang|#fcb70a
榴萼黄|liuehuang|#f9a633
淡橘橙|danjucheng|#fba414
枇杷黄|pipahuang|#fca106
橙皮黄|chengpihuang|#fca104
北瓜黄|beiguahuang|#fc8c23
杏黄|xinghuang|#f28e16
雄黄|xionghuang|#ff9900
万寿菊黄|wanshoujuhuang|#fb8b05
菊蕾白|juleibai|#e9ddb6
秋葵黄|qiukuihuang|#eed045
硫华黄|liuhuahuang|#f2ce2b
柚黄|youhuang|#f1ca17
芒果黄|mangguohuang|#ddc871
蒿黄|haohuang|#dfc243
姜黄|jianghuang|#e2c027
香蕉黄|xiangjiaohuang|#e4bf11
草黄|caohuang|#d2b42c
新禾绿|xinhelv|#d2b116
月灰|yuehui|#b7ae8f
淡灰绿|danhuilv|#ad9e5f
草灰绿|caohuilv|#8e804b
苔绿|tailv|#887322
碧螺春绿|biluochunlv|#867018
燕羽灰|yanyuhui|#685e48
蟹壳灰|xiekehui|#695e45
潭水绿|tanshuilv|#645822
橄榄绿|ganlanlv|#5e5314
蚌肉白|bangroubai|#f9f1db
豆汁黄|douzhihuang|#f8e8c1
淡茧黄|danjianhuang|#f9d770
乳鸭黄|ruyahuang|#ffc90c
荔肉白|liroubai|#f2e6ce
象牙黄|xiangyahuang|#f0d695
炒米黄|chaomihuang|#f4ce69
鹦鹉冠黄|yingwuguanhuang|#f6c430
木瓜黄|muguahuang|#f9c116
浅烙黄|qianlaohuang|#f9bd10
莲子白|lianzibai|#e5d3aa
谷黄|guhuang|#e8b004
栀子黄|zhizihuang|#ebb10d
芥黄|jiehuang|#d9a40e
银鼠灰|yinshuhui|#b5aa90
尘灰|chenhui|#b6a476
枯绿|kulv|#b78d12
鲛青|jiaoqing|#87723e
粽叶绿|zongyelv|#876818
灰绿|huilv|#8a6913
鹤灰|hehui|#4a4035
淡松烟|dansongyan|#4d4030
暗海水绿|anhaishuilv|#584717
棕榈绿|zonglvlv|#5b4913
米色|mise|#f9e9cd
淡肉色|danrouse|#f8e0b0
麦芽糖黄|maiyatanghuang|#f9d27d
琥珀黄|hupohuang|#feba07
甘草黄|gancaohuang|#f3bf4c
初熟杏黄|chushuxinghuang|#f8bc31
浅驼色|qiantuose|#e2c17c
沙石黄|shashihuang|#e5b751
虎皮黄|hupihuang|#eaad1a
土黄|tuhuang|#d6a01d
百灵鸟灰|bailingniaohui|#b4a992
山鸡黄|shanjihuang|#b78b26
龟背黄|guibeihuang|#826b48
苍黄|canghuang|#806332
莱阳梨黄|laiyanglihuang|#815f25
蜴蜊绿|yililv|#835e1d
松鼠灰|songshuhui|#4f4032
橄榄灰|ganlanhui|#503e2a
蟹壳绿|xiekelv|#513c20
古铜绿|gutonglv|#533c1b
焦茶绿|jiaochalv|#553b18
粉白|fenbai|#fbf2e3
落英淡粉|luoyingdanfen|#f9e8d0
瓜瓤粉|guarangfen|#f9cb8b
蜜黄|mihuang|#fbb957
金叶黄|jinyehuang|#ffa60f
金莺黄|jinyinghuang|#f4a83a
鹿角棕|lujiaozong|#e3bd8d
凋叶棕|diaoyezong|#e7a23f
玳瑁黄|daimaohuang|#daa45a
软木黄|ruanmuhuang|#de9e44
风帆黄|fengfanhuang|#dc9123
桂皮淡棕|guipidanzong|#c09351
猴毛灰|houmaohui|#97846c
山鸡褐|shanjihe|#986524
驼色|tuose|#66462a
茶褐|chahe|#5d3d21
古铜褐|gutonghe|#5c3719
荷花白|hehuabai|#fbecde
玫瑰粉|meiguifen|#f8b37f
橘橙|jucheng|#f97d1c
美人焦橙|meirenjiaocheng|#fa7e23
润红|runhong|#f7cdbc
淡桃红|dantaohong|#f6cec1
海螺橙|hailuocheng|#f0945d
桃红|taohong|#f0ada0
颊红|jiahong|#eeaa9c
淡罂粟红|danyingsuhong|#eea08c
晨曦红|chenxihong|#ea8958
蟹壳红|xiekehong|#f27635
金莲花橙|jinlianhuacheng|#f86b1d
草莓红|caomeihong|#ef6f48
龙睛鱼红|longjingyuhong|#ef632b
蜻蜓红|qingtinghong|#f1441d
大红|dahong|#f04b22
柿红|shihong|#f2481b
榴花红|liuhuahong|#f34718
银朱|yinzhu|#f43e06
朱红|zhuhong|#ed5126
鲑鱼红|guiyuhong|#f09c5a
金黄|jinhuang|#f26b1f
鹿皮褐|lupihe|#d99156
醉瓜肉|zuiguarou|#db8540
麂棕|jizong|#de7622
淡银灰|danyinhui|#c1b2a3
淡赭|danzhe|#be7e4a
槟榔综|binglangzong|#c1651a
银灰|yinhui|#918072
海鸥灰|haiouhui|#9a8878
淡咖啡|dankafei|#945833
岩石棕|yanshizong|#964d22
芒果棕|mangguozong|#954416
石板灰|shibanhui|#624941
珠母灰|zhumuhui|#64483d
丁香棕|dingxiangzong|#71361d
咖啡|kafei|#753117
筍皮棕|sunpizong|#732e12
燕颔红|yanhanhong|#fc6315
玉粉红|yufenhong|#e8b49a
金驼|jintuo|#e46828
铁棕|tiezong|#d85916
蛛网灰|zhuwanghui|#b7a091
淡可可棕|dankekezong|#b7511d
中红灰|zhonghonghui|#8b614d
淡土黄|dantuhuang|#8c4b31
淡豆沙|dandousha|#873d24
椰壳棕|yekezong|#883a1e
淡铁灰|dantiehui|#5b423a
中灰驼|zhonghuituo|#603d30
淡栗棕|danlizong|#673424
可可棕|kekezong|#652b1c
柞叶棕|zhayezong|#692a1b
野蔷薇红|yeqiangweihong|#fb9968
菠萝红|boluohong|#fc7930
藕荷|ouhe|#edc3ae
陶瓷红|taocihong|#e16723
晓灰|xiaohui|#d4c4b7
余烬红|yujinhong|#cf7543
火砖红|huozhuanhong|#cd6227
火泥棕|huonizong|#aa6a4c
绀红|ganhong|#a6522c
橡树棕|xiangshuzong|#773d31
海报灰|haibaohui|#483332
玫瑰灰|meiguihui|#4b2e2b
火山棕|huoshanzong|#482522
豆沙|dousha|#481e1c
淡米粉|danmifen|#fbeee2
初桃粉红|chutaofenhong|#f6dcce
介壳淡粉红|jieqiaodanfenhong|#f7cfba
淡藏花红|dancanghuahong|#f6ad8f
瓜瓤红|guaranghong|#f68c60
芙蓉红|furonghong|#f9723d
莓酱红|meijianghong|#fa5d19
法螺红|faluohong|#ee8055
落霞红|luoxiahong|#cf4813
淡玫瑰灰|danmeiguihui|#b89485
蟹蝥红|xiemaohong|#b14b28
火岩棕|huoyanzong|#863020
赭石|zheshi|#862617
暗驼棕|antuozong|#592620
酱棕|jiangzong|#5a1f1b
栗棕|lizong|#5c1e19
洋水仙红|yangshuixianhong|#f4c7ba
谷鞘红|guqiaohong|#f17666
苹果红|pingguohong|#f15642
铁水红|tieshuihong|#f5391c
桂红|guihong|#f25a47
极光红|jiguanghong|#f33b1f
粉红|fenhong|#f2b9b2
舌红|shehong|#f19790
曲红|quhong|#f05a46
红汞红|honggonghong|#f23e23
淡绯|danfei|#f2cac9
无花果红|wuhuaguohong|#efafad
榴子红|liuzihong|#f1908c
胭脂红|yanzhihong|#f03f24
合欢红|hehuanhong|#f0a1a8
春梅红|chunmeihong|#f1939c
香叶红|xiangyehong|#f07c82
珊瑚红|shanhuhong|#f04a3a
萝卜红|luobohong|#f13c22
淡茜红|danqianhong|#e77c8e
艳红|yanhong|#ed5a65
淡菽红|danshuhong|#ed4845
鱼鳃红|yusaihong|#ed3b2f
樱桃红|yingtaohong|#ed3321
淡蕊香红|danruixianghong|#ee4866
石竹红|shizhuhong|#ee4863
草茉莉红|caomolihong|#ef475d
茶花红|chahuahong|#ee3f4d
枸枢红|goushuhong|#ed3333
秋海棠红|qiuhaitanghong|#ec2b24
丽春红|lichunhong|#eb261a
夕阳红|xiyanghong|#de2a18
鹤顶红|hedinghong|#d42517
鹅血石红|exueshihong|#ab372f
覆盆子红|fupenzihong|#ac1f18
貂紫|diaozi|#5d3131
暗玉紫|anyuzi|#5c2223
栗紫|lizi|#5a191b
葡萄酱紫|putaojiangzi|#5a1216
牡丹粉红|mudanfenhong|#eea2a4
山茶红|shanchahong|#ed556a
海棠红|haitanghong|#f03752
玉红|yuhong|#c04851
高粱红|gaolianghong|#c02c38
满江红|manjianghong|#a7535a
枣红|zaohong|#7c1823
葡萄紫|putaozi|#4c1f24
酱紫|jiangzi|#4d1018
淡曙红|danshuhong|#ee2746
唐菖蒲红|tangchangpuhong|#de1c31
鹅冠红|eguanhong|#d11a2d
莓红|meihong|#c45a65
枫叶红|fengyehong|#c21f30
苋菜红|xiancaihong|#a61b29
烟红|yanhong|#894e54
暗紫苑红|anziyuanhong|#82202b
殷红|yanhong|#82111f
猪肝紫|zhuganzi|#541e24
金鱼紫|jinyuzi|#500a16
草珠红|caozhuhong|#f8ebe6
淡绛红|danjianghong|#ec7696
品红|pinhong|#ef3473
凤仙花红|fengxianhuahong|#ea7293
粉团花红|fentuanhuahong|#ec9bad
夹竹桃红|jiazhutaohong|#eb507e
榲桲红|wenpohong|#ed2f6a
姜红|jianghong|#eeb8c3
莲瓣红|lianbanhong|#ea517f
水红|shuihong|#f1c4cd
报春红|baochunhong|#ec8aa4
月季红|yuejihong|#ce5777
豇豆红|jiangdouhong|#ed9db2
霞光红|xiaguanghong|#ef82a0
松叶牡丹红|songyemudanhong|#eb3c70
喜蛋红|xidanhong|#ec2c64
鼠鼻红|shubihong|#e3b4b8
尖晶玉红|jianjingyuhong|#cc163a
山黎豆红|shanlidouhong|#c27c88
锦葵红|jinkuihong|#bf3553
鼠背灰|shubeihui|#73575c
甘蔗紫|ganzhezi|#621624
石竹紫|shizhuzi|#63071c
苍蝇灰|cangyinghui|#36282b
卵石紫|luanshizi|#30161c
李紫|lizi|#2b1216
茄皮紫|qiepizi|#2d0c13
吊钟花红|diaozhonghuahong|#ce5e8a
兔眼红|tuyanhong|#ec4e8a
紫荆红|zijinghong|#ee2c79
菜头紫|caitouzi|#951c48
鹞冠紫|yaoguanzi|#621d34
葡萄酒红|putaojiuhong|#62102e
磨石紫|moshizi|#382129
檀紫|tanzi|#381924
火鹅紫|huoezi|#33141e
墨紫|mozi|#310f1b
晶红|jinghong|#eea6b7
扁豆花红|biandouhuahong|#ef498b
白芨红|baijihong|#de7897
嫩菱红|nenlinghong|#de3f7c
菠根红|bogenhong|#d13c74
酢酱草红|cujiangcaohong|#c5708b
洋葱紫|yangcongzi|#a8456b
海象紫|haixiangzi|#4b1e2f
绀紫|ganzi|#461629
古铜紫|gutongzi|#440e25
石蕊红|shiruihong|#f0c9cf
芍药耕红|shaoyaogenghong|#eba0b3
藏花红|canghuahong|#ec2d7a
初荷红|chuhehong|#e16c96
马鞭草紫|mabiancaozi|#ede3e7
丁香淡紫|dingxiangdanzi|#e9d7df
丹紫红|danzihong|#d2568c
玫瑰红|meiguihong|#d2357d
淡牵牛紫|danqianniuzi|#d1c2d3
凤信紫|fengxinzi|#c8adc4
萝兰紫|luolanzi|#c08eaf
玫瑰紫|meiguizi|#ba2f7b
藤萝紫|tengluozi|#8076a3
槿紫|jinzi|#806d9e
蕈紫|xunzi|#815c94
桔梗紫|jiegengzi|#813c85
魏紫|weizi|#7e1671
芝兰紫|zhilanzi|#e9ccd3
菱锰红|lingmenghong|#d276a3
龙须红|longxuhong|#cc5595
蓟粉红|jifenhong|#e6d2d5
电气石红|dianqishihong|#c35691
樱草紫|yingcaozi|#c06f98
芦穗灰|lusuihui|#bdaead
隐红灰|yinhonghui|#b598a1
苋菜紫|xiancaizi|#9b1e64
芦灰|luhui|#856d72
暮云灰|muyunhui|#4f383e
斑鸠灰|banjiuhui|#482936
淡藤萝紫|dantengluozi|#f2e7e5
淡青紫|danqingzi|#e0c8d1
青蛤壳紫|qinghakezi|#bc84a8
豆蔻紫|doukouzi|#ad6598
扁豆紫|biandouzi|#a35c8f
芥花紫|jiehuazi|#983680
青莲|qinglian|#8b2671
芓紫|zizi|#894276
葛巾紫|gejinzi|#7e2065
牵牛紫|qianniuzi|#681752
紫灰|zihui|#5d3f51
龙睛鱼紫|longjingyuzi|#4e2a40
荸荠紫|biqizi|#411c35
古鼎灰|gudinghui|#36292f
乌梅紫|wumeizi|#1e131d
深牵牛紫|shenqianniuzi|#1c0d1a
银白|yinbai|#f1f0ed
芡食白|qianshibai|#e2e1e4
远山紫|yuanshanzi|#ccccd6
淡蓝紫|danlanzi|#a7a8bd
山梗紫|shangengzi|#61649f
螺甸紫|luodianzi|#74759b
玛瑙灰|manaohui|#cfccc9
野菊紫|yejuzi|#525288
满天星紫|mantianxingzi|#2e317c
锌灰|xinhui|#7a7374
野葡萄紫|yeputaozi|#302f4b
剑锋紫|jianfengzi|#3e3841
龙葵紫|longkuizi|#322f3b
暗龙胆紫|anlongdanzi|#22202e
晶石紫|jingshizi|#1f2040
暗蓝紫|anlanzi|#131124
景泰蓝|jingtailan|#2775b6
尼罗蓝|niluolan|#2474b5
远天蓝|yuantianlan|#d0dfe6
星蓝|xinglan|#93b5cf
羽扇豆蓝|yushandoulan|#619ac3
花青|huaqing|#2376b7
睛蓝|jinglan|#5698c3
虹蓝|honglan|#2177b8
湖水蓝|hushuilan|#b0d5df
秋波蓝|qiubolan|#8abcd1
涧石蓝|jianshilan|#66a9c9
潮蓝|chaolan|#2983bb
群青|qunqing|#1772b4
霁青|jiqing|#63bbd0
碧青|biqing|#5cb3cc
宝石蓝|baoshilan|#2486b9
天蓝|tianlan|#1677b3
柏林蓝|bolinlan|#126bae
海青|haiqing|#22a2c3
钴蓝|gulan|#1a94bc
鸢尾蓝|yuanweilan|#158bb8
牵牛花蓝|qianniuhualan|#1177b0
飞燕草蓝|feiyancaolan|#0f59a4
品蓝|pinlan|#2b73af
银鱼白|yinyubai|#cdd1d3
安安蓝|ananlan|#3170a7
鱼尾灰|yuweihui|#5e616d
鲸鱼灰|jingyuhui|#475164
海参灰|haishenhui|#fffefa
沙鱼灰|shayuhui|#35333c
钢蓝|ganglan|#0f1423
云水蓝|yunshuilan|#baccd9
晴山蓝|qingshanlan|#8fb2c9
靛青|dianqing|#1661ab
大理石灰|dalishihui|#c4cbcf
海涛蓝|haitaolan|#15559a
蝶翅蓝|diechilan|#4e7ca1
海军蓝|haijunlan|#346c9c
水牛灰|shuiniuhui|#2f2f35
牛角灰|niujiaohui|#2d2e36
燕颔蓝|yanhanlan|#131824
云峰白|yunfengbai|#d8e3e7
井天蓝|jingtianlan|#c3d7df
云山蓝|yunshanlan|#2f90b9
釉蓝|youlan|#1781b5
鸥蓝|oulan|#c7d2d4
搪磁蓝|tangcilan|#11659a
月影白|yueyingbai|#c0c4c3
星灰|xinghui|#b2bbbe
淡蓝灰|danlanhui|#5e7987
鷃蓝|yanlan|#144a74
嫩灰|nenhui|#74787a
战舰灰|zhanjianhui|#495c69
瓦罐灰|waguanhui|#47484c
青灰|qinghui|#2b333e
鸽蓝|gelan|#1c2938
钢青|gangqing|#142334
暗蓝|anlan|#101f30
月白|yuebai|#eef7f2
海天蓝|haitianlan|#c6e6e8
清水蓝|qingshuilan|#93d5dc
瀑布蓝|pubulan|#51c4d3
蔚蓝|weilan|#29b7cb
孔雀蓝|kongquelan|#0eb0c9
甸子蓝|dianzilan|#10aec2
石绿|shilv|#57c3c2
竹篁绿|zhuhuanglv|#b9dec9
粉绿|fenlv|#83cbac
美蝶绿|meidielv|#12aa9c
毛绿|maolv|#66c18c
蔻梢绿|koushaolv|#5dbe8a
麦苗绿|maimiaolv|#55bb8a
蛙绿|walv|#45b787
铜绿|tonglv|#2bae85
竹绿|zhulv|#1ba784
蓝绿|lanlv|#12a182
穹灰|qionghui|#c4d7d6
翠蓝|cuilan|#1e9eb3
胆矾蓝|danfanlan|#0f95b0
樫鸟蓝|jianniaolan|#1491a8
闪蓝|shanlan|#7cabb1
冰山蓝|bingshanlan|#a4aca7
虾壳青|xiakeqing|#869d9d
晚波蓝|wanbolan|#648e93
蜻蜓蓝|qingtinglan|#3b818c
玉鈫蓝|yuqinlan|#126e82
垩灰|ehui|#737c7b
夏云灰|xiayunhui|#617172
苍蓝|canglan|#134857
黄昏灰|huanghunhui|#474b4c
灰蓝|huilan|#21373d
深灰蓝|shenhuilan|#132c33
玉簪绿|yuzanlv|#a4cab6
青矾绿|qingfanlv|#2c9678
草原远绿|caoyuanyuanlv|#9abeaf
梧枝绿|wuzhilv|#69a794
浪花绿|langhualv|#92b3a5
海王绿|haiwanglv|#248067
亚丁绿|yadinglv|#428675
镍灰|niehui|#9fa39a
明灰|minghui|#8a988e
淡绿灰|danlvhui|#70887d
飞泉绿|feiquanlv|#497568
狼烟灰|langyanhui|#5d655f
绿灰|lvhui|#314a43
苍绿|canglv|#223e36
深海绿|shenhailv|#1a3b32
长石灰|changshihui|#363433
苷蓝绿|ganlanlv|#1f2623
莽丛绿|mangconglv|#141e1b
淡翠绿|dancuilv|#c6dfc8
明绿|minglv|#9eccab
田园绿|tianyuanlv|#68b88e
翠绿|cuilv|#20a162
淡绿|danlv|#61ac85
葱绿|conglv|#40a070
孔雀绿|kongquelv|#229453
艾绿|ailv|#cad3c3
蟾绿|chanlv|#3c9566
宫殿绿|gongdianlv|#20894d
松霜绿|songshuanglv|#83a78d
蛋白石绿|danbaishilv|#579572
薄荷绿|bohelv|#207f4c
瓦松绿|wasonglv|#6e8b74
荷叶绿|heyelv|#1a6840
田螺绿|tianluolv|#5e665b
白屈菜绿|baiqucailv|#485b4d
河豚灰|hetunhui|#393733
蒽油绿|enyoulv|#373834
槲寄生绿|hujishenglv|#2b312c
云杉绿|yunshanlv|#15231b
嫩菊绿|nenjulv|#f0f5e5
艾背绿|aibeilv|#dfecd5
嘉陵水绿|jialingshuilv|#add5a2
玉髓绿|yusuilv|#41b349
鲜绿|xianlv|#43b244
宝石绿|baoshilv|#41ae3c
海沫绿|haimolyu|#e2e7bf
姚黄|yaohuang|#d0deaa
橄榄石绿|ganlanshilv|#b2cf87
水绿|shuilv|#8cc269
芦苇绿|luweilv|#b7d07a
槐花黄绿|huaihuahuanglv|#d2d97a
苹果绿|pingguolv|#bacf65
芽绿|yalv|#96c24e
蝶黄|diehuang|#e2d849
橄榄黄绿|ganlanhuanglv|#bec936
鹦鹉绿|yingwulv|#5bae23
油绿|youlv|#253d24
象牙白|xiangyabai|#fffef8
汉白玉|hanbaiyu|#f8f4ed
雪白|xuebai|#fffef9
鱼肚白|yudubai|#f7f4ed
珍珠灰|zhenzhuhui|#e4dfd7
浅灰|qianhui|#dad4cb
铅灰|qianhui|#bbb5ac
中灰|zhonghui|#a49c93
瓦灰|wahui|#867e76
夜灰|yehui|#847c74
雁灰|yanhui|#80766e
深灰|shenhui|#81776e`;
const FAMILY_META = [
  { id: 'red', title: '红', note: '胭脂、朱砂、海棠红' },
  { id: 'orange', title: '橙', note: '橘橙、琥珀、杏黄' },
  { id: 'yellow', title: '黄', note: '藤黄、缃色、秋香色' },
  { id: 'green', title: '绿', note: '竹青、松花、豆绿' },
  { id: 'cyan', title: '青', note: '天青、月白、碧色' },
  { id: 'blue', title: '蓝', note: '靛蓝、宝蓝、群青' },
  { id: 'purple', title: '紫', note: '紫棠、藕荷、葡萄紫' },
  { id: 'brown', title: '褐', note: '檀色、驼色、酱色' },
  { id: 'gray', title: '灰', note: '银鼠、瓦灰、墨色' }
];

function hexToRgbRaw(hex) {
  let value = String(hex || '').replace(/^#/, '');
  if (value.length === 3 || value.length === 4) value = [...value].map((ch) => ch + ch).join('');
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16)
  };
}
function rgbToHsvFloat(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta !== 0) {
    if (max === r) h = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / delta + 2) / 6;
    else h = ((r - g) / delta + 4) / 6;
  }
  return { h: h * 360, s: max === 0 ? 0 : delta / max, v: max };
}
function classifyChineseFamily(name, rgb) {
  const hsv = rgbToHsvFloat(rgb.r, rgb.g, rgb.b);
  const h = hsv.h;
  const s = hsv.s;
  const v = hsv.v;
  if (name.includes('紫')) return 'purple';
  if (/[棕褐酱驼栗咖檀赭]/.test(name)) return 'brown';
  if (/[灰银铅墨黑白霜]/.test(name) && s < 0.40) return 'gray';
  if (s < 0.10) return 'gray';
  if (v < 0.35 && h > 8 && h < 75) return 'brown';
  if (h < 15) return 'red';
  if (h < 42) return 'orange';
  if (h < 68) return 'yellow';
  if (h < 165) return 'green';
  if (h < 200) return 'cyan';
  if (h < 255) return 'blue';
  if (h < 340) return 'purple';
  return 'red';
}
const CHINESE_COLORS = CHINESE_RAW.split(/\n/).map((line) => {
  const [name, pinyin, hex] = line.trim().split('|');
  const rgb = hexToRgbRaw(hex);
  return {
    name,
    pinyin,
    hex: hex.toUpperCase(),
    rgb,
    family: classifyChineseFamily(name, rgb)
  };
});
// 旧的 28 个中文色名保留给 dev.color 的兼容字段。
const LEGACY_CHINESE = [
  ['朱砂', '#ff4c00'], ['石青', '#1685a9'], ['藤黄', '#ffb61e'], ['花青', '#003472'],
  ['胭脂', '#9d2933'], ['黛青', '#3e3e3e'], ['月白', '#d6ecf0'], ['天水碧', '#d3e0d1'],
  ['竹青', '#789262'], ['绯红', '#c83c23'], ['杏黄', '#f9b612'], ['黛蓝', '#425066'],
  ['青莲', '#801dae'], ['紫檀', '#4c221b'], ['赭石', '#845a33'], ['松花', '#bce672'],
  ['缃色', '#f0c239'], ['鸭卵青', '#e0eee8'], ['靛青', '#177cb0'], ['漆黑', '#161823'],
  ['荔色', '#d27f3d'], ['驼色', '#a88462'], ['秋香色', '#d9b611'], ['涧石蓝', '#8fa9c3'],
  ['海棠红', '#db5a6b'], ['丁香紫', '#ccb8d0'], ['鸚哥綠', '#5b8c6f'], ['密陀僧', '#b26d2e']
];

function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
function clampByte(value) { return clamp(Math.round(value), 0, 255); }
function parsePercentOrNumber(token, scale = 1) {
  const text = String(token).trim();
  if (text.endsWith('%')) return Number(text.slice(0, -1)) / 100 * scale;
  return Number(text);
}
function parseAlphaToken(token) {
  if (token === undefined) return 1;
  const text = String(token).trim();
  if (text.endsWith('%')) return clamp(Number(text.slice(0, -1)) / 100, 0, 1);
  return clamp(Number(text), 0, 1);
}
function parseColor(input) {
  const original = String(input ?? '').trim();
  let text = original.toLowerCase();
  if (!text) throw new Error('先输入一个颜色');
  if (text === 'transparent' || text === 'none') return { r: 0, g: 0, b: 0, a: 0 };
  const aliases = {
    '红': '#ff0000', '红色': '#ff0000', '蓝': '#0000ff', '蓝色': '#0000ff', '绿': '#008000', '绿色': '#008000',
    '黄': '#ffff00', '黄色': '#ffff00', '紫': '#800080', '紫色': '#800080', '金': '#ffd700', '金色': '#ffd700',
    '银': '#c0c0c0', '银色': '#c0c0c0', '海军蓝': '#000080', '天蓝': '#87ceeb', '草绿': '#3cb371', '番茄红': '#ff6347',
    '象牙白': '#fffff0', '白': '#ffffff', '白色': '#ffffff', '黑': '#000000', '黑色': '#000000', '灰': '#808080',
    '灰色': '#808080', '橙': '#ffa500', '橙色': '#ffa500', '粉': '#ffc0cb', '粉色': '#ffc0cb', '青': '#00ffff',
    '青色': '#00ffff', '棕': '#8b4513', '棕色': '#8b4513'
  };
  if (aliases[original]) text = aliases[original];
  else if (aliases[text]) text = aliases[text];
  const chinese = CHINESE_COLORS.find((item) => item.name === original);
  if (chinese) return { r: chinese.rgb.r, g: chinese.rgb.g, b: chinese.rgb.b, a: 1 };
  const legacyChinese = LEGACY_CHINESE.find(([name]) => name === original);
  if (legacyChinese) return parseColor(legacyChinese[1]);
  if (NAMED_COLORS[text]) text = NAMED_COLORS[text];
  let match;
  if ((match = text.match(/^0x([0-9a-f]{6})$/))) text = `#${match[1]}`;
  if ((match = text.match(/^#?([0-9a-f]+)$/))) {
    let hex = match[1];
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((ch) => ch + ch).join('');
    if (![6, 8].includes(hex.length)) throw new Error('色值长度不对，支持 #RGB / #RGBA / #RRGGBB / #RRGGBBAA');
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  if ((match = text.match(/^rgba?\((.*)\)$/))) {
    const parts = match[1].trim().split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) throw new Error('RGB 写法不对');
    const channel = (token) => parsePercentOrNumber(token, 255);
    const values = [channel(parts[0]), channel(parts[1]), channel(parts[2])].map(clampByte);
    if (values.some((value) => !Number.isFinite(value))) throw new Error('RGB 写法不对');
    return { r: values[0], g: values[1], b: values[2], a: parseAlphaToken(parts[3]) };
  }
  if ((match = text.match(/^hsla?\((.*)\)$/))) {
    const parts = match[1].trim().split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) throw new Error('HSL 写法不对');
    const hue = Number(parts[0].replace(/deg$/, ''));
    const sat = Number(parts[1].replace(/%$/, '')) / 100;
    const light = Number(parts[2].replace(/%$/, '')) / 100;
    if (![hue, sat, light].every(Number.isFinite)) throw new Error('HSL 写法不对');
    return hslToRgb(hue, sat, light, parseAlphaToken(parts[3]));
  }
  if ((match = text.match(/^hs[vb]a?\((.*)\)$/))) {
    const parts = match[1].trim().split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) throw new Error('HSV 写法不对');
    const hue = Number(parts[0].replace(/deg$/, ''));
    const sat = Number(parts[1].replace(/%$/, '')) / 100;
    const value = Number(parts[2].replace(/%$/, '')) / 100;
    if (![hue, sat, value].every(Number.isFinite)) throw new Error('HSV 写法不对');
    return hsvToRgb(hue, sat, value, parseAlphaToken(parts[3]));
  }
  if ((match = text.match(/^cmyka?\((.*)\)$/))) {
    const parts = match[1].trim().split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 4) throw new Error('CMYK 写法不对');
    const [c, m, y, k] = parts.slice(0, 4).map((part) => clamp(Number(part.replace(/%$/, '')) / 100, 0, 1));
    if (![c, m, y, k].every(Number.isFinite)) throw new Error('CMYK 写法不对');
    return {
      r: clampByte(255 * (1 - c) * (1 - k)),
      g: clampByte(255 * (1 - m) * (1 - k)),
      b: clampByte(255 * (1 - y) * (1 - k)),
      a: parseAlphaToken(parts[4])
    };
  }
  if ((match = text.match(/^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/))) {
    const values = [Number(match[1]), Number(match[2]), Number(match[3])].map(clampByte);
    return { r: values[0], g: values[1], b: values[2], a: 1 };
  }
  throw new Error('认不出的颜色格式，支持 #hex / rgb() / hsl() / hsv() / cmyk() / 常见颜色名或中国传统色名');
}

function hslToRgb(h, s, l, a = 1) {
  const hue = ((h % 360) + 360) % 360 / 360;
  const sat = clamp(s, 0, 1);
  const light = clamp(l, 0, 1);
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  let r;
  let g;
  let b;
  if (sat === 0) { r = g = b = light; }
  else {
    const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
    const p = 2 * light - q;
    r = hue2rgb(p, q, hue + 1 / 3);
    g = hue2rgb(p, q, hue);
    b = hue2rgb(p, q, hue - 1 / 3);
  }
  return { r: clampByte(r * 255), g: clampByte(g * 255), b: clampByte(b * 255), a };
}
function hsvToRgb(h, s, v, a = 1) {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const val = clamp(v, 0, 1);
  const c = val * sat;
  const x = c * (1 - Math.abs((hue / 60) % 2 - 1));
  const m = val - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) { r = c; g = x; }
  else if (hue < 120) { r = x; g = c; }
  else if (hue < 180) { g = c; b = x; }
  else if (hue < 240) { g = x; b = c; }
  else if (hue < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return { r: clampByte((r + m) * 255), g: clampByte((g + m) * 255), b: clampByte((b + m) * 255), a };
}
function rgbToHslValues(r, g, b) {
  const rn = r / 255; const gn = g / 255; const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const delta = max - min;
    s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    if (max === rn) h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / delta + 2) / 6;
    else h = ((rn - gn) / delta + 4) / 6;
  }
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}
function rgbToHsvValues(r, g, b) {
  const hsv = rgbToHsvFloat(r, g, b);
  return { h: Math.round(hsv.h), s: Math.round(hsv.s * 100), v: Math.round(hsv.v * 100) };
}
function rgbToCmykValues(r, g, b) {
  const c = 1 - r / 255;
  const m = 1 - g / 255;
  const y = 1 - b / 255;
  const k = Math.min(c, m, y);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
  return {
    c: Math.round(((c - k) / (1 - k)) * 100),
    m: Math.round(((m - k) / (1 - k)) * 100),
    y: Math.round(((y - k) / (1 - k)) * 100),
    k: Math.round(k * 100)
  };
}
function fixed(value, digits = 3) {
  return Number(value.toFixed(digits)).toString();
}
function alphaText(a) {
  return String(Number(clamp(a, 0, 1).toFixed(2)));
}
function relativeLuminance(r, g, b) {
  const channel = (value) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrastRatio(l1, l2) {
  const high = Math.max(l1, l2);
  const low = Math.min(l1, l2);
  return (high + 0.05) / (low + 0.05);
}
function toHexPair(value) { return value.toString(16).padStart(2, '0').toUpperCase(); }
function colorFormats(r, g, b, a) {
  const hex = `#${toHexPair(r)}${toHexPair(g)}${toHexPair(b)}`;
  const hexAlpha = `${hex}${toHexPair(clampByte(a * 255))}`;
  const rgbaAlpha = alphaText(a);
  const hsl = rgbToHslValues(r, g, b);
  const hsv = rgbToHsvValues(r, g, b);
  const cmyk = rgbToCmykValues(r, g, b);
  const alphaHex = toHexPair(clampByte(a * 255));
  const semi = a < 1;
  const items = [
    { id: 'hex', title: 'HEX', group: '标准表示', value: hex },
    { id: 'hexAlpha', title: 'HEX（含透明度）', group: '标准表示', value: hexAlpha },
    { id: 'rgb', title: 'RGB', group: '标准表示', value: `rgb(${r}, ${g}, ${b})` },
    { id: 'rgba', title: 'RGBA', group: '标准表示', value: `rgba(${r}, ${g}, ${b}, ${rgbaAlpha})` },
    { id: 'hsl', title: 'HSL', group: '标准表示', value: `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)` },
    { id: 'hsv', title: 'HSV / HSB', group: '标准表示', value: `hsv(${hsv.h}, ${hsv.s}%, ${hsv.v}%)` },
    { id: 'cmyk', title: 'CMYK', group: '标准表示', value: `cmyk(${cmyk.c}%, ${cmyk.m}%, ${cmyk.y}%, ${cmyk.k}%)` },
    { id: 'swiftUI', title: 'SwiftUI', group: '代码', value: semi ? `Color(.sRGB, red: ${fixed(r / 255)}, green: ${fixed(g / 255)}, blue: ${fixed(b / 255)}, opacity: ${alphaText(a)})` : `Color(red: ${fixed(r / 255)}, green: ${fixed(g / 255)}, blue: ${fixed(b / 255)})` },
    { id: 'nsColor', title: 'AppKit NSColor', group: '代码', value: `NSColor(srgbRed: ${fixed(r / 255)}, green: ${fixed(g / 255)}, blue: ${fixed(b / 255)}, alpha: ${alphaText(a)})` },
    { id: 'uiColor', title: 'UIKit UIColor', group: '代码', value: `UIColor(red: ${fixed(r / 255)}, green: ${fixed(g / 255)}, blue: ${fixed(b / 255)}, alpha: ${alphaText(a)})` },
    { id: 'android', title: 'Android', group: '代码', value: `#${alphaHex}${toHexPair(r)}${toHexPair(g)}${toHexPair(b)}` },
    { id: 'flutter', title: 'Flutter', group: '代码', value: `Color(0x${alphaHex}${toHexPair(r)}${toHexPair(g)}${toHexPair(b)})` },
    { id: 'java', title: 'Java / AWT', group: '代码', value: `new Color(${r}, ${g}, ${b}, ${clampByte(a * 255)})` },
    { id: 'cssVariable', title: 'CSS 变量', group: '样式', value: `--color: ${hex};` }
  ];
  return { items, hex, hexAlpha, hsl, hsv, cmyk, rgbaAlpha };
}
function nearestList(r, g, b, limit = 5) {
  return CHINESE_COLORS
    .map((item) => {
      const distance = (item.rgb.r - r) ** 2 + (item.rgb.g - g) ** 2 + (item.rgb.b - b) ** 2;
      return { name: item.name, pinyin: item.pinyin, hex: item.hex, family: item.family, distance };
    })
    .sort((x, y) => x.distance - y.distance)
    .slice(0, limit);
}
function namedList(r, g, b, limit = 5) {
  return Object.entries(NAMED_COLORS)
    .map(([name, hex]) => {
      const rgb = hexToRgbRaw(hex);
      const distance = (rgb.r - r) ** 2 + (rgb.g - g) ** 2 + (rgb.b - b) ** 2;
      return { name, hex: hex.toUpperCase(), distance };
    })
    .sort((x, y) => x.distance - y.distance)
    .slice(0, limit);
}
function colorInfo(input) {
  const { r, g, b, a } = parseColor(input);
  const formats = colorFormats(r, g, b, a);
  const hsl = formats.hsl;
  const hsv = formats.hsv;
  const cmyk = formats.cmyk;
  const luminance = relativeLuminance(r, g, b);
  const contrastWhiteRatio = contrastRatio(luminance, 1);
  const contrastBlackRatio = contrastRatio(luminance, 0);
  const nearestChinese = nearestList(r, g, b, 5);
  const nearestNamed = namedList(r, g, b, 5);
  const scale = (ratio) => ({
    ratio: Number(ratio.toFixed(2)),
    aa: ratio >= 4.5,
    aaa: ratio >= 7,
    aaLarge: ratio >= 3,
    aaaLarge: ratio >= 4.5
  });
  return {
    hex: formats.hex,
    hexShort: r % 17 === 0 && g % 17 === 0 && b % 17 === 0 ? `#${toHexPair(r)[0]}${toHexPair(g)[0]}${toHexPair(b)[0]}` : formats.hex,
    hexAlpha: formats.hexAlpha,
    rgb: `rgb(${r}, ${g}, ${b})`,
    rgba: `rgba(${r}, ${g}, ${b}, ${formats.rgbaAlpha})`,
    hsl: `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`,
    hslValues: hsl,
    hsv: `hsv(${hsv.h}, ${hsv.s}%, ${hsv.v}%)`,
    hsvValues: hsv,
    cmyk: `cmyk(${cmyk.c}%, ${cmyk.m}%, ${cmyk.y}%, ${cmyk.k}%)`,
    cmykValues: cmyk,
    luminance: Number(luminance.toFixed(4)),
    contrastWhite: Number(contrastWhiteRatio.toFixed(2)),
    contrastBlack: Number(contrastBlackRatio.toFixed(2)),
    textOn: contrastWhiteRatio >= contrastBlackRatio ? '#FFFFFF' : '#000000',
    wcag: {
      white: { ...scale(contrastWhiteRatio), background: '#FFFFFF', foreground: '#000000' },
      black: { ...scale(contrastBlackRatio), background: '#000000', foreground: '#FFFFFF' }
    },
    chinese: nearestChinese[0],
    chineseList: nearestChinese,
    named: nearestNamed[0],
    nearestNamed: nearestNamed[0],
    nearestNamedList: nearestNamed,
    formats: formats.items,
    channels: { r, g, b, a }
  };
}

function chineseColorPayload() {
  const colors = CHINESE_COLORS.map((item) => ({
    name: item.name,
    pinyin: item.pinyin,
    hex: item.hex,
    family: item.family
  }));
  const families = FAMILY_META.map((family) => ({
    ...family,
    count: colors.filter((color) => color.family === family.id).length
  }));
  return { count: colors.length, colors, families };
}

// ==================== Cron ====================
function parseCron(expression) {
  const schedule = cron.parse(expression);
  return cron.toLegacySchedule(schedule);
}
function nextCronRuns(expression, count, from = new Date(), timeZone = 'local') {
  const schedule = cron.parse(expression);
  const n = Math.max(1, Math.min(50, Number(count) || 5));
  const dates = cron.nextRuns(schedule, from, n, timeZone);
  return dates.map((date) => ({
    local: cron.formatInZone(date, timeZone, false),
    iso: date.toISOString(),
    relative: Math.round(date.getTime() - from.getTime()),
    relativeText: cron.relativeText(date, from)
  }));
}
function cronMeta() {
  return {
    presets: cron.PRESETS,
    periods: cron.PERIODS,
    zones: cron.zoneOptions(),
    localZone: cron.localZoneName(),
    macros: cron.MACROS,
    limits: { count: 6 }
  };
}
function cronDiagnose(expression, timeZone = 'local') {
  let schedule = null;
  let error = null;
  const fieldErrors = cron.fieldErrors(expression);
  try { schedule = cron.parse(expression); }
  catch (err) { error = err.message; }
  return {
    valid: !!schedule,
    error: schedule ? null : (error || '表达式不合法'),
    fieldErrors: fieldErrors.length ? fieldErrors : (schedule ? [] : [error || '表达式不合法']),
    description: schedule ? cron.describe(schedule) : '',
    breakdown: schedule ? cron.breakdown(schedule) : [],
    hasSeconds: schedule ? schedule.hasSeconds : false,
    macro: schedule ? schedule.macro : null,
    zone: cron.resolveTimeZone(timeZone)
  };
}
function cronBuild(payload = {}) {
  const expression = cron.buildCron(payload);
  let description = '';
  try { description = cron.describe(cron.parse(expression)); } catch { description = ''; }
  return { expression, description };
}

// ==================== 端口 ====================
const PORT_GROUPS = [
  { id: 'common', title: '常用', ports: [21, 22, 23, 25, 53, 80, 110, 143, 443, 465, 587, 993, 995, 1080, 3000, 3306, 3389, 5432, 6379, 8080, 8443, 9200, 27017] },
  { id: 'web', title: 'Web / 前端', ports: [80, 443, 1313, 3000, 3001, 4200, 5000, 5173, 5174, 8000, 8001, 8080, 8081, 8443, 8888, 9000] },
  { id: 'db', title: '数据库', ports: [1433, 1521, 3306, 5432, 5984, 6379, 7000, 7199, 8086, 9042, 11211, 27017, 50000] },
  { id: 'remote', title: '远程 / 运维', ports: [22, 23, 873, 2375, 2376, 3389, 5900, 5985, 5986, 6443, 10250] },
  { id: 'mq', title: '消息 / 中间件', ports: [1883, 2181, 5672, 61616, 9092, 15672, 9090, 8083] },
  { id: 'game', title: '游戏 / 其他', ports: [25565, 19132, 7777, 7778, 27015, 34197, 51820] }
];
const PORT_SERVICES = {
  20: 'FTP-Data', 21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 67: 'DHCP', 69: 'TFTP',
  80: 'HTTP', 110: 'POP3', 111: 'RPC', 123: 'NTP', 135: 'MSRPC', 137: 'NetBIOS', 138: 'NetBIOS', 139: 'NetBIOS',
  143: 'IMAP', 161: 'SNMP', 389: 'LDAP', 443: 'HTTPS', 445: 'SMB', 465: 'SMTPS', 500: 'ISAKMP', 514: 'Syslog',
  515: 'LPD', 548: 'AFP', 554: 'RTSP', 587: 'SMTP', 631: 'IPP', 636: 'LDAPS', 873: 'rsync', 902: 'VMware',
  993: 'IMAPS', 995: 'POP3S', 1080: 'SOCKS', 1194: 'OpenVPN', 1313: 'Hugo', 1433: 'SQL Server', 1521: 'Oracle',
  1701: 'L2TP', 1723: 'PPTP', 1883: 'MQTT', 2049: 'NFS', 2181: 'ZooKeeper', 2375: 'Docker', 2376: 'Docker TLS',
  3000: 'Node / Rails', 3001: 'Node', 3128: 'Squid', 3306: 'MySQL', 3389: 'RDP', 4200: 'Angular',
  5000: 'Flask / UPnP', 5060: 'SIP', 5173: 'Vite', 5222: 'XMPP', 5353: 'mDNS', 5432: 'PostgreSQL',
  5566: 'Jellyfin', 5672: 'RabbitMQ', 5900: 'VNC', 5984: 'CouchDB', 5985: 'WinRM', 5986: 'WinRM TLS',
  6000: 'X11', 6379: 'Redis', 6443: 'K8s API', 7000: 'Cassandra', 7199: 'Cassandra JMX', 7777: 'Game',
  8000: 'HTTP-alt', 8001: 'HTTP-alt', 8008: 'HTTP-alt', 8080: 'HTTP-alt', 8081: 'HTTP-alt', 8083: 'InfluxDB',
  8086: 'InfluxDB', 8088: 'Hadoop', 8443: 'HTTPS-alt', 8888: 'HTTP-alt', 9000: 'SonarQube / PHP-FPM',
  9042: 'Cassandra CQL', 9090: 'Prometheus', 9092: 'Kafka', 9200: 'Elasticsearch', 9300: 'Elasticsearch',
  9418: 'Git', 10250: 'Kubelet', 11211: 'Memcached', 15672: 'RabbitMQ UI', 19132: 'Minecraft BE',
  25565: 'Minecraft', 27015: 'Source Dedicated', 27017: 'MongoDB', 34197: 'Factorio', 50000: 'DB2',
  51820: 'WireGuard', 61616: 'ActiveMQ', 62078: 'iPhone Sync'
};

function expandPorts(text) {
  const ports = new Set();
  for (const part of String(text || '').replace(/[，、]/g, ',').split(/[\s,]+/).filter(Boolean)) {
    const match = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!match) throw new Error(`端口写法不对：${part}`);
    const start = Number(match[1]);
    const end = Number(match[2] || match[1]);
    if (start < 1 || end > 65535 || start > end) throw new Error(`端口范围不合法：${part}`);
    if (end - start > 4096) throw new Error('一次最多扫描 4096 个端口');
    for (let port = start; port <= end; port += 1) ports.add(port);
  }
  if (!ports.size) throw new Error('先填写要扫描的端口');
  return [...ports].sort((a, b) => a - b);
}
function probePort(host, port, timeout = 1500) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (state, note) => {
      if (settled) return;
      settled = true;
      const elapsed = Date.now() - started;
      socket.destroy();
      resolve({
        port,
        open: state === 'open',
        state,
        ms: elapsed,
        latency: state === 'open' ? elapsed : null,
        service: PORT_SERVICES[port] || '—',
        note: note || ''
      });
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => finish('open'));
    socket.once('timeout', () => finish('filtered', `${timeout}ms 内无响应`));
    socket.once('error', (error) => {
      const code = error && error.code;
      if (code === 'ECONNREFUSED') finish('closed', '连接被拒绝');
      else if (code === 'ETIMEDOUT') finish('filtered', `${timeout}ms 内无响应`);
      else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') finish('failed', '地址解析失败');
      else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') finish('failed', '主机不可达');
      else finish('failed', error && error.message ? `连接失败：${error.message}` : '连接失败');
    });
  });
}
async function scanPorts(host, ports, timeout, concurrency = 128, hooks = {}) {
  const results = [];
  let cursor = 0;
  let openCount = 0;
  const total = ports.length;
  const workers = Math.max(1, Math.min(256, Number(concurrency) || 128));
  const worker = async () => {
    while (true) {
      if (hooks.isCancelled && hooks.isCancelled()) break;
      const index = cursor;
      cursor += 1;
      if (index >= ports.length) break;
      const result = await probePort(host, ports[index], timeout);
      if (result.open) openCount += 1;
      results.push(result);
      if (hooks.onProgress) hooks.onProgress({ scanned: results.length, total, openCount, result });
    }
  };
  await Promise.all(Array.from({ length: Math.min(workers, ports.length) }, worker));
  results.sort((a, b) => a.port - b.port);
  return { results, openCount, scanned: results.length, total, cancelled: !!(hooks.isCancelled && hooks.isCancelled()) };
}
function run(command, args, timeout = 10000) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr || error.message));
      else resolve(String(stdout));
    });
  });
}
async function localListeners() {
  if (process.platform === 'win32') {
    const output = await run('netstat', ['-ano', '-p', 'TCP']);
    const listeners = [];
    for (const line of output.split(/\r?\n/)) {
      const match = line.match(/^\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)/);
      if (match) listeners.push({ name: 'PID ' + match[3], command: '', address: match[1], port: Number(match[2]), pid: Number(match[3]) });
    }
    return listeners;
  }
  const output = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN']);
  const listeners = [];
  const seen = new Set();
  for (const line of output.split(/\r?\n/).slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 9) continue;
    const name = parts[0];
    const pid = Number(parts[1]);
    const addressPort = parts[8] || '';
    const match = addressPort.match(/^(.*):(\d+)$/);
    if (!match) continue;
    const key = `${pid}:${match[1]}:${match[2]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    listeners.push({ name, command: name, pid, address: match[1], port: Number(match[2]) });
  }
  return listeners;
}
function localInterfaces() {
  const list = [];
  const interfaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4') {
        list.push({ name, address: entry.address, internal: !!entry.internal });
      }
    }
  }
  if (!list.some((item) => item.address === '127.0.0.1')) {
    list.unshift({ name: 'lo0', address: '127.0.0.1', internal: true });
  }
  return list;
}

// ==================== 注册 ====================
module.exports = function register(ctx = {}) {
  const cancels = new Map();
  const emit = (name, data) => {
    try { if (typeof ctx.sendEvent === 'function') ctx.sendEvent(name, data); }
    catch { /* 事件发送失败不影响扫描 */ }
  };
  return {
    async 'dev.timestamp'(payload = {}) {
      return { result: parseTimestamp(payload.input, { unit: payload.unit, timeZone: payload.timeZone }) };
    },
    async 'dev.timestamp.span'(payload = {}) {
      return timestampSpan(payload);
    },
    async 'dev.timestamp.meta'() {
      return { units: TIMESTAMP_UNITS, zones: ZONES, cities: CITY_ZONES };
    },
    async 'dev.readClipboard'() {
      if (!ctx.clipboard || typeof ctx.clipboard.readText !== 'function') throw new Error('当前环境不支持读取剪贴板');
      return { text: await ctx.clipboard.readText() };
    },
    async 'dev.regex'(payload = {}) {
      return runRegex(payload);
    },
    async 'dev.regexLibrary'() {
      const categories = [];
      for (const item of REGEX_LIBRARY) if (!categories.includes(item.category)) categories.push(item.category);
      return {
        library: REGEX_LIBRARY,
        categories,
        tokens: REGEX_TOKENS,
        templateTokens: REGEX_TEMPLATE_TOKENS,
        flags: REGEX_FLAGS
      };
    },
    async 'dev.color'(payload = {}) {
      return {
        color: colorInfo(payload.input),
        chineseColors: LEGACY_CHINESE.map(([name, hex]) => ({ name, hex }))
      };
    },
    async 'dev.chineseColors'() {
      return chineseColorPayload();
    },
    async 'dev.cron'(payload = {}) {
      const expression = String(payload.expression ?? '');
      const count = Math.max(1, Math.min(50, Number(payload.count) || 6));
      const timeZone = payload.timeZone || 'local';
      const diagnosed = cronDiagnose(expression, timeZone);
      if (!diagnosed.valid) {
        return {
          runs: [],
          expression,
          count,
          valid: false,
          error: diagnosed.error,
          fieldErrors: diagnosed.fieldErrors,
          description: '',
          fields: [],
          zone: diagnosed.zone,
          timeZone
        };
      }
      const schedule = cron.parse(expression);
      let from = new Date();
      if (payload.from !== undefined && payload.from !== null && payload.from !== '') {
        from = payload.from instanceof Date ? payload.from : new Date(payload.from);
        if (Number.isNaN(from.getTime())) throw new Error('起始时间不合法');
      }
      const runs = nextCronRuns(expression, count, from, timeZone);
      return {
        runs,
        expression,
        count,
        valid: true,
        error: null,
        fieldErrors: [],
        description: cron.describe(schedule),
        fields: cron.breakdown(schedule),
        hasSeconds: schedule.hasSeconds,
        macro: schedule.macro,
        zone: diagnosed.zone,
        timeZone,
        generatedAt: from.toISOString()
      };
    },
    async 'dev.cron.diagnose'(payload = {}) {
      return cronDiagnose(String(payload.expression ?? ''), payload.timeZone || 'local');
    },
    async 'dev.cron.meta'() {
      return cronMeta();
    },
    async 'dev.cron.build'(payload = {}) {
      return cronBuild(payload);
    },
    async 'dev.cron.crontab'() {
      return cron.localCrontab();
    },
    async 'dev.port.scan'(payload = {}) {
      const host = String(payload.host || '').trim();
      if (!host) throw new Error('先填写主机地址');
      const ports = expandPorts(payload.ports);
      const timeout = Math.max(100, Math.min(10000, Number(payload.timeout) || 1500));
      const concurrency = Math.max(1, Math.min(256, Number(payload.concurrency) || 128));
      const scanId = String(payload.scanId || `scan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      const cancel = { cancelled: false };
      cancels.set(scanId, cancel);
      const started = Date.now();
      emit('dev.port.progress', { scanId, host, total: ports.length, scanned: 0, openCount: 0, started: true });
      try {
        const outcome = await scanPorts(host, ports, timeout, concurrency, {
          isCancelled: () => cancel.cancelled,
          onProgress: (data) => emit('dev.port.progress', { scanId, host, total: data.total, scanned: data.scanned, openCount: data.openCount, result: data.result })
        });
        return {
          ...outcome,
          scanId,
          elapsed: Date.now() - started,
          host,
          requested: ports.length,
          concurrency
        };
      } finally {
        cancels.delete(scanId);
      }
    },
    async 'dev.port.cancel'(payload = {}) {
      const scanId = String(payload.scanId || '');
      const cancel = cancels.get(scanId);
      if (!cancel) return { ok: false, scanId, message: '没有找到正在进行的扫描' };
      cancel.cancelled = true;
      return { ok: true, scanId };
    },
    async 'dev.port.groups'() {
      return { groups: PORT_GROUPS, services: PORT_SERVICES };
    },
    async 'dev.port.interfaces'() {
      return { interfaces: localInterfaces() };
    },
    async 'dev.port.listeners'() {
      return { listeners: await localListeners() };
    },
    async 'dev.port.kill'(payload = {}) {
      const pid = Number(payload.pid);
      if (!Number.isInteger(pid) || pid <= 1) throw new Error('PID 不合法');
      if (pid === process.pid) throw new Error('不能结束工具箱自身的进程');
      try {
        if (process.platform === 'win32') await run('taskkill', ['/PID', String(pid), '/F']);
        else {
          process.kill(pid, 'SIGTERM');
          const timer = setTimeout(() => {
            try { process.kill(pid, 0); process.kill(pid, 'SIGKILL'); } catch { /* 已经退出 */ }
          }, 2000);
          if (timer.unref) timer.unref();
        }
      } catch (error) {
        if (error && error.code === 'ESRCH') throw new Error('进程不存在');
        if (error && error.code === 'EPERM') throw new Error('没有权限结束这个进程');
        throw error;
      }
      return { ok: true };
    }
  };
};

module.exports.parseTimestamp = parseTimestamp;
module.exports.parseCron = parseCron;
module.exports.nextCronRuns = nextCronRuns;
module.exports.colorInfo = colorInfo;
module.exports.parseColor = parseColor;
module.exports.analyzePattern = analyzePattern;
module.exports.runRegex = runRegex;
module.exports.expandPorts = expandPorts;
module.exports.chineseColors = CHINESE_COLORS;
module.exports.NAMED_COLORS = NAMED_COLORS;
module.exports.REGEX_LIBRARY = REGEX_LIBRARY;
module.exports.PORT_GROUPS = PORT_GROUPS;
