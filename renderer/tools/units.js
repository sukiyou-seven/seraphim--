(function () {
  if (!document.getElementById('tb-generator-units-css')) {
    const link = document.createElement('link');
    link.id = 'tb-generator-units-css';
    link.rel = 'stylesheet';
    link.href = 'tools/tool-generator-units.css';
    document.head.appendChild(link);
  }

  Toolbox.registerTool({
    id: 'units', group: '开发与计算', title: '单位换算',
    subtitle: '物理量单位互转，以及鞋码 / 服装尺码交互对照（7 张表）。',
    mount(root, ctx) {
      const { esc } = ctx;
      const PREFS_KEY = 'seraphim.units.prefs';
      function readPrefs() {
        try {
          const raw = localStorage.getItem(PREFS_KEY);
          const data = raw ? JSON.parse(raw) : {};
          return data && typeof data === 'object' ? data : {};
        } catch (error) { return {}; }
      }
      let prefs = readPrefs();
      const initialMode = prefs.mode === 'size' ? 'size' : 'convert';
      root.innerHTML = `
        <div class="tb-page">
          ${ToolUI.seg('un-mode', [['convert', '单位换算'], ['size', '尺码换算']], initialMode)}
          <div id="un-convert-view" class="tb-page ${initialMode === 'size' ? 'tb-hidden' : ''}">
            <div class="tb-card">
              <div class="tb-field-row">
                <div class="tb-field"><label>类别</label><select id="un-category"></select></div>
                <div class="tb-field"><label>源单位</label><select id="un-from"></select></div>
                <div class="tb-field"><label>数值（可带单位，如 10 km、5 GB）</label><input id="un-input" value="1"></div>
                <div class="tb-field"><label>过滤结果（名称 / 符号 / id）</label><input id="un-keyword" placeholder="如 米、km、byte"></div>
              </div>
              <div class="tb-toolbar" style="margin-top:12px">
                <button type="button" id="un-run">换算</button>
                <button type="button" id="un-swap" class="secondary">互换单位</button>
                <span id="un-hint" class="tb-note"></span>
              </div>
            </div>
            <div id="un-result" class="tb-card tb-hidden">
              <div class="tb-card-head">
                <h2 id="un-title"></h2>
                <button type="button" id="un-copy-all" class="secondary">复制全部结果</button>
              </div>
              <div id="un-rows"></div>
            </div>
          </div>
          <div id="un-size-view" class="tb-page ${initialMode === 'size' ? '' : 'tb-hidden'}">
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>尺码对照表</h2>
                <span class="tb-note">表里高亮的列是量出来的净尺寸，其余是各家自己定的标号。</span>
              </div>
              <div id="un-size-charts"></div>
            </div>
            <div class="tb-card">
              <div class="tb-card-head"><h2>我拿的是哪个码</h2></div>
              <div class="tb-toolbar">
                <select id="un-size-column" class="tgu-size-column"></select>
                <input id="un-size-input" class="tb-mono tgu-size-input" placeholder="比如 42">
                <button type="button" id="un-size-clear" class="secondary">清空</button>
              </div>
              <div id="un-size-result" class="tb-note"></div>
            </div>
            <div class="tb-card">
              <div class="tb-card-head">
                <h2 id="un-size-title"></h2>
                <div class="tb-inline">
                  <label class="tb-check"><input type="checkbox" id="un-size-all-columns">显示全部列</label>
                  <button type="button" id="un-size-copy-table" class="secondary">复制表格（TSV）</button>
                </div>
              </div>
              <div id="un-size-table-wrap" class="tb-scroll tgu-size-scroll"></div>
            </div>
            <div class="tb-grid two" id="un-size-refs">
              <div class="tb-card" id="un-size-measure-card"><h2>怎么量</h2><div id="un-size-measure"></div></div>
              <div class="tb-card"><h2>注意事项</h2><div id="un-size-notes"></div></div>
            </div>
          </div>
        </div>`;

      const state = {
        mode: initialMode,
        categories: [], from: '', lastRows: [], lastTitle: '',
        groups: [], charts: [], chart: null,
        queryColumn: '', query: '', showAllColumns: false,
        match: null, matchedChart: '', debounce: null, unitDebounce: null, keywordDebounce: null
      };
      const catSelect = ctx.q('#un-category');
      const fromSelect = ctx.q('#un-from');
      const input = ctx.q('#un-input');
      const keyword = ctx.q('#un-keyword');

      function savePrefs() {
        try {
          localStorage.setItem(PREFS_KEY, JSON.stringify({
            mode: state.mode,
            category: catSelect.value,
            from: state.from || fromSelect.value,
            input: input.value,
            keyword: keyword.value,
            sizeChart: state.chart ? state.chart.id : '',
            sizeColumn: state.queryColumn,
            sizeQuery: sizeInput ? sizeInput.value : state.query,
            sizeShowAll: state.showAllColumns
          }));
        } catch (error) { /* 忽略存储失败 */ }
      }

      function currentCategory() {
        return state.categories.find((item) => item.id === catSelect.value) || state.categories[0];
      }
      function fillFrom() {
        const category = currentCategory();
        if (!category) { fromSelect.innerHTML = ''; return; }
        fromSelect.innerHTML = category.units.map((unit) => `<option value="${esc(unit.id)}">${esc(unit.name)}（${esc(unit.symbol)}）</option>`).join('');
        const wanted = state.from && category.units.some((unit) => unit.id === state.from) ? state.from : (category.units.some((unit) => unit.id === category.base) ? category.base : '');
        if (wanted) fromSelect.value = wanted;
        state.from = fromSelect.value;
        ctx.q('#un-hint').textContent = `共 ${category.units.length} 个单位，标「常用」的优先展示；输入里可直接写单位，例如 1 km。`;
      }
      async function runConvert() {
        try {
          const payload = { category: catSelect.value, from: fromSelect.value, input: input.value, keyword: keyword.value };
          const result = await ctx.call('units.convert', payload);
          if (result.error) {
            ctx.q('#un-result').classList.add('tb-hidden');
            ctx.notify(result.error, true);
            return;
          }
          state.from = result.fromUnit.id;
          if (result.category && catSelect.value !== result.category.id) {
            catSelect.value = result.category.id;
            fillFrom();
          }
          if (fromSelect.value !== state.from) fromSelect.value = state.from;
          state.lastRows = result.rows || [];
          state.lastTitle = `${result.value} ${result.fromUnit.symbol} =`;
          ctx.q('#un-title').textContent = state.lastTitle;
          ctx.q('#un-rows').innerHTML = state.lastRows.length ? `<div class="tb-list">${state.lastRows.map((row, index) => `
            <div class="tb-item ${row.isSource ? 'active' : ''}">
              <div class="grow">
                <div class="tb-item-title">${esc(row.name)} <span class="tb-muted">${esc(row.symbol)}</span>
                  ${row.common ? '<span class="tb-tag">常用</span>' : ''}
                  ${row.isSource ? '<span class="tb-tag good">源单位</span>' : ''}
                  ${row.isBase ? '<span class="tb-tag warn">基准</span>' : ''}
                </div>
                <div class="tb-mono tb-break">${esc(row.formatted)}</div>
                ${row.note ? `<div class="tb-note">${esc(row.note)}</div>` : ''}
              </div>
              <button type="button" class="secondary tgu-copy-row" data-index="${index}">复制</button>
            </div>`).join('')}</div>` : '<div class="tb-empty">没有匹配的单位</div>';
          ctx.q('#un-result').classList.remove('tb-hidden');
          for (const button of ctx.qa('.tgu-copy-row')) {
            ctx.listen(button, 'click', () => {
              const row = state.lastRows[Number(button.dataset.index)];
              if (row) ctx.copyText(`${state.lastTitle} ${row.formatted}`, '已复制这一行');
            });
          }
          savePrefs();
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }
      function detectUnitFromInput() {
        if (state.unitDebounce) clearTimeout(state.unitDebounce);
        state.unitDebounce = setTimeout(async () => {
          state.unitDebounce = null;
          const text = input.value;
          if (!text.trim()) return;
          try {
            const result = await ctx.call('units.parse', { input: text });
            const parsed = result && result.parsed;
            if (!parsed) {
              const hint = ctx.q('#un-hint');
              if (hint && input.value.trim() === text.trim()) hint.textContent = '认不出这个写法；可以写成 10 km、5 GB、3.5 英寸 这样，或从上面的下拉里手动选单位和类别。';
              return;
            }
            const changed = parsed.categoryId !== catSelect.value || parsed.unitId !== fromSelect.value;
            if (!changed) return;
            catSelect.value = parsed.categoryId;
            state.from = parsed.unitId;
            fillFrom();
            fromSelect.value = parsed.unitId;
            state.from = parsed.unitId;
            savePrefs();
            await runConvert();
          } catch (error) { /* 输入尚未成型时忽略 */ }
        }, 180);
      }
      function swapUnit() {
        if (!state.lastRows.length) { runConvert(); return; }
        const currentIndex = state.lastRows.findIndex((row) => row.isSource);
        const next = state.lastRows[(currentIndex + 1) % state.lastRows.length] || state.lastRows[0];
        if (!next || !Number.isFinite(next.value)) return;
        state.from = next.id;
        fromSelect.value = next.id;
        input.value = `${next.value} ${next.symbol}`;
        runConvert();
      }

      // ---------- 尺码换算 ----------
      const sizeChartBox = ctx.q('#un-size-charts');
      const sizeColumnSelect = ctx.q('#un-size-column');
      const sizeInput = ctx.q('#un-size-input');
      const sizeResult = ctx.q('#un-size-result');
      const sizeAll = ctx.q('#un-size-all-columns');
      const sizeTableWrap = ctx.q('#un-size-table-wrap');

      function chartById(id) { return state.charts.find((chart) => chart.id === id) || state.charts[0]; }
      function visibleColumns(chart) {
        return state.showAllColumns ? chart.columns : chart.columns.filter((column) => column.visibleByDefault !== false);
      }
      function rowValue(row, columnId) { return row.values[columnId] ?? '—'; }
      function summaryOf(row, chart) {
        return visibleColumns(chart).map((column) => `${column.title} ${rowValue(row, column.id)}`).join(' · ');
      }
      function rich(text) {
        return esc(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      }
      function renderChartPicker() {
        sizeChartBox.innerHTML = state.groups.map((group) => `
          <div class="tgu-chart-group">
            <div class="tb-section-title">${esc(group.title)}</div>
            <div class="tgu-chips">
              ${state.charts.filter((chart) => chart.group === group.id).map((chart) => `
                <button type="button" class="tgu-chip ${chart.id === state.chart.id ? 'active' : ''}" data-chart="${esc(chart.id)}">${esc(chart.title)}</button>`).join('')}
            </div>
          </div>`).join('');
        for (const button of ctx.qa('.tgu-chip')) {
          ctx.listen(button, 'click', () => selectChart(button.dataset.chart));
        }
      }
      function selectChart(id, options = {}) {
        const chart = chartById(id);
        if (!chart) return;
        state.chart = chart;
        if (!options.restore) {
          state.queryColumn = '';
          state.query = '';
          state.match = null;
          sizeInput.value = '';
        }
        sizeInput.placeholder = chart.inputHint || '比如 42';
        sizeColumnSelect.innerHTML = `<option value="">自动识别</option>` + chart.columns.map((column) => `<option value="${esc(column.id)}">${esc(column.title)}</option>`).join('');
        if (options.restore) {
          state.queryColumn = prefs.sizeColumn || '';
          state.showAllColumns = Boolean(prefs.sizeShowAll);
          state.query = typeof prefs.sizeQuery === 'string' ? prefs.sizeQuery : '';
          sizeInput.value = state.query;
          sizeAll.checked = state.showAllColumns;
          if (!Array.from(sizeColumnSelect.options).some((option) => option.value === state.queryColumn)) state.queryColumn = '';
          sizeColumnSelect.value = state.queryColumn;
        }
        renderChartPicker();
        renderSizeTable();
        if (options.restore && state.query.trim()) refreshMatch();
        else renderSizeResult();
        if (!options.loading) savePrefs();
      }
      function renderSizeResult() {
        const chart = state.chart;
        if (!chart) return;
        if (!state.query.trim()) {
          sizeResult.innerHTML = `<span class="tb-note">填哪个体系的码都行，也可以直接填量出来的净尺寸（写清楚 cm / mm）。带「码」字、带体系前缀（EU42、欧码42）都认。</span>`;
          return;
        }
        const match = state.match && state.matchedChart === chart.id ? state.match : null;
        if (!match) {
          sizeResult.innerHTML = `<div class="tb-note tb-error">认不出「${esc(state.query)}」。试试 42 / EU42 / 265mm / 26.5cm 这样的写法，或者把左边的体系换成你手上那个码的体系。</div>`;
          return;
        }
        const tags = match.byMeasurement
          ? `<span class="tb-tag warn">按 ${esc(match.columnTitle)} 就近落档</span> <span class="tb-tag">净尺寸 ${esc(String(match.row.pivot))}</span>`
          : `<span class="tb-tag good">命中 ${esc(match.columnTitle)}</span>`;
        sizeResult.innerHTML = `
          <div class="tgu-match">
            <div class="tb-inline" style="margin-bottom:8px">${tags}</div>
            <div class="tb-inline">
              <span class="tb-mono tb-break" id="un-size-summary">${esc(match.summary || summaryOf(match.row, chart))}</span>
              <button type="button" class="secondary" id="un-size-copy-summary">复制</button>
            </div>
          </div>`;
        const copyButton = ctx.q('#un-size-copy-summary');
        if (copyButton) ctx.listen(copyButton, 'click', () => ctx.copyText(match.summary || summaryOf(match.row, chart), '已复制换算结果'));
      }
      function renderSizeTable() {
        const chart = state.chart;
        if (!chart) return;
        const columns = visibleColumns(chart);
        const match = state.match && state.matchedChart === chart.id ? state.match : null;
        ctx.q('#un-size-title').textContent = `${chart.title}（${chart.rows.length} 行）`;
        const pivotTitle = (chart.columns.find((column) => column.id === chart.pivotColumnID) || {}).title || '';
        ctx.q('#un-size-measure-card').querySelector('h2').textContent = `怎么量（${pivotTitle}）`;
        sizeTableWrap.innerHTML = `
          <table class="tb-table tgu-size-table">
            <thead><tr>${columns.map((column) => `<th class="${column.isMeasurement ? 'tgu-measure-head' : ''}">${esc(column.title)}</th>`).join('')}<th></th></tr></thead>
            <tbody>${chart.rows.map((row) => `
              <tr class="${match && match.rowId === row.id ? 'tgu-matched-row' : ''}" data-row="${esc(row.id)}">
                ${columns.map((column) => `<td class="tb-mono ${column.id === chart.pivotColumnID ? 'tgu-pivot-cell' : ''}">${esc(rowValue(row, column.id))}</td>`).join('')}
                <td><button type="button" class="secondary tgu-copy-size" data-row="${esc(row.id)}">复制</button></td>
              </tr>`).join('')}
            </tbody>
          </table>`;
        if (match) {
          const matchedRow = sizeTableWrap.querySelector(`tr[data-row="${CSS.escape(match.rowId)}"]`);
          if (matchedRow && typeof matchedRow.scrollIntoView === 'function') matchedRow.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        for (const button of ctx.qa('.tgu-copy-size')) {
          ctx.listen(button, 'click', () => {
            const row = chart.rows.find((item) => item.id === button.dataset.row);
            if (row) ctx.copyText(summaryOf(row, chart), `已复制 ${chart.title} 一行`);
          });
        }
        ctx.q('#un-size-measure').innerHTML = (chart.measure || []).map((item, index) => `
          <div class="tgu-bullet"><span class="tgu-bullet-num">${index + 1}</span><span>${rich(item)}</span></div>`).join('');
        ctx.q('#un-size-notes').innerHTML = (chart.notes || []).map((item) => `
          <div class="tgu-bullet"><span class="tgu-bullet-num">·</span><span>${rich(item)}</span></div>`).join('');
      }
      function refreshMatch() {
        const chart = state.chart;
        if (!chart) return;
        const text = sizeInput.value;
        state.query = text;
        savePrefs();
        if (!text.trim()) {
          state.match = null;
          state.matchedChart = chart.id;
          renderSizeResult();
          renderSizeTable();
          return;
        }
        ctx.call('units.sizeMatch', {
          chart: chart.id, input: text, column: state.queryColumn || undefined, showAllColumns: state.showAllColumns
        }).then((result) => {
          if (state.chart.id !== chart.id) return;
          state.match = result.match || null;
          state.matchedChart = chart.id;
          renderSizeResult();
          renderSizeTable();
        }).catch((error) => {
          state.match = null;
          state.matchedChart = chart.id;
          renderSizeResult();
          ctx.notify(error.message || String(error), true);
        });
      }
      function scheduleMatch() {
        if (state.debounce) clearTimeout(state.debounce);
        state.debounce = setTimeout(() => { state.debounce = null; refreshMatch(); }, 120);
        ctx.onCleanup(() => { if (state.debounce) clearTimeout(state.debounce); });
      }
      function copyTable() {
        const chart = state.chart;
        if (!chart) return;
        const columns = visibleColumns(chart);
        const header = columns.map((column) => column.title).join('\t');
        const body = chart.rows.map((row) => columns.map((column) => rowValue(row, column.id)).join('\t')).join('\n');
        ctx.copyText(`${header}\n${body}`, `已复制 ${chart.title}（制表符分隔，可直接贴进表格）`);
      }

      ctx.listen(catSelect, 'change', () => { state.from = ''; fillFrom(); savePrefs(); runConvert(); });
      ctx.listen(fromSelect, 'change', () => { state.from = fromSelect.value; savePrefs(); runConvert(); });
      ctx.listen(input, 'input', () => { savePrefs(); detectUnitFromInput(); });
      ctx.listen(input, 'keydown', (event) => { if (event.key === 'Enter') runConvert(); });
      ctx.listen(keyword, 'input', () => {
        savePrefs();
        if (state.keywordDebounce) clearTimeout(state.keywordDebounce);
        state.keywordDebounce = setTimeout(() => { state.keywordDebounce = null; runConvert(); }, 160);
      });
      ctx.listen(keyword, 'keydown', (event) => { if (event.key === 'Enter') runConvert(); });
      ctx.listen(ctx.q('#un-run'), 'click', runConvert);
      ctx.listen(ctx.q('#un-swap'), 'click', swapUnit);
      ctx.listen(ctx.q('#un-copy-all'), 'click', () => {
        if (!state.lastRows.length) { ctx.notify('还没有换算结果', true); return; }
        ctx.copyText([state.lastTitle, ...state.lastRows.map((row) => `${row.name}（${row.symbol}）: ${row.formatted}`)].join('\n'), '已复制全部换算结果');
      });
      ctx.listen(sizeColumnSelect, 'change', () => { state.queryColumn = sizeColumnSelect.value; savePrefs(); refreshMatch(); });
      ctx.listen(sizeInput, 'input', scheduleMatch);
      ctx.listen(ctx.q('#un-size-clear'), 'click', () => { sizeInput.value = ''; savePrefs(); refreshMatch(); sizeInput.focus(); });
      ctx.listen(sizeAll, 'change', () => { state.showAllColumns = sizeAll.checked; savePrefs(); refreshMatch(); });
      ctx.onCleanup(() => { if (state.unitDebounce) clearTimeout(state.unitDebounce); });
      ctx.listen(ctx.q('#un-size-copy-table'), 'click', copyTable);
      ctx.onCleanup(() => { if (state.unitDebounce) clearTimeout(state.unitDebounce); });
      ctx.onCleanup(() => { if (state.keywordDebounce) clearTimeout(state.keywordDebounce); });

      ToolUI.bindSeg(root, 'un-mode', (mode) => {
        state.mode = mode;
        ctx.q('#un-convert-view').classList.toggle('tb-hidden', mode !== 'convert');
        ctx.q('#un-size-view').classList.toggle('tb-hidden', mode !== 'size');
        if (mode === 'size' && state.chart) sizeInput.focus();
        savePrefs();
      });

      async function load() {
        try {
          const data = await ctx.call('units.categories');
          state.categories = data.categories || [];
          catSelect.innerHTML = state.categories.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');
          if (prefs.category && state.categories.some((item) => item.id === prefs.category)) catSelect.value = prefs.category;
          state.from = typeof prefs.from === 'string' ? prefs.from : '';
          if (typeof prefs.keyword === 'string') keyword.value = prefs.keyword;
          if (typeof prefs.input === 'string' && prefs.input !== '') input.value = prefs.input;
          fillFrom();
          const sizeData = await ctx.call('units.sizes');
          state.groups = sizeData.groups || [];
          state.charts = sizeData.charts || [];
          if (state.charts.length) {
            const savedChart = state.charts.some((chart) => chart.id === prefs.sizeChart) ? prefs.sizeChart : state.charts[0].id;
            selectChart(savedChart, { restore: true, loading: true });
          }
          savePrefs();
          await runConvert();
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }
      load();
    }
  });
})();
