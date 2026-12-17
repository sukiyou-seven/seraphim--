(function () {
  const WEEKDAY_OPTIONS = [[1, '周日'], [2, '周一'], [3, '周二'], [4, '周三'], [5, '周四'], [6, '周五'], [7, '周六']];
  const CRON_FIELD_SPECS = [
    { key: 'sec', pref: 'cronSec', id: 'cal-cron-sec', label: '秒（可留空）', placeholder: '留空=5 段', fallback: '', range: '0–59，可留空', shortcuts: ['*', '*/10', '30'] },
    { key: 'min', pref: 'cronMin', id: 'cal-cron-min', label: '分', placeholder: '', fallback: '*/5', range: '0–59', shortcuts: ['*', '*/5', '*/15'] },
    { key: 'hour', pref: 'cronHour', id: 'cal-cron-hour', label: '时', placeholder: '', fallback: '*', range: '0–23', shortcuts: ['*', '9', '*/2'] },
    { key: 'day', pref: 'cronDay', id: 'cal-cron-day', label: '日', placeholder: '', fallback: '*', range: '1–31（支持 L / LW / 15W）', shortcuts: ['*', 'L', 'LW', '15W'] },
    { key: 'month', pref: 'cronMonth', id: 'cal-cron-month', label: '月', placeholder: '', fallback: '*', range: '1–12', shortcuts: ['*', '*/3', '1,4,7,10'] },
    { key: 'week', pref: 'cronWeek', id: 'cal-cron-week', label: '周（0/7=周日）', placeholder: '', fallback: '*', range: '0–7（支持 1-5 / 5L / 3#2）', shortcuts: ['*', '1-5', '5L', '3#2'] }
  ];
  const STORAGE_KEY = 'seraphim.calendar.workday-settings';
  const PREFS_KEY = 'seraphim.calendar.prefs';

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function numberOr(value, fallback) {
    return Number.isFinite(Number(value)) ? Number(value) : fallback;
  }

  function todayDate() {
    const now = new Date();
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  function formatNumber(value) {
    return Number(value).toLocaleString('zh-CN');
  }

  function formatRemain(ms) {
    const totalSeconds = Math.max(0, Math.floor(Math.abs(ms) / 1000));
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (days > 0) return `${days} 天 ${hours} 小时 ${minutes} 分`;
    if (hours > 0) return `${hours} 小时 ${minutes} 分 ${seconds} 秒`;
    return `${minutes} 分 ${seconds} 秒`;
  }

  function formatLocalTime(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function loadSettings() {
    const fallback = { weekendDays: [1, 7], holidays: '', makeupWorkdays: '' };
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return {
        weekendDays: Array.isArray(parsed.weekendDays) && parsed.weekendDays.length ? parsed.weekendDays.map(Number).filter((day) => day >= 1 && day <= 7) : fallback.weekendDays,
        holidays: typeof parsed.holidays === 'string' ? parsed.holidays : '',
        makeupWorkdays: typeof parsed.makeupWorkdays === 'string' ? parsed.makeupWorkdays : '',
      };
    } catch (error) {
      return fallback;
    }
  }

  function saveSettings(settings) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (error) {
      // 本地存储不可用时忽略，设置仍对本次会话生效。
    }
  }

  function loadPrefs() {
    try {
      const raw = window.localStorage.getItem(PREFS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function savePrefs(prefs) {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (error) {
      // 本地存储不可用时忽略。
    }
  }

  Toolbox.registerTool({
    id: 'calendar',
    group: '开发与计算',
    title: '日历与日期',
    subtitle: '公历农历互转、二十四节气、日期计算、工作日推算与 Cron 表达式。',
    mount(root, ctx) {
      const { esc } = ctx;
      let prefs = loadPrefs();
      let mode = prefs.mode === 'calc' || prefs.mode === 'cron' ? prefs.mode : 'convert';
      let lunarMonthData = [];
      let saved = loadSettings();
      let cronMeta = null;
      let cronMetaPromise = null;
      let cronSeq = 0;
      let cronTimer = null;
      let settingsTimer = null;
      let diffHasRun = false;
      let workdayHasRun = false;
      let lunarDayNames = [];
      let genPreviewExpression = '';
      let genPreviewTimer = null;
      let genPreviewSeq = 0;
      let cronFieldTimer = null;

      root.innerHTML = `
        <div class="tb-page cal-page">
          <div class="tb-card">
            <div class="tb-card-head">
              <div><h2>日历与日期</h2><div class="tb-muted tb-small">公历农历、节气、日期推算与 Cron，一处搞定。</div></div>
            </div>
            ${ToolUI.seg('cal-mode', [['convert', '公历 ↔ 农历'], ['calc', '日期计算'], ['cron', 'Cron 表达式']], mode)}
          </div>
          <div id="cal-body"></div>
        </div>`;
      const body = ctx.q('#cal-body');

      ToolUI.bindSeg(root, 'cal-mode', (value) => {
        mode = value;
        prefs = { ...prefs, mode };
        savePrefs(prefs);
        renderMode();
      });

      ctx.interval(() => updateCountdowns(), 1000);
      ctx.onCleanup(() => {
        clearTimeout(cronTimer);
        clearTimeout(settingsTimer);
        root.removeEventListener('input', onPrefsChange);
        root.removeEventListener('change', onPrefsChange);
      });

      function collectPrefs() {
        const value = (id) => (ctx.q(`#${id}`) ? ctx.q(`#${id}`).value : undefined);
        const next = { ...prefs, mode };
        const fields = { solarDate: 'cal-solar-date', lunarYear: 'cal-lunar-year', lunarMonth: 'cal-lunar-month', lunarDay: 'cal-lunar-day', jqYear: 'cal-jq-year', diffStart: 'cal-diff-start', diffEnd: 'cal-diff-end', addDate: 'cal-add-date', addYears: 'cal-add-years', addMonths: 'cal-add-months', addDays: 'cal-add-days', workDate: 'cal-work-date', workCount: 'cal-work-count', cronExpr: 'cal-cron-expr', cronZone: 'cal-cron-tz', cronSec: 'cal-cron-sec', cronMin: 'cal-cron-min', cronHour: 'cal-cron-hour', cronDay: 'cal-cron-day', cronMonth: 'cal-cron-month', cronWeek: 'cal-cron-week', cronPeriod: 'cal-cron-period', cronInterval: 'cal-cron-interval', cronGMinute: 'cal-cron-gminute', cronGHour: 'cal-cron-ghour', cronGWeekday: 'cal-cron-gweekday', cronGDom: 'cal-cron-gdom' };
        for (const [key, id] of Object.entries(fields)) {
          const current = value(id);
          if (current !== undefined) next[key] = current;
        }
        return next;
      }

      function onPrefsChange() {
        prefs = collectPrefs();
        savePrefs(prefs);
      }

      function persistPrefs() {
        prefs = collectPrefs();
        savePrefs(prefs);
      }

      root.addEventListener('input', onPrefsChange);
      root.addEventListener('change', onPrefsChange);

      function updateCountdowns() {
        const now = Date.now();
        for (const element of ctx.qa('[data-countdown-target]')) {
          const target = Number(element.dataset.countdownTarget);
          if (!Number.isFinite(target)) continue;
          const remain = target - now;
          element.textContent = remain >= 0 ? `还有 ${formatRemain(remain)}` : `已过去 ${formatRemain(remain)}`;
          element.classList.toggle('cal-countdown-past', remain < 0);
        }
      }

      function tagHtml(tags) {
        if (!tags || !tags.length) return '<span class="tb-muted tb-small">无节日标签</span>';
        return tags.map((tag) => `<span class="tb-pill ${tag.type === 'jieqi' ? 'cal-tag-jieqi' : 'cal-tag-festival'}">${esc(tag.label)}</span>`).join('');
      }

      function countdownHtml(next) {
        if (!next) return '<div class="tb-muted tb-small">暂无节气信息</div>';
        return `<div class="cal-term-countdown">下一个节气：<b>${esc(next.name)}</b><span class="cal-term-time-text">${esc(next.dateTime)}</span><span class="cal-countdown-text" data-countdown-target="${next.timestamp}">${esc(next.countdownText)}</span></div>`;
      }

      /* ============================ 模式一：日历 ============================ */

      function convertView() {
        const today = todayDate();
        const year = Number(today.slice(0, 4));
        const solarDefault = /^\d{4}-\d{2}-\d{2}$/.test(prefs.solarDate || '') ? prefs.solarDate : today;
        const lunarYearDefault = prefs.lunarYear ? Number(prefs.lunarYear) : year;
        const jqYearDefault = prefs.jqYear ? Number(prefs.jqYear) : year;
        lunarMonthData = [];
        body.innerHTML = `
          <div class="tb-stack">
            <div class="tb-grid two">
              <section class="tb-card">
                <div class="tb-card-head">
                  <h2>公历 → 农历</h2>
                  <button type="button" id="cal-solar-today" class="secondary mini">今天</button>
                </div>
                <div class="tb-field-row cal-date-row">
                  <div class="tb-field"><label>公历日期</label><input id="cal-solar-date" type="date" value="${solarDefault}"></div>
                  <div class="tb-field cal-action-field"><button type="button" id="cal-solar-run">转换</button></div>
                </div>
                <div id="cal-solar-out" class="cal-lunar-card"><div class="tb-muted tb-small">选择日期后查看农历、节日与节气。</div></div>
              </section>
              <section class="tb-card">
                <div class="tb-card-head">
                  <h2>农历 → 公历</h2>
                  <button type="button" id="cal-lunar-today" class="secondary mini">回到今天</button>
                </div>
                <div class="cal-lunar-row">
                  <div class="tb-field"><label>农历年</label><input id="cal-lunar-year" type="number" min="1900" max="2100" value="${lunarYearDefault}"></div>
                  <div class="tb-field"><label>月（含闰月）</label><select id="cal-lunar-month"></select></div>
                  <div class="tb-field"><label>日</label><select id="cal-lunar-day"></select></div>
                </div>
                <div class="tb-actions cal-row-actions"><button type="button" id="cal-lunar-run">反查公历</button></div>
                <div id="cal-lunar-out" class="cal-lunar-card"><div class="tb-muted tb-small">农历 1900–2100 年，闰月自动识别并回验。</div></div>
              </section>
            </div>
            <section class="tb-card">
              <div class="tb-card-head">
                <h2>全年二十四节气</h2>
                <div class="tb-inline">
                  <input id="cal-jq-year" type="number" min="1900" max="2100" value="${jqYearDefault}" class="cal-jq-year">
                  <button type="button" id="cal-jq-load" class="secondary">加载节气</button>
                </div>
              </div>
              <div id="cal-jq-out" class="cal-term-grid"><div class="tb-empty">加载后显示全年节气，点击任一条可回填上方公历日期。</div></div>
            </section>
          </div>`;

        ctx.q('#cal-solar-today').onclick = () => { ctx.q('#cal-solar-date').value = todayDate(); persistPrefs(); runSolar(todayDate()); };
        ctx.q('#cal-solar-run').onclick = () => runSolar();
        ctx.q('#cal-solar-date').addEventListener('change', persistPrefs);
        ctx.q('#cal-jq-load').onclick = () => loadTermYear();
        ctx.q('#cal-lunar-year').onchange = () => loadLunarMonths();
        ctx.q('#cal-lunar-month').onchange = () => refreshLunarDays();
        ctx.q('#cal-lunar-today').onclick = () => {
          const now = new Date();
          const solar = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
          ctx.q('#cal-solar-date').value = solar;
          persistPrefs();
          runSolar(solar);
        };
        ctx.q('#cal-lunar-run').onclick = () => runLunar();

        loadLunarMonths(prefs.lunarMonth ?? undefined, prefs.lunarDay ?? undefined);
        runSolar(solarDefault);
      }

      async function runSolar(dateValue) {
        const input = ctx.q('#cal-solar-date');
        if (!input) return;
        if (dateValue) input.value = dateValue;
        const out = ctx.q('#cal-solar-out');
        out.innerHTML = '<div class="tb-muted tb-small">正在换算…</div>';
        try {
          const result = await ctx.call('calendar.solarToLunar', { date: input.value });
          if (!ctx.q('#cal-solar-out')) return;
          const lunar = result.lunar;
          const solar = result.solar;
          const copyText = `${solar.date} ${solar.weekdayName}（${solar.xingZuo}）农历${lunar.yearGanZhi}年 ${lunar.monthName}${lunar.dayName}${result.festivals.length ? ` · ${result.festivals.join('、')}` : ''}`;
          const termLabel = result.jieQi ? `今日节气 · ${result.jieQi}` : (result.currentJieQi ? `当前节气 · ${result.currentJieQi.name}` : '');
          out.innerHTML = `
            <div class="cal-solar-line">${esc(solar.cjk || solar.date)} · ${esc(solar.weekdayName)} · ${esc(solar.xingZuo)}</div>
            <div class="cal-big-lunar">${esc(lunar.yearGanZhi)}年 <span>${esc(lunar.monthName)}${esc(lunar.dayName)}</span></div>
            <div class="cal-sub">${esc(lunar.yearInChinese)}年 · 属${esc(lunar.shengXiao)} · ${lunar.isLeap ? '闰月' : '平月'}</div>
            ${termLabel ? `<div class="cal-tags"><span class="tb-pill cal-tag-jieqi">${esc(termLabel)}</span></div>` : ''}
            <div class="cal-tags">${tagHtml(result.tags)}</div>
            ${countdownHtml(result.nextJieQi)}
            <div class="cal-verify ${result.verify.ok ? 'ok' : 'bad'}">${result.verify.ok ? '回验通过' : '回验失败'}：${esc(result.verify.roundTripText)}</div>
            <div class="tb-actions"><button type="button" class="secondary mini" id="cal-solar-copy">复制农历</button></div>`;
          ctx.q('#cal-solar-copy').onclick = () => ctx.copyText(copyText);
          const jqYear = ctx.q('#cal-jq-year');
          if (jqYear) jqYear.value = String(solar.year);
          renderTermGrid(result.yearJieQi, solar.date);
          updateCountdowns();
          persistPrefs();
        } catch (error) {
          out.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
        }
      }

      function renderTermGrid(terms, activeDate) {
        const out = ctx.q('#cal-jq-out');
        if (!out) return;
        const list = Array.isArray(terms) ? terms : [];
        if (!list.length) {
          out.innerHTML = '<div class="tb-empty">这一年没有取到节气数据。</div>';
          return;
        }
        const now = Date.now();
        const nextIndex = list.findIndex((term) => term.timestamp > now);
        out.innerHTML = list.map((term, index) => `
          <button type="button" class="cal-term ${term.date === activeDate ? 'active' : ''} ${index === nextIndex ? 'next' : ''}" data-term-date="${esc(term.date)}" title="${esc(term.dateTime)}">
            <span class="cal-term-name">${esc(term.name)}</span>
            <span class="cal-term-date">${esc(term.date.slice(5))}</span>
            <span class="cal-term-time">${esc(term.time.slice(0, 5))}</span>
          </button>`).join('');
        for (const button of out.querySelectorAll('[data-term-date]')) {
          button.onclick = () => runSolar(button.dataset.termDate);
        }
      }

      async function loadTermYear() {
        const out = ctx.q('#cal-jq-out');
        if (!out) return;
        const year = Number(ctx.q('#cal-jq-year').value);
        out.innerHTML = '<div class="tb-muted tb-small">加载中…</div>';
        try {
          const result = await ctx.call('calendar.jieQiYear', { year });
          if (!ctx.q('#cal-jq-out')) return;
          renderTermGrid(result.terms, ctx.q('#cal-solar-date') ? ctx.q('#cal-solar-date').value : '');
        } catch (error) {
          out.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
        }
      }

      async function loadLunarMonths(selectedValue, selectedDay) {
        const yearInput = ctx.q('#cal-lunar-year');
        if (!yearInput) return;
        const year = Number(yearInput.value);
        const monthSelect = ctx.q('#cal-lunar-month');
        try {
          const meta = await ctx.call('calendar.lunarMonths', { year });
          if (!ctx.q('#cal-lunar-month')) return;
          lunarMonthData = meta.months;
          lunarDayNames = Array.isArray(meta.dayNames) ? meta.dayNames : [];
          monthSelect.innerHTML = meta.months.map((item) => `<option value="${item.value}">${esc(item.name)}（${item.days} 天）</option>`).join('');
          if (selectedValue !== undefined && meta.months.some((item) => item.value === selectedValue)) {
            monthSelect.value = String(selectedValue);
          }
          refreshLunarDays(selectedDay);
        } catch (error) {
          monthSelect.innerHTML = '<option value="">—</option>';
          lunarMonthData = [];
          refreshLunarDays();
          const out = ctx.q('#cal-lunar-out');
          if (out) out.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
        }
      }

      function refreshLunarDays(selectedDay) {
        const monthSelect = ctx.q('#cal-lunar-month');
        const daySelect = ctx.q('#cal-lunar-day');
        if (!monthSelect || !daySelect) return;
        const month = Number(monthSelect.value);
        const info = lunarMonthData.find((item) => item.value === month);
        const maxDay = info ? info.days : 30;
        const current = selectedDay !== undefined ? Number(selectedDay) : Number(daySelect.value) || 1;
        daySelect.innerHTML = Array.from({ length: maxDay }, (_, index) => {
          const name = lunarDayNames[index] ? ` · ${lunarDayNames[index]}` : '';
          return `<option value="${index + 1}">${index + 1}${name}</option>`;
        }).join('');
        daySelect.value = String(Math.min(Math.max(1, current), maxDay));
      }

      async function runLunar() {
        const out = ctx.q('#cal-lunar-out');
        if (!out) return;
        const month = Number(ctx.q('#cal-lunar-month').value);
        if (!Number.isFinite(month) || month === 0) {
          out.innerHTML = '<div class="tb-error">请选择有效的农历月份</div>';
          return;
        }
        out.innerHTML = '<div class="tb-muted tb-small">正在反查…</div>';
        try {
          const result = await ctx.call('calendar.lunarToSolar', {
            year: Number(ctx.q('#cal-lunar-year').value),
            month,
            day: Number(ctx.q('#cal-lunar-day').value),
          });
          if (!ctx.q('#cal-lunar-out')) return;
          const solar = result.solar;
          const copyText = `农历${result.lunarInput.year}年${result.lunarInput.monthName}${result.lunarInput.dayName} → 公历 ${solar.date} ${solar.weekdayName}（${solar.xingZuo}）`;
          out.innerHTML = `
            <div class="cal-big-solar">${esc(solar.date)} <span>${esc(solar.weekdayName)}</span></div>
            <div class="cal-sub">${esc(solar.xingZuo)} · 农历${esc(result.lunarInput.year)}年${esc(result.lunarInput.monthName)}${esc(result.lunarInput.dayName)}${result.lunarInput.isLeap ? '（闰月）' : ''}</div>
            <div class="cal-tags">${tagHtml(result.tags)}</div>
            ${countdownHtml(result.nextJieQi)}
            <div class="cal-verify ${result.verify.ok ? 'ok' : 'bad'}">${result.verify.ok ? '回验通过' : '回验失败'}：${esc(result.verify.roundTripText)}</div>
            <div class="tb-actions"><button type="button" class="secondary mini" id="cal-lunar-copy">复制公历</button></div>`;
          ctx.q('#cal-lunar-copy').onclick = () => ctx.copyText(copyText);
          const jqYear = ctx.q('#cal-jq-year');
          if (jqYear) jqYear.value = String(solar.year);
          renderTermGrid(result.yearJieQi, solar.date);
          updateCountdowns();
          persistPrefs();
        } catch (error) {
          out.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
        }
      }

      /* ============================ 模式二：日期计算 ============================ */

      function calcView() {
        diffHasRun = false;
        workdayHasRun = false;
        const today = todayDate();
        const pickDate = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : today);
        const diffStart = pickDate(prefs.diffStart);
        const diffEnd = pickDate(prefs.diffEnd);
        const addDate = pickDate(prefs.addDate);
        const workDate = pickDate(prefs.workDate);
        body.innerHTML = `
          <div class="tb-grid two">
            <section class="tb-card">
              <div class="tb-card-head"><h2>日期差</h2></div>
              <div class="tb-field-row">
                <div class="tb-field"><label>开始日期</label><input id="cal-diff-start" type="date" value="${diffStart}"></div>
                <div class="tb-field"><label>结束日期</label><input id="cal-diff-end" type="date" value="${diffEnd}"></div>
              </div>
              <div class="tb-actions cal-row-actions"><button type="button" id="cal-diff-run">计算日期差</button><button type="button" id="cal-diff-swap" class="secondary">交换</button></div>
              <div id="cal-diff-out" class="tb-muted tb-small">选择起止日期，包含工作日 / 休息日统计。</div>
            </section>
            <section class="tb-card">
              <div class="tb-card-head"><h2>日期加减</h2></div>
              <div class="tb-field"><label>起始日期</label><input id="cal-add-date" type="date" value="${addDate}"></div>
              <div class="tb-field-row cal-add-row">
                <div class="tb-field"><label>年</label><input id="cal-add-years" type="number" value="${numberOr(prefs.addYears, 0)}"></div>
                <div class="tb-field"><label>月</label><input id="cal-add-months" type="number" value="${numberOr(prefs.addMonths, 0)}"></div>
                <div class="tb-field"><label>日</label><input id="cal-add-days" type="number" value="${numberOr(prefs.addDays, 0)}"></div>
              </div>
              <div class="tb-note">支持负数表示往前推；设定月底遇到不存在的日期会自动取当月最后一天。</div>
              <div class="tb-actions cal-row-actions"><button type="button" id="cal-add-run">计算日期</button></div>
              <div id="cal-add-out" class="tb-muted tb-small">输入年 / 月 / 日偏移量后计算。</div>
            </section>
            <section class="tb-card">
              <div class="tb-card-head"><h2>工作日计算</h2></div>
              <div class="tb-field-row">
                <div class="tb-field"><label>起始日期</label><input id="cal-work-date" type="date" value="${workDate}"></div>
                <div class="tb-field"><label>工作日数（正 / 负）</label><input id="cal-work-count" type="number" value="${numberOr(prefs.workCount, 1)}"></div>
              </div>
              <div class="tb-actions cal-row-actions"><button type="button" id="cal-work-run">推算</button></div>
              <div id="cal-work-out" class="tb-muted tb-small">起点当天若是工作日，计为第 1 个工作日。</div>
            </section>
            <section class="tb-card cal-settings">
              <div class="tb-card-head"><h2>周末与节假日设置</h2><div class="tb-inline"><button type="button" id="cal-week-double" class="secondary mini">双休（周日、周六）</button><button type="button" id="cal-week-single" class="secondary mini">单休（周日）</button></div></div>
              <div class="tb-field">
                <label>周末（勾选休息的日子）</label>
                <div class="cal-weekends">${WEEKDAY_OPTIONS.map(([value, label]) => `<label class="tb-check"><input type="checkbox" class="cal-weekend" value="${value}" ${saved.weekendDays.includes(value) ? 'checked' : ''}>${label}</label>`).join('')}</div>
              </div>
              <div class="tb-field">
                <label>额外放假日</label>
                <textarea id="cal-holidays" class="tb-textarea short" placeholder="每行或逗号分隔一个日期，如 2026-10-01">${esc(saved.holidays)}</textarea>
              </div>
              <div class="tb-field">
                <label>调休上班日（周末但上班）</label>
                <textarea id="cal-makeup" class="tb-textarea short" placeholder="如 2026-10-10">${esc(saved.makeupWorkdays)}</textarea>
              </div>
              <div class="tb-note">优先级：放假日 &gt; 调休上班日 &gt; 周末。修改后已有结果会自动刷新。</div>
            </section>
          </div>`;

        ctx.q('#cal-diff-run').onclick = () => runDiff();
        ctx.q('#cal-diff-swap').onclick = () => {
          const start = ctx.q('#cal-diff-start');
          const end = ctx.q('#cal-diff-end');
          const temp = start.value;
          start.value = end.value;
          end.value = temp;
          persistPrefs();
          runDiff();
        };
        const applyWeekend = (values) => {
          for (const checkbox of ctx.qa('.cal-weekend')) checkbox.checked = values.includes(Number(checkbox.value));
          saved = readSettings();
          saveSettings(saved);
          if (diffHasRun) runDiff();
          if (workdayHasRun) runWorkday();
        };
        ctx.q('#cal-week-double').onclick = () => applyWeekend([1, 7]);
        ctx.q('#cal-week-single').onclick = () => applyWeekend([1]);
        ctx.q('#cal-add-run').onclick = () => runAdd();
        ctx.q('#cal-work-run').onclick = () => runWorkday();
        let calcTimer = null;
        const scheduleCalcRun = (kind) => {
          clearTimeout(calcTimer);
          calcTimer = setTimeout(() => {
            calcTimer = null;
            if (mode !== 'calc') return;
            persistPrefs();
            if (kind === 'add') runAdd();
            else if (kind === 'work') runWorkday();
            else runDiff();
          }, 260);
        };
        for (const selector of ['#cal-diff-start', '#cal-diff-end']) {
          const input = ctx.q(selector);
          if (input) input.addEventListener('change', () => { persistPrefs(); runDiff(); });
        }
        for (const selector of ['#cal-add-date', '#cal-add-years', '#cal-add-months', '#cal-add-days']) {
          const input = ctx.q(selector);
          if (input) {
            input.addEventListener('input', () => scheduleCalcRun('add'));
            input.addEventListener('change', () => { persistPrefs(); runAdd(); });
          }
        }
        for (const selector of ['#cal-work-date', '#cal-work-count']) {
          const input = ctx.q(selector);
          if (input) {
            input.addEventListener('input', () => scheduleCalcRun('work'));
            input.addEventListener('change', () => { persistPrefs(); runWorkday(); });
          }
        }
        const settingsCard = ctx.q('.cal-settings');
        settingsCard.addEventListener('input', (event) => {
          if (!event.target.matches('.cal-weekend, #cal-holidays, #cal-makeup')) return;
          saved = readSettings();
          saveSettings(saved);
          clearTimeout(settingsTimer);
          settingsTimer = setTimeout(() => {
            if (mode !== 'calc') return;
            if (diffHasRun) runDiff();
            if (workdayHasRun) runWorkday();
          }, 350);
        });
        runDiff();
        runAdd();
        runWorkday();
      }

      function readSettings() {
        const weekendDays = ctx.qa('.cal-weekend').filter((element) => element.checked).map((element) => Number(element.value));
        return {
          weekendDays,
          holidays: ctx.q('#cal-holidays') ? ctx.q('#cal-holidays').value.trim() : saved.holidays,
          makeupWorkdays: ctx.q('#cal-makeup') ? ctx.q('#cal-makeup').value.trim() : saved.makeupWorkdays,
        };
      }

      function settingsPayload() {
        return {
          weekendDays: saved.weekendDays,
          holidays: saved.holidays,
          makeupWorkdays: saved.makeupWorkdays,
        };
      }

      async function runDiff() {
        const out = ctx.q('#cal-diff-out');
        if (!out) return;
        try {
          const result = await ctx.call('calendar.dateDiff', {
            start: ctx.q('#cal-diff-start').value,
            end: ctx.q('#cal-diff-end').value,
            ...settingsPayload(),
          });
          if (!ctx.q('#cal-diff-out')) return;
          diffHasRun = true;
          const summary = `从 ${result.start.date} 到 ${result.end.date}：共 ${formatNumber(result.totalDays)} 天（${result.years} 年 ${result.months} 个月 ${result.days} 天），${result.workdays} 个工作日、${result.restDays} 个休息日。`;
          out.innerHTML = `
            <div class="cal-metrics">
              <div class="cal-metric"><strong>${formatNumber(result.totalDays)}</strong><span>总天数</span></div>
              <div class="cal-metric"><strong>${result.years} / ${result.months} / ${result.days}</strong><span>年 / 月 / 日</span></div>
              <div class="cal-metric"><strong>${result.weeks} 周 ${result.remainderDays} 天</strong><span>周 / 余天</span></div>
            </div>
            <dl class="tb-kv">
              <dt>中文写法</dt><dd>${esc(result.startChinese || result.start.cjk)} → ${esc(result.endChinese || result.end.cjk)}</dd>
              <dt>方向</dt><dd>${result.forward ? '向后（结束日期在开始之后）' : '向前（结束日期在开始之前）'}</dd>
              <dt>小时</dt><dd>${formatNumber(result.totalHours)} 小时</dd>
              <dt>分钟</dt><dd>${formatNumber(result.totalMinutes)} 分钟</dd>
              <dt>秒</dt><dd>${formatNumber(result.totalSeconds)} 秒</dd>
              <dt>工作日 / 休息日</dt><dd><span class="tb-tag good">${result.workdays} 工作日</span> <span class="tb-tag warn">${result.restDays} 休息日</span></dd>
              <dt>周末设置</dt><dd>${result.settings.weekendDays.map((day) => WEEKDAY_OPTIONS.find((item) => item[0] === day)[1]).join('、')}</dd>
            </dl>
            <div class="tb-actions"><button type="button" class="secondary mini" id="cal-diff-copy">复制结果</button></div>`;
          ctx.q('#cal-diff-copy').onclick = () => ctx.copyText(summary);
        } catch (error) {
          out.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
        }
      }

      async function runAdd() {
        const out = ctx.q('#cal-add-out');
        if (!out) return;
        try {
          const result = await ctx.call('calendar.dateAdd', {
            date: ctx.q('#cal-add-date').value,
            years: Number(ctx.q('#cal-add-years').value) || 0,
            months: Number(ctx.q('#cal-add-months').value) || 0,
            days: Number(ctx.q('#cal-add-days').value) || 0,
          });
          if (!ctx.q('#cal-add-out')) return;
          const targetDate = result.result.date;
          const todayStr = todayDate();
          const diffDays = Math.round((Date.parse(`${targetDate}T00:00:00`) - Date.parse(`${todayStr}T00:00:00`)) / 86400000);
          const relToday = diffDays === 0 ? '就是今天' : (diffDays > 0 ? `还有 ${diffDays} 天` : `已过去 ${-diffDays} 天`);
          out.innerHTML = `
            <div class="cal-big-solar">${esc(result.result.date)} <span>${esc(result.result.weekdayName)}</span></div>
            <div class="cal-sub">中文：${esc(result.resultChinese || result.result.cjk)}</div>
            <div class="cal-sub">${esc(result.input.date)} ${result.years >= 0 ? '+' : ''}${result.years} 年 ${result.months >= 0 ? '+' : ''}${result.months} 月 ${result.days >= 0 ? '+' : ''}${result.days} 日</div>
            <div class="cal-sub">相对今天：${esc(relToday)}（今天 ${esc(todayStr)}）</div>
            <div class="cal-verify ${result.clamped ? 'warn' : 'ok'}">${esc(result.note)}</div>
            <div class="tb-actions"><button type="button" class="secondary mini" id="cal-add-copy">复制结果</button></div>`;
          ctx.q('#cal-add-copy').onclick = () => ctx.copyText(`${result.result.date}（${result.result.weekdayName}）`);
          settingsTimer = settingsTimer; // 保持设置变化只刷新日期差 / 工作日；日期加减与设置无关。
        } catch (error) {
          out.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
        }
      }

      async function runWorkday() {
        const out = ctx.q('#cal-work-out');
        if (!out) return;
        try {
          const result = await ctx.call('calendar.workday', {
            date: ctx.q('#cal-work-date').value,
            count: Number(ctx.q('#cal-work-count').value) || 0,
            ...settingsPayload(),
          });
          if (!ctx.q('#cal-work-out')) return;
          workdayHasRun = true;
          out.innerHTML = `
            <div class="cal-big-solar">${esc(result.result.date)} <span>${esc(result.result.weekdayName)}</span></div>
            <div class="cal-sub">中文：${esc(result.resultChinese || result.result.cjk)}</div>
            <div class="cal-sub">起点 ${esc(result.start.date)}（${result.startIsWorkday ? '工作日' : '休息日'}）· ${result.count >= 0 ? '+' : ''}${result.count} 个工作日，跨越 ${result.steps} 天</div>
            <div class="tb-note">含起点共 <b>${result.inclusiveWorkdays}</b> 个工作日</div>
            <div class="tb-note">${esc(result.rule)}</div>
            <div class="tb-actions"><button type="button" class="secondary mini" id="cal-work-copy">复制结果</button></div>`;
          ctx.q('#cal-work-copy').onclick = () => ctx.copyText(`${result.result.date}（${result.result.weekdayName}）`);
        } catch (error) {
          out.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
        }
      }

      /* ============================ 模式三：Cron ============================ */

      function cronView() {
        const defaultExpr = typeof prefs.cronExpr === 'string' && prefs.cronExpr.trim() ? prefs.cronExpr : '*/5 * * * *';
        const cronValue = (key, fallback) => (typeof prefs[key] === 'string' ? prefs[key] : fallback);
        body.innerHTML = `
          <div class="tb-stack">
            <section class="tb-card">
              <div class="tb-card-head"><h2>Cron 表达式</h2><span class="tb-muted tb-small">5 段（分 时 日 月 周）或 6 段（秒 分 时 日 月 周），支持 @宏 与 Quartz 扩展</span></div>
              <div class="cal-cron-expr-row">
                <input id="cal-cron-expr" class="tb-mono" value="${defaultExpr}" spellcheck="false" autocomplete="off">
                <select id="cal-cron-tz"></select>
              </div>
              <div class="tb-actions cal-row-actions">
                <button type="button" id="cal-cron-run">计算未来 6 次</button>
                <button type="button" id="cal-cron-check" class="secondary">仅诊断</button>
              </div>
              <div id="cal-cron-status" class="cal-cron-status"><div class="tb-muted tb-small">正在加载时区…</div></div>
              <div id="cal-cron-out"></div>
            </section>
            <section class="tb-card">
              <div class="tb-card-head"><h2>逐字段编辑</h2><span class="tb-muted tb-small">支持 * , - / 以及 L L-3 LW 15W 5L 3#2</span></div>
              <div class="cal-cron-fields" id="cal-cron-fields">
                ${CRON_FIELD_SPECS.map((spec) => `
                  <div class="tb-field cal-cron-field" data-cron-field="${spec.key}">
                    <label>${esc(spec.label)}</label>
                    <input id="${spec.id}" class="tb-mono" placeholder="${esc(spec.placeholder || spec.range)}" value="${esc(cronValue(spec.pref, spec.fallback))}" spellcheck="false">
                    <div class="cal-cron-shortcuts tb-inline tb-wrap">${spec.shortcuts.map((value) => `<button type="button" class="secondary mini" data-cron-shortcut="${esc(value)}">${esc(value)}</button>`).join('')}</div>
                    <div class="cal-cron-field-hint tb-muted tb-small" data-cron-hint>范围：${esc(spec.range)}</div>
                  </div>`).join('')}
              </div>
              <div class="tb-actions cal-row-actions">
                <button type="button" id="cal-cron-join">由字段拼装表达式</button>
                <button type="button" id="cal-cron-split" class="secondary">拆分表达式到字段</button>
              </div>
              <div class="tb-note">时区可选上海 / UTC / 东京 / 纽约 / 伦敦 / 本机；本机 crontab 通常按系统时区运行。</div>
            </section>
            <section class="tb-card">
              <div class="tb-card-head"><h2>常用模板</h2><span class="tb-muted tb-small">点击直接填入并计算</span></div>
              <div id="cal-cron-presets" class="cal-chips"></div>
              <div class="tb-section-title">@ 宏</div>
              <div id="cal-cron-macros" class="cal-chips"></div>
            </section>
            <section class="tb-card">
              <div class="tb-card-head"><h2>按周期生成器</h2></div>
              <div class="tb-field-row cal-cron-gen-row">
                <div class="tb-field"><label>周期</label><select id="cal-cron-period"></select></div>
                <div class="tb-field" data-gen-field="interval"><label>每 N 分钟</label><input id="cal-cron-interval" type="number" min="1" max="59" value="${numberOr(prefs.cronInterval, 5)}"></div>
                <div class="tb-field" data-gen-field="minute"><label>分</label><input id="cal-cron-gminute" type="number" min="0" max="59" value="${numberOr(prefs.cronGMinute, 0)}"></div>
                <div class="tb-field" data-gen-field="hour"><label>时</label><input id="cal-cron-ghour" type="number" min="0" max="23" value="${numberOr(prefs.cronGHour, 9)}"></div>
                <div class="tb-field" data-gen-field="weekday"><label>周几</label><select id="cal-cron-gweekday"></select></div>
                <div class="tb-field" data-gen-field="dom"><label>每月几日</label><input id="cal-cron-gdom" type="number" min="1" max="31" value="${numberOr(prefs.cronGDom, 1)}"></div>
              </div>
              <div class="tb-actions cal-row-actions">
                <button type="button" id="cal-cron-build">生成表达式</button>
                <button type="button" id="cal-cron-use" class="secondary">用这个</button>
                <button type="button" id="cal-cron-gen-copy" class="secondary mini">复制</button>
              </div>
              <div id="cal-cron-gen-preview" class="tb-note"></div>
            </section>
            <section class="tb-card">
              <div class="tb-card-head">
                <h2>本机 crontab（只读）</h2>
                <div class="tb-inline">
                  <button type="button" id="cal-cron-crontab" class="secondary">查看 / 刷新</button>
                  <button type="button" id="cal-cron-crontab-hide" class="secondary">收起</button>
                </div>
              </div>
              <div class="tb-note">只读取当前用户的 crontab，不会修改任何计划任务。</div>
              <div id="cal-cron-crontab-out" class="cal-crontab-wrap"><div class="tb-muted tb-small">点击「查看」读取。</div></div>
            </section>
          </div>`;

        ctx.q('#cal-cron-run').onclick = () => runCron();
        ctx.q('#cal-cron-check').onclick = () => diagnoseOnly();
        ctx.q('#cal-cron-join').onclick = () => joinFields();
        ctx.q('#cal-cron-split').onclick = () => splitFields();
        ctx.q('#cal-cron-build').onclick = () => buildCronFromForm();
        ctx.q('#cal-cron-crontab').onclick = () => loadCrontab();
        ctx.q('#cal-cron-crontab-hide').onclick = () => {
          const out = ctx.q('#cal-cron-crontab-out');
          if (out) out.innerHTML = '<div class="tb-muted tb-small">已收起，点击「查看 / 刷新」重新读取。</div>';
        };
        ctx.q('#cal-cron-use').onclick = () => useGeneratedCron();
        ctx.q('#cal-cron-gen-copy').onclick = () => {
          if (!genPreviewExpression) { ctx.notify('还没有可复制的表达式', true); return; }
          ctx.copyText(genPreviewExpression, '已复制表达式');
        };
        for (const spec of CRON_FIELD_SPECS) {
          const input = ctx.q(`#${spec.id}`);
          if (!input) continue;
          input.addEventListener('input', scheduleCronFieldValidation);
          input.addEventListener('change', () => { persistPrefs(); scheduleCronFieldValidation(); });
        }
        const fieldWrap = ctx.q('#cal-cron-fields');
        if (fieldWrap) {
          for (const button of fieldWrap.querySelectorAll('[data-cron-shortcut]')) {
            button.onclick = () => {
              const field = button.closest('[data-cron-field]');
              const input = field ? field.querySelector('input') : null;
              if (!input) return;
              input.value = button.dataset.cronShortcut;
              persistPrefs();
              scheduleCronFieldValidation();
            };
          }
        }
        const periodEl = ctx.q('#cal-cron-period');
        if (periodEl) periodEl.addEventListener('change', scheduleGenPreview);
        for (const selector of ['#cal-cron-interval', '#cal-cron-gminute', '#cal-cron-ghour', '#cal-cron-gweekday', '#cal-cron-gdom']) {
          const input = ctx.q(selector);
          if (!input) continue;
          input.addEventListener('input', scheduleGenPreview);
          input.addEventListener('change', scheduleGenPreview);
        }
        syncPeriodGenerator();
        scheduleCronFieldValidation();
        scheduleGenPreview();
        ctx.q('#cal-cron-expr').addEventListener('input', () => {
          clearTimeout(cronTimer);
          cronTimer = setTimeout(() => {
            if (mode !== 'cron' || !ctx.q('#cal-cron-expr')) return;
            runCron();
          }, 450);
        });
        ctx.q('#cal-cron-tz').addEventListener('change', () => {
          if (ctx.q('#cal-cron-expr') && ctx.q('#cal-cron-expr').value.trim()) runCron();
        });
        ensureCronMeta();
        runCron();
      }

      function loadCronMeta() {
        if (cronMeta) return Promise.resolve(cronMeta);
        if (!cronMetaPromise) {
          cronMetaPromise = ctx.call('calendar.cron.meta', {}).then((meta) => {
            cronMeta = meta;
            return meta;
          }).catch((error) => {
            cronMetaPromise = null;
            throw error;
          });
        }
        return cronMetaPromise;
      }

      async function ensureCronMeta() {
        try {
          const meta = await loadCronMeta();
          if (mode !== 'cron' || !ctx.q('#cal-cron-tz')) return;
          const tzSelect = ctx.q('#cal-cron-tz');
          tzSelect.innerHTML = meta.zones.map((zone) => `<option value="${esc(zone.id)}" ${zone.id === meta.defaultTimeZone ? 'selected' : ''}>${esc(zone.label)}</option>`).join('');
          if (prefs.cronZone && meta.zones.some((zone) => zone.id === prefs.cronZone)) tzSelect.value = prefs.cronZone;
          const presetWrap = ctx.q('#cal-cron-presets');
          if (presetWrap) {
            presetWrap.innerHTML = meta.presets.map((preset, index) => `<button type="button" class="cal-chip" data-preset-index="${index}"><b>${esc(preset.title)}</b><span class="tb-mono">${esc(preset.expression)}</span><small>${esc(preset.note || '')}</small></button>`).join('');
            for (const button of presetWrap.querySelectorAll('[data-preset-index]')) {
              button.onclick = () => {
                const preset = meta.presets[Number(button.dataset.presetIndex)];
                if (!preset) return;
                ctx.q('#cal-cron-expr').value = preset.expression;
                persistPrefs();
                runCron();
              };
            }
          }
          const macroWrap = ctx.q('#cal-cron-macros');
          if (macroWrap) {
            macroWrap.innerHTML = meta.macros.map((macro) => `<button type="button" class="cal-chip cal-chip-macro" data-macro="${esc(macro.key)}"><b>${esc(macro.key)}</b><span class="tb-mono">${esc(macro.expression)}</span></button>`).join('');
            for (const button of macroWrap.querySelectorAll('[data-macro]')) {
              button.onclick = () => {
                ctx.q('#cal-cron-expr').value = button.dataset.macro;
                persistPrefs();
                runCron();
              };
            }
          }
          const periodSelect = ctx.q('#cal-cron-period');
          if (periodSelect) {
            periodSelect.innerHTML = meta.periods.map((period) => `<option value="${esc(period.id)}">${esc(period.title)}</option>`).join('');
            if (prefs.cronPeriod && meta.periods.some((period) => period.id === prefs.cronPeriod)) periodSelect.value = prefs.cronPeriod;
          }
          const weekdaySelect = ctx.q('#cal-cron-gweekday');
          if (weekdaySelect && Array.isArray(meta.weekdays)) {
            weekdaySelect.innerHTML = meta.weekdays.map((item) => `<option value="${esc(item.value)}">${esc(item.label)}</option>`).join('');
            const wanted = prefs.cronGWeekday !== undefined ? Number(prefs.cronGWeekday) : 1;
            weekdaySelect.value = String(meta.weekdays.some((item) => Number(item.value) === wanted) ? wanted : 1);
          }
          syncPeriodGenerator();
          scheduleGenPreview();
        } catch (error) {
          const status = ctx.q('#cal-cron-status');
          if (status) status.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
        }
      }

      function currentCronPayload() {
        return {
          expression: ctx.q('#cal-cron-expr') ? ctx.q('#cal-cron-expr').value.trim() : '',
          timeZone: ctx.q('#cal-cron-tz') ? ctx.q('#cal-cron-tz').value : 'local',
        };
      }

      async function diagnoseOnly() {
        const status = ctx.q('#cal-cron-status');
        if (!status) return;
        const { expression, timeZone } = currentCronPayload();
        status.innerHTML = '<div class="tb-muted tb-small">正在诊断…</div>';
        try {
          const diag = await ctx.call('calendar.cron.diagnose', { expression, timeZone });
          if (!ctx.q('#cal-cron-status')) return;
          renderCronDiagnostic(diag, status);
        } catch (error) {
          status.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
        }
      }

      function renderCronDiagnostic(diag, status) {
        if (diag.valid) {
          const errorLines = (diag.fieldErrors || []).map((message) => `<div class="tb-note tb-error">${esc(message)}</div>`).join('');
          status.innerHTML = `
            <div class="cal-cron-ok">
              <span class="tb-tag ${diag.hasSeconds ? 'warn' : 'good'}">${diag.hasSeconds ? '6 段 · 含秒' : '5 段'}</span>
              ${diag.macro ? `<span class="tb-tag">@ 宏 ${esc(diag.macro)}</span>` : ''}
              <span class="cal-cron-desc">${esc(diag.description)}</span>
            </div>${errorLines}`;
        } else {
          const messages = (diag.fieldErrors || []).filter((message) => message !== diag.error);
          status.innerHTML = `
            <div class="tb-error cal-cron-error-title">${esc(diag.error)}</div>
            ${messages.map((message) => `<div class="tb-note tb-error">${esc(message)}</div>`).join('')}`;
        }
      }

      async function runCron() {
        if (mode !== 'cron') return;
        const status = ctx.q('#cal-cron-status');
        const out = ctx.q('#cal-cron-out');
        if (!status || !out) return;
        const seq = ++cronSeq;
        const { expression, timeZone } = currentCronPayload();
        status.innerHTML = '<div class="tb-muted tb-small">正在解析…</div>';
        try {
          const diag = await ctx.call('calendar.cron.diagnose', { expression, timeZone });
          if (seq !== cronSeq || mode !== 'cron' || !ctx.q('#cal-cron-status')) return;
          renderCronDiagnostic(diag, status);
          if (!diag.valid) {
            out.innerHTML = '';
            return;
          }
          const result = await ctx.call('calendar.cron', { expression, timeZone, count: 6 });
          if (seq !== cronSeq || mode !== 'cron' || !ctx.q('#cal-cron-out')) return;
          renderCronRuns(result, out);
        } catch (error) {
          if (seq !== cronSeq || !ctx.q('#cal-cron-status')) return;
          status.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
          out.innerHTML = '';
        }
      }

      function renderCronRuns(result, out) {
        const fieldRows = result.fields.map((field) => `<tr><td>${esc(field.field)}</td><td class="tb-mono">${esc(field.raw)}</td><td class="tb-mono tb-break">${esc(field.expanded)}</td><td class="tb-muted tb-small">${esc(field.range)}</td></tr>`).join('');
        const runRows = result.runs.map((run, index) => {
          const localText = formatLocalTime(new Date(run.iso));
          return `<div class="cal-run">
            <span class="cal-run-index">${index + 1}</span>
            <div class="cal-run-body">
              <div class="cal-run-time tb-mono">${esc(run.local)}</div>
              <div class="tb-muted tb-small">${esc(run.zone)} · ${esc(run.relative)} · 本机 ${esc(localText)}</div>
            </div>
            <button type="button" class="secondary mini" data-copy-run="${esc(run.local)}">复制</button>
          </div>`;
        }).join('');
        out.innerHTML = `
          <div class="tb-section-title">未来 ${result.runs.length} 次 · ${esc(result.timeZoneLabel)} · <span class="tb-mono">${esc(result.expression)}</span></div>
          <div class="cal-run-list">${runRows || '<div class="tb-empty">未来 30 年内没有匹配的触发时间</div>'}</div>
          <details class="cal-cron-details">
            <summary>字段展开与取值范围</summary>
            <table class="tb-table">
              <thead><tr><th>字段</th><th>输入</th><th>展开值</th><th>范围</th></tr></thead>
              <tbody>${fieldRows}</tbody>
            </table>
          </details>`;
        for (const button of out.querySelectorAll('[data-copy-run]')) {
          button.onclick = () => ctx.copyText(button.dataset.copyRun);
        }
      }

      function setField(id, value) {
        const element = ctx.q(id);
        if (element) element.value = value;
      }

      function splitFields() {
        let expression = ctx.q('#cal-cron-expr').value.trim();
        if (!expression) {
          ctx.notify('请先填写 Cron 表达式', true);
          return;
        }
        if (expression.startsWith('@')) {
          const key = expression.split(/\s+/)[0].toLowerCase();
          const macro = cronMeta && cronMeta.macros ? cronMeta.macros.find((item) => item.key === key) : null;
          if (!macro) {
            ctx.notify('宏尚未加载或无法识别，无法拆分', true);
            return;
          }
          expression = macro.expression;
        }
        const parts = expression.split(/\s+/).filter(Boolean);
        let second = '';
        let rest = parts;
        if (parts.length === 6) {
          second = parts[0];
          rest = parts.slice(1);
        }
        if (rest.length !== 5) {
          ctx.notify('只能拆分 5 或 6 段的表达式', true);
          return;
        }
        setField('#cal-cron-sec', second);
        setField('#cal-cron-min', rest[0]);
        setField('#cal-cron-hour', rest[1]);
        setField('#cal-cron-day', rest[2]);
        setField('#cal-cron-month', rest[3]);
        setField('#cal-cron-week', rest[4]);
        persistPrefs();
        ctx.notify('已拆分到逐字段');
      }

      function joinFields() {
        const fields = ['#cal-cron-min', '#cal-cron-hour', '#cal-cron-day', '#cal-cron-month', '#cal-cron-week']
          .map((id) => (ctx.q(id) ? ctx.q(id).value.trim() : ''));
        const second = ctx.q('#cal-cron-sec') ? ctx.q('#cal-cron-sec').value.trim() : '';
        if (fields.some((value) => !value)) {
          ctx.notify('分 / 时 / 日 / 月 / 周都有值才能拼装（秒可留空）', true);
          return;
        }
        const expression = (second ? [second, ...fields] : fields).join(' ');
        ctx.q('#cal-cron-expr').value = expression;
        persistPrefs();
        runCron();
      }

      async function buildCronFromForm() {
        try {
          const result = await ctx.call('calendar.cron.build', {
            period: ctx.q('#cal-cron-period').value,
            interval: Number(ctx.q('#cal-cron-interval').value),
            minute: Number(ctx.q('#cal-cron-gminute').value),
            hour: Number(ctx.q('#cal-cron-ghour').value),
            weekday: Number(ctx.q('#cal-cron-gweekday').value),
            dayOfMonth: Number(ctx.q('#cal-cron-gdom').value),
          });
          if (!result.valid) {
            ctx.notify(result.error || '生成的表达式不合法', true);
            return;
          }
          ctx.q('#cal-cron-expr').value = result.expression;
          genPreviewExpression = result.expression;
          splitFields();
          persistPrefs();
          runCron();
        } catch (error) {
          ctx.notify(error.message || String(error), true);
        }
      }

      function cronFieldExpression(key, value) {
        if (key === 'sec') return `${value} * * * * *`;
        if (key === 'min') return `${value} * * * *`;
        if (key === 'hour') return `* ${value} * * *`;
        if (key === 'day') return `* * ${value} * *`;
        if (key === 'month') return `* * * ${value} *`;
        return `* * * * ${value}`;
      }
      async function validateCronFieldInputs() {
        if (mode !== 'cron' || !ctx.q('#cal-cron-fields')) return;
        await Promise.all(CRON_FIELD_SPECS.map(async (spec) => {
          const input = ctx.q(`#${spec.id}`);
          if (!input) return;
          const field = input.closest('[data-cron-field]');
          const hint = field ? field.querySelector('[data-cron-hint]') : null;
          const value = input.value.trim();
          if (spec.key === 'sec' && !value) {
            input.classList.remove('tb-error');
            if (field) field.classList.remove('cal-cron-invalid');
            if (hint) { hint.textContent = `范围：${spec.range}`; hint.classList.remove('tb-error'); }
            return;
          }
          if (!value) {
            input.classList.add('tb-error');
            if (field) field.classList.add('cal-cron-invalid');
            if (hint) { hint.textContent = `错误：不能为空（${spec.range}）`; hint.classList.add('tb-error'); }
            return;
          }
          let error = '';
          try {
            const diag = await ctx.call('calendar.cron.diagnose', { expression: cronFieldExpression(spec.key, value), timeZone: 'local' });
            if (!diag.valid) error = diag.error || (Array.isArray(diag.fieldErrors) && diag.fieldErrors[0]) || '字段不合法';
          } catch (err) { error = err.message || String(err); }
          input.classList.toggle('tb-error', Boolean(error));
          if (field) field.classList.toggle('cal-cron-invalid', Boolean(error));
          if (hint) {
            hint.textContent = error ? `错误：${error}` : `范围：${spec.range}`;
            hint.classList.toggle('tb-error', Boolean(error));
          }
        }));
      }
      function scheduleCronFieldValidation() {
        clearTimeout(cronFieldTimer);
        cronFieldTimer = setTimeout(() => { cronFieldTimer = null; validateCronFieldInputs(); }, 380);
      }
      function syncPeriodGenerator() {
        if (mode !== 'cron' || !ctx.q('#cal-cron-period')) return;
        const period = ctx.q('#cal-cron-period').value || 'everyNMinutes';
        const show = {
          interval: period === 'everyNMinutes',
          minute: period !== 'everyNMinutes',
          hour: ['daily', 'weekly', 'monthly', 'workdays'].includes(period),
          weekday: period === 'weekly',
          dom: period === 'monthly'
        };
        for (const [key, visible] of Object.entries(show)) {
          const field = ctx.q(`[data-gen-field="${key}"]`);
          if (field) field.classList.toggle('tb-hidden', !visible);
        }
      }
      async function updateCronGenPreview() {
        if (mode !== 'cron' || !ctx.q('#cal-cron-gen-preview')) return;
        syncPeriodGenerator();
        const seq = ++genPreviewSeq;
        try {
          const result = await ctx.call('calendar.cron.build', {
            period: ctx.q('#cal-cron-period') ? ctx.q('#cal-cron-period').value : 'everyNMinutes',
            interval: Number(ctx.q('#cal-cron-interval').value),
            minute: Number(ctx.q('#cal-cron-gminute').value),
            hour: Number(ctx.q('#cal-cron-ghour').value),
            weekday: Number(ctx.q('#cal-cron-gweekday').value),
            dayOfMonth: Number(ctx.q('#cal-cron-gdom').value),
          });
          if (seq !== genPreviewSeq || mode !== 'cron' || !ctx.q('#cal-cron-gen-preview')) return;
          const preview = ctx.q('#cal-cron-gen-preview');
          if (!result.valid) {
            genPreviewExpression = '';
            preview.innerHTML = `<span class="tb-error">${esc(result.error || '表达式不合法')}</span>`;
            return;
          }
          genPreviewExpression = result.expression;
          let description = '';
          try {
            const diag = await ctx.call('calendar.cron.diagnose', { expression: result.expression, timeZone: 'local' });
            if (seq === genPreviewSeq && diag.valid) description = diag.description || '';
          } catch { /* 忽略描述失败 */ }
          if (seq !== genPreviewSeq || !ctx.q('#cal-cron-gen-preview')) return;
          preview.innerHTML = `预览：<code class="tb-mono">${esc(result.expression)}</code>${description ? ` · ${esc(description)}` : ''}`;
        } catch (error) {
          if (seq === genPreviewSeq) {
            genPreviewExpression = '';
            const preview = ctx.q('#cal-cron-gen-preview');
            if (preview) preview.innerHTML = `<span class="tb-error">${esc(error.message || String(error))}</span>`;
          }
        }
      }
      function scheduleGenPreview() {
        clearTimeout(genPreviewTimer);
        genPreviewTimer = setTimeout(() => { genPreviewTimer = null; updateCronGenPreview(); }, 160);
      }
      function useGeneratedCron() {
        if (!genPreviewExpression) { ctx.notify('先生成一条合法的表达式', true); return; }
        ctx.q('#cal-cron-expr').value = genPreviewExpression;
        splitFields();
        persistPrefs();
        runCron();
      }

      async function loadCrontab() {
        const out = ctx.q('#cal-cron-crontab-out');
        if (!out) return;
        out.innerHTML = '<div class="tb-muted tb-small">正在读取本机 crontab…</div>';
        try {
          const result = await ctx.call('calendar.cron.crontab', {});
          if (!ctx.q('#cal-cron-crontab-out')) return;
          const entries = Array.isArray(result.entries) ? result.entries : [];
          const detailed = await Promise.all(entries.map(async (entry) => {
            let description = '';
            if (entry.expression) {
              try {
                const diag = await ctx.call('calendar.cron.diagnose', { expression: entry.expression, timeZone: 'local' });
                description = diag.valid ? (diag.description || '') : '解析不了';
              } catch { description = '解析不了'; }
            }
            return { ...entry, description };
          }));
          const rows = detailed.map((entry) => `<tr>
            <td>${entry.enabled === false ? '<span class="tb-tag">停用</span> ' : ''}<span class="tb-mono tb-break">${esc(entry.expression)}</span>${entry.description ? `<div class="tb-muted tb-small">${esc(entry.description)}</div>` : ''}</td>
            <td class="tb-mono tb-break">${esc(entry.command)}${entry.raw ? `<div class="tb-muted tb-small tb-mono">${esc(entry.raw)}</div>` : ''}</td>
            <td>${entry.raw ? `<button type="button" class="secondary mini" data-copy-cron="${esc(entry.raw)}">复制整行</button>` : ''}</td>
          </tr>`).join('');
          out.innerHTML = `
            ${result.error ? `<div class="tb-note">${esc(result.error)}</div>` : ''}
            ${entries.length ? `<table class="tb-table"><thead><tr><th>时间表达式 / 描述</th><th>命令</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table>` : (result.error ? '' : '<div class="tb-empty">这个用户还没有 crontab 条目</div>')}`;
          for (const button of out.querySelectorAll('[data-copy-cron]')) {
            button.onclick = () => ctx.copyText(button.dataset.copyCron, '已复制整行');
          }
        } catch (error) {
          out.innerHTML = `<div class="tb-error">${esc(error.message || String(error))}</div>`;
        }
      }

      /* ============================ 入口 ============================ */

      function renderMode() {
        if (mode === 'convert') convertView();
        else if (mode === 'calc') calcView();
        else cronView();
      }

      renderMode();
    },
  });
})();
