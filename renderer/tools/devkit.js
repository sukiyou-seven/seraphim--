// 开发小工具：时间戳、颜色、中国色、正则、端口与 Cron。
(function () {
  'use strict';

  const HISTORY_KEY = 'seraphim.toolbox.devkit.colorHistory';
  const PREF_PREFIX = 'seraphim.toolbox.devkit.';
  const MAX_HISTORY = 18;

  const QUICK_COLORS = [
    ['红', '#E5484D'], ['橙', '#F76B15'], ['琥珀', '#FFB224'], ['黄', '#F5D90A'], ['青柠', '#99D52A'],
    ['绿', '#30A46C'], ['翡翠', '#12A594'], ['青', '#00A2C7'], ['天蓝', '#0091FF'], ['蓝', '#3E63DD'],
    ['靛', '#5B5BD6'], ['紫', '#8E4EC6'], ['品红', '#D6409F'], ['玫瑰', '#E93D82'], ['棕', '#AD7F58'],
    ['石墨', '#60646C'], ['浅灰', '#D7DBDF'], ['黑', '#1C2024'], ['白', '#FFFFFF'], ['品牌金', '#C9A227']
  ];

  const FALLBACK_ZONES = [
    { city: '本机', id: 'local' }, { city: '上海', id: 'Asia/Shanghai' }, { city: '东京', id: 'Asia/Tokyo' },
    { city: '纽约', id: 'America/New_York' }, { city: '伦敦', id: 'Europe/London' }, { city: 'UTC', id: 'UTC' },
    { city: '洛杉矶', id: 'America/Los_Angeles' }, { city: '巴黎', id: 'Europe/Paris' }, { city: '悉尼', id: 'Australia/Sydney' }
  ];
  const FALLBACK_UNITS = [
    { id: 'auto', title: '自动', digitHint: '10 / 13 / 16 / 19 位都认' },
    { id: 'seconds', title: '秒', digitHint: '10 位' },
    { id: 'milliseconds', title: '毫秒', digitHint: '13 位' },
    { id: 'microseconds', title: '微秒', digitHint: '16 位' },
    { id: 'nanoseconds', title: '纳秒', digitHint: '19 位' }
  ];

  function readPref(key, fallback) {
    try {
      const raw = window.localStorage.getItem(PREF_PREFIX + key);
      return raw === null ? fallback : raw;
    } catch { return fallback; }
  }
  function writePref(key, value) {
    try { window.localStorage.setItem(PREF_PREFIX + key, String(value)); } catch { /* 存储不可用时忽略 */ }
  }
  function readJsonPref(key, fallback) {
    try {
      const raw = window.localStorage.getItem(PREF_PREFIX + key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch { return fallback; }
  }
  function writeJsonPref(key, value) {
    try { window.localStorage.setItem(PREF_PREFIX + key, JSON.stringify(value)); } catch { /* 忽略 */ }
  }

  const WEEKDAY_OPTIONS = [['0', '周日'], ['1', '周一'], ['2', '周二'], ['3', '周三'], ['4', '周四'], ['5', '周五'], ['6', '周六']];
  const PORT_STATE = {
    open: ['good', '开放'],
    closed: ['', '已关闭'],
    filtered: ['warn', '超时/过滤'],
    failed: ['bad', '失败']
  };
  const GEN_WRAPS = { interval: 'dk-gen-interval-wrap', minute: 'dk-gen-minute-wrap', hour: 'dk-gen-hour-wrap', weekday: 'dk-gen-weekday-wrap', dom: 'dk-gen-dom-wrap' };
  const GEN_SHOWS = {
    everyNMinutes: ['interval'], hourly: ['minute'], daily: ['hour', 'minute'],
    weekly: ['weekday', 'hour', 'minute'], monthly: ['dom', 'hour', 'minute'], workdays: ['hour', 'minute']
  };
  const CRON_FIELD_CHIPS = {
    '秒': ['*', '0', '*/5', '*/10', '*/15', '*/30', '0-30/5'],
    '分': ['*', '*/5', '*/10', '*/15', '*/30', '0', '30'],
    '时': ['*', '0', '9', '12', '*/2', '9-17', '0,12'],
    '日': ['*', '1', '15', 'L', 'LW', 'L-1', '1-5'],
    '月': ['*', '1', '4', '7', '10', '*/3', '1-6'],
    '周': ['*', '1-5', '0', '1', '6', '5L', '1#1', '3#2']
  };

  const clockFormatters = new Map();
  function pad(value, length = 2) { return String(value).padStart(length, '0'); }

  function zoneClock(date, id) {
    const key = id === 'local' ? 'local' : id;
    let formatter = clockFormatters.get(key);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('zh-CN', {
        timeZone: id === 'local' ? undefined : id,
        year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
      });
      clockFormatters.set(key, formatter);
    }
    const parts = {};
    for (const part of formatter.formatToParts(date)) if (part.type !== 'literal') parts[part.type] = part.value;
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      time: `${parts.hour}:${parts.minute}:${parts.second}`,
      weekday: parts.weekday || '',
      ms: pad(date.getMilliseconds(), 3)
    };
  }

  function zoneOffset(date, id) {
    const formatter = new Intl.DateTimeFormat('en-US', { timeZone: id === 'local' ? undefined : id, timeZoneName: 'shortOffset' });
    const part = formatter.formatToParts(date).find((item) => item.type === 'timeZoneName');
    return part ? part.value.replace('GMT', 'UTC') : '';
  }

  function dayShiftText(dateText, baseText) {
    const a = Date.parse(`${dateText}T00:00:00Z`);
    const b = Date.parse(`${baseText}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return '';
    const diff = Math.round((a - b) / 86400000);
    if (diff === 0) return '';
    return `${diff > 0 ? '+' : ''}${diff} 天`;
  }

  function readHistory() {
    try {
      const raw = window.localStorage.getItem(HISTORY_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter((item) => /^#[0-9A-Fa-f]{6}$/.test(String(item))) : [];
    } catch { return []; }
  }

  function writeHistory(list) {
    try { window.localStorage.setItem(HISTORY_KEY, JSON.stringify(list)); } catch { /* 存储不可用时忽略 */ }
  }

  function paintHexes(container) {
    if (!container) return;
    for (const element of container.querySelectorAll('[data-hex]')) {
      const target = element.querySelector('.dk-paint') || element;
      target.style.backgroundColor = element.dataset.hex;
      target.style.backgroundImage = 'none';
    }
  }

  function wireCopy(container, ctx) {
    if (!container) return;
    container.addEventListener('click', (event) => {
      const button = event.target.closest('[data-copy]');
      if (!button) return;
      ctx.copyText(button.dataset.copy, button.dataset.copyLabel || '已复制');
    });
  }

  function formatRowsHtml(formats, esc) {
    return (formats || []).map((item) => `<div class="dk-format-row"><span class="dk-format-title">${esc(item.title || item.id)}</span><code class="dk-format-value tb-mono">${esc(item.value)}</code><button type="button" class="mini secondary" data-copy="${esc(item.value)}" data-copy-label="${esc(item.title || item.id)} 已复制">复制</button></div>`).join('');
  }

  function swatchButton(name, hex, esc, extraClass = '') {
    return `<button type="button" class="dk-swatch ${extraClass}" data-hex="${esc(hex)}" title="${esc(name)} ${esc(hex)}"><span class="dk-swatch-chip dk-paint"></span><span class="dk-swatch-name">${esc(name)}</span></button>`;
  }

  function rgbToHsl(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
      else if (max === gn) h = ((bn - rn) / d + 2) / 6;
      else h = ((rn - gn) / d + 4) / 6;
    }
    return { h: h * 360, s: s * 100, l: l * 100 };
  }
  function hslToHex(h, s, l) {
    const hue = ((h % 360) + 360) % 360 / 360;
    const sat = Math.max(0, Math.min(1, s / 100));
    const light = Math.max(0, Math.min(1, l / 100));
    const hue2rgb = (p, q, t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    let r, g, b;
    if (sat === 0) { r = g = b = light; }
    else {
      const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
      const p = 2 * light - q;
      r = hue2rgb(p, q, hue + 1 / 3); g = hue2rgb(p, q, hue); b = hue2rgb(p, q, hue - 1 / 3);
    }
    return `#${[r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  }
  function colorPalette(r, g, b) {
    const { h, s, l } = rgbToHsl(r, g, b);
    const spec = [
      ['原色', h, s, l],
      ['同类浅', h, s, Math.min(100, l + 18)],
      ['同类深', h, s, Math.max(0, l - 18)],
      ['互补', h + 180, s, l],
      ['邻近 -30°', h - 30, s, l],
      ['邻近 +30°', h + 30, s, l],
      ['三分 -120°', h - 120, s, l],
      ['三分 +120°', h + 120, s, l],
      ['低饱和', h, Math.max(0, s - 28), l],
      ['高饱和', h, Math.min(100, s + 28), l]
    ];
    return spec.map(([name, ph, ps, pl]) => [name, hslToHex(ph, ps, pl)]);
  }
  function hexToRgbValues(hex) {
    const value = String(hex || '').replace('#', '');
    if (![3, 4, 6, 8].includes(value.length) || !/^[0-9a-f]+$/i.test(value)) return null;
    const full = (value.length <= 4 ? [...value].map((ch) => ch + ch).join('') : value);
    return {
      r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16),
      a: full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1
    };
  }
  function colorCmykValues(r, g, b) {
    const c = 1 - r / 255, m = 1 - g / 255, y = 1 - b / 255, k = Math.min(c, m, y);
    if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
    return { c: Math.round((c - k) / (1 - k) * 100), m: Math.round((m - k) / (1 - k) * 100), y: Math.round((y - k) / (1 - k) * 100), k: Math.round(k * 100) };
  }
  function parseQueryColor(query) {
    const text = String(query || '').trim();
    if (/^#?[0-9a-f]{3,8}$/i.test(text)) return hexToRgbValues(text);
    const match = text.match(/^rgba?\((.*)\)$/i);
    if (match) {
      const parts = match[1].trim().split(/[\s,/]+/).filter(Boolean);
      if (parts.length >= 3) {
        const vals = parts.slice(0, 3).map((p) => Number(p.replace(/%$/, '')) * (p.endsWith('%') ? 2.55 : 1));
        if (vals.every(Number.isFinite)) return { r: Math.round(vals[0]), g: Math.round(vals[1]), b: Math.round(vals[2]), a: parts[3] !== undefined ? Number(parts[3]) : 1 };
      }
    }
    return null;
  }

  function historyMarkup(esc) {
    const list = readHistory();
    if (!list.length) return '<span class="tb-muted tb-small">还没有历史记录</span>';
    return list.map((hex) => swatchButton(hex, hex, esc, 'dk-swatch-history')).join('');
  }

  function wcagTags(ratio) {
    const items = [['AA', ratio >= 4.5], ['AAA', ratio >= 7], ['大号 AA', ratio >= 3], ['大号 AAA', ratio >= 4.5]];
    return items.map(([label, ok]) => `<span class="dk-tag ${ok ? 'ok' : 'no'}">${label} ${ok ? '✓' : '✗'}</span>`).join('');
  }

  Toolbox.registerTool({
    id: 'devkit',
    group: '开发与计算',
    title: '开发小工具',
    subtitle: '时间戳、颜色与色板、526 种中国传统色、正则、端口扫描与 Cron。',
    mount(root, ctx) {
      const { esc } = ctx;
      const modes = ['timestamp', 'color', 'chinese', 'regex', 'port', 'cron'];
      const savedMode = readPref('mode', 'timestamp');
      let mode = modes.includes(savedMode) ? savedMode : 'timestamp';
      let modeTeardown = [];

      root.innerHTML = `
        <div class="tb-page dk-page">
          <div class="tb-card dk-mode-card">
            ${ToolUI.seg('dev-mode', [
              ['timestamp', '时间戳'], ['color', '颜色'], ['chinese', '中国色'],
              ['regex', '正则'], ['port', '端口'], ['cron', 'Cron']
            ], mode)}
            <div class="tb-note dk-mode-note">时间戳单位与多时区、颜色吸管/色盘与 WCAG、526 种中国传统色、正则测试与分类库、本机监听与端口扫描、Cron/Quartz 与未来 6 次。</div>
          </div>
          <div id="dev-body"></div>
        </div>`;

      const body = ctx.q('#dev-body');
      const cache = {};
      let pendingColor = null;
      let portState = null;

      function onTeardown(handler) { if (typeof handler === 'function') modeTeardown.push(handler); }

      function cleanupMode() {
        for (const handler of modeTeardown.splice(0)) {
          try { handler(); } catch { /* 清理失败不影响切换 */ }
        }
        if (portState && portState.scanning && portState.scanId) {
          ctx.call('dev.port.cancel', { scanId: portState.scanId }).catch(() => {});
        }
        portState = null;
      }

      function switchMode(value) {
        if (value === mode) return;
        cleanupMode();
        mode = value;
        writePref('mode', value);
        for (const button of ctx.qa('#dev-mode button[data-value]')) button.classList.toggle('active', button.dataset.value === value);
        render();
      }

      function openInColor(hex) {
        pendingColor = hex;
        switchMode('color');
      }

      function render() {
        const views = { timestamp: timestampView, color: colorView, chinese: chineseView, regex: regexView, port: portView, cron: cronView };
        const view = views[mode];
        if (!view) return;
        try {
          const result = view();
          if (result && typeof result.catch === 'function') {
            result.catch((error) => { if (mode) ctx.notify(error.message || String(error), true); });
          }
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }

      ctx.onCleanup(cleanupMode);
      ctx.q('#dev-mode').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-value]');
        if (button) switchMode(button.dataset.value);
      });

      ctx.onEvent((name, data) => {
        if (name !== 'dev.port.progress' || !portState || !data || data.scanId !== portState.scanId) return;
        if (data.result) {
          portState.results.push(data.result);
          renderPortResults();
        }
        const bar = ctx.q('#dk-port-bar');
        if (bar) bar.style.width = `${data.total ? Math.round((data.scanned / data.total) * 100) : 0}%`;
        const text = ctx.q('#dk-port-progress-text');
        if (text) text.textContent = `已扫描 ${data.scanned} / ${data.total} · 开放 ${data.openCount}`;
      });

      // ==================== 时间戳 ====================
      async function timestampView() {
        let meta = cache.tsMeta;
        if (!meta) {
          try { meta = cache.tsMeta = await ctx.call('dev.timestamp.meta'); }
          catch { meta = { units: FALLBACK_UNITS, zones: FALLBACK_ZONES }; }
        }
        if (mode !== 'timestamp') return;

        body.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>当前时间</h2>
                <div class="tb-inline dk-ts-tools">
                  <label class="tb-label" for="dk-ts-zone">显示时区</label>
                  <select id="dk-ts-zone"></select>
                  <label class="tb-label" for="dk-ts-unit">时间戳单位</label>
                  <select id="dk-ts-unit"></select>
                </div>
              </div>
              <div class="dk-clock" id="dk-clock">--</div>
              <div class="dk-clock-meta">
                <span id="dk-clock-weekday" class="tb-muted"></span>
                <span id="dk-clock-zone" class="tb-muted tb-mono"></span>
              </div>
              <div class="tb-actions dk-gap-top">
                <button type="button" id="dk-ts-pause" class="secondary">暂停</button>
                <button type="button" id="dk-ts-freeze" class="secondary">定格</button>
                <button type="button" id="dk-ts-copy-ms">复制毫秒戳</button>
                <button type="button" id="dk-ts-copy-sec" class="secondary">复制秒戳</button>
                <button type="button" id="dk-ts-copy-time" class="secondary">复制日期时间</button>
              </div>
            </div>

            <div class="tb-card">
              <div class="tb-card-head"><h2>时间戳 / 日期转换</h2><span class="tb-muted tb-small">支持秒、毫秒、微秒、纳秒与常见日期文本</span></div>
              <div class="tb-field">
                <label for="dk-ts-input">输入</label>
                <div class="tb-inline">
                  <input id="dk-ts-input" class="tb-mono" placeholder="1700000000 / 2026-12-17 18:00:00 / 2026-12-17T10:00:00Z" spellcheck="false">
                  <button type="button" id="dk-ts-fill-now" class="secondary">当前</button>
                  <button type="button" id="dk-ts-paste" class="secondary">粘贴</button>
                  <button type="button" id="dk-ts-run">转换</button>
                </div>
              </div>
              <div id="dk-ts-result" class="dk-result tb-hidden"></div>
            </div>

            <div class="tb-card">
              <div class="tb-card-head"><h2>多时区对照</h2><span class="tb-muted tb-small">随实时钟更新，暂停或定格时同步冻结</span></div>
              <div class="tb-scroll" id="dk-ts-zones"></div>
            </div>

            <div class="tb-card">
              <div class="tb-card-head"><h2>双端差值</h2><span class="tb-muted tb-small">开始 / 结束，支持负差值</span></div>
              <div class="tb-field-row dk-span-row">
                <div class="tb-field">
                  <label for="dk-span-start">开始</label>
                  <div class="tb-inline"><input id="dk-span-start" class="tb-mono" placeholder="时间戳或日期" spellcheck="false"><button type="button" id="dk-span-start-now" class="secondary mini">现在</button></div>
                </div>
                <div class="tb-field">
                  <label for="dk-span-end">结束</label>
                  <div class="tb-inline"><input id="dk-span-end" class="tb-mono" placeholder="时间戳或日期" spellcheck="false"><button type="button" id="dk-span-end-now" class="secondary mini">现在</button></div>
                </div>
              </div>
              <div class="tb-actions dk-gap-top">
                <button type="button" id="dk-span-run">计算差值</button>
                <button type="button" id="dk-span-swap" class="secondary">交换</button>
              </div>
              <div id="dk-span-result" class="dk-result tb-hidden"></div>
            </div>
          </div>`;

        const unitSelect = ctx.q('#dk-ts-unit');
        const zoneSelect = ctx.q('#dk-ts-zone');
        const cities = meta.cities && meta.cities.length ? meta.cities : meta.zones;
        unitSelect.innerHTML = meta.units.map((unit) => `<option value="${esc(unit.id)}">${esc(unit.title)}${unit.digitHint ? ` · ${esc(unit.digitHint)}` : ''}</option>`).join('');
        zoneSelect.innerHTML = meta.zones.map((zone) => `<option value="${esc(zone.id)}" title="${esc(zone.id)}">${esc(zone.city)}</option>`).join('');
        unitSelect.value = meta.units.some((unit) => unit.id === readPref('tsUnit', 'auto')) ? readPref('tsUnit', 'auto') : 'auto';
        const savedZone = readPref('tsZone', 'local');
        zoneSelect.value = meta.zones.some((zone) => zone.id === savedZone) ? savedZone : 'local';

        ctx.q('#dk-ts-zones').innerHTML = `<table class="tb-table"><thead><tr><th>城市</th><th>日期</th><th>时间</th><th>星期</th><th>UTC 偏移</th><th>日期偏移</th></tr></thead><tbody>${cities.map((zone, index) => `<tr><td>${esc(zone.city)}</td><td id="dk-zone-${index}-date" class="tb-mono">—</td><td id="dk-zone-${index}-time" class="tb-mono">—</td><td id="dk-zone-${index}-weekday">—</td><td id="dk-zone-${index}-offset" class="tb-mono">—</td><td><span id="dk-zone-${index}-shift"></span></td></tr>`).join('')}</tbody></table>`;

        let displayDate = new Date();
        let paused = false;
        let frozenAt = null;

        function setText(selector, text) {
          const element = ctx.q(selector);
          if (element) element.textContent = text;
        }

        function renderClock() {
          if (!ctx.q('#dk-clock')) return;
          const zoneId = zoneSelect.value || 'local';
          const current = zoneClock(displayDate, zoneId);
          setText('#dk-clock', `${current.date} ${current.time}.${current.ms}`);
          setText('#dk-clock-weekday', current.weekday);
          const zoneCity = (meta.zones.find((zone) => zone.id === zoneId) || {}).city || zoneId;
          setText('#dk-clock-zone', `${zoneCity} · ${zoneOffset(displayDate, zoneId)}`);
          const baseDate = zoneClock(displayDate, zoneId).date;
          cities.forEach((zone, index) => {
            const row = zoneClock(displayDate, zone.id);
            setText(`#dk-zone-${index}-date`, row.date);
            setText(`#dk-zone-${index}-time`, `${row.time}.${row.ms}`);
            setText(`#dk-zone-${index}-weekday`, row.weekday);
            setText(`#dk-zone-${index}-offset`, zoneOffset(displayDate, zone.id));
            const shiftEl = ctx.q(`#dk-zone-${index}-shift`);
            if (shiftEl) {
              const shift = dayShiftText(row.date, baseDate);
              shiftEl.textContent = shift;
              shiftEl.className = shift ? `tb-tag ${shift.startsWith('+') ? 'warn' : 'good'}` : '';
            }
          });
        }

        let liveSeq = 0;
        let lastLiveAt = 0;
        async function refreshLiveResult() {
          const inputEl = ctx.q('#dk-ts-input');
          if (!inputEl || inputEl.value.trim()) return;
          const seq = ++liveSeq;
          const stamp = (frozenAt || displayDate || new Date()).getTime();
          try {
            const { result } = await ctx.call('dev.timestamp', { input: String(stamp), unit: 'milliseconds', timeZone: zoneSelect.value || 'local' });
            if (mode !== 'timestamp' || seq !== liveSeq) return;
            const currentInput = ctx.q('#dk-ts-input');
            if (!currentInput || currentInput.value.trim()) return;
            renderTimestampResult(result);
          } catch { /* 实时预览失败时保持原样 */ }
        }

        function tick() {
          if (frozenAt) displayDate = frozenAt;
          else if (!paused) displayDate = new Date();
          renderClock();
          const inputEl = ctx.q('#dk-ts-input');
          if (inputEl && !inputEl.value.trim()) {
            const now = Date.now();
            if (now - lastLiveAt >= 1000 || paused || frozenAt) {
              lastLiveAt = now;
              refreshLiveResult();
            }
          }
        }

        function unitNow(offsetMs = 0) {
          const ms = Date.now() + offsetMs;
          const unit = unitSelect.value;
          if (unit === 'seconds') return String(Math.floor(ms / 1000));
          if (unit === 'microseconds') return String(ms * 1000);
          if (unit === 'nanoseconds') return String(ms * 1e6);
          return String(ms);
        }

        function renderTimestampResult(result) {
          const resultEl = ctx.q('#dk-ts-result');
          if (!resultEl) return;
          const d = result.display;
          const unitTitle = (meta.units.find((unit) => unit.id === result.unit) || {}).title || '';
          const unitText = result.unit ? `${unitTitle}（${result.unit}）` : '没有数字前缀，按日期文本解析';
          const rows = [
            { title: '识别单位', value: unitText },
            { title: '选中时区', value: `${result.zone.label} · ${result.zone.offset} · ${result.zone.weekday}` },
            { title: '选中时区时间', value: result.zone.time },
            { title: '本机时间', value: d.local },
            { title: '中文日期（选中时区）', value: d.chinese },
            { title: 'ISO 8601', value: d.iso },
            { title: 'ISO 偏移', value: d.isoOffset || '' },
            { title: 'RFC 2822', value: d.rfc2822 || '' },
            { title: 'HTTP 日期', value: d.http || d.utc || '' },
            { title: 'SQL UTC', value: d.sql || '' },
            { title: '历法', value: d.calendar || '' },
            { title: 'UTC', value: d.utc },
            { title: '相对现在', value: d.relative },
            { title: '秒', value: String(d.seconds) },
            { title: '毫秒', value: String(d.milliseconds) },
            { title: '微秒', value: String(d.microseconds) },
            { title: '纳秒', value: String(d.nanoseconds) }
          ];
          resultEl.innerHTML = `
            <div class="dk-result-head">
              <div>
                <div class="dk-result-time">${esc(result.zone.time)}</div>
                <div class="tb-muted tb-small">${esc(result.zone.label)} · ${esc(result.zone.offset)} · ${esc(result.zone.weekday)}</div>
              </div>
              <div class="tb-actions">
                <button type="button" class="mini secondary" data-copy="${esc(String(d.milliseconds))}" data-copy-label="毫秒时间戳已复制">复制毫秒</button>
                <button type="button" class="mini secondary" data-copy="${esc(String(d.seconds))}" data-copy-label="秒级时间戳已复制">复制秒</button>
                <button type="button" class="mini secondary" data-copy="${esc(d.iso)}" data-copy-label="ISO 时间已复制">复制 ISO</button>
                <button type="button" class="mini secondary" data-copy="${esc(d.local)}" data-copy-label="本机时间已复制">复制本机</button>
              </div>
            </div>
            <div class="dk-format-list">${formatRowsHtml(rows, esc)}</div>`;
          resultEl.classList.remove('tb-hidden');
          const zones = Array.isArray(result.zones) ? result.zones : null;
          const zoneTable = ctx.q('#dk-ts-zones');
          if (zoneTable && zones && zones.length) {
            const baseDate = String(zoneClock(displayDate, zoneSelect.value || 'local').date || '');
            zoneTable.innerHTML = `<table class="tb-table"><thead><tr><th>城市</th><th>日期</th><th>时间</th><th>星期</th><th>UTC 偏移</th><th>日期偏移</th></tr></thead><tbody>${zones.map((zone, index) => {
              const timeText = String(zone.time || '');
              const dateText = timeText.slice(0, 10);
              const clockText = timeText.slice(11);
              const shift = baseDate ? dayShiftText(dateText, baseDate) : '';
              return `<tr><td>${esc(zone.city)}</td><td id="dk-zone-${index}-date" class="tb-mono">${esc(dateText || '—')}</td><td id="dk-zone-${index}-time" class="tb-mono">${esc(clockText || '—')}</td><td id="dk-zone-${index}-weekday">${esc(zone.weekday || '—')}</td><td id="dk-zone-${index}-offset" class="tb-mono">${esc(zone.offset || '—')}</td><td><span id="dk-zone-${index}-shift" class="${shift ? `tb-tag ${shift.startsWith('+') ? 'warn' : 'good'}` : ''}">${esc(shift)}</span></td></tr>`;
            }).join('')}</tbody></table>`;
          }
        }

        async function runConvert() {
          const inputEl = ctx.q('#dk-ts-input');
          const resultEl = ctx.q('#dk-ts-result');
          if (!inputEl || !resultEl) return;
          const input = inputEl.value.trim();
          if (!input) { ctx.notify('先输入时间戳或日期', true); return; }
          try {
            const { result } = await ctx.call('dev.timestamp', { input, unit: unitSelect.value, timeZone: zoneSelect.value });
            if (mode !== 'timestamp') return;
            renderTimestampResult(result);
          } catch (error) {
            resultEl.classList.remove('tb-hidden');
            resultEl.innerHTML = `<div class="tb-error">${esc(error.message)}</div>`;
            ctx.notify(error.message, true);
          }
        }

        function runConvertIfPresent() {
          const inputEl = ctx.q('#dk-ts-input');
          if (inputEl && inputEl.value.trim()) runConvert();
        }

        function renderSpanResult(result) {
          const resultEl = ctx.q('#dk-span-result');
          if (!resultEl) return;
          const diff = result.diff;
          const signed = diff.signed || {};
          const metrics = [
            ['毫秒', diff.absoluteMs], ['秒', diff.seconds], ['分钟', diff.minutes], ['小时', diff.hours], ['天', diff.days], ['周', diff.weeks],
            ['带符号秒', signed.seconds ?? diff.seconds], ['带符号分钟', signed.minutes ?? diff.minutes],
            ['带符号小时', signed.hours ?? diff.hours], ['带符号天', signed.days ?? diff.days]
          ];
          resultEl.innerHTML = `
            <div class="dk-result-head">
              <div>
                <div class="dk-result-time">${esc(diff.text)}</div>
                <div class="tb-muted tb-small">${esc(result.start.time)} → ${esc(result.end.time)}${diff.negative ? '（结束早于开始）' : ''}</div>
              </div>
              <div class="tb-actions">
                <button type="button" class="mini secondary" data-copy="${diff.absoluteMs}" data-copy-label="毫秒差已复制">复制毫秒差</button>
                <button type="button" class="mini secondary" data-copy="${diff.seconds}" data-copy-label="秒差已复制">复制秒差</button>
                <button type="button" class="mini secondary" data-copy="${esc(String(signed.seconds ?? diff.seconds))}" data-copy-label="带符号秒差已复制">复制带符号秒</button>
              </div>
            </div>
            <div class="dk-metrics">${metrics.map(([label, value]) => `<div class="dk-metric"><strong>${esc(String(value))}</strong><span>${esc(label)}</span></div>`).join('')}</div>
            <div class="tb-note dk-gap-top">拆分：${diff.breakdown.days} 天 ${diff.breakdown.hours} 小时 ${diff.breakdown.minutes} 分钟 ${diff.breakdown.seconds} 秒${diff.decimalText ? ` · 带符号小数：${diff.decimalText}` : ''}</div>`;
          resultEl.classList.remove('tb-hidden');
        }

        async function runSpan() {
          const startEl = ctx.q('#dk-span-start');
          const endEl = ctx.q('#dk-span-end');
          const resultEl = ctx.q('#dk-span-result');
          if (!startEl || !endEl || !resultEl) return;
          const start = startEl.value.trim();
          const end = endEl.value.trim();
          if (!start || !end) { ctx.notify('开始和结束都要填写', true); return; }
          try {
            const result = await ctx.call('dev.timestamp.span', { start, end, unit: unitSelect.value, timeZone: zoneSelect.value });
            if (mode !== 'timestamp') return;
            renderSpanResult(result);
          } catch (error) {
            resultEl.classList.remove('tb-hidden');
            resultEl.innerHTML = `<div class="tb-error">${esc(error.message)}</div>`;
            ctx.notify(error.message, true);
          }
        }

        function runSpanIfPresent() {
          const startEl = ctx.q('#dk-span-start');
          const endEl = ctx.q('#dk-span-end');
          if (startEl && endEl && startEl.value.trim() && endEl.value.trim()) runSpan();
        }

        const pauseBtn = ctx.q('#dk-ts-pause');
        const freezeBtn = ctx.q('#dk-ts-freeze');
        pauseBtn.addEventListener('click', () => {
          if (frozenAt) { ctx.notify('已经定格，请点“恢复实时”继续'); return; }
          paused = !paused;
          pauseBtn.textContent = paused ? '继续' : '暂停';
          tick();
        });
        freezeBtn.addEventListener('click', () => {
          if (frozenAt) {
            frozenAt = null;
            paused = false;
            freezeBtn.textContent = '定格';
            pauseBtn.textContent = '暂停';
          } else {
            frozenAt = new Date();
            paused = true;
            freezeBtn.textContent = '恢复实时';
            pauseBtn.textContent = '继续';
          }
          tick();
        });
        ctx.q('#dk-ts-copy-ms').addEventListener('click', () => {
          ctx.copyText(String((frozenAt || displayDate).getTime()), '毫秒时间戳已复制');
        });
        ctx.q('#dk-ts-copy-sec').addEventListener('click', () => {
          ctx.copyText(String(Math.floor((frozenAt || displayDate).getTime() / 1000)), '秒级时间戳已复制');
        });
        ctx.q('#dk-ts-copy-time').addEventListener('click', () => {
          const current = zoneClock(frozenAt || displayDate, zoneSelect.value || 'local');
          ctx.copyText(`${current.date} ${current.time}`, '日期时间已复制');
        });
        ctx.q('#dk-ts-fill-now').addEventListener('click', () => {
          ctx.q('#dk-ts-input').value = unitNow();
          runConvert();
        });
        ctx.q('#dk-ts-run').addEventListener('click', runConvert);
        ctx.q('#dk-ts-input').addEventListener('keydown', (event) => { if (event.key === 'Enter') runConvert(); });
        ctx.q('#dk-ts-paste').addEventListener('click', async () => {
          try {
            const { text } = await ctx.call('dev.readClipboard');
            if (mode !== 'timestamp') return;
            ctx.q('#dk-ts-input').value = String(text || '').trim();
            runConvert();
          } catch (error) { ctx.notify(error.message, true); }
        });

        ctx.q('#dk-span-run').addEventListener('click', runSpan);
        ctx.q('#dk-span-start-now').addEventListener('click', () => { ctx.q('#dk-span-start').value = unitNow(0); });
        ctx.q('#dk-span-end-now').addEventListener('click', () => { ctx.q('#dk-span-end').value = unitNow(0); });
        ctx.q('#dk-span-swap').addEventListener('click', () => {
          const startEl = ctx.q('#dk-span-start');
          const endEl = ctx.q('#dk-span-end');
          const tmp = startEl.value;
          startEl.value = endEl.value;
          endEl.value = tmp;
          writePref('spanStart', startEl.value);
          writePref('spanEnd', endEl.value);
          runSpanIfPresent();
        });

        zoneSelect.addEventListener('change', () => {
          writePref('tsZone', zoneSelect.value);
          tick();
          runConvertIfPresent();
          runSpanIfPresent();
        });
        unitSelect.addEventListener('change', () => writePref('tsUnit', unitSelect.value));
        (['#dk-ts-result', '#dk-span-result']).forEach((selector) => {
          const container = ctx.q(selector);
          if (container) wireCopy(container, ctx);
        });

        const spanStart = ctx.q('#dk-span-start');
        const spanEnd = ctx.q('#dk-span-end');
        const tsInput = ctx.q('#dk-ts-input');
        const savedInput = readPref('tsInput', '');
        if (savedInput) tsInput.value = savedInput;
        spanStart.value = readPref('spanStart', '') || unitNow(-86400000);
        spanEnd.value = readPref('spanEnd', '') || unitNow(0);
        tsInput.addEventListener('input', () => writePref('tsInput', tsInput.value));
        spanStart.addEventListener('input', () => writePref('spanStart', spanStart.value));
        spanEnd.addEventListener('input', () => writePref('spanEnd', spanEnd.value));
        tsInput.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) runConvert();
        });

        const timer = setInterval(tick, 100);
        onTeardown(() => clearInterval(timer));
        tick();
        runConvertIfPresent();
        runSpanIfPresent();
      }

      // ==================== 颜色 ====================
      function colorView() {
        body.innerHTML = `
          <div class="tb-split wide-left dk-color-layout">
            <div class="tb-stack">
              <div class="tb-card">
                <div class="tb-card-head">
                  <h2>颜色解析</h2>
                  <div class="tb-inline">
                    <span class="tb-pill" id="dk-color-chinese-pill" title="最接近的中国传统色">传统色：—</span>
                    <span class="tb-pill tb-mono" id="dk-color-hex">—</span>
                  </div>
                </div>
                <div class="dk-color-top">
                  <div class="dk-color-preview" id="dk-color-preview"></div>
                  <div class="dk-color-controls">
                    <div class="tb-field">
                      <label for="dk-color-input">颜色值</label>
                      <input id="dk-color-input" class="tb-mono" placeholder="#e3a45c / rgb(227,164,92) / hsl(30,72%,62%) / 胭脂" spellcheck="false" value="#e3a45c">
                    </div>
                    <div class="tb-inline">
                      <button type="button" id="dk-color-run">解析</button>
                      <button type="button" id="dk-color-remember" class="secondary">记住这个颜色</button>
                      <button type="button" id="dk-color-eyedrop" class="secondary">吸管</button>
                      <label class="dk-color-picker" title="打开系统色盘">
                        <span>色盘</span>
                        <input type="color" id="dk-color-picker" value="#e3a45c">
                      </label>
                    </div>
                    <div class="dk-channels" id="dk-color-channels">
                      <label class="dk-channel"><span>R</span><input type="range" id="dk-color-r" min="0" max="255" step="1" value="227"><output id="dk-color-r-val">227</output></label>
                      <label class="dk-channel"><span>G</span><input type="range" id="dk-color-g" min="0" max="255" step="1" value="164"><output id="dk-color-g-val">164</output></label>
                      <label class="dk-channel"><span>B</span><input type="range" id="dk-color-b" min="0" max="255" step="1" value="92"><output id="dk-color-b-val">92</output></label>
                      <label class="dk-channel"><span>A</span><input type="range" id="dk-color-a" min="0" max="100" step="1" value="100"><output id="dk-color-a-val">100%</output></label>
                    </div>
                    <div class="tb-field">
                      <label>快捷色</label>
                      <div class="dk-swatches" id="dk-color-quick"></div>
                    </div>
                    <div class="tb-field">
                      <label>建议色板（10 色）</label>
                      <div class="dk-swatches" id="dk-color-palette"></div>
                    </div>
                    <div class="tb-field">
                      <label>历史</label>
                      <div class="dk-swatches" id="dk-color-history"></div>
                      <button type="button" id="dk-color-history-clear" class="tb-linklike dk-linklike">清空历史</button>
                    </div>
                  </div>
                </div>
                <div class="tb-section-title">WCAG 对比与文字预览</div>
                <div class="dk-wcag-grid">
                  <div class="dk-wcag dk-wcag-white" id="dk-wcag-white">
                    <div class="dk-wcag-text">当前色在白底上 Aa 123</div>
                    <div class="dk-wcag-ratio" id="dk-wcag-white-ratio">—</div>
                    <div class="dk-wcag-tags" id="dk-wcag-white-tags"></div>
                  </div>
                  <div class="dk-wcag dk-wcag-black" id="dk-wcag-black">
                    <div class="dk-wcag-text">当前色在黑底上 Aa 123</div>
                    <div class="dk-wcag-ratio" id="dk-wcag-black-ratio">—</div>
                    <div class="dk-wcag-tags" id="dk-wcag-black-tags"></div>
                  </div>
                </div>
                <div id="dk-color-texton" class="tb-note dk-gap-top"></div>
                <div class="tb-section-title">最近的中国色与命名色（点击应用）</div>
                <div id="dk-named" class="dk-named"></div>
              </div>

              <div class="tb-card">
                <div class="tb-card-head">
                  <h2>图片像素取色</h2>
                  <span class="dk-img-picked tb-muted tb-small" id="dk-img-picked">还没有选择图片</span>
                </div>
                <div class="tb-inline">
                  <label class="dk-file-btn">
                    <span>选择图片</span>
                    <input type="file" id="dk-img-file" accept="image/*">
                  </label>
                  <button type="button" id="dk-img-clear" class="secondary mini">清除</button>
                  <span class="tb-muted tb-small">点击图片任意像素取样，颜色会同步到上方解析</span>
                </div>
                <div class="tb-empty dk-img-empty" id="dk-img-empty">还没有选择图片</div>
                <div class="dk-img-wrap tb-hidden" id="dk-img-wrap">
                  <canvas id="dk-img-canvas" class="dk-img-canvas"></canvas>
                </div>
              </div>
            </div>

            <div class="tb-stack">
              <div class="tb-card">
                <div class="tb-card-head">
                  <h2>格式转换（14 种）</h2>
                  <button type="button" id="dk-color-copy-hex" class="secondary mini">复制 HEX</button>
                </div>
                <div id="dk-color-formats" class="tb-list dk-formats"></div>
              </div>
            </div>
          </div>`;

        const state = { color: null };

        const quickBox = ctx.q('#dk-color-quick');
        quickBox.innerHTML = QUICK_COLORS.map(([name, hex]) => swatchButton(name, hex, esc)).join('');
        paintHexes(quickBox);

        const historyBox = ctx.q('#dk-color-history');
        function renderHistory() {
          if (!ctx.q('#dk-color-history')) return;
          historyBox.innerHTML = historyMarkup(esc);
          paintHexes(historyBox);
        }
        renderHistory();

        const paletteBox = ctx.q('#dk-color-palette');
        function renderPalette(color) {
          if (!paletteBox || !color || !color.channels) return;
          const channels = color.channels;
          const list = colorPalette(channels.r, channels.g, channels.b);
          paletteBox.innerHTML = list.map(([name, hex]) => swatchButton(name, hex, esc, 'dk-swatch-palette')).join('');
          paintHexes(paletteBox);
        }

        function syncSliders(color) {
          if (!color || !color.channels) return;
          const { r, g, b, a } = color.channels;
          const set = (id, value, text) => {
            const input = ctx.q(`#dk-color-${id}`);
            if (input) input.value = String(value);
            const output = ctx.q(`#dk-color-${id}-val`);
            if (output) output.textContent = text;
          };
          set('r', Math.round(r), String(Math.round(r)));
          set('g', Math.round(g), String(Math.round(g)));
          set('b', Math.round(b), String(Math.round(b)));
          const alpha = Math.round((a ?? 1) * 100);
          set('a', alpha, `${alpha}%`);
        }

        function sliderValue() {
          const read = (id) => Number((ctx.q(`#dk-color-${id}`) || {}).value || 0);
          return `rgba(${read('r')}, ${read('g')}, ${read('b')}, ${(read('a') / 100).toFixed(3)})`;
        }

        function namedGroup(title, list, withPinyin) {
          if (!list || !list.length) return '';
          return `<div class="dk-named-group">
            <div class="tb-muted tb-small dk-named-title">${esc(title)}</div>
            <div class="dk-named-row">${list.map((item) => `<button type="button" class="dk-named-chip" data-hex="${esc(item.hex)}" title="点击解析 ${esc(item.hex)}"><span class="dk-dot dk-paint"></span><span class="dk-named-name">${esc(item.name)}${withPinyin && item.pinyin ? ` <small>${esc(item.pinyin)}</small>` : ''}</span><small class="tb-mono dk-named-hex">${esc(item.hex)}</small></button>`).join('')}</div>
          </div>`;
        }

        function applyColor(result, record = true) {
          const color = result.color;
          state.color = color;
          writePref('color', color.rgba || color.hex);
          const preview = ctx.q('#dk-color-preview');
          if (!preview) return;
          preview.style.backgroundColor = color.rgba || color.hex;
          const hexEl = ctx.q('#dk-color-hex');
          if (hexEl) hexEl.textContent = color.hex;
          const chineseNear = color.chinese || (Array.isArray(color.chineseList) ? color.chineseList[0] : null);
          const chinesePill = ctx.q('#dk-color-chinese-pill');
          if (chinesePill) chinesePill.textContent = chineseNear ? `传统色：${chineseNear.name} ${chineseNear.hex}` : '传统色：—';
          const picker = ctx.q('#dk-color-picker');
          if (picker && /^#[0-9A-Fa-f]{6}$/.test(color.hex)) picker.value = color.hex.toLowerCase();

          const whiteTile = ctx.q('#dk-wcag-white');
          const blackTile = ctx.q('#dk-wcag-black');
          if (whiteTile) {
            whiteTile.style.backgroundColor = '#FFFFFF';
            const label = whiteTile.querySelector('.dk-wcag-text');
            if (label) label.style.color = color.hex;
          }
          if (blackTile) {
            blackTile.style.backgroundColor = '#000000';
            const label = blackTile.querySelector('.dk-wcag-text');
            if (label) label.style.color = color.hex;
          }
          const textOnEl = ctx.q('#dk-color-texton');
          if (textOnEl) {
            const on = color.textOn || ((Number(color.contrastWhite) || 0) >= (Number(color.contrastBlack) || 0) ? '#FFFFFF' : '#000000');
            textOnEl.textContent = `当前颜色作背景时的前景色建议：${on}（${on === '#FFFFFF' ? '白字' : '黑字'}）`;
          }
          const whiteRatio = Number(color.contrastWhite);
          const blackRatio = Number(color.contrastBlack);
          const whiteRatioEl = ctx.q('#dk-wcag-white-ratio');
          const blackRatioEl = ctx.q('#dk-wcag-black-ratio');
          if (whiteRatioEl) whiteRatioEl.textContent = `对比度 ${whiteRatio.toFixed(2)} : 1`;
          if (blackRatioEl) blackRatioEl.textContent = `对比度 ${blackRatio.toFixed(2)} : 1`;
          const whiteTags = ctx.q('#dk-wcag-white-tags');
          const blackTags = ctx.q('#dk-wcag-black-tags');
          if (whiteTags) whiteTags.innerHTML = wcagTags(whiteRatio);
          if (blackTags) blackTags.innerHTML = wcagTags(blackRatio);

          const namedBox = ctx.q('#dk-named');
          if (namedBox) {
            namedBox.innerHTML = namedGroup('最近的中国传统色', color.chineseList, true) + namedGroup('最近的 CSS 命名色', color.nearestNamedList, false);
            paintHexes(namedBox);
          }
          const formatsBox = ctx.q('#dk-color-formats');
          if (formatsBox) formatsBox.innerHTML = formatRowsHtml(color.formats, esc);
          syncSliders(color);
          renderPalette(color);

          if (record) {
            const list = readHistory().filter((item) => item.toUpperCase() !== color.hex.toUpperCase());
            list.unshift(color.hex);
            writeHistory(list.slice(0, MAX_HISTORY));
            renderHistory();
          }
        }

        async function runColor(value, options = {}) {
          const inputEl = ctx.q('#dk-color-input');
          if (!inputEl) return;
          const target = value === undefined ? inputEl.value.trim() : String(value);
          if (options.setInput !== false && value !== undefined) inputEl.value = value;
          if (!target) { ctx.notify('先输入一个颜色', true); return; }
          try {
            const result = await ctx.call('dev.color', { input: target });
            if (mode !== 'color') return;
            applyColor(result, options.record !== false);
          } catch (error) { ctx.notify(error.message, true); }
        }

        ctx.q('#dk-color-run').addEventListener('click', () => runColor());
        ctx.q('#dk-color-input').addEventListener('keydown', (event) => { if (event.key === 'Enter') runColor(); });
        quickBox.addEventListener('click', (event) => {
          const card = event.target.closest('[data-hex]');
          if (card) runColor(card.dataset.hex);
        });
        historyBox.addEventListener('click', (event) => {
          const card = event.target.closest('[data-hex]');
          if (card) runColor(card.dataset.hex);
        });
        ctx.q('#dk-color-history-clear').addEventListener('click', () => {
          try { window.localStorage.removeItem(HISTORY_KEY); } catch { /* 忽略 */ }
          renderHistory();
        });
        ctx.q('#dk-named').addEventListener('click', (event) => {
          const chip = event.target.closest('[data-hex]');
          if (chip) runColor(chip.dataset.hex);
        });
        ctx.q('#dk-color-formats').addEventListener('click', (event) => {
          const button = event.target.closest('[data-copy]');
          if (button) ctx.copyText(button.dataset.copy, button.dataset.copyLabel || '已复制');
        });
        ctx.q('#dk-color-copy-hex').addEventListener('click', () => {
          if (state.color) ctx.copyText(state.color.hex, 'HEX 已复制');
          else ctx.notify('还没有解析颜色', true);
        });

        const picker = ctx.q('#dk-color-picker');
        picker.addEventListener('change', () => runColor(picker.value));
        for (const channel of ['r', 'g', 'b', 'a']) {
          const input = ctx.q(`#dk-color-${channel}`);
          if (!input) continue;
          input.addEventListener('input', () => {
            const output = ctx.q(`#dk-color-${channel}-val`);
            if (output) output.textContent = channel === 'a' ? `${input.value}%` : input.value;
          });
          input.addEventListener('change', () => runColor(sliderValue(), { record: false }));
        }
        if (paletteBox) {
          paletteBox.addEventListener('click', (event) => {
            const card = event.target.closest('[data-hex]');
            if (card) runColor(card.dataset.hex);
          });
        }
        ctx.q('#dk-color-remember').addEventListener('click', () => {
          if (!state.color) { ctx.notify('还没有解析颜色', true); return; }
          const list = readHistory().filter((item) => item.toUpperCase() !== state.color.hex.toUpperCase());
          list.unshift(state.color.hex);
          writeHistory(list.slice(0, MAX_HISTORY));
          renderHistory();
          ctx.notify('已记住这个颜色');
        });
        ctx.q('#dk-color-eyedrop').addEventListener('click', async () => {
          try {
            const picked = await ctx.call('picker.sampler');
            if (!picked || picked.cancelled) return;
            if (picked.channels) {
              const { r, g, b, a } = picked.channels;
              const hex = `#${[r, g, b].map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
              if (mode === 'color') runColor(a < 1 ? `rgba(${r}, ${g}, ${b}, ${a})` : hex);
              return;
            }
            if (picked.hex && mode === 'color') { runColor(picked.hex); return; }
            throw new Error('吸管没有返回颜色');
          } catch (error) {
            if (typeof window.EyeDropper === 'function') {
              try {
                const picked = await new window.EyeDropper().open();
                if (mode === 'color') runColor(picked.sRGBHex);
              } catch (fallbackError) {
                if (fallbackError && fallbackError.name === 'AbortError') return;
                ctx.notify(fallbackError.message || '吸管取色失败', true);
              }
            } else {
              ctx.notify(error.message || '当前环境不支持系统吸管，请改用色盘或图片取色', true);
            }
          }
        });

        const imgFile = ctx.q('#dk-img-file');
        const canvas = ctx.q('#dk-img-canvas');
        const imgWrap = ctx.q('#dk-img-wrap');
        const imgEmpty = ctx.q('#dk-img-empty');
        const imgPicked = ctx.q('#dk-img-picked');
        imgFile.addEventListener('change', () => {
          const file = imgFile.files && imgFile.files[0];
          if (file) loadImageFile(file);
        });
        function loadImageFile(file) {
          if (!file) return;
          if (!/^image\//i.test(file.type || '') && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name || '')) { ctx.notify('请选择图片文件', true); return; }
          const reader = new FileReader();
          reader.onload = () => {
            const img = new Image();
            img.onload = () => {
              const maxSide = 2400;
              const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
              canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
              canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
              canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
              if (imgWrap) imgWrap.classList.remove('tb-hidden');
              if (imgEmpty) imgEmpty.classList.add('tb-hidden');
              if (imgPicked) imgPicked.textContent = `已加载 ${img.naturalWidth}×${img.naturalHeight}，点击图片取样`;
              imgFile.value = '';
            };
            img.onerror = () => ctx.notify('图片读取失败', true);
            img.src = String(reader.result);
          };
          reader.onerror = () => ctx.notify('图片读取失败', true);
          reader.readAsDataURL(file);
        }
        for (const target of [imgWrap, imgEmpty, canvas]) {
          if (!target) continue;
          target.addEventListener('dragover', (event) => {
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
            target.classList.add('dk-img-drop-active');
          });
          target.addEventListener('dragleave', () => target.classList.remove('dk-img-drop-active'));
          target.addEventListener('drop', (event) => {
            event.preventDefault();
            target.classList.remove('dk-img-drop-active');
            const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
            if (file) loadImageFile(file);
          });
        }
        const pixelAt = (event) => {
          if (!canvas.width || !canvas.height) return null;
          const rect = canvas.getBoundingClientRect();
          if (!rect.width || !rect.height) return null;
          const x = Math.min(canvas.width - 1, Math.max(0, Math.floor((event.clientX - rect.left) / rect.width * canvas.width)));
          const y = Math.min(canvas.height - 1, Math.max(0, Math.floor((event.clientY - rect.top) / rect.height * canvas.height)));
          const pixel = canvas.getContext('2d').getImageData(x, y, 1, 1).data;
          const hex = `#${[pixel[0], pixel[1], pixel[2]].map((value) => value.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
          const alpha = Math.round(pixel[3] / 255 * 1000) / 1000;
          return { x, y, pixel, hex, alpha, rgba: pixel[3] < 255 ? `rgba(${pixel[0]}, ${pixel[1]}, ${pixel[2]}, ${alpha})` : hex };
        };
        canvas.addEventListener('mousemove', (event) => {
          const sample = pixelAt(event);
          if (!sample || !imgPicked) return;
          imgPicked.textContent = `像素 (${sample.x}, ${sample.y}) · ${sample.hex}${sample.pixel[3] < 255 ? ` · alpha ${sample.alpha}` : ''} · 点击取样`;
        });
        canvas.addEventListener('mouseleave', () => {
          if (imgPicked && canvas.width) imgPicked.textContent = '已加载图片，点击任意像素取样';
        });
        canvas.addEventListener('click', (event) => {
          const sample = pixelAt(event);
          if (!sample) return;
          if (imgPicked) imgPicked.textContent = `像素 (${sample.x}, ${sample.y}) · ${sample.hex}${sample.pixel[3] < 255 ? ` · alpha ${sample.alpha}` : ''}`;
          runColor(sample.rgba);
        });
        ctx.q('#dk-img-clear').addEventListener('click', () => {
          if (canvas) { canvas.width = 0; canvas.height = 0; }
          if (imgWrap) imgWrap.classList.add('tb-hidden');
          if (imgEmpty) imgEmpty.classList.remove('tb-hidden');
          if (imgPicked) imgPicked.textContent = '还没有选择图片';
          imgFile.value = '';
        });

        const savedColor = readPref('colorInput', readPref('color', '#E3A45C'));
        const colorInput = ctx.q('#dk-color-input');
        if (colorInput && savedColor) colorInput.value = savedColor;
        colorInput.addEventListener('input', () => writePref('colorInput', colorInput.value));
        if (pendingColor) {
          const value = pendingColor;
          pendingColor = null;
          runColor(value);
        } else {
          runColor(savedColor, { record: false });
        }
      }

      // ==================== 中国色 ====================
      async function chineseView() {
        let data = cache.chinese;
        if (!data) {
          try { data = cache.chinese = await ctx.call('dev.chineseColors'); }
          catch (error) {
            if (mode === 'chinese') body.innerHTML = `<div class="tb-card tb-error">${esc(error.message)}</div>`;
            return;
          }
        }
        if (mode !== 'chinese') return;

        const colors = data.colors || [];
        const families = data.families || [];
        const familyById = new Map(families.map((family) => [family.id, family]));

        body.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <div class="dk-toolbar">
                <input id="dk-cn-search" class="tb-mono" placeholder="搜索色名 / 拼音 / #色值" spellcheck="false">
                <button type="button" id="dk-cn-random" class="secondary">随机</button>
                <span class="tb-muted tb-small" id="dk-cn-count"></span>
              </div>
              <div class="dk-family" id="dk-cn-families"></div>
            </div>
            <div class="dk-cn-layout">
              <div class="tb-card">
                <div class="dk-color-grid" id="dk-cn-grid"></div>
              </div>
              <div class="tb-card" id="dk-cn-detail"><div class="tb-empty">点击左侧颜色查看详情与 14 种格式</div></div>
            </div>
            <div id="dk-cn-menu" class="dk-context-menu tb-hidden" role="menu"></div>
          </div>`;

        const savedFamily = readPref('cnFamily', 'all');
        const state = {
          search: readPref('cnSearch', ''),
          family: families.some((family) => family.id === savedFamily) ? savedFamily : 'all',
          selected: readPref('cnSelected', '') || null
        };
        const searchInput = ctx.q('#dk-cn-search');
        searchInput.value = state.search;
        const grid = ctx.q('#dk-cn-grid');
        const detail = ctx.q('#dk-cn-detail');
        const countEl = ctx.q('#dk-cn-count');
        const menu = ctx.q('#dk-cn-menu');

        ctx.q('#dk-cn-families').innerHTML = `<button type="button" class="dk-family-chip${state.family === 'all' ? ' active' : ''}" data-family="all">全部 ${colors.length}</button>` + families.map((family) => `<button type="button" class="dk-family-chip${state.family === family.id ? ' active' : ''}" data-family="${esc(family.id)}" title="${esc(family.note || '')}">${esc(family.title)}色系 ${family.count}</button>`).join('');

        function filtered() {
          const query = state.search.trim().toLowerCase().replace(/^#/, '');
          return colors.filter((color) => {
            if (state.family !== 'all' && color.family !== state.family) return false;
            if (!query) return true;
            return color.name.toLowerCase().includes(query) || color.pinyin.toLowerCase().includes(query) || color.hex.toLowerCase().replace('#', '').includes(query);
          });
        }

        function nearestColors(query) {
          const parsed = parseQueryColor(query);
          if (!parsed) return null;
          return colors
            .filter((color) => state.family === 'all' || color.family === state.family)
            .map((color) => {
              const rgb = hexToRgbValues(color.hex);
              const distance = (rgb.r - parsed.r) ** 2 + (rgb.g - parsed.g) ** 2 + (rgb.b - parsed.b) ** 2;
              return { ...color, distance };
            })
            .sort((a, b) => a.distance - b.distance)
            .slice(0, 16);
        }

        function renderGrid() {
          if (!ctx.q('#dk-cn-grid')) return;
          const near = state.search.trim() ? nearestColors(state.search.trim()) : null;
          const list = near && near.length ? near : filtered();
          if (countEl) countEl.textContent = near ? `最近色 ${list.length} 个（由颜色值反查）` : `${list.length} / ${colors.length} 色`;
          if (!list.length) {
            grid.innerHTML = '<div class="tb-empty">没有匹配的颜色</div>';
            return;
          }
          grid.innerHTML = (near ? '<div class="tb-note dk-cn-nearest-note">输入的是颜色值，以下按色差从近到远列出最近的中国色</div>' : '')
            + list.map((color) => `<button type="button" class="dk-color-card${state.selected === color.name ? ' active' : ''}" data-name="${esc(color.name)}"><span class="dk-color-card-swatch dk-paint" data-hex="${esc(color.hex)}"></span><span class="dk-color-card-text"><b>${esc(color.name)}</b><small>${esc(color.pinyin)}</small><small class="tb-mono">${esc(color.hex)}</small>${color.distance !== undefined ? `<small class="tb-muted">色差 Δ ${Math.round(Math.sqrt(color.distance))}</small>` : ''}</span></button>`).join('');
          paintHexes(grid);
        }

        async function showDetail(color) {
          if (!color) return;
          state.selected = color.name;
          writePref('cnSelected', color.name);
          renderGrid();
          if (!ctx.q('#dk-cn-detail')) return;
          const family = familyById.get(color.family);
          detail.innerHTML = `
            <div class="dk-detail-swatch dk-paint" data-hex="${esc(color.hex)}"></div>
            <div class="dk-detail-head">
              <div>
                <div class="dk-detail-name">${esc(color.name)}</div>
                <div class="tb-muted tb-small">${esc(color.pinyin)} · ${esc(family ? `${family.title}色系` : color.family)} · ${esc(color.hex)}</div>
              </div>
              <div class="tb-actions">
                <button type="button" class="mini secondary" data-copy="${esc(color.hex)}" data-copy-label="HEX 已复制">复制 HEX</button>
                <button type="button" class="mini" id="dk-cn-open">在颜色工具中打开</button>
              </div>
            </div>
            <div id="dk-cn-detail-extra"><div class="tb-empty">正在读取 ${esc(color.name)} 的颜色信息…</div></div>`;
          paintHexes(detail);
          try {
            const { color: info } = await ctx.call('dev.color', { input: color.name });
            if (mode !== 'chinese' || state.selected !== color.name) return;
            const extra = ctx.q('#dk-cn-detail-extra');
            if (!extra) return;
            const named = info.nearestNamedList || [];
            extra.innerHTML = `<div class="tb-section-title">14 种格式</div>
              <div class="dk-formats">${formatRowsHtml(info.formats, esc)}</div>
              ${named.length ? `<div class="tb-section-title">相近的 CSS 命名色</div><div class="dk-named-row">${named.map((item) => `<button type="button" class="dk-named-chip" data-goto-hex="${esc(item.hex)}" title="在颜色工具中打开"><span class="dk-dot dk-paint" data-hex="${esc(item.hex)}"></span><span class="dk-named-name">${esc(item.name)}</span><small class="tb-mono dk-named-hex">${esc(item.hex)}</small></button>`).join('')}</div>` : ''}`;
            paintHexes(extra);
          } catch (error) {
            if (mode !== 'chinese') return;
            const extra = ctx.q('#dk-cn-detail-extra');
            if (extra) extra.innerHTML = `<div class="tb-error">${esc(error.message)}</div>`;
          }
        }

        function rgbTextOf(color) {
          const rgb = hexToRgbValues(color.hex);
          return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
        }
        function cmykTextOf(color) {
          const rgb = hexToRgbValues(color.hex);
          const cmyk = colorCmykValues(rgb.r, rgb.g, rgb.b);
          return `cmyk(${cmyk.c}%, ${cmyk.m}%, ${cmyk.y}%, ${cmyk.k}%)`;
        }
        function hideMenu() {
          if (menu) menu.classList.add('tb-hidden');
        }
        function showMenu(event, color) {
          if (!menu) return;
          event.preventDefault();
          const items = [
            ['复制色名', color.name],
            ['复制 HEX', color.hex],
            ['复制 RGB', rgbTextOf(color)],
            ['复制 CMYK', cmykTextOf(color)]
          ];
          menu.innerHTML = items.map(([label, value]) => `<button type="button" class="dk-context-item" data-copy="${esc(value)}" data-copy-label="${esc(label)} 已复制">${esc(label)}</button>`).join('');
          menu.style.left = `${Math.min(event.clientX, window.innerWidth - 170)}px`;
          menu.style.top = `${Math.min(event.clientY, window.innerHeight - 170)}px`;
          menu.classList.remove('tb-hidden');
        }

        ctx.q('#dk-cn-families').addEventListener('click', (event) => {
          const chip = event.target.closest('[data-family]');
          if (!chip) return;
          state.family = chip.dataset.family;
          writePref('cnFamily', state.family);
          for (const button of ctx.qa('#dk-cn-families [data-family]')) button.classList.toggle('active', button.dataset.family === state.family);
          renderGrid();
        });
        searchInput.addEventListener('input', () => { state.search = searchInput.value; writePref('cnSearch', state.search); renderGrid(); });
        searchInput.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter') return;
          const list = filtered();
          if (!list.length) return;
          ctx.copyText(list[0].hex, `HEX 已复制：${list[0].name}`);
          showDetail(list[0]);
        });
        grid.addEventListener('click', (event) => {
          const card = event.target.closest('[data-name]');
          if (!card) return;
          const color = colors.find((item) => item.name === card.dataset.name);
          if (color) {
            ctx.copyText(color.hex, 'HEX 已复制');
            showDetail(color);
          }
        });
        grid.addEventListener('contextmenu', (event) => {
          const card = event.target.closest('[data-name]');
          if (!card) return;
          const color = colors.find((item) => item.name === card.dataset.name);
          if (color) showMenu(event, color);
        });
        if (menu) {
          menu.addEventListener('click', (event) => {
            const copy = event.target.closest('[data-copy]');
            if (copy) { ctx.copyText(copy.dataset.copy, copy.dataset.copyLabel || '已复制'); hideMenu(); }
          });
        }
        const closeMenu = () => hideMenu();
        const closeMenuOnEscape = (event) => { if (event.key === 'Escape') hideMenu(); };
        document.addEventListener('click', closeMenu);
        document.addEventListener('keydown', closeMenuOnEscape);
        onTeardown(() => {
          document.removeEventListener('click', closeMenu);
          document.removeEventListener('keydown', closeMenuOnEscape);
        });
        ctx.q('#dk-cn-random').addEventListener('click', () => {
          const currentPool = filtered();
          const pool = currentPool.length ? currentPool : colors;
          state.search = '';
          state.family = 'all';
          searchInput.value = '';
          writePref('cnSearch', '');
          writePref('cnFamily', 'all');
          for (const button of ctx.qa('#dk-cn-families [data-family]')) button.classList.toggle('active', button.dataset.family === 'all');
          if (!pool.length) return;
          showDetail(pool[Math.floor(Math.random() * pool.length)]);
        });
        detail.addEventListener('click', (event) => {
          const copy = event.target.closest('[data-copy]');
          if (copy) { ctx.copyText(copy.dataset.copy, copy.dataset.copyLabel || '已复制'); return; }
          const openButton = event.target.closest('#dk-cn-open');
          if (openButton && state.selected) {
            const selected = colors.find((item) => item.name === state.selected);
            if (selected) openInColor(selected.hex);
            return;
          }
          const goto = event.target.closest('[data-goto-hex]');
          if (goto) openInColor(goto.dataset.gotoHex);
        });

        renderGrid();
        const restored = colors.find((item) => item.name === state.selected);
        if (restored) showDetail(restored);
      }

      // ==================== 正则 ====================
      async function regexView() {
        let meta = cache.regex;
        if (!meta) {
          try { meta = cache.regex = await ctx.call('dev.regexLibrary'); }
          catch (error) {
            if (mode === 'regex') body.innerHTML = `<div class="tb-card tb-error">${esc(error.message)}</div>`;
            return;
          }
        }
        if (mode !== 'regex') return;

        const defaultPattern = '(?<word>[A-Za-z]+)';
        const defaultText = 'The quick brown fox jumps over the lazy dog.\nSeraphim 工具箱 v2.0';

        body.innerHTML = `
          <div class="tb-split wide-left">
            <div class="tb-stack">
              <div class="tb-card">
                <div class="tb-card-head"><h2>正则测试</h2><span class="tb-muted tb-small" id="dk-re-summary"></span><button type="button" id="dk-re-copy-literal" class="secondary mini">复制字面量</button></div>
                <div class="tb-field">
                  <label for="dk-re-pattern">表达式</label>
                  <input id="dk-re-pattern" class="tb-mono" placeholder="(?&lt;word&gt;[A-Za-z]+)" spellcheck="false" value="${esc(defaultPattern)}">
                </div>
                <div class="tb-field">
                  <label>Flags（g 始终启用）</label>
                  <div class="dk-flags" id="dk-re-flags"></div>
                </div>
                <div class="tb-field-row">
                  <div class="tb-field">
                    <label for="dk-re-mode">模式</label>
                    <select id="dk-re-mode"><option value="match">匹配</option><option value="replace">替换</option><option value="split">分割</option></select>
                  </div>
                  <div class="tb-field">
                    <label for="dk-re-replacement">替换模板</label>
                    <input id="dk-re-replacement" class="tb-mono" placeholder="$1 / $&lt;name&gt; / \\1 / \\n / \\t" spellcheck="false">
                  </div>
                </div>
                <div class="dk-template-row" id="dk-re-template-tokens"></div>
                <div class="tb-field">
                  <label for="dk-re-text">测试文本</label>
                  <textarea id="dk-re-text" class="tb-textarea" spellcheck="false"></textarea>
                </div>
                <div class="tb-actions">
                  <button type="button" id="dk-re-run">执行</button>
                  <button type="button" id="dk-re-clear" class="secondary">清空</button>
                  <button type="button" id="dk-re-paste-pattern" class="secondary">粘贴表达式</button>
                  <button type="button" id="dk-re-paste-text" class="secondary">粘贴文本</button>
                </div>
              </div>
              <div class="tb-card">
                <div class="tb-card-head"><h2>分类库（${meta.library.length} 条）</h2><span class="tb-muted tb-small">${meta.categories.length} 个分类</span></div>
                <div class="tb-field-row">
                  <div class="tb-field"><label for="dk-re-category">分类</label><select id="dk-re-category"></select></div>
                  <div class="tb-field"><label for="dk-re-library">表达式模板</label><select id="dk-re-library"></select></div>
                </div>
                <div id="dk-re-lib-note" class="tb-note dk-gap-top">选择模板会填入表达式与示例文本</div>
              </div>
            </div>
            <div class="tb-stack">
              <div class="tb-card">
                <div class="tb-card-head"><h2>结果</h2><button type="button" id="dk-re-copy-output" class="secondary mini">复制结果</button></div>
                <div id="dk-re-preview" class="tb-output dk-re-preview"><span class="tb-muted">输入表达式后自动执行</span></div>
                <div id="dk-re-matches"></div>
              </div>
              <div class="tb-card">
                <div class="tb-card-head"><h2>语法速查</h2><span class="tb-muted tb-small">${meta.tokens.length} 个符号 · ${meta.templateTokens.length} 个替换模板</span></div>
                <div class="dk-token-grid">${meta.tokens.map((token) => `<div class="dk-token"><code class="dk-code">${esc(token.token)}</code><span>${esc(token.meaning)}</span></div>`).join('')}</div>
                <div class="tb-section-title">替换模板</div>
                <div class="dk-token-grid">${meta.templateTokens.map((token) => `<div class="dk-token"><code class="dk-code">${esc(token.token)}</code><span>${esc(token.meaning)}</span></div>`).join('')}</div>
              </div>
            </div>
          </div>`;

        const patternInput = ctx.q('#dk-re-pattern');
        const textInput = ctx.q('#dk-re-text');
        const replacementInput = ctx.q('#dk-re-replacement');
        const modeSelect = ctx.q('#dk-re-mode');
        const flagsBox = ctx.q('#dk-re-flags');
        const preview = ctx.q('#dk-re-preview');
        const matchesBox = ctx.q('#dk-re-matches');
        const summaryEl = ctx.q('#dk-re-summary');
        const savedFlags = readJsonPref('reFlags', null);
        patternInput.value = readPref('rePattern', defaultPattern);
        textInput.value = readPref('reText', defaultText);
        replacementInput.value = readPref('reReplacement', '');
        modeSelect.value = ['match', 'replace', 'split'].includes(readPref('reMode', 'match')) ? readPref('reMode', 'match') : 'match';

        const initialFlags = Array.isArray(savedFlags) ? savedFlags : ['i'];
        flagsBox.innerHTML = meta.flags.map((flag) => `<label class="tb-check" title="${esc(flag.note)}"><input type="checkbox" data-flag="${esc(flag.flag)}"${initialFlags.includes(flag.flag) ? ' checked' : ''}><span>${esc(flag.title)}（${esc(flag.flag)}）</span></label>`).join('');
        ctx.q('#dk-re-template-tokens').innerHTML = meta.templateTokens.map((token) => `<button type="button" class="dk-chip-btn" data-token="${esc(token.token)}" title="${esc(token.meaning)}">${esc(token.token)}</button>`).join('');

        const categorySelect = ctx.q('#dk-re-category');
        const librarySelect = ctx.q('#dk-re-library');
        const libNote = ctx.q('#dk-re-lib-note');
        categorySelect.innerHTML = `<option value="">全部分类</option>` + meta.categories.map((category) => `<option value="${esc(category)}">${esc(category)}</option>`).join('');
        const savedCategory = readPref('reCategory', '');
        if (meta.categories.includes(savedCategory)) categorySelect.value = savedCategory;

        function showLibNote() {
          const item = meta.library.find((entry) => entry.id === librarySelect.value);
          if (libNote) libNote.textContent = item ? `${item.name}：${item.note || ''}` : '选择模板会填入表达式与示例文本';
        }

        function fillLibrary() {
          const category = categorySelect.value;
          const items = meta.library.filter((item) => !category || item.category === category);
          librarySelect.innerHTML = meta.categories.map((name) => {
            const group = items.filter((item) => item.category === name);
            if (!group.length) return '';
            return `<optgroup label="${esc(name)}">${group.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('')}</optgroup>`;
          }).join('');
          showLibNote();
        }

        let runSeq = 0;
        let runTimer = null;
        let lastResult = null;

        function saveRegexPrefs() {
          writePref('rePattern', patternInput.value);
          writePref('reText', textInput.value);
          writePref('reReplacement', replacementInput.value);
          writePref('reMode', modeSelect.value);
          writeJsonPref('reFlags', Array.from(flagsBox.querySelectorAll('input[data-flag]:checked')).map((input) => input.dataset.flag));
          writePref('reCategory', categorySelect.value);
          writePref('reLibrary', librarySelect.value);
        }

        function clearOutput() {
          if (summaryEl) summaryEl.textContent = '';
          if (preview) preview.textContent = '';
          if (matchesBox) matchesBox.textContent = '';
          lastResult = null;
        }

        function highlightText(text, matches) {
          let html = '';
          let cursor = 0;
          matches.forEach((match, index) => {
            if (match.index < cursor) return;
            html += esc(text.slice(cursor, match.index));
            if (match.value === '') {
              html += `<mark class="dk-re-mark dk-re-empty" title="匹配 ${index + 1}（空）"></mark>`;
              cursor = match.index;
            } else {
              html += `<mark class="dk-re-mark" title="匹配 ${index + 1}">${esc(match.value)}</mark>`;
              cursor = match.end;
            }
          });
          html += esc(text.slice(cursor));
          return html;
        }

        function matchesHtml(matches) {
          if (!matches.length) return '<div class="tb-empty dk-gap-top">没有匹配</div>';
          return `<div class="dk-re-matches">${matches.map((match, index) => {
            const groups = match.groups || [];
            const groupHtml = groups.map((group, groupIndex) => `<span class="dk-re-group">$${groupIndex + 1} = ${group === null ? '(未匹配)' : esc(group)}</span>`).join('');
            const namedHtml = (match.namedEntries || []).map((entry) => `<span class="dk-re-group"><code>${esc(entry.name)}</code> = ${entry.value === null ? '(未匹配)' : esc(entry.value)}</span>`).join('');
            return `<div class="dk-re-match">
              <span class="dk-re-index">#${index + 1}</span>
              <div class="grow">
                <div class="dk-re-value tb-mono">${match.value === '' ? '<span class="tb-muted">（空匹配）</span>' : esc(match.value)}</div>
                <div class="tb-muted tb-small">位置 ${match.index} – ${match.end}${groups.length ? ` · ${groups.length} 个分组` : ''}</div>
                ${groupHtml || namedHtml ? `<div class="dk-re-groups">${groupHtml}${namedHtml}</div>` : ''}
              </div>
            </div>`;
          }).join('')}</div>`;
        }

        function infoText(result) {
          const info = result.patternInfo || {};
          const parts = [`flags: ${result.flags}`];
          if (info.captures) parts.push(`分组 ${info.captures}`);
          if (info.named) parts.push(`命名分组 ${info.named}`);
          if (info.lookaround) parts.push('含环视');
          return parts.join(' · ');
        }

        function renderRegexResult(result, text) {
          if (!preview || !summaryEl || !matchesBox) return;
          if (Array.isArray(result.matches)) {
            summaryEl.textContent = `共 ${result.count} 处匹配 · ${infoText(result)}`;
            preview.innerHTML = highlightText(text, result.matches) || '<span class="tb-muted">（文本为空）</span>';
            matchesBox.innerHTML = matchesHtml(result.matches);
          } else if (Array.isArray(result.parts)) {
            summaryEl.textContent = `分割为 ${result.parts.length} 段 · ${infoText(result)}`;
            preview.textContent = result.parts.map((part, index) => `[${index}] ${part}`).join('\n');
            matchesBox.innerHTML = '';
          } else {
            summaryEl.textContent = `替换完成，共 ${result.count} 处 · ${infoText(result)}`;
            preview.textContent = result.output;
            matchesBox.innerHTML = '';
          }
        }

        function renderRegexError(message) {
          if (!preview || !summaryEl || !matchesBox) return;
          summaryEl.textContent = '解析失败';
          preview.innerHTML = `<span class="tb-error">${esc(message)}</span>`;
          matchesBox.innerHTML = '';
        }

        function appendReplacePreview(result) {
          if (!matchesBox) return;
          const block = document.createElement('div');
          block.className = 'dk-re-replace-preview';
          block.innerHTML = `<div class="tb-section-title">替换预览（共 ${Number(result.count) || 0} 处）</div><pre class="tb-output dk-re-preview">${esc(result.output || '')}</pre>`;
          matchesBox.appendChild(block);
        }

        async function runRegex() {
          if (!patternInput || !textInput || !preview) return;
          const pattern = patternInput.value;
          const text = textInput.value;
          if (!pattern.trim()) { clearOutput(); return; }
          const flags = Array.from(flagsBox.querySelectorAll('input[data-flag]:checked')).map((input) => input.dataset.flag).join('');
          const seq = ++runSeq;
          try {
            const result = await ctx.call('dev.regex', {
              pattern, flags, mode: modeSelect.value, replacement: replacementInput.value, text
            });
            if (mode !== 'regex' || seq !== runSeq) return;
            lastResult = result;
            renderRegexResult(result, text);
            if (modeSelect.value !== 'replace' && replacementInput.value.trim() !== '') {
              try {
                const replaceResult = await ctx.call('dev.regex', { pattern, flags, mode: 'replace', replacement: replacementInput.value, text });
                if (mode !== 'regex' || seq !== runSeq) return;
                appendReplacePreview(replaceResult);
              } catch { /* 替换模板不合法时忽略预览 */ }
            }
          } catch (error) {
            if (mode !== 'regex' || seq !== runSeq) return;
            renderRegexError(error.message);
          }
        }

        function scheduleRun() {
          if (runTimer) clearTimeout(runTimer);
          runTimer = setTimeout(() => {
            runTimer = null;
            if (mode === 'regex') runRegex();
          }, 320);
        }

        onTeardown(() => { if (runTimer) clearTimeout(runTimer); });

        patternInput.addEventListener('input', () => { saveRegexPrefs(); scheduleRun(); });
        textInput.addEventListener('input', () => { saveRegexPrefs(); scheduleRun(); });
        replacementInput.addEventListener('input', () => { saveRegexPrefs(); scheduleRun(); });
        modeSelect.addEventListener('change', () => { saveRegexPrefs(); scheduleRun(); });
        flagsBox.addEventListener('change', () => { saveRegexPrefs(); scheduleRun(); });
        ctx.q('#dk-re-run').addEventListener('click', runRegex);
        ctx.q('#dk-re-copy-literal').addEventListener('click', () => {
          let literal = lastResult && lastResult.literal;
          if (!literal) {
            const flags = Array.from(flagsBox.querySelectorAll('input[data-flag]:checked')).map((input) => input.dataset.flag).join('');
            literal = `/${patternInput.value}/${flags.replace(/g/g, '')}`;
          }
          ctx.copyText(literal, '正则字面量已复制');
        });
        ctx.q('#dk-re-copy-output').addEventListener('click', () => {
          if (!lastResult) { ctx.notify('还没有结果可复制', true); return; }
          let value = '';
          if (Array.isArray(lastResult.matches)) value = lastResult.matches.map((m) => m.value).join('\n');
          else if (Array.isArray(lastResult.parts)) value = lastResult.parts.join('\n');
          else value = lastResult.output || '';
          ctx.copyText(value, '结果已复制');
        });
        ctx.q('#dk-re-clear').addEventListener('click', () => {
          patternInput.value = '';
          textInput.value = '';
          replacementInput.value = '';
          saveRegexPrefs();
          clearOutput();
        });
        ctx.q('#dk-re-paste-pattern').addEventListener('click', async () => {
          try {
            const { text } = await ctx.call('dev.readClipboard');
            if (mode !== 'regex') return;
            const value = String(text || '').trim();
            if (!value) { ctx.notify('剪贴板里没有文本', true); return; }
            patternInput.value = value;
            saveRegexPrefs();
            runRegex();
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#dk-re-paste-text').addEventListener('click', async () => {
          try {
            const { text } = await ctx.call('dev.readClipboard');
            if (mode !== 'regex') return;
            const value = String(text || '');
            if (!value) { ctx.notify('剪贴板里没有文本', true); return; }
            textInput.value = value;
            saveRegexPrefs();
            runRegex();
          } catch (error) { ctx.notify(error.message, true); }
        });
        categorySelect.addEventListener('change', () => { fillLibrary(); saveRegexPrefs(); });
        librarySelect.addEventListener('change', () => {
          const item = meta.library.find((entry) => entry.id === librarySelect.value);
          if (!item) return;
          patternInput.value = item.pattern;
          textInput.value = item.sample;
          for (const checkbox of flagsBox.querySelectorAll('input[data-flag]')) checkbox.checked = false;
          if (/多行/.test(item.note || '')) {
            const multiline = flagsBox.querySelector('input[data-flag="m"]');
            if (multiline) multiline.checked = true;
          }
          showLibNote();
          saveRegexPrefs();
          runRegex();
        });
        ctx.q('#dk-re-template-tokens').addEventListener('click', (event) => {
          const button = event.target.closest('[data-token]');
          if (!button) return;
          const start = replacementInput.selectionStart ?? replacementInput.value.length;
          const end = replacementInput.selectionEnd ?? replacementInput.value.length;
          const token = button.dataset.token;
          replacementInput.value = replacementInput.value.slice(0, start) + token + replacementInput.value.slice(end);
          const cursor = start + token.length;
          replacementInput.focus();
          replacementInput.selectionStart = cursor;
          replacementInput.selectionEnd = cursor;
          saveRegexPrefs();
          scheduleRun();
        });

        fillLibrary();
        const savedLibrary = meta.library.find((entry) => entry.id === readPref('reLibrary', ''));
        if (savedLibrary) {
          if (!librarySelect.querySelector(`option[value="${savedLibrary.id}"]`)) {
            categorySelect.value = '';
            fillLibrary();
          }
          librarySelect.value = savedLibrary.id;
          showLibNote();
        }
        if (patternInput.value.trim() || textInput.value.trim()) runRegex();
      }

      // ==================== 端口 ====================
      async function portView() {
        let info = cache.portInfo;
        if (!info) {
          try {
            const [groupsResult, interfacesResult] = await Promise.all([
              ctx.call('dev.port.groups'), ctx.call('dev.port.interfaces')
            ]);
            info = cache.portInfo = {
              groups: groupsResult.groups || [],
              services: groupsResult.services || {},
              interfaces: interfacesResult.interfaces || []
            };
          } catch (error) {
            if (mode === 'port') body.innerHTML = `<div class="tb-card tb-error">${esc(error.message)}</div>`;
            return;
          }
        }
        if (mode !== 'port') return;

        body.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <div class="tb-card-head"><h2>端口扫描</h2><span class="tb-muted tb-small">TCP 连接探测 · 并发扫描 · 状态诊断</span></div>
              <div class="dk-port-top">
                <div class="tb-field">
                  <label for="dk-port-host">目标主机</label>
                  <div class="tb-inline">
                    <input id="dk-port-host" class="tb-mono" value="127.0.0.1" spellcheck="false">
                    <select id="dk-port-iface" title="选择本机地址"></select>
                  </div>
                </div>
                <div class="tb-field"><label for="dk-port-timeout">超时（毫秒）</label><input type="number" id="dk-port-timeout" min="100" max="10000" step="100" value="1500"></div>
                <div class="tb-field"><label for="dk-port-concurrency">并发数</label><input type="number" id="dk-port-concurrency" min="1" max="256" value="128"></div>
              </div>
              <div class="tb-field dk-gap-top">
                <label for="dk-port-ports">端口（逗号或范围）</label>
                <input id="dk-port-ports" class="tb-mono" value="80,443,3000,5173,8080,8081" placeholder="80,443,8000-8100" spellcheck="false">
              </div>
              <div class="tb-field">
                <label>预设端口组</label>
                <div class="dk-port-groups" id="dk-port-groups"></div>
              </div>
              <div class="tb-actions dk-gap-top">
                <button type="button" id="dk-port-scan">开始扫描</button>
                <button type="button" id="dk-port-stop" class="secondary" disabled>停止</button>
                <label class="tb-check"><input type="checkbox" id="dk-port-open-only">仅看开放</label>
                <select id="dk-port-sort" title="结果排序">
                  <option value="state">状态优先</option>
                  <option value="port">端口优先</option>
                </select>
                <button type="button" id="dk-port-copy-open" class="secondary">复制开放端口</button>
              </div>
              <div class="dk-progress-row">
                <div class="tb-progress"><span id="dk-port-bar"></span></div>
                <span id="dk-port-progress-text" class="tb-muted tb-small">尚未开始</span>
              </div>
              <div id="dk-port-summary" class="tb-note dk-gap-top"></div>
            </div>

            <div class="tb-card">
              <div class="tb-card-head"><h2>扫描结果</h2><span id="dk-port-count" class="tb-muted tb-small"></span></div>
              <div class="tb-scroll" id="dk-port-results"><div class="tb-empty">还没有结果</div></div>
            </div>

            <div class="tb-card">
              <div class="tb-card-head"><h2>本机监听端口</h2><div class="tb-inline"><button type="button" id="dk-port-listeners-fill" class="secondary mini">全部填入</button><button type="button" id="dk-port-listeners-refresh" class="secondary mini">刷新</button></div></div>
              <div id="dk-port-listeners"><div class="tb-empty">正在读取本机监听…</div></div>
            </div>
            <div id="dk-port-menu" class="dk-context-menu tb-hidden" role="menu"></div>
          </div>`;

        const prefs = readJsonPref('portPrefs', {});
        const prefsObject = prefs && typeof prefs === 'object' ? prefs : {};
        const state = portState = {
          scanId: null, scanning: false, results: [], groups: info.groups, host: '', portsText: '',
          localListeners: new Map(), listeners: [], sort: prefsObject.sort === 'port' ? 'port' : 'state'
        };

        const ifaceSelect = ctx.q('#dk-port-iface');
        const hostInput = ctx.q('#dk-port-host');
        const portsInput = ctx.q('#dk-port-ports');
        const timeoutInput = ctx.q('#dk-port-timeout');
        const concurrencyInput = ctx.q('#dk-port-concurrency');
        const openOnlyInput = ctx.q('#dk-port-open-only');
        const sortSelect = ctx.q('#dk-port-sort');
        if (typeof prefsObject.host === 'string' && prefsObject.host) hostInput.value = prefsObject.host;
        if (typeof prefsObject.ports === 'string' && prefsObject.ports) portsInput.value = prefsObject.ports;
        if (Number.isFinite(Number(prefsObject.timeout))) timeoutInput.value = Math.max(100, Math.min(10000, Number(prefsObject.timeout)));
        if (Number.isFinite(Number(prefsObject.concurrency))) concurrencyInput.value = Math.max(1, Math.min(256, Number(prefsObject.concurrency)));
        openOnlyInput.checked = Boolean(prefsObject.openOnly);
        sortSelect.value = state.sort;
        const menu = ctx.q('#dk-port-menu');

        function savePortPrefs() {
          writeJsonPref('portPrefs', {
            host: hostInput.value.trim(),
            ports: portsInput.value.trim(),
            timeout: Number(timeoutInput.value) || 1500,
            concurrency: Number(concurrencyInput.value) || 128,
            openOnly: openOnlyInput.checked,
            sort: sortSelect.value
          });
        }
        function isLocalHost(host) {
          const value = String(host || '').trim().toLowerCase();
          return value === 'localhost' || value === '127.0.0.1' || value === '::1' || value === '0.0.0.0' || value === 'localhost.localdomain';
        }

        ifaceSelect.innerHTML = `<option value="">本机地址…</option>` + info.interfaces.map((item) => `<option value="${esc(item.address)}">${esc(item.address)} · ${esc(item.name)}${item.internal ? '（内部）' : ''}</option>`).join('');
        ifaceSelect.addEventListener('change', () => {
          if (ifaceSelect.value) ctx.q('#dk-port-host').value = ifaceSelect.value;
        });

        const groupsBox = ctx.q('#dk-port-groups');
        groupsBox.innerHTML = info.groups.map((group) => `<button type="button" class="dk-port-group" data-group="${esc(group.id)}" title="${esc(group.ports.join(', '))}">${esc(group.title)} <small>${group.ports.length}</small></button>`).join('');
        groupsBox.addEventListener('click', (event) => {
          const button = event.target.closest('[data-group]');
          if (!button) return;
          const group = state.groups.find((item) => item.id === button.dataset.group);
          if (!group) return;
          for (const item of groupsBox.querySelectorAll('button')) item.classList.remove('active');
          button.classList.add('active');
          ctx.q('#dk-port-ports').value = group.ports.join(',');
          savePortPrefs();
        });

        function setScanning(scanning) {
          state.scanning = scanning;
          const scanButton = ctx.q('#dk-port-scan');
          const stopButton = ctx.q('#dk-port-stop');
          if (scanButton) scanButton.disabled = scanning;
          if (stopButton) stopButton.disabled = !scanning;
        }

        function renderPortResults() {
          const resultsEl = ctx.q('#dk-port-results');
          const countEl = ctx.q('#dk-port-count');
          if (!resultsEl || portState !== state) return;
          const all = state.results || [];
          const openOnly = ctx.q('#dk-port-open-only') && ctx.q('#dk-port-open-only').checked;
          const rank = { open: 0, closed: 1, filtered: 2, failed: 3 };
          const list = (openOnly ? all.filter((item) => item.open) : all.slice()).sort((a, b) => {
            if (state.sort === 'port') return a.port - b.port;
            const delta = (rank[a.state] ?? 9) - (rank[b.state] ?? 9);
            return delta || a.port - b.port;
          });
          const openCount = all.filter((item) => item.open).length;
          if (countEl) countEl.textContent = `开放 ${openCount} / 已扫描 ${all.length}`;
          if (!list.length) {
            resultsEl.innerHTML = `<div class="tb-empty">${all.length ? '没有开放端口' : '还没有结果'}</div>`;
            return;
          }
          resultsEl.innerHTML = `<table class="tb-table"><thead><tr><th>端口</th><th>服务</th><th>状态</th><th>延迟</th><th>说明</th><th></th></tr></thead><tbody>${list.map((item) => {
            const badge = PORT_STATE[item.state] || ['', '未知'];
            const listener = item.open ? state.localListeners.get(Number(item.port)) : null;
            const note = `${item.note || ''}${listener ? `${item.note ? ' · ' : ''}本机 ${listener.name}（PID ${listener.pid}）` : ''}`;
            return `<tr data-port="${item.port}"><td class="tb-mono">${item.port}</td><td>${esc(item.service || '—')}</td><td><span class="tb-tag ${badge[0]}">${badge[1]}</span></td><td class="tb-mono">${item.open ? `${item.ms} ms` : '—'}</td><td class="tb-muted tb-small">${esc(note)}</td><td class="dk-inline-actions"><button type="button" class="mini secondary" data-copy="${item.port}" data-copy-label="端口号已复制">复制</button>${listener ? `<button type="button" class="mini danger" data-kill="${listener.pid}" data-name="${esc(listener.name)}">结束</button>` : ''}</td></tr>`;
          }).join('')}</tbody></table>`;
        }

        async function startScan() {
          if (state.scanning) return;
          const hostEl = ctx.q('#dk-port-host');
          const portsEl = ctx.q('#dk-port-ports');
          const host = hostEl.value.trim();
          const portsText = portsEl.value.trim();
          if (!host) { ctx.notify('先填写主机地址', true); return; }
          if (!portsText) { ctx.notify('先填写要扫描的端口', true); return; }
          const scanId = `dk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          state.scanId = scanId;
          state.results = [];
          state.host = host;
          state.portsText = portsText;
          state.localListeners = new Map();
          savePortPrefs();
          setScanning(true);
          const bar = ctx.q('#dk-port-bar');
          if (bar) bar.style.width = '0%';
          const progressText = ctx.q('#dk-port-progress-text');
          if (progressText) progressText.textContent = `准备扫描 ${host}…`;
          const summary = ctx.q('#dk-port-summary');
          if (summary) summary.textContent = '';
          const countEl = ctx.q('#dk-port-count');
          if (countEl) countEl.textContent = '';
          const resultsEl = ctx.q('#dk-port-results');
          if (resultsEl) resultsEl.innerHTML = '<div class="tb-empty">扫描中…</div>';
          try {
            const result = await ctx.call('dev.port.scan', {
              host, ports: portsText,
              timeout: Number(ctx.q('#dk-port-timeout').value) || 1500,
              concurrency: Number(ctx.q('#dk-port-concurrency').value) || 128,
              scanId
            });
            if (portState !== state) return;
            state.results = result.results || [];
            const barEl = ctx.q('#dk-port-bar');
            if (barEl) barEl.style.width = `${result.total ? Math.round((result.scanned / result.total) * 100) : 0}%`;
            const textEl = ctx.q('#dk-port-progress-text');
            if (textEl) textEl.textContent = `${result.cancelled ? '已停止' : '已完成'}：已扫描 ${result.scanned} / ${result.total} · 开放 ${result.openCount} · 用时 ${result.elapsed} ms`;
            const summaryEl = ctx.q('#dk-port-summary');
            if (summaryEl) summaryEl.textContent = `目标 ${host} · 请求 ${result.requested || 0} 个端口 · 并发 ${result.concurrency || 0}${result.cancelled ? ' · 已取消剩余探测' : ''}`;
            renderPortResults();
            if (isLocalHost(host)) loadListeners();
          } catch (error) {
            if (portState !== state) return;
            const resultsEl2 = ctx.q('#dk-port-results');
            if (resultsEl2) resultsEl2.innerHTML = `<div class="tb-empty tb-error">${esc(error.message)}</div>`;
            ctx.notify(error.message, true);
          } finally {
            if (portState === state) setScanning(false);
          }
        }

        async function stopScan() {
          if (!state.scanning || !state.scanId) return;
          try {
            const result = await ctx.call('dev.port.cancel', { scanId: state.scanId });
            if (result && result.ok) ctx.notify('正在停止，等待进行中的探测返回…');
            else ctx.notify((result && result.message) || '没有正在进行的扫描', true);
          } catch (error) { ctx.notify(error.message, true); }
        }

        async function loadListeners() {
          const box = ctx.q('#dk-port-listeners');
          if (!box || portState !== state) return;
          box.innerHTML = '<div class="tb-empty">读取中…</div>';
          try {
            const { listeners } = await ctx.call('dev.port.listeners');
            if (mode !== 'port' || portState !== state) return;
            state.listeners = listeners;
            state.localListeners = new Map(listeners.map((item) => [Number(item.port), item]));
            if (state.results.length) renderPortResults();
            if (!listeners.length) { box.innerHTML = '<div class="tb-empty">没有发现监听端口</div>'; return; }
            box.innerHTML = `<div class="tb-scroll"><table class="tb-table"><thead><tr><th>进程</th><th>地址</th><th>端口</th><th>PID</th><th></th></tr></thead><tbody>${listeners.map((item) => `<tr data-listener-pid="${item.pid}" data-listener-port="${item.port}"><td>${esc(item.name)}</td><td class="tb-mono">${esc(item.address)}</td><td class="tb-mono">${item.port}</td><td class="tb-mono">${item.pid}</td><td class="dk-inline-actions"><button type="button" class="mini secondary" data-fill-port="${item.port}">填入</button><button type="button" class="mini danger" data-kill="${item.pid}" data-name="${esc(item.name)}">结束</button></td></tr>`).join('')}</tbody></table></div>`;
          } catch (error) {
            if (mode !== 'port' || portState !== state) return;
            state.listeners = [];
            state.localListeners = new Map();
            if (state.results.length) renderPortResults();
            box.innerHTML = `<div class="tb-empty">${esc(error.message)}</div>`;
          }
        }

        function fillPortInput(ports) {
          const list = [...new Set((Array.isArray(ports) ? ports : [ports]).map(Number).filter((port) => Number.isInteger(port) && port > 0 && port < 65536))].sort((a, b) => a - b);
          if (!list.length) return;
          portsInput.value = list.join(',');
          savePortPrefs();
          ctx.notify(`已填入 ${list.length} 个端口`);
        }

        function hidePortMenu() {
          if (menu) menu.classList.add('tb-hidden');
        }

        function showPortMenu(event, item) {
          if (!menu) return;
          event.preventDefault();
          const entries = [
            [`复制端口号 ${item.port}`, String(item.port), '端口号已复制'],
            ...(item.service && item.service !== '—' ? [[`复制服务名 ${item.service}`, item.service, '服务名已复制']] : []),
            ...(item.pid ? [[`复制 PID ${item.pid}`, String(item.pid), 'PID 已复制']] : []),
            ...(item.name ? [[`复制进程 ${item.name}`, String(item.name), '进程名已复制']] : []),
            ...(item.command ? [[`复制命令 ${item.command}`, String(item.command), '命令已复制']] : []),
            ...(item.address ? [[`复制地址 ${item.address}`, String(item.address), '地址已复制']] : [])
          ];
          menu.innerHTML = entries.map(([label, value, notice]) => `<button type="button" class="dk-context-item" data-port-copy="${esc(value)}" data-port-label="${esc(notice)}">${esc(label)}</button>`).join('')
            + `<button type="button" class="dk-context-item" data-fill-port="${item.port}">把 ${item.port} 填入端口输入框</button>`;
          menu.style.left = `${Math.min(event.clientX, window.innerWidth - 220)}px`;
          menu.style.top = `${Math.min(event.clientY, window.innerHeight - 260)}px`;
          menu.classList.remove('tb-hidden');
        }

        async function killPortProcess(pid, name, button) {
          if (!Number.isFinite(pid)) return;
          if (!window.confirm(`结束进程 ${name || ''}（PID ${pid}）？`)) return;
          if (button) button.disabled = true;
          try {
            await ctx.call('dev.port.kill', { pid });
            ctx.notify(`已结束 PID ${pid}`);
            if (mode === 'port' && portState === state) await loadListeners();
          } catch (error) {
            if (button) button.disabled = false;
            ctx.notify(error.message, true);
          }
        }

        ctx.q('#dk-port-scan').addEventListener('click', startScan);
        ctx.q('#dk-port-stop').addEventListener('click', stopScan);
        openOnlyInput.addEventListener('change', () => { savePortPrefs(); renderPortResults(); });
        sortSelect.addEventListener('change', () => { state.sort = sortSelect.value === 'port' ? 'port' : 'state'; savePortPrefs(); renderPortResults(); });
        ctx.q('#dk-port-copy-open').addEventListener('click', () => {
          const openPorts = (state.results || []).filter((item) => item.open).map((item) => `${item.port}\t${item.service || '未知'}`);
          if (!openPorts.length) { ctx.notify('没有开放端口可复制', true); return; }
          ctx.copyText(openPorts.join('\n'), `已复制 ${openPorts.length} 个开放端口（含服务名）`);
        });
        ctx.q('#dk-port-listeners-fill').addEventListener('click', () => {
          fillPortInput(state.listeners.map((item) => item.port));
        });
        ctx.q('#dk-port-listeners-refresh').addEventListener('click', loadListeners);
        for (const input of [hostInput, portsInput, timeoutInput, concurrencyInput]) {
          input.addEventListener('input', savePortPrefs);
          input.addEventListener('change', savePortPrefs);
          input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              startScan();
            }
          });
        }
        ctx.q('#dk-port-listeners').addEventListener('click', async (event) => {
          const fill = event.target.closest('[data-fill-port]');
          if (fill) { fillPortInput([fill.dataset.fillPort]); return; }
          const button = event.target.closest('[data-kill]');
          if (!button) return;
          await killPortProcess(Number(button.dataset.kill), button.dataset.name, button);
        });
        const resultsEl = ctx.q('#dk-port-results');
        if (resultsEl) wireCopy(resultsEl, ctx);
        if (resultsEl) {
          resultsEl.addEventListener('click', async (event) => {
            const button = event.target.closest('[data-kill]');
            if (button) await killPortProcess(Number(button.dataset.kill), button.dataset.name, button);
          });
          resultsEl.addEventListener('contextmenu', (event) => {
            const row = event.target.closest('tr[data-port]');
            if (!row) return;
            const item = state.results.find((result) => result.port === Number(row.dataset.port));
            if (item) showPortMenu(event, item);
          });
        }
        ctx.q('#dk-port-listeners').addEventListener('contextmenu', (event) => {
          const row = event.target.closest('tr[data-listener-port]');
          if (!row) return;
          const item = state.listeners.find((listener) => listener.port === Number(row.dataset.listenerPort) && listener.pid === Number(row.dataset.listenerPid));
          if (item) showPortMenu(event, item);
        });
        if (menu) {
          menu.addEventListener('click', (event) => {
            const copy = event.target.closest('[data-port-copy]');
            if (copy) { ctx.copyText(copy.dataset.portCopy, copy.dataset.portLabel || '已复制'); hidePortMenu(); return; }
            const fill = event.target.closest('[data-fill-port]');
            if (fill) { fillPortInput([fill.dataset.fillPort]); hidePortMenu(); }
          });
        }
        const closePortMenu = () => hidePortMenu();
        const closePortMenuOnEscape = (event) => { if (event.key === 'Escape') hidePortMenu(); };
        document.addEventListener('click', closePortMenu);
        document.addEventListener('keydown', closePortMenuOnEscape);
        onTeardown(() => {
          document.removeEventListener('click', closePortMenu);
          document.removeEventListener('keydown', closePortMenuOnEscape);
        });

        loadListeners();
      }

      // ==================== Cron ====================
      async function cronView() {
        let meta = cache.cronMeta;
        if (!meta) {
          try { meta = cache.cronMeta = await ctx.call('dev.cron.meta'); }
          catch (error) {
            if (mode === 'cron') body.innerHTML = `<div class="tb-card tb-error">${esc(error.message)}</div>`;
            return;
          }
        }
        if (mode !== 'cron') return;

        body.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <div class="tb-card-head"><h2>Cron 表达式</h2><span class="tb-muted tb-small" id="dk-cron-zone-label"></span></div>
              <div class="dk-cron-top">
                <div class="tb-field">
                  <label for="dk-cron-expr">表达式（5 段或 6 段含秒，支持 @宏 与 Quartz 扩展）</label>
                  <input id="dk-cron-expr" class="tb-mono" value="*/5 * * * *" spellcheck="false">
                </div>
                <div class="tb-field"><label for="dk-cron-zone">时区</label><select id="dk-cron-zone"></select></div>
                <div class="tb-actions">
                  <button type="button" id="dk-cron-run">解析</button>
                  <button type="button" id="dk-cron-copy" class="secondary">复制</button>
                </div>
              </div>
              <div class="tb-seg dk-cron-seg" id="dk-cron-seg">
                <button type="button" data-value="5" class="active">5 段（分 时 日 月 周）</button>
                <button type="button" data-value="6">6 段（秒 分 时 日 月 周）</button>
              </div>
              <div class="tb-field">
                <label>逐字段编辑（修改后点“应用字段”，或在输入框回车）</label>
                <div class="dk-cron-fields" id="dk-cron-fields"></div>
              </div>
              <div class="tb-actions dk-gap-top">
                <button type="button" id="dk-cron-apply" class="secondary">应用字段</button>
              </div>
              <div class="tb-note dk-gap-top">支持 <code>/</code> 步长、<code>,</code> 列表、<code>-</code> 范围、<code>*</code> 任意；<code>@yearly</code> 等宏；Quartz 的 L、L-3、LW、15W、5L、3#2、? 也可解析。</div>
            </div>

            <div class="tb-split">
              <div class="tb-stack">
                <div class="tb-card">
                  <div class="tb-card-head"><h2>常用模板（${meta.presets.length} 个）</h2></div>
                  <div class="dk-cron-presets" id="dk-cron-presets"></div>
                </div>
                <div class="tb-card">
                  <div class="tb-card-head"><h2>按周期生成</h2></div>
                  <div class="tb-field"><label for="dk-cron-period">周期</label><select id="dk-cron-period"></select></div>
                  <div class="dk-cron-gen-grid" id="dk-cron-gen-grid">
                    <div class="tb-field" id="dk-gen-interval-wrap"><label for="dk-cron-gen-interval">每 N 分钟</label><input type="number" id="dk-cron-gen-interval" min="1" max="59" value="5"></div>
                    <div class="tb-field" id="dk-gen-minute-wrap"><label for="dk-cron-gen-minute">分钟</label><input type="number" id="dk-cron-gen-minute" min="0" max="59" value="0"></div>
                    <div class="tb-field" id="dk-gen-hour-wrap"><label for="dk-cron-gen-hour">小时</label><input type="number" id="dk-cron-gen-hour" min="0" max="23" value="9"></div>
                    <div class="tb-field" id="dk-gen-weekday-wrap"><label for="dk-cron-gen-weekday">星期</label><select id="dk-cron-gen-weekday"></select></div>
                    <div class="tb-field" id="dk-gen-dom-wrap"><label for="dk-cron-gen-dom">每月第几天</label><input type="number" id="dk-cron-gen-dom" min="1" max="31" value="1"></div>
                  </div>
                  <div class="tb-actions dk-gap-top"><button type="button" id="dk-cron-generate">生成并填入</button></div>
                </div>
              </div>
              <div class="tb-stack">
                <div class="tb-card">
                  <div class="tb-card-head"><h2>诊断与未来 6 次</h2><span id="dk-cron-badge"></span></div>
                  <div id="dk-cron-result"><div class="tb-empty">输入表达式后显示结果</div></div>
                </div>
                <div class="tb-card">
                  <div class="tb-card-head"><h2>本机 Crontab（只读）</h2><button type="button" id="dk-cron-crontab-load" class="secondary mini">读取</button></div>
                  <div id="dk-cron-crontab"><div class="tb-empty">点击读取本机 crontab</div></div>
                </div>
              </div>
            </div>
          </div>`;

        const exprInput = ctx.q('#dk-cron-expr');
        const zoneSelect = ctx.q('#dk-cron-zone');
        const fieldsBox = ctx.q('#dk-cron-fields');
        const resultBox = ctx.q('#dk-cron-result');
        const badge = ctx.q('#dk-cron-badge');
        const presetBox = ctx.q('#dk-cron-presets');
        const periodSelect = ctx.q('#dk-cron-period');
        const zoneLabel = ctx.q('#dk-cron-zone-label');

        zoneSelect.innerHTML = meta.zones.map((zone) => `<option value="${esc(zone.id)}">${esc(zone.label)}</option>`).join('');
        zoneSelect.value = meta.zones.some((zone) => zone.id === 'local') ? 'local' : (meta.zones[0] ? meta.zones[0].id : 'local');
        if (zoneLabel) zoneLabel.textContent = `本机时区：${meta.localZone}`;

        periodSelect.innerHTML = meta.periods.map((period) => `<option value="${esc(period.id)}">${esc(period.title)}</option>`).join('');
        ctx.q('#dk-cron-gen-weekday').innerHTML = WEEKDAY_OPTIONS.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');

        const savedCron = readJsonPref('cronPrefs', {});
        const cronPrefs = savedCron && typeof savedCron === 'object' ? savedCron : {};
        let six = cronPrefs.six === true;
        let fieldValues = Array.isArray(cronPrefs.fields) ? cronPrefs.fields.map(String) : ['*/5', '*', '*', '*', '*'];
        if (fieldValues.length !== (six ? 6 : 5)) { six = false; fieldValues = ['*/5', '*', '*', '*', '*']; }
        if (typeof cronPrefs.expression === 'string' && cronPrefs.expression.trim()) exprInput.value = cronPrefs.expression;
        if (typeof cronPrefs.zone === 'string' && meta.zones.some((zone) => zone.id === cronPrefs.zone)) zoneSelect.value = cronPrefs.zone;
        if (typeof cronPrefs.period === 'string' && meta.periods.some((period) => period.id === cronPrefs.period)) periodSelect.value = cronPrefs.period;
        const savedGen = cronPrefs.gen && typeof cronPrefs.gen === 'object' ? cronPrefs.gen : {};
        const genFields = [['minute', 'dk-cron-gen-minute', 0, 59], ['hour', 'dk-cron-gen-hour', 0, 23], ['interval', 'dk-cron-gen-interval', 1, 59], ['dayOfMonth', 'dk-cron-gen-dom', 1, 31], ['weekday', 'dk-cron-gen-weekday', 0, 6]];
        for (const [key, id, low, high] of genFields) {
          const control = ctx.q(`#${id}`);
          if (!control || savedGen[key] === undefined || savedGen[key] === '') continue;
          const value = Number(savedGen[key]);
          if (Number.isFinite(value) && value >= low && value <= high) control.value = String(Math.round(value));
        }
        let runSeq = 0;
        let cronTimer = null;

        function saveCronPrefs() {
          writeJsonPref('cronPrefs', {
            expression: exprInput.value.trim(),
            zone: zoneSelect.value,
            six,
            fields: fieldValues.slice(),
            period: periodSelect.value,
            gen: {
              minute: Number(ctx.q('#dk-cron-gen-minute').value),
              hour: Number(ctx.q('#dk-cron-gen-hour').value),
              interval: Number(ctx.q('#dk-cron-gen-interval').value),
              weekday: Number(ctx.q('#dk-cron-gen-weekday').value),
              dayOfMonth: Number(ctx.q('#dk-cron-gen-dom').value)
            }
          });
        }

        function updateSeg() {
          for (const button of ctx.qa('#dk-cron-seg button[data-value]')) button.classList.toggle('active', (button.dataset.value === '6') === six);
        }

        function renderFields() {
          const box = ctx.q('#dk-cron-fields');
          if (!box) return;
          const labels = six ? ['秒', '分', '时', '日', '月', '周'] : ['分', '时', '日', '月', '周'];
          const hints = six
            ? ['0-59', '0-59', '0-23', '1-31', '1-12', '0-7（0/7=周日）']
            : ['0-59', '0-23', '1-31', '1-12', '0-7（0/7=周日）'];
          box.innerHTML = labels.map((label, index) => `<div class="dk-cron-field-wrap">
            <label class="dk-cron-field"><span>${esc(label)}</span><input type="text" class="tb-mono" data-field="${index}" value="${esc(fieldValues[index] ?? '*')}" placeholder="${esc(hints[index])}" spellcheck="false"></label>
            <div class="dk-cron-chips">${(CRON_FIELD_CHIPS[label] || []).map((value) => `<button type="button" class="dk-chip" data-field-chip="${index}" data-value="${esc(value)}">${esc(value)}</button>`).join('')}</div>
            <small class="dk-field-error" data-field-error="${index}"></small>
          </div>`).join('');
        }

        function syncFieldsFromExpression(expression) {
          const text = String(expression || '').trim();
          if (!text || text.startsWith('@')) return false;
          const parts = text.split(/\s+/).filter(Boolean);
          if (parts.length !== 5 && parts.length !== 6) return false;
          six = parts.length === 6;
          fieldValues = parts.slice();
          renderFields();
          updateSeg();
          return true;
        }

        function updatePresetActive() {
          const current = exprInput.value.trim();
          for (const button of presetBox.querySelectorAll('[data-expression]')) button.classList.toggle('active', button.dataset.expression === current);
        }

        function applyFieldErrors(errors) {
          const labels = six ? ['秒', '分', '时', '日', '月', '周'] : ['分', '时', '日', '月', '周'];
          for (const input of fieldsBox.querySelectorAll('input[data-field]')) {
            const index = Number(input.dataset.field);
            const label = labels[index] || '';
            const message = (errors || []).find((item) => typeof item === 'string' && item.includes(`${label}字段`)) || '';
            const errorEl = fieldsBox.querySelector(`[data-field-error="${index}"]`);
            if (errorEl) errorEl.textContent = message;
            input.classList.toggle('dk-invalid', Boolean(message));
          }
        }

        function renderCronResult(result) {
          if (!resultBox || !badge) return;
          if (!result.valid) {
            badge.innerHTML = '<span class="tb-tag bad">表达式无效</span>';
            const extras = (result.fieldErrors || []).filter((item) => item && item !== result.error);
            applyFieldErrors(result.fieldErrors || []);
            resultBox.innerHTML = `<div class="dk-cron-error">
              <div class="tb-error dk-cron-error-title">${esc(result.error || '表达式不合法')}</div>
              ${extras.length ? `<ul class="dk-error-list">${extras.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>` : ''}
            </div>`;
            return;
          }
          applyFieldErrors([]);
          badge.innerHTML = `<span class="tb-tag good">${result.hasSeconds ? '6 段含秒' : '5 段'}</span>${result.macro ? ` <span class="tb-tag warn">${esc(result.macro)}</span>` : ''}`;
          const zoneText = result.zone && result.zone.label ? result.zone.label : '';
          const runs = result.runs || [];
          const fields = result.fields || [];
          resultBox.innerHTML = `
            <div class="dk-cron-ok">
              <div class="dk-cron-desc">${esc(result.description || '')}</div>
              <div class="tb-muted tb-small">时区：${esc(zoneText)}${result.generatedAt ? ` · 生成于 ${esc(new Date(result.generatedAt).toLocaleString('zh-CN'))}` : ''}</div>
            </div>
            <div class="dk-section-label">接下来 ${runs.length} 次</div>
            <div class="dk-run-list">${runs.length ? runs.map((run, index) => `<div class="dk-run"><span class="dk-run-index">${index + 1}</span><div class="dk-run-body"><div class="dk-run-time tb-mono">${esc(run.local)}</div><div class="tb-muted tb-small">${esc(run.relativeText)} · ISO ${esc(run.iso)}</div></div></div>`).join('') : '<div class="tb-empty">未来没有匹配时间</div>'}</div>
            <details class="dk-details">
              <summary>逐字段解析</summary>
              <div class="tb-scroll"><table class="tb-table"><thead><tr><th>字段</th><th>原值</th><th>展开</th><th>范围</th></tr></thead><tbody>${fields.map((field) => `<tr><td>${esc(field.field)}</td><td class="tb-mono">${esc(field.raw)}</td><td class="tb-mono">${esc(field.expanded)}</td><td class="tb-muted tb-small">${esc(field.range)}</td></tr>`).join('')}</tbody></table></div>
            </details>`;
        }

        async function runCron() {
          const expression = exprInput.value.trim();
          if (!expression) { renderCronResult({ valid: false, error: '先输入 Cron 表达式', fieldErrors: [] }); return; }
          if (!expression.startsWith('@')) syncFieldsFromExpression(expression);
          const seq = ++runSeq;
          try {
            const result = await ctx.call('dev.cron', { expression, count: 6, timeZone: zoneSelect.value });
            if (mode !== 'cron' || seq !== runSeq) return;
            renderCronResult(result);
          } catch (error) {
            if (mode !== 'cron' || seq !== runSeq) return;
            renderCronResult({ valid: false, error: error.message, fieldErrors: [] });
          }
        }

        async function loadCrontab() {
          const box = ctx.q('#dk-cron-crontab');
          if (!box) return;
          box.innerHTML = '<div class="tb-empty">读取中…</div>';
          try {
          const result = await ctx.call('dev.cron.crontab');
          if (mode !== 'cron') return;
          const note = result.error ? `<div class="dk-cron-error"><div class="tb-error">${esc(result.error)}</div></div>` : '';
          if (!result.entries || !result.entries.length) {
            box.innerHTML = `${note}<div class="tb-empty">没有可显示的 crontab 条目</div>`;
            return;
          }
          const described = await Promise.all(result.entries.map(async (entry) => {
            let description = '';
            let valid = true;
            try {
              const parsed = await ctx.call('dev.cron', { expression: entry.expression, count: 1, timeZone: 'local' });
              valid = Boolean(parsed.valid);
              description = parsed.valid ? (parsed.description || '') : (parsed.error || '表达式无法解析');
            } catch (error) {
              valid = false;
              description = error.message;
            }
            const expression = String(entry.expression || '').trim();
            const parts = expression.split(/\s+/).filter(Boolean);
            const label = expression.startsWith('@') ? '宏' : (parts.length === 6 ? '6 段含秒' : '5 段');
            return { ...entry, description, valid, label };
          }));
          if (mode !== 'cron') return;
          box.innerHTML = `${note}
              <div class="tb-scroll"><table class="tb-table"><thead><tr><th>标签</th><th>表达式</th><th>语义</th><th>命令</th><th></th></tr></thead><tbody>${described.map((entry) => `<tr><td><span class="tb-tag ${entry.valid ? '' : 'bad'}">${esc(entry.label)}</span></td><td class="tb-mono">${esc(entry.expression)}</td><td class="tb-small${entry.valid ? '' : ' tb-error'}">${esc(entry.description)}</td><td class="tb-mono tb-break">${esc(entry.command)}</td><td><button type="button" class="mini secondary" data-copy="${esc(entry.raw || `${entry.expression} ${entry.command}`)}" data-copy-label="原始行已复制">复制原始行</button></td></tr>`).join('')}</tbody></table></div>
              ${result.raw ? `<details class="dk-details"><summary>原始内容</summary><pre class="tb-output">${esc(result.raw)}</pre></details>` : ''}`;
          } catch (error) {
            if (mode !== 'cron') return;
            box.innerHTML = `<div class="tb-error">${esc(error.message)}</div>`;
          }
        }

        presetBox.innerHTML = meta.presets.map((preset) => `<button type="button" class="dk-preset" data-expression="${esc(preset.expression)}"><b>${esc(preset.title)}</b><code class="tb-mono">${esc(preset.expression)}</code><small>${esc(preset.note || '')}</small></button>`).join('');
        presetBox.addEventListener('click', (event) => {
          const button = event.target.closest('[data-expression]');
          if (!button) return;
          exprInput.value = button.dataset.expression;
          syncFieldsFromExpression(exprInput.value);
          updatePresetActive();
          saveCronPrefs();
          runCron();
        });

        function updateGenVisibility() {
          const visible = GEN_SHOWS[periodSelect.value] || [];
          for (const [key, id] of Object.entries(GEN_WRAPS)) {
            const wrap = ctx.q(`#${id}`);
            if (wrap) wrap.classList.toggle('tb-hidden', !visible.includes(key));
          }
        }

        periodSelect.addEventListener('change', () => { updateGenVisibility(); saveCronPrefs(); });

        exprInput.addEventListener('input', () => {
          saveCronPrefs();
          if (cronTimer) clearTimeout(cronTimer);
          cronTimer = setTimeout(() => {
            cronTimer = null;
            if (mode !== 'cron') return;
            syncFieldsFromExpression(exprInput.value);
            updatePresetActive();
            saveCronPrefs();
            runCron();
          }, 480);
        });
        onTeardown(() => { if (cronTimer) clearTimeout(cronTimer); });

        ctx.q('#dk-cron-run').addEventListener('click', () => {
          syncFieldsFromExpression(exprInput.value);
          updatePresetActive();
          saveCronPrefs();
          runCron();
        });
        ctx.q('#dk-cron-copy').addEventListener('click', () => ctx.copyText(exprInput.value.trim(), '表达式已复制'));
        ctx.q('#dk-cron-apply').addEventListener('click', () => {
          exprInput.value = fieldValues.join(' ');
          updatePresetActive();
          saveCronPrefs();
          runCron();
        });
        fieldsBox.addEventListener('input', (event) => {
          const input = event.target.closest('input[data-field]');
          if (!input) return;
          fieldValues[Number(input.dataset.field)] = input.value;
          exprInput.value = fieldValues.join(' ');
          saveCronPrefs();
        });
        fieldsBox.addEventListener('click', (event) => {
          const button = event.target.closest('[data-field-chip]');
          if (!button) return;
          const index = Number(button.dataset.fieldChip);
          fieldValues[index] = button.dataset.value;
          const input = fieldsBox.querySelector(`input[data-field="${index}"]`);
          if (input) input.value = button.dataset.value;
          exprInput.value = fieldValues.join(' ');
          updatePresetActive();
          saveCronPrefs();
          runCron();
        });
        fieldsBox.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          exprInput.value = fieldValues.join(' ');
          updatePresetActive();
          saveCronPrefs();
          runCron();
        });
        ctx.q('#dk-cron-seg').addEventListener('click', (event) => {
          const button = event.target.closest('button[data-value]');
          if (!button) return;
          const wantSix = button.dataset.value === '6';
          if (wantSix === six) return;
          if (wantSix) {
            fieldValues = ['0', ...(fieldValues.length === 5 ? fieldValues : ['*/5', '*', '*', '*', '*'])];
            six = true;
          } else {
            fieldValues = fieldValues.slice(-5);
            six = false;
          }
          exprInput.value = fieldValues.join(' ');
          updateSeg();
          renderFields();
          updatePresetActive();
          saveCronPrefs();
          runCron();
        });
        zoneSelect.addEventListener('change', () => { saveCronPrefs(); runCron(); });

        ctx.q('#dk-cron-generate').addEventListener('click', async () => {
          const payload = {
            period: periodSelect.value,
            minute: Number(ctx.q('#dk-cron-gen-minute').value),
            hour: Number(ctx.q('#dk-cron-gen-hour').value),
            interval: Number(ctx.q('#dk-cron-gen-interval').value),
            weekday: Number(ctx.q('#dk-cron-gen-weekday').value),
            dayOfMonth: Number(ctx.q('#dk-cron-gen-dom').value)
          };
          try {
            const result = await ctx.call('dev.cron.build', payload);
            if (mode !== 'cron') return;
            exprInput.value = result.expression;
            syncFieldsFromExpression(result.expression);
            updatePresetActive();
            saveCronPrefs();
            runCron();
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#dk-cron-crontab-load').addEventListener('click', loadCrontab);
        wireCopy(ctx.q('#dk-cron-crontab'), ctx);
        for (const id of ['dk-cron-gen-minute', 'dk-cron-gen-hour', 'dk-cron-gen-interval', 'dk-cron-gen-weekday', 'dk-cron-gen-dom']) {
          ctx.q(`#${id}`).addEventListener('change', saveCronPrefs);
        }

        renderFields();
        updateSeg();
        updateGenVisibility();
        updatePresetActive();
        runCron();
      }

      render();
    }
  });
})();
