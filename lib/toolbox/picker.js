'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

let electron = null;
try { electron = require('electron'); } catch { /* Node 测试环境 */ }
const e = typeof electron === 'object' && electron ? electron : {};
const { desktopCapturer, systemPreferences, screen } = e;

const SCREEN_PRIVACY_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';

function electronNow() {
  try {
    const mod = require('electron');
    if (typeof mod === 'object' && mod) return mod;
  } catch { /* Node 测试环境 */ }
  return e;
}

function screenAccessStatus() {
  const api = electronNow();
  const prefs = api.systemPreferences;
  if (!prefs || typeof prefs.getMediaAccessStatus !== 'function') return 'unknown';
  try { return prefs.getMediaAccessStatus('screen'); } catch { return 'unknown'; }
}

function screenPermissionInfo(platform = process.platform) {
  const status = screenAccessStatus();
  return {
    platform,
    status,
    granted: status === 'granted',
    denied: status === 'denied' || status === 'restricted',
    requestable: status === 'not-determined' || status === 'unknown',
    message: status === 'granted'
      ? '已获得屏幕录制权限'
      : status === 'denied' || status === 'restricted'
        ? '没有屏幕录制权限，请在「系统设置 → 隐私与安全性 → 屏幕录制」中允许本应用后重试；也可以直接使用系统吸管或手动选色'
        : '尚未确认屏幕录制权限，点击「申请屏幕录制权限」会触发系统授权请求'
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// CSS 标准命名颜色表（与原 Swift ColorNameTable.raw 一致，共 148 个）。
const CSS_COLORS = [
  ['aliceblue', 0xF0F8FF], ['antiquewhite', 0xFAEBD7], ['aqua', 0x00FFFF], ['aquamarine', 0x7FFFD4],
  ['azure', 0xF0FFFF], ['beige', 0xF5F5DC], ['bisque', 0xFFE4C4], ['black', 0x000000],
  ['blanchedalmond', 0xFFEBCD], ['blue', 0x0000FF], ['blueviolet', 0x8A2BE2], ['brown', 0xA52A2A],
  ['burlywood', 0xDEB887], ['cadetblue', 0x5F9EA0], ['chartreuse', 0x7FFF00], ['chocolate', 0xD2691E],
  ['coral', 0xFF7F50], ['cornflowerblue', 0x6495ED], ['cornsilk', 0xFFF8DC], ['crimson', 0xDC143C],
  ['cyan', 0x00FFFF], ['darkblue', 0x00008B], ['darkcyan', 0x008B8B], ['darkgoldenrod', 0xB8860B],
  ['darkgray', 0xA9A9A9], ['darkgreen', 0x006400], ['darkgrey', 0xA9A9A9], ['darkkhaki', 0xBDB76B],
  ['darkmagenta', 0x8B008B], ['darkolivegreen', 0x556B2F], ['darkorange', 0xFF8C00], ['darkorchid', 0x9932CC],
  ['darkred', 0x8B0000], ['darksalmon', 0xE9967A], ['darkseagreen', 0x8FBC8F], ['darkslateblue', 0x483D8B],
  ['darkslategray', 0x2F4F4F], ['darkslategrey', 0x2F4F4F], ['darkturquoise', 0x00CED1], ['darkviolet', 0x9400D3],
  ['deeppink', 0xFF1493], ['deepskyblue', 0x00BFFF], ['dimgray', 0x696969], ['dimgrey', 0x696969],
  ['dodgerblue', 0x1E90FF], ['firebrick', 0xB22222], ['floralwhite', 0xFFFAF0], ['forestgreen', 0x228B22],
  ['fuchsia', 0xFF00FF], ['gainsboro', 0xDCDCDC], ['ghostwhite', 0xF8F8FF], ['gold', 0xFFD700],
  ['goldenrod', 0xDAA520], ['gray', 0x808080], ['green', 0x008000], ['greenyellow', 0xADFF2F],
  ['grey', 0x808080], ['honeydew', 0xF0FFF0], ['hotpink', 0xFF69B4], ['indianred', 0xCD5C5C],
  ['indigo', 0x4B0082], ['ivory', 0xFFFFF0], ['khaki', 0xF0E68C], ['lavender', 0xE6E6FA],
  ['lavenderblush', 0xFFF0F5], ['lawngreen', 0x7CFC00], ['lemonchiffon', 0xFFFACD], ['lightblue', 0xADD8E6],
  ['lightcoral', 0xF08080], ['lightcyan', 0xE0FFFF], ['lightgoldenrodyellow', 0xFAFAD2], ['lightgray', 0xD3D3D3],
  ['lightgreen', 0x90EE90], ['lightgrey', 0xD3D3D3], ['lightpink', 0xFFB6C1], ['lightsalmon', 0xFFA07A],
  ['lightseagreen', 0x20B2AA], ['lightskyblue', 0x87CEFA], ['lightslategray', 0x778899], ['lightslategrey', 0x778899],
  ['lightsteelblue', 0xB0C4DE], ['lightyellow', 0xFFFFE0], ['lime', 0x00FF00], ['limegreen', 0x32CD32],
  ['linen', 0xFAF0E6], ['magenta', 0xFF00FF], ['maroon', 0x800000], ['mediumaquamarine', 0x66CDAA],
  ['mediumblue', 0x0000CD], ['mediumorchid', 0xBA55D3], ['mediumpurple', 0x9370DB], ['mediumseagreen', 0x3CB371],
  ['mediumslateblue', 0x7B68EE], ['mediumspringgreen', 0x00FA9A], ['mediumturquoise', 0x48D1CC], ['mediumvioletred', 0xC71585],
  ['midnightblue', 0x191970], ['mintcream', 0xF5FFFA], ['mistyrose', 0xFFE4E1], ['moccasin', 0xFFE4B5],
  ['navajowhite', 0xFFDEAD], ['navy', 0x000080], ['oldlace', 0xFDF5E6], ['olive', 0x808000],
  ['olivedrab', 0x6B8E23], ['orange', 0xFFA500], ['orangered', 0xFF4500], ['orchid', 0xDA70D6],
  ['palegoldenrod', 0xEEE8AA], ['palegreen', 0x98FB98], ['paleturquoise', 0xAFEEEE], ['palevioletred', 0xDB7093],
  ['papayawhip', 0xFFEFD5], ['peachpuff', 0xFFDAB9], ['peru', 0xCD853F], ['pink', 0xFFC0CB],
  ['plum', 0xDDA0DD], ['powderblue', 0xB0E0E6], ['purple', 0x800080], ['rebeccapurple', 0x663399],
  ['red', 0xFF0000], ['rosybrown', 0xBC8F8F], ['royalblue', 0x4169E1], ['saddlebrown', 0x8B4513],
  ['salmon', 0xFA8072], ['sandybrown', 0xF4A460], ['seagreen', 0x2E8B57], ['seashell', 0xFFF5EE],
  ['sienna', 0xA0522D], ['silver', 0xC0C0C0], ['skyblue', 0x87CEEB], ['slateblue', 0x6A5ACD],
  ['slategray', 0x708090], ['slategrey', 0x708090], ['snow', 0xFFFAFA], ['springgreen', 0x00FF7F],
  ['steelblue', 0x4682B4], ['tan', 0xD2B48C], ['teal', 0x008080], ['thistle', 0xD8BFD8],
  ['tomato', 0xFF6347], ['turquoise', 0x40E0D0], ['violet', 0xEE82EE], ['wheat', 0xF5DEB3],
  ['white', 0xFFFFFF], ['whitesmoke', 0xF5F5F5], ['yellow', 0xFFFF00], ['yellowgreen', 0x9ACD32]
];

// 中文常用叫法（与原 Swift ColorNameTable.aliases 一致）。
const COLOR_ALIASES = {
  '红': 'red', '红色': 'red', '绿': 'green', '绿色': 'green', '蓝': 'blue', '蓝色': 'blue',
  '黑': 'black', '黑色': 'black', '白': 'white', '白色': 'white', '灰': 'gray', '灰色': 'gray',
  '黄': 'yellow', '黄色': 'yellow', '橙': 'orange', '橙色': 'orange', '紫': 'purple', '紫色': 'purple',
  '粉': 'pink', '粉色': 'pink', '青': 'cyan', '青色': 'cyan', '棕': 'brown', '棕色': 'brown',
  '金': 'gold', '金色': 'gold', '银': 'silver', '银色': 'silver', '海军蓝': 'navy', '天蓝': 'skyblue',
  '草绿': 'limegreen', '番茄红': 'tomato', '珊瑚': 'coral', '鲑鱼色': 'salmon', '米色': 'beige',
  '象牙白': 'ivory', '雪白': 'snow'
};

function hexOfUint(value) {
  return `#${(value & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase()}`;
}

const CSS_COLOR_MAP = new Map(CSS_COLORS.map(([name, value]) => [name, hexOfUint(value)]));

const NAMED_MAP = (() => {
  const map = new Map();
  for (const [name, hex] of CSS_COLOR_MAP) map.set(name, hex);
  for (const [alias, name] of Object.entries(COLOR_ALIASES)) {
    if (CSS_COLOR_MAP.has(name)) map.set(alias, CSS_COLOR_MAP.get(name));
  }
  map.set('transparent', '#00000000');
  map.set('none', '#00000000');
  return map;
})();

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalizeHue(value) {
  const h = value % 360;
  return h < 0 ? h + 360 : h;
}

function toHexByte(value) {
  return Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0').toUpperCase();
}

function parseColor(input) {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const r = Number(input.r);
    const g = Number(input.g);
    const b = Number(input.b);
    if (![r, g, b].every(Number.isFinite)) throw new Error('无法识别这个颜色值');
    let a = input.a === undefined ? 1 : Number(input.a);
    if (!Number.isFinite(a)) a = 1;
    if (a > 1) a /= 255;
    return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a: clamp(a, 0, 1) };
  }
  if (typeof input !== 'string') throw new Error('无法识别这个颜色值');
  let text = input.trim();
  if (!text) throw new Error('请输入颜色值');
  const named = NAMED_MAP.get(text.toLowerCase());
  if (named) text = named;

  if (text.startsWith('#')) text = text.slice(1);
  if (/^[0-9a-f]{3,8}$/i.test(text)) {
    let hex = text;
    if (hex.length === 3 || hex.length === 4) hex = hex.split('').map((ch) => ch + ch).join('');
    if (hex.length === 6) hex += 'FF';
    if (hex.length !== 8) throw new Error('无法识别这个颜色值');
    const value = parseInt(hex, 16);
    return {
      r: (value >>> 24) & 0xff,
      g: (value >>> 16) & 0xff,
      b: (value >>> 8) & 0xff,
      a: Math.round(((value & 0xff) / 255) * 1000) / 1000
    };
  }

  const fnMatch = /^(rgba?|hsla?)\((.*)\)$/i.exec(text);
  if (fnMatch) {
    const kind = fnMatch[1].toLowerCase();
    const body = fnMatch[2].replace(/\//g, ' ').replace(/,/g, ' ').trim();
    const parts = body.split(/\s+/).filter(Boolean);
    if (kind.startsWith('rgb')) {
      if (parts.length < 3 || parts.length > 4) throw new Error('无法识别这个颜色值');
      const channel = (part) => part.endsWith('%') ? parseFloat(part) * 2.55 : parseFloat(part);
      const r = channel(parts[0]);
      const g = channel(parts[1]);
      const b = channel(parts[2]);
      if (![r, g, b].every(Number.isFinite)) throw new Error('无法识别这个颜色值');
      let a = 1;
      if (parts[3] !== undefined) a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
      if (!Number.isFinite(a)) a = 1;
      return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a: clamp(a, 0, 1) };
    }
    if (parts.length < 3 || parts.length > 4) throw new Error('无法识别这个颜色值');
    const h = parseFloat(parts[0]);
    const s = parseFloat(parts[1]);
    const l = parseFloat(parts[2]);
    if (![h, s, l].every(Number.isFinite)) throw new Error('无法识别这个颜色值');
    let a = 1;
    if (parts[3] !== undefined) a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    if (!Number.isFinite(a)) a = 1;
    const rgb = hslToRgb(h, clamp(s, 0, 100), clamp(l, 0, 100));
    return { r: rgb.r, g: rgb.g, b: rgb.b, a: clamp(a, 0, 1) };
  }
  throw new Error('无法识别这个颜色值');
}

function rgbToHsl(r, g, b) {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  const d = max - min;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0));
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
  }
  return { h: normalizeHue(h), s: s * 100, l: l * 100 };
}

function hueToRgb(p, q, t) {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToRgb(h, s, l) {
  const hn = normalizeHue(h) / 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  if (sn === 0) {
    const v = ln * 255;
    return { r: v, g: v, b: v };
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  return {
    r: hueToRgb(p, q, hn + 1 / 3) * 255,
    g: hueToRgb(p, q, hn) * 255,
    b: hueToRgb(p, q, hn - 1 / 3) * 255
  };
}

function rgbToHsv(r, g, b) {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0));
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
  }
  const s = max === 0 ? 0 : d / max;
  return { h: normalizeHue(h), s: s * 100, v: max * 100 };
}

function hsvToRgb(h, s, v) {
  const hn = normalizeHue(h) / 360;
  const sn = clamp(s, 0, 100) / 100;
  const vn = clamp(v, 0, 100) / 100;
  const i = Math.floor(hn * 6);
  const f = hn * 6 - i;
  const p = vn * (1 - sn);
  const q = vn * (1 - f * sn);
  const t = vn * (1 - (1 - f) * sn);
  let r;
  let g;
  let b;
  switch (i % 6) {
    case 0: r = vn; g = t; b = p; break;
    case 1: r = q; g = vn; b = p; break;
    case 2: r = p; g = vn; b = t; break;
    case 3: r = p; g = q; b = vn; break;
    case 4: r = t; g = p; b = vn; break;
    default: r = vn; g = p; b = q; break;
  }
  return { r: r * 255, g: g * 255, b: b * 255 };
}

function rgbToCmyk(r, g, b) {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const k = 1 - Math.max(rn, gn, bn);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
  return {
    c: ((1 - rn - k) / (1 - k)) * 100,
    m: ((1 - gn - k) / (1 - k)) * 100,
    y: ((1 - bn - k) / (1 - k)) * 100,
    k: k * 100
  };
}

function hexOf(r, g, b, a) {
  let hex = `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
  if (a !== undefined && a < 0.999) hex += toHexByte(a * 255);
  return hex;
}

function formatColor(input) {
  const color = parseColor(input);
  const r = Math.round(color.r);
  const g = Math.round(color.g);
  const b = Math.round(color.b);
  const a = Math.round(color.a * 1000) / 1000;
  const hsl = rgbToHsl(r, g, b);
  const hsv = rgbToHsv(r, g, b);
  const cmyk = rgbToCmyk(r, g, b);
  const hex = `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
  const hexAlpha = hex + toHexByte(a * 255);
  const alphaText = a >= 1 ? '1' : String(Math.round(a * 100) / 100);
  const formats = {
    hex,
    hexAlpha,
    rgb: `rgb(${r}, ${g}, ${b})`,
    rgba: `rgba(${r}, ${g}, ${b}, ${alphaText})`,
    hsl: `hsl(${Math.round(hsl.h)}, ${Math.round(hsl.s)}%, ${Math.round(hsl.l)}%)`,
    hsv: `hsv(${Math.round(hsv.h)}, ${Math.round(hsv.s)}%, ${Math.round(hsv.v)}%)`,
    cmyk: `cmyk(${Math.round(cmyk.c)}%, ${Math.round(cmyk.m)}%, ${Math.round(cmyk.y)}%, ${Math.round(cmyk.k)}%)`,
    swiftUI: `Color(.sRGB, red: ${(r / 255).toFixed(3)}, green: ${(g / 255).toFixed(3)}, blue: ${(b / 255).toFixed(3)}, opacity: ${alphaText})`,
    css: `--color: ${hex.toLowerCase()};`
  };
  return {
    ...formats,
    channels: { r, g, b, a },
    alpha: a,
    rows: [
      { key: 'hex', label: 'HEX', value: formats.hex },
      { key: 'hexAlpha', label: 'HEX + Alpha', value: formats.hexAlpha },
      { key: 'rgb', label: 'RGB', value: formats.rgb },
      { key: 'rgba', label: 'RGBA', value: formats.rgba },
      { key: 'hsl', label: 'HSL', value: formats.hsl },
      { key: 'hsv', label: 'HSV', value: formats.hsv },
      { key: 'cmyk', label: 'CMYK', value: formats.cmyk },
      { key: 'swiftUI', label: 'SwiftUI', value: formats.swiftUI },
      { key: 'css', label: 'CSS 变量', value: formats.css }
    ],
    hslValues: hsl,
    hsvValues: hsv,
    cmykValues: cmyk
  };
}

function nearestColorName(input) {
  const color = parseColor(input);
  const target = rgbToHsv(color.r, color.g, color.b);
  let best = null;
  let bestDistance = Infinity;
  for (const [name, value] of CSS_COLORS) {
    // 与原 Swift 实现一致：跳过除 grey 之外的 *grey 重复变体。
    if (name.endsWith('grey') && name !== 'grey') continue;
    const r = (value >> 16) & 0xFF;
    const g = (value >> 8) & 0xFF;
    const b = value & 0xFF;
    const rr = r / 255;
    const gg = g / 255;
    const bb = b / 255;
    const dr = rr - color.r / 255;
    const dg = gg - color.g / 255;
    const db = bb - color.b / 255;
    const rgbDistance = Math.sqrt(dr * dr + dg * dg + db * db);
    const candidate = rgbToHsv(r, g, b);
    let hueDelta = Math.abs(candidate.h - target.h);
    if (hueDelta > 180) hueDelta = 360 - hueDelta;
    // 灰色系（饱和度百分比 < 5）的色相没有意义，不加色相惩罚。
    const huePenalty = (candidate.s < 5 || target.s < 5) ? 0 : (hueDelta / 360) * 0.35;
    const distance = rgbDistance + huePenalty;
    if (best === null || distance < bestDistance) {
      bestDistance = distance;
      best = { name, hex: hexOfUint(value) };
    }
  }
  return { ...best, distance: bestDistance };
}

function buildPalette(input) {
  const color = parseColor(input);
  const hsl = rgbToHsl(color.r, color.g, color.b);
  const base = color.a;
  const stop = (h, s, l) => {
    const rgb = hslToRgb(h, clamp(s, 0, 100), clamp(l, 0, 100));
    return { r: rgb.r, g: rgb.g, b: rgb.b, a: base };
  };
  const defs = [
    ['原色', hsl.h, hsl.s, hsl.l],
    ['亮色', hsl.h, hsl.s, hsl.l + 14],
    ['暗色', hsl.h, hsl.s, hsl.l - 14],
    ['互补色', hsl.h + 180, hsl.s, hsl.l],
    ['互补亮色', hsl.h + 180, hsl.s, hsl.l + 14],
    ['类似色 −30°', hsl.h - 30, hsl.s, hsl.l],
    ['类似色 +30°', hsl.h + 30, hsl.s, hsl.l],
    ['三角色 +120°', hsl.h + 120, hsl.s, hsl.l],
    ['三角色 +240°', hsl.h + 240, hsl.s, hsl.l],
    ['分裂互补 +150°', hsl.h + 150, hsl.s, hsl.l],
    ['分裂互补 +210°', hsl.h + 210, hsl.s, hsl.l],
    ['柔和降饱和', hsl.h, hsl.s * 0.5, hsl.l]
  ];
  return defs.map(([label, h, s, l]) => {
    const rgb = stop(h, s, l);
    const roundedA = Math.round(rgb.a * 1000) / 1000;
    return {
      label,
      hex: hexOf(rgb.r, rgb.g, rgb.b, roundedA),
      rgba: `rgba(${Math.round(rgb.r)}, ${Math.round(rgb.g)}, ${Math.round(rgb.b)}, ${Math.round(rgb.a * 100) / 100})`
    };
  });
}

function analyzeColor(input) {
  const formatted = formatColor(input);
  const nearest = nearestColorName(input);
  return {
    ...formatted,
    name: nearest.name,
    nameHex: nearest.hex,
    palette: buildPalette(input)
  };
}

/* ---------- macOS 系统吸管辅助程序 ---------- */

const helperCache = new Map();

function helperSourcePath(ctx) {
  const candidates = [];
  if (ctx?.app?.isPackaged && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'Resources', 'color-picker.swift'));
  }
  candidates.push(path.join(__dirname, '..', '..', 'Resources', 'color-picker.swift'));
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0];
}

function runCommand(command, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeout || 190000, maxBuffer: 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) {
        const detail = (stderr || '').trim().split('\n').filter(Boolean).pop();
        reject(new Error(detail || err.message));
        return;
      }
      resolve(String(stdout || '').trim());
    });
  });
}

function ensureColorHelper(ctx) {
  if (!ctx || ctx.platform !== 'darwin') return Promise.reject(new Error('系统吸管仅支持 macOS'));
  const binary = path.join(ctx.dataDir, 'cores', 'color-picker');
  const source = helperSourcePath(ctx);
  const cached = helperCache.get(binary);
  if (cached) return cached;
  const promise = (async () => {
    const sourceTime = fs.existsSync(source) ? fs.statSync(source).mtimeMs : 0;
    const binaryTime = fs.existsSync(binary) ? fs.statSync(binary).mtimeMs : 0;
    if (binaryTime && binaryTime >= sourceTime) return binary;
    if (!fs.existsSync(source)) throw new Error('缺少 color-picker.swift 辅助程序源文件');
    fs.mkdirSync(path.dirname(binary), { recursive: true });
    try {
      await runCommand('swiftc', ['-O', '-o', binary, source], 180000);
    } catch (err) {
      const message = /ENOENT/.test(err.message || '') ? '未找到 swiftc，请安装 Xcode 命令行工具' : err.message;
      throw new Error(`系统吸管辅助程序编译失败：${message}`);
    }
    return binary;
  })();
  helperCache.set(binary, promise);
  promise.catch(() => helperCache.delete(binary));
  return promise;
}

const DEFAULT_STATE = { color: '#C9A227', history: [], autoCopy: true };

function normalizeHex(value) {
  const color = parseColor(value);
  const formatted = formatColor(color);
  return color.a < 0.999 ? formatted.hexAlpha : formatted.hex;
}

function readState(store) {
  let raw = {};
  try { raw = store.read() || {}; } catch { raw = {}; }
  let color = DEFAULT_STATE.color;
  try { color = normalizeHex(raw.color || DEFAULT_STATE.color); } catch { /* 保持默认 */ }
  const history = Array.isArray(raw.history)
    ? raw.history.map((item) => {
      try { return normalizeHex(item); } catch { return null; }
    }).filter(Boolean).slice(0, 48)
    : [];
  return {
    color,
    history,
    autoCopy: raw.autoCopy === undefined ? true : Boolean(raw.autoCopy)
  };
}

function writeState(store, state) {
  store.write({
    color: state.color,
    history: state.history,
    autoCopy: state.autoCopy
  });
}

function register(ctx) {
  const store = ctx.storage('picker');
  const platform = ctx.platform || process.platform;

  return {
    async 'picker.analyze'(payload) {
      const input = payload && payload.color !== undefined ? payload.color : payload;
      return analyzeColor(input);
    },

    async 'picker.sampler'() {
      if (ctx.platform !== 'darwin') {
        throw new Error('系统吸管仅支持 macOS，请使用「截屏放大取色」或手动选色');
      }
      let binary;
      try {
        binary = await ensureColorHelper(ctx);
      } catch (err) {
        throw new Error(`${err.message}。请改用「截屏放大取色」或手动选色`);
      }
      let stdout;
      try {
        stdout = await runCommand(binary, [], 185000);
      } catch (err) {
        throw new Error(`系统吸管取色失败：${err.message}。请改用「截屏放大取色」或手动选色`);
      }
      const line = stdout.trim().split('\n').filter(Boolean).pop() || '';
      let picked;
      try { picked = JSON.parse(line); } catch { throw new Error('系统吸管返回了无法解析的结果，请改用「截屏放大取色」或手动选色'); }
      if (picked.cancelled || picked.r === undefined) return { cancelled: true };
      const result = analyzeColor({ r: picked.r, g: picked.g, b: picked.b, a: (picked.a === undefined ? 255 : picked.a) / 255 });
      return { cancelled: false, ...result };
    },

    async 'picker.screen'() {
      const api = electronNow();
      const prefs = api.systemPreferences;
      const status = platform === 'darwin' && prefs && typeof prefs.getMediaAccessStatus === 'function'
        ? prefs.getMediaAccessStatus('screen')
        : 'granted';
      if (status === 'denied' || status === 'restricted') {
        throw new Error(screenPermissionInfo(platform).message);
      }
      let display = null;
      try { display = api.screen ? api.screen.getPrimaryDisplay() : null; } catch { display = null; }
      const width = display && display.size ? display.size.width : 1920;
      const height = display && display.size ? display.size.height : 1080;
      const scaleFactor = display && display.scaleFactor ? display.scaleFactor : 1;
      const pixelWidth = Math.max(1, Math.round(width * scaleFactor));
      const pixelHeight = Math.max(1, Math.round(height * scaleFactor));
      const thumbWidth = Math.min(10000, pixelWidth);
      const thumbHeight = Math.min(10000, pixelHeight);
      let sources;
      try {
        sources = await api.desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: thumbWidth, height: thumbHeight },
          fetchWindowIcons: false
        });
      } catch (err) {
        throw new Error(`截取屏幕失败：${err.message}。请在「系统设置 → 隐私与安全性 → 屏幕录制」中允许本应用后重试`);
      }
      const source = (display && sources.find((item) => String(item.display_id) === String(display.id))) || sources[0];
      if (!source || !source.thumbnail || source.thumbnail.isEmpty()) {
        throw new Error('没有拿到屏幕画面，请检查屏幕录制权限后重试；也可以直接使用系统吸管或手动选色');
      }
      const size = source.thumbnail.getSize();
      return {
        dataUrl: source.thumbnail.toDataURL(),
        pixelWidth: size.width,
        pixelHeight: size.height,
        displayWidth: width,
        displayHeight: height,
        scale: width ? size.width / width : scaleFactor,
        displayId: display ? display.id : null
      };
    },

    async 'picker.permission'() {
      if (platform !== 'darwin') {
        return {
          platform, status: 'unsupported', granted: true, denied: false, requestable: false,
          message: '屏幕录制权限仅 macOS 需要，当前系统可直接截屏'
        };
      }
      return screenPermissionInfo(platform);
    },

    async 'picker.requestPermission'() {
      if (platform !== 'darwin') {
        return {
          platform, status: 'unsupported', granted: true, denied: false, requestable: false,
          message: '屏幕录制权限仅 macOS 需要，当前系统可直接截屏'
        };
      }
      const before = screenAccessStatus();
      if (before === 'denied' || before === 'restricted') {
        return { ...screenPermissionInfo(platform), message: '系统已拒绝过屏幕录制权限，请点「打开系统设置」到「隐私与安全性 → 屏幕录制」中手动允许，然后回来点「刷新权限」' };
      }
      const api = electronNow();
      try {
        // Electron 没有 askForMediaAccess('screen')，调用一次 getSources 会触发 macOS 的屏幕录制授权请求。
        await api.desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 }, fetchWindowIcons: false });
      } catch { /* 授权未通过时 getSources 也会报错，稍后以系统状态为准 */ }
      await wait(250);
      const info = screenPermissionInfo(platform);
      if (info.denied) {
        return { ...info, message: '系统已拒绝或限制了屏幕录制权限，请点「打开系统设置」在「隐私与安全性 → 屏幕录制」中手动允许本应用，然后回来点「刷新权限」' };
      }
      return info;
    },

    async 'picker.openSettings'() {
      if (platform !== 'darwin') {
        return { opened: false, message: '屏幕录制权限仅 macOS 需要' };
      }
      if (!ctx.shell || typeof ctx.shell.openExternal !== 'function') {
        throw new Error('当前环境无法打开系统设置');
      }
      await ctx.shell.openExternal(SCREEN_PRIVACY_URL);
      return { opened: true };
    },

    async 'picker.state'() {
      return readState(store);
    },

    async 'picker.remember'(payload) {
      const state = readState(store);
      const color = normalizeHex(payload && payload.color !== undefined ? payload.color : state.color);
      const key = color.toUpperCase();
      state.history = [color, ...state.history.filter((item) => item.toUpperCase() !== key)].slice(0, 48);
      state.color = color;
      if (payload && payload.autoCopy !== undefined) state.autoCopy = Boolean(payload.autoCopy);
      writeState(store, state);
      return state;
    },

    async 'picker.clearHistory'() {
      const state = readState(store);
      state.history = [];
      writeState(store, state);
      return state;
    },

    async 'picker.setAutoCopy'(payload) {
      const state = readState(store);
      state.autoCopy = Boolean(payload && payload.autoCopy);
      writeState(store, state);
      return state;
    },

    async 'picker.setColor'(payload) {
      const state = readState(store);
      state.color = normalizeHex(payload && payload.color !== undefined ? payload.color : state.color);
      writeState(store, state);
      return state;
    }
  };
}

module.exports = register;
module.exports.parseColor = parseColor;
module.exports.formatColor = formatColor;
module.exports.analyzeColor = analyzeColor;
module.exports.nearestColorName = nearestColorName;
module.exports.buildPalette = buildPalette;
module.exports.rgbToHsl = rgbToHsl;
module.exports.hslToRgb = hslToRgb;
module.exports.rgbToHsv = rgbToHsv;
module.exports.hsvToRgb = hsvToRgb;
module.exports.rgbToCmyk = rgbToCmyk;
module.exports.normalizeHex = normalizeHex;
