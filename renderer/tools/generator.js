(function () {
  if (!document.getElementById('tb-generator-units-css')) {
    const link = document.createElement('link');
    link.id = 'tb-generator-units-css';
    link.rel = 'stylesheet';
    link.href = 'tools/tool-generator-units.css';
    document.head.appendChild(link);
  }

  const TABS = [
    ['faker', '假数据'], ['uuid', 'UUID'], ['passphrase', '短语密码'],
    ['pin', 'PIN 码'], ['short', '短 ID'], ['snowflake', '雪花 ID']
  ];
  const UUID_VERSIONS = [
    { id: 'v1', title: 'v1 时间 + MAC' }, { id: 'v3', title: 'v3 名字散列（MD5）' },
    { id: 'v4', title: 'v4 随机' }, { id: 'v5', title: 'v5 名字散列（SHA-1）' },
    { id: 'v6', title: 'v6 时间重排' }, { id: 'v7', title: 'v7 Unix 毫秒 + 随机' }
  ];
  const UUID_NS_OPTIONS = [
    ['dns', 'DNS（标准）'], ['url', 'URL（标准）'], ['oid', 'OID（标准）'],
    ['x500', 'X.500（标准）'], ['custom', '自定义 UUID…']
  ];
  const SEPARATORS = [
    ['-', '短横线 -'], ['_', '下划线 _'], ['.', '点 .'], [' ', '空格'], ['', '不留分隔']
  ];
  const WORDLISTS = [
    ['chinese', '中文常用词'], ['pinyin', '拼音'], ['english', '英文短词']
  ];
  const PREFS_KEY = 'seraphim.generator.prefs';
  function readPrefs() {
    try {
      const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) { return {}; }
  }

  Toolbox.registerTool({
    id: 'generator', group: '开发与计算', title: '生成器',
    subtitle: '假数据、UUID、短语密码、PIN、短 ID 与雪花 ID 一页搞定。',
    mount(root, ctx) {
      const { esc } = ctx;
      const prefs = readPrefs();
      const savedTab = TABS.some(([id]) => id === prefs.tab) ? prefs.tab : 'faker';
      const state = {
        tab: savedTab, faker: null, uuid: null, passphrase: null, pin: null,
        short: null, snowflake: null, decode: null, parse: null, passphraseMeta: null
      };
      root.innerHTML = `
        <div class="tb-page">
          <div class="tb-card tgu-hero">
            <div class="tb-card-head">
              <div>
                <h2>生成器</h2>
                <div class="tb-note">生成都在本机完成，不联网、不上传。</div>
              </div>
            </div>
            ${ToolUI.seg('gen-tab', TABS, savedTab)}
          </div>

          <div id="gen-pane-faker" class="tb-page tgu-pane">
            <div class="tb-card">
              <div class="tb-field-row">
                <div class="tb-field"><label>类型</label><select id="gen-faker-kind"></select></div>
                <div class="tb-field" id="gen-faker-gender-field"><label>性别</label><select id="gen-faker-gender"></select></div>
                <div class="tb-field" id="gen-faker-carrier-field"><label>运营商</label><select id="gen-faker-carrier"></select></div>
                <div class="tb-field"><label>数量（1–200）</label><input id="gen-faker-count" type="number" min="1" max="200" value="5"></div>
              </div>
              <div class="tb-toolbar" style="margin-top:12px">
                <button type="button" id="gen-faker-run">生成</button>
                <button type="button" id="gen-faker-copy" class="secondary">复制全部</button>
              </div>
              <div id="gen-faker-note" class="tb-note"></div>
            </div>
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>校验身份证号</h2>
                <span class="tb-note">检查位数、生日、校验位，地区码只查前两位省份。</span>
              </div>
              <div class="tb-toolbar">
                <input id="gen-idvalue" class="tb-mono tgu-wide-input" placeholder="粘贴 18 位身份证号">
                <button type="button" id="gen-idvalidate" class="secondary">校验</button>
              </div>
              <div id="gen-idresult" class="tb-note"></div>
            </div>
            <div class="tb-card"><div id="gen-faker-items"></div></div>
          </div>

          <div id="gen-pane-uuid" class="tb-page tgu-pane tb-hidden">
            <div class="tb-card">
              <div class="tb-field-row">
                <div class="tb-field"><label>版本</label><select id="gen-uuid-version"></select></div>
                <div class="tb-field"><label>数量（1–200）</label><input id="gen-uuid-count" type="number" min="1" max="200" value="3"></div>
              </div>
              <div id="gen-uuid-ns-field" class="tb-field-row tb-hidden" style="margin-top:10px">
                <div class="tb-field"><label>命名空间</label><select id="gen-uuid-ns"></select></div>
                <div class="tb-field tb-hidden" id="gen-uuid-custom-fe"><label>自定义命名空间 UUID</label><input id="gen-uuid-custom" class="tb-mono" placeholder="00000000-0000-0000-0000-000000000000"></div>
              </div>
              <div id="gen-uuid-ns-info" class="tb-note" style="margin-top:6px"></div>
              <div class="tb-field tb-hidden" id="gen-uuid-names-field" style="margin-top:10px">
                <label>名字（每行或逗号分隔，可一次算出多个；留空只生成 1 条随机 v3 / v5）</label>
                <textarea id="gen-uuid-names" class="tb-textarea tb-mono" rows="3" placeholder="example.com&#10;www.example.com"></textarea>
              </div>
              <div class="tb-inline tb-wrap" style="margin-top:10px">
                <label class="tb-check" id="gen-uuid-upper-field"><input type="checkbox" id="gen-uuid-upper">大写</label>
                <label class="tb-check"><input type="checkbox" id="gen-uuid-nodash">去掉连字符</label>
                <label class="tb-check tb-hidden" id="gen-uuid-node-field"><input type="checkbox" id="gen-uuid-node">v1 / v6 使用本机 MAC 当节点（默认随机）</label>
              </div>
              <div id="gen-uuid-node-info" class="tb-note" style="margin-top:6px"></div>
              <div class="tb-toolbar" style="margin-top:12px">
                <button type="button" id="gen-uuid-run">生成</button>
                <button type="button" id="gen-uuid-copy" class="secondary">复制全部</button>
                <span id="gen-uuid-note" class="tb-note"></span>
              </div>
            </div>
            <div class="tb-card"><div id="gen-uuid-items"></div></div>
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>解析 / 校验 UUID</h2>
                <span class="tb-note">支持标准 8-4-4-4-12、去横线 32 位、URN 和花括号写法。</span>
              </div>
              <div class="tb-toolbar">
                <input id="gen-uuid-parse-input" class="tb-mono tgu-wide-input" placeholder="粘贴 UUID">
                <button type="button" id="gen-uuid-parse-run" class="secondary">解析</button>
              </div>
              <div id="gen-uuid-parse-result"></div>
            </div>
          </div>

          <div id="gen-pane-passphrase" class="tb-page tgu-pane tb-hidden">
            <div class="tb-card">
              <div class="tb-field-row">
                <div class="tb-field"><label>词表</label><select id="gen-pp-words">${WORDLISTS.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></div>
                <div class="tb-field"><label>词数（3–10）</label><input id="gen-pp-count" type="number" min="3" max="10" value="7"></div>
                <div class="tb-field"><label>分隔符</label><select id="gen-pp-sep">${SEPARATORS.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('')}</select></div>
              </div>
              <div class="tb-inline tb-wrap" style="margin-top:10px">
                <label class="tb-check"><input type="checkbox" id="gen-pp-cap">每个词首字母大写</label>
                <label class="tb-check"><input type="checkbox" id="gen-pp-digits" checked>尾缀两位数字</label>
                <label class="tb-check"><input type="checkbox" id="gen-pp-symbol">尾缀一个符号</label>
              </div>
              <div class="tb-toolbar" style="margin-top:12px">
                <button type="button" id="gen-pp-run">生成</button>
                <button type="button" id="gen-pp-copy" class="secondary">复制密码</button>
              </div>
              <div class="tb-note" id="gen-pp-list-note"></div>
            </div>
            <div class="tb-card"><div id="gen-pp-result"></div></div>
          </div>

          <div id="gen-pane-pin" class="tb-page tgu-pane tb-hidden">
            <div class="tb-card">
              <div class="tb-field-row">
                <div class="tb-field"><label>位数</label><select id="gen-pin-length"></select></div>
                <div class="tb-field"><label>数量（1–100）</label><select id="gen-pin-count"></select></div>
              </div>
              <div class="tb-toolbar" style="margin-top:12px">
                <button type="button" id="gen-pin-run">生成</button>
                <button type="button" id="gen-pin-copy" class="secondary">复制全部</button>
              </div>
              <div id="gen-pin-note" class="tb-note"></div>
              <div id="gen-pin-guidance"></div>
            </div>
            <div class="tb-card"><div id="gen-pin-items"></div></div>
          </div>

          <div id="gen-pane-short" class="tb-page tgu-pane tb-hidden">
            <div class="tb-card">
              <div class="tb-field-row">
                <div class="tb-field"><label>样式</label><select id="gen-short-style"></select></div>
                <div class="tb-field"><label>长度</label><input id="gen-short-length" type="number" min="4" max="64" value="12"></div>
                <div class="tb-field"><label>数量（1–1000）</label><input id="gen-short-count" type="number" min="1" max="1000" value="10"></div>
              </div>
              <div class="tb-toolbar" style="margin-top:12px">
                <button type="button" id="gen-short-run">生成</button>
                <button type="button" id="gen-short-copy" class="secondary">复制全部</button>
                <span id="gen-short-note" class="tb-note"></span>
              </div>
            </div>
            <div class="tb-card"><div id="gen-short-items"></div></div>
          </div>

          <div id="gen-pane-snowflake" class="tb-page tgu-pane tb-hidden">
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>雪花 ID 配置</h2>
                <span class="tb-note">位宽决定三段怎么切，换配置后解码也跟着这套配置走。</span>
              </div>
              <div class="tb-field-row">
                <div class="tb-field"><label>预设</label><select id="gen-sf-preset"></select></div>
                <div class="tb-field"><label>纪元 epoch（毫秒时间戳）</label><input id="gen-sf-epoch" class="tb-mono" inputmode="numeric"><span id="gen-sf-epoch-date" class="tb-note"></span></div>
                <div class="tb-field"><label>机器位 + 序列位 =</label><span id="gen-sf-bits-sum" class="tb-mono tgu-bits-sum"></span></div>
              </div>
              <div id="gen-sf-meta" class="tb-note" style="margin-top:8px"></div>
              <div class="tb-field-row" style="margin-top:10px">
                <div class="tb-field"><label>机器号位宽</label><input id="gen-sf-machine-bits" type="number" min="1" max="40"></div>
                <div class="tb-field"><label>序列号位宽</label><input id="gen-sf-seq-bits" type="number" min="1" max="40"></div>
                <div class="tb-field"><label>机器号</label><input id="gen-sf-machine" type="number" min="0"></div>
              </div>
              <div class="tb-field-row" style="margin-top:10px">
                <div class="tb-field"><label>时间戳（留空 = 现在）</label><input id="gen-sf-timestamp" class="tb-mono" inputmode="numeric" placeholder="毫秒"></div>
                <div class="tb-field"><label>起始序列号（留空 = 0）</label><input id="gen-sf-sequence" type="number" min="0" value="0"></div>
                <div class="tb-field"><label>数量（1–100）</label><input id="gen-sf-count" type="number" min="1" max="100" value="1"></div>
              </div>
              <div class="tb-toolbar" style="margin-top:12px">
                <button type="button" id="gen-sf-run">生成</button>
                <button type="button" id="gen-sf-copy" class="secondary">复制 ID</button>
                <span id="gen-sf-note" class="tb-note"></span>
              </div>
            </div>
            <div class="tb-card"><div id="gen-sf-result"></div></div>
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>解码</h2>
                <span class="tb-note">按上面的纪元与位宽配置解码；预设不同的话记得先切上面的预设。</span>
              </div>
              <div class="tb-toolbar">
                <input id="gen-sf-decode-input" class="tb-mono tgu-wide-input" placeholder="粘贴雪花 ID（十进制）">
                <button type="button" id="gen-sf-decode-run" class="secondary">解码</button>
              </div>
              <div id="gen-sf-decode-result"></div>
            </div>
          </div>
        </div>`;

      const el = (selector) => ctx.q(selector);
      const val = (selector) => { const node = el(selector); return node ? node.value : ''; };
      const num = (selector, fallback) => {
        const text = String(val(selector)).trim();
        const parsed = Number(text);
        return text === '' || !Number.isFinite(parsed) ? fallback : parsed;
      };
      const flag = (selector) => !!(el(selector) && el(selector).checked);

      // ---------- 面板设置持久化 ----------
      function savePrefs() {
        const data = { tab: state.tab };
        for (const node of root.querySelectorAll('input[id], select[id], textarea[id]')) {
          if (!node.id) continue;
          data[node.id] = node.type === 'checkbox' || node.type === 'radio' ? node.checked : node.value;
        }
        try { localStorage.setItem(PREFS_KEY, JSON.stringify(data)); } catch (error) { /* 忽略存储失败 */ }
      }
      function restoreControls() {
        for (const node of root.querySelectorAll('input[id], select[id], textarea[id]')) {
          if (!node.id || !Object.prototype.hasOwnProperty.call(prefs, node.id)) continue;
          const value = prefs[node.id];
          if (node.type === 'checkbox' || node.type === 'radio') node.checked = !!value;
          else if (node.tagName === 'SELECT') {
            const wanted = String(value);
            if (Array.from(node.options).some((option) => option.value === wanted)) node.value = wanted;
          } else node.value = String(value);
        }
      }
      function applyPrefs() {
        restoreControls();
        updateFakerFields();
        updateUuidFields();
        updateSfSum();
        if (shortMeta) {
          updateShortLength();
          if (Object.prototype.hasOwnProperty.call(prefs, 'gen-short-length') && el('#gen-short-length') && !el('#gen-short-length').disabled) {
            el('#gen-short-length').value = String(prefs['gen-short-length']);
          }
        }
        refreshPassphraseNote();
        for (const [id] of TABS) el(`#gen-pane-${id}`).classList.toggle('tb-hidden', id !== state.tab);
        const seg = el('#gen-tab');
        if (seg) for (const button of seg.querySelectorAll('button[data-value]')) button.classList.toggle('active', button.dataset.value === state.tab);
      }
      function appendEntryActions(container, entries, buildActions) {
        const rows = container.querySelectorAll('.tb-list-slot .tb-item .tb-inline');
        rows.forEach((row, index) => {
          const entry = entries[index];
          if (!entry) return;
          for (const action of buildActions(entry, index) || []) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'secondary tgu-mini';
            button.textContent = action.label;
            ctx.listen(button, 'click', action.onClick);
            row.append(button);
          }
        });
      }

      // ---------- 公共复制/列表工具 ----------
      function copyButton(text, label) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary tgu-mini';
        button.textContent = label || '复制';
        ctx.listen(button, 'click', () => ctx.copyText(text, '已复制'));
        return button;
      }
      function renderCopyableList(container, entries, renderLabel) {
        container.innerHTML = '';
        if (!entries.length) {
          container.innerHTML = '<div class="tb-empty">还没有结果</div>';
          return;
        }
        const list = document.createElement('div');
        list.className = 'tb-list';
        for (const entry of entries) {
          const item = document.createElement('div');
          item.className = 'tb-item';
          const grow = document.createElement('div');
          grow.className = 'grow';
          grow.innerHTML = renderLabel(entry);
          const row = document.createElement('div');
          row.className = 'tb-inline';
          row.append(grow, copyButton(entry.value, entry.copyLabel));
          item.append(row);
          list.append(item);
        }
        container.append(list);
      }
      function renderItems(container, entries, renderLabel, copyAllText) {
        container.innerHTML = `
          <div class="tb-card-head">
            <h2>结果（${entries.length} 条）</h2>
            <button type="button" class="secondary tgu-copy-all">复制全部</button>
          </div>
          <div class="tb-list-slot"></div>`;
        renderCopyableList(container.querySelector('.tb-list-slot'), entries, renderLabel);
        const all = container.querySelector('.tgu-copy-all');
        ctx.listen(all, 'click', () => ctx.copyText(copyAllText, '已复制全部'));
      }
      function showError(container, message) {
        container.innerHTML = `<div class="tb-empty tb-error">${esc(message)}</div>`;
      }

      // ---------- 假数据 ----------
      function updateFakerFields() {
        const kind = val('#gen-faker-kind');
        const meta = state.faker && state.faker.kinds ? state.faker.kinds.find((item) => item.id === kind) : null;
        const supportsGender = meta ? meta.supportsGender : kind !== 'address' && kind !== 'company';
        const supportsCarrier = kind === 'phone';
        el('#gen-faker-gender-field').classList.toggle('tb-hidden', !supportsGender);
        el('#gen-faker-carrier-field').classList.toggle('tb-hidden', !supportsCarrier);
        el('#gen-faker-note').textContent = meta ? `${meta.label}：${meta.note}` : '';
        el('#gen-faker-gender').disabled = !supportsGender;
        el('#gen-faker-carrier').disabled = !supportsCarrier;
      }
      async function loadFakerOptions() {
        const data = await ctx.call('generator.faker', { kind: 'idCard', count: num('#gen-faker-count', 5) });
        state.faker = data;
        el('#gen-faker-kind').innerHTML = data.kinds.map((item) => `<option value="${esc(item.id)}">${esc(item.title)}</option>`).join('');
        el('#gen-faker-gender').innerHTML = data.genders.map((item) => `<option value="${esc(item.id)}">${esc(item.title)}</option>`).join('');
        el('#gen-faker-carrier').innerHTML = data.carriers.map((item) => `<option value="${esc(item.id)}">${esc(item.title)}</option>`).join('');
        updateFakerFields();
        renderFakerItems(data.items);
      }
      let fakerItems = [];
      function renderFakerItems(items) {
        fakerItems = items || [];
        if (!fakerItems.length) { el('#gen-faker-items').innerHTML = ''; return; }
        renderItems(el('#gen-faker-items'), fakerItems, (item) => `
          <div class="tb-item-title">${esc(item.label || '')}</div>
          <div class="tb-mono tb-break">${esc(item.value)}</div>
          ${item.detail ? `<div class="tb-note">${esc(item.detail)}</div>` : ''}`,
        fakerItems.map((item) => item.value).join('\n'));
      }
      async function runFaker() {
        try {
          const kind = val('#gen-faker-kind');
          const payload = {
            kind, count: num('#gen-faker-count', 5),
            gender: val('#gen-faker-gender'), carrier: val('#gen-faker-carrier')
          };
          const data = await ctx.call('generator.faker', payload);
          renderFakerItems(data.items);
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }
      async function validateId() {
        const target = el('#gen-idresult');
        try {
          const data = await ctx.call('generator.faker.validateIdCard', { value: val('#gen-idvalue') });
          target.innerHTML = data.valid
            ? `<span class="tb-tag good">校验通过</span> ${esc(data.value)}（${data.length} 位）`
            : `<span class="tb-tag bad">校验不通过</span> ${esc(data.value)}（${data.length} 位）`;
        } catch (error) {
          target.innerHTML = `<span class="tb-tag bad">出错</span> ${esc(error.message || String(error))}`;
        }
      }

      // ---------- UUID ----------
      function uuidVersion() { return val('#gen-uuid-version'); }
      function updateUuidFields() {
        const version = uuidVersion();
        const hashed = version === 'v3' || version === 'v5';
        const timeBased = version === 'v1' || version === 'v6';
        el('#gen-uuid-ns-field').classList.toggle('tb-hidden', !hashed);
        el('#gen-uuid-names-field').classList.toggle('tb-hidden', !hashed);
        el('#gen-uuid-upper-field').classList.toggle('tb-hidden', false);
        el('#gen-uuid-node-field').classList.toggle('tb-hidden', !timeBased);
        el('#gen-uuid-custom-fe').classList.toggle('tb-hidden', val('#gen-uuid-ns') !== 'custom');
        const meta = state.uuid && state.uuid.notes ? state.uuid.notes[version] : '';
        el('#gen-uuid-note').textContent = meta || '';
        el('#gen-uuid-count').disabled = hashed;
        const nsInfo = el('#gen-uuid-ns-info');
        if (nsInfo) {
          if (!hashed) nsInfo.textContent = '';
          else if (val('#gen-uuid-ns') === 'custom') nsInfo.textContent = '自定义命名空间：填任意 UUID（标准、去横线、URN 或花括号写法都可以）。';
          else {
            const nsList = state.uuid && Array.isArray(state.uuid.namespaces) ? state.uuid.namespaces : [];
            const item = nsList.find((entry) => entry.id === val('#gen-uuid-ns'));
            nsInfo.innerHTML = item ? `命名空间 UUID：<code class="tb-mono">${esc(item.uuid)}</code>${item.note ? ` · ${esc(item.note)}` : ''}` : '';
          }
        }
        const nodeInfo = el('#gen-uuid-node-info');
        if (nodeInfo) {
          if (!timeBased) nodeInfo.textContent = '';
          else if (flag('#gen-uuid-node')) {
            nodeInfo.textContent = state.uuidNodeMac
              ? `当前按本机 MAC 生成：${state.uuidNodeMac}`
              : '使用本机 MAC 作为节点（生成一次后显示实际 MAC；找不到网卡时自动退回随机节点）';
          } else nodeInfo.textContent = '随机生成节点（多播位置 1）';
        }
      }
      let uuidEntries = [];
      async function loadUuidMeta() {
        try {
          const data = await ctx.call('generator.uuidVersions');
          state.uuid = data;
          el('#gen-uuid-version').innerHTML = UUID_VERSIONS.map((item) => `<option value="${item.id}">${esc(item.title)}</option>`).join('');
          const namespaceList = Array.isArray(data.namespaces) && data.namespaces.length
            ? data.namespaces.map((item) => `<option value="${esc(item.id)}">${esc(item.title)}（标准）</option>`).join('')
            : UUID_NS_OPTIONS.slice(0, 4).map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join('');
          el('#gen-uuid-ns').innerHTML = `${namespaceList}<option value="custom">自定义 UUID…</option>`;
          updateUuidFields();
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }
      function uuidLabel(entry) {
        return `${entry.name !== null && entry.name !== undefined && entry.name !== '' ? `<div class="tb-note">名字：${esc(entry.name)}</div>` : ''}
          <div class="tb-mono tb-break">${esc(entry.value)}</div>`;
      }
      async function runUuid() {
        try {
          const version = uuidVersion();
          const hashed = version === 'v3' || version === 'v5';
          const namesText = el('#gen-uuid-names').value;
          const payload = {
            version, count: num('#gen-uuid-count', 3),
            uppercase: flag('#gen-uuid-upper'), noHyphen: flag('#gen-uuid-nodash'),
            useRealNode: flag('#gen-uuid-node')
          };
          if (hashed) {
            const nsChoice = val('#gen-uuid-ns');
            payload.namespace = nsChoice === 'custom' ? val('#gen-uuid-custom') : nsChoice;
            const names = namesText.split(/[\r\n,]+/).map((item) => item.trim()).filter((item) => item !== '');
            if (names.length) payload.names = names;
            else payload.count = 1;
          }
          const data = await ctx.call('generator.uuid', payload);
          uuidEntries = data.entries || data.values.map((value) => ({ name: null, value }));
          state.uuidNodeMac = data.nodeMac || null;
          updateUuidFields();
          if (hashed && !uuidEntries.some((entry) => entry.name)) {
            // 随机 v3/v5 没有名字，直接展示结果
          }
          renderItems(el('#gen-uuid-items'), uuidEntries, uuidLabel, uuidEntries.map((entry) => entry.value).join('\n'));
          appendEntryActions(el('#gen-uuid-items'), uuidEntries, (entry) => [{
            label: '解析并回填',
            onClick: () => {
              el('#gen-uuid-parse-input').value = entry.value;
              savePrefs();
              parseUuidFromInput();
              if (el('#gen-uuid-parse-input').scrollIntoView) el('#gen-uuid-parse-input').scrollIntoView({ block: 'nearest' });
            }
          }]);
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }
      function relativeTimeText(milliseconds) {
        const diff = Number(milliseconds) - Date.now();
        const abs = Math.abs(diff);
        const future = diff > 0;
        const units = [['年', 31557600000], ['个月', 2592000000], ['天', 86400000], ['小时', 3600000], ['分钟', 60000], ['秒', 1000]];
        if (abs < 1000) return '就是现在';
        for (const [label, ms] of units) {
          if (abs >= ms) return `${future ? '还有' : '已过去'} ${(abs / ms).toFixed(abs >= ms * 10 ? 0 : 1)} ${label}`;
        }
        return '就是现在';
      }
      function renderParseResult(data) {
        const target = el('#gen-uuid-parse-result');
        if (!data || !data.result) { target.innerHTML = ''; return; }
        const r = data.result;
        const formatRows = [
          ['标准', r.canonical], ['去横线', r.compact], ['URN', r.urn], ['花括号', r.formats ? r.formats.braced : `{${r.canonical}}`]
        ];
        target.innerHTML = `
          <div class="tb-inline" style="margin-top:12px">
            <span class="tb-tag ${r.variantStandard ? 'good' : 'warn'}">${esc(r.versionTitle)}</span>
            <span class="tb-tag">变体：${esc(r.variantTitle)}</span>
            ${r.isNil ? '<span class="tb-tag warn">Nil UUID</span>' : ''}
            ${r.isMax ? '<span class="tb-tag warn">Max UUID</span>' : ''}
            <button type="button" class="secondary tgu-mini" id="gen-uuid-parse-apply">回填生成器</button>
          </div>
          ${r.versionNote ? `<div class="tb-note" style="margin:8px 0">${esc(r.versionNote)}</div>` : ''}
          <div class="tb-kv">
            ${formatRows.map(([label, value]) => `
              <div class="tb-kv-row"><span class="tb-label">${esc(label)}</span>
                <span class="tb-mono tb-break">${esc(value)}</span>
                <button type="button" class="secondary tgu-mini tgu-copy-format" data-value="${esc(value)}">复制</button></div>`).join('')}
            ${r.timestamp ? `<div class="tb-kv-row"><span class="tb-label">时间</span><span class="tb-mono tb-break">${esc(r.timestamp)}</span></div>` : ''}
            ${Number.isFinite(r.timestampMilliseconds) ? `<div class="tb-kv-row"><span class="tb-label">距今</span><span class="tb-mono">${esc(relativeTimeText(r.timestampMilliseconds))}</span></div>` : ''}
            ${r.timestampDetail ? `<div class="tb-kv-row"><span class="tb-label">时间说明</span><span class="tb-note">${esc(r.timestampDetail)}</span></div>` : ''}
            ${r.node ? `<div class="tb-kv-row"><span class="tb-label">节点</span><span class="tb-mono">${esc(r.node)}</span><span class="tb-note">${esc(r.nodeDetail || '')}</span></div>` : ''}
            ${r.clockSequence !== null && r.clockSequence !== undefined ? `<div class="tb-kv-row"><span class="tb-label">时钟序列</span><span class="tb-mono">${esc(String(r.clockSequence))}</span></div>` : ''}
          </div>
          ${r.warnings && r.warnings.length ? `<div class="tgu-warn-box">${r.warnings.map((item) => `<div class="tgu-bullet"><span class="tgu-bullet-num">!</span><span>${esc(item)}</span></div>`).join('')}</div>` : ''}
          <div class="tb-section-title" style="margin-top:12px">位段</div>
          <div class="tb-table-wrap">
            <table class="tb-table">
              <thead><tr><th>字段</th><th>位数</th><th>十六进制</th><th>含义</th></tr></thead>
              <tbody>${(r.fields || []).map((field) => `
                <tr><td>${esc(field.name)}</td><td>${esc(field.bits)}</td><td class="tb-mono">${esc(field.hex)}</td><td>${esc(field.meaning)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>`;
        for (const button of target.querySelectorAll('.tgu-copy-format')) {
          ctx.listen(button, 'click', () => ctx.copyText(button.dataset.value, '已复制'));
        }
        const apply = el('#gen-uuid-parse-apply');
        if (apply) ctx.listen(apply, 'click', () => {
          const versionValue = `v${r.version}`;
          if (!['v1', 'v3', 'v4', 'v5', 'v6', 'v7'].includes(versionValue)) {
            ctx.notify('这个 UUID 版本不在生成器支持范围内', true);
            return;
          }
          el('#gen-uuid-version').value = versionValue;
          updateUuidFields();
          savePrefs();
          ctx.notify(`已把生成器回填为 ${r.versionTitle}`);
        });
      }
      async function parseUuidFromInput() {
        try {
          const data = await ctx.call('generator.uuid.parse', { value: val('#gen-uuid-parse-input') });
          renderParseResult(data);
        } catch (error) {
          el('#gen-uuid-parse-result').innerHTML = `<div class="tb-empty tb-error" style="margin-top:12px">${esc(error.message || String(error))}</div>`;
        }
      }

      // ---------- 短语密码 ----------
      function passphraseMetaFor(id) {
        const list = state.passphraseMeta && Array.isArray(state.passphraseMeta.wordlists)
          ? state.passphraseMeta.wordlists : [];
        return list.find((item) => item.id === id) || (state.passphrase && state.passphrase.wordlistInfo) || null;
      }
      function refreshPassphraseNote() {
        const target = el('#gen-pp-list-note');
        if (!target) return;
        const meta = passphraseMetaFor(val('#gen-pp-words'));
        if (!meta) { target.textContent = ''; return; }
        target.innerHTML = `<b>${esc(meta.title)}</b> · ${meta.count} 个词 · 每词约 ${Number(meta.bitsPerWord || 0).toFixed(2)} bit。${esc(meta.note || '')}`;
      }
      async function loadPassphraseMeta() {
        try {
          state.passphraseMeta = await ctx.call('generator.passphraseMeta');
          refreshPassphraseNote();
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }
      function renderPassphrase(data) {
        state.passphrase = data;
        const target = el('#gen-pp-result');
        target.innerHTML = `
          <div class="tgu-output-box">
            <div class="tb-mono tgu-big-text tb-break" id="gen-pp-value">${esc(data.value)}</div>
            <div class="tb-inline" style="margin-top:8px">
              <span class="tb-tag ${data.level && data.level.id === 'weak' ? 'bad' : data.level && (data.level.id === 'thin' || data.level.id === 'fair') ? 'warn' : 'good'}">强度：${esc(data.level ? data.level.title : '')}</span>
              <span class="tb-tag">${data.bits.toFixed(1)} bit</span>
              <span class="tb-tag">${data.wordCount} 词</span>
              <span class="tb-tag">${esc(data.wordlist === 'english' ? '英文短词' : data.wordlist === 'pinyin' ? '拼音' : '中文常用词')}</span>
              ${data.isASCII ? '<span class="tb-tag">纯 ASCII</span>' : '<span class="tb-tag warn">含中文</span>'}
            </div>
            ${data.level && data.level.advice ? `<div class="tb-note" style="margin-top:8px">${esc(data.level.advice)}</div>` : ''}
            ${data.wordlistInfo ? `<div class="tb-note" style="margin-top:8px"><b>${esc(data.wordlistInfo.title)}</b> · ${data.wordlistInfo.count} 个词 · 每词约 ${Number(data.wordlistInfo.bitsPerWord || 0).toFixed(2)} bit${data.wordlistInfo.note ? ` · ${esc(data.wordlistInfo.note)}` : ''}</div>` : ''}
            ${data.usesTailPattern ? `<div class="tb-note" style="margin-top:6px">尾缀模式：${esc(data.tailPattern || '')}${data.tailBits ? `（约 +${Number(data.tailBits).toFixed(2)} bit）` : ''}</div>` : ''}
            ${data.warnings && data.warnings.length ? `<div class="tgu-warn-box" style="margin-top:10px">${data.warnings.map((item) => `<div class="tgu-bullet"><span class="tgu-bullet-num">!</span><span>${esc(item)}</span></div>`).join('')}</div>` : ''}
            ${data.pinyin ? `
              <div class="tb-section-title" style="margin-top:10px">拼音读法</div>
              <div class="tb-inline">
                <span class="tb-mono tb-break" id="gen-pp-pinyin">${esc(data.pinyin)}</span>
                <button type="button" id="gen-pp-copy-pinyin" class="secondary tgu-mini">复制拼音写法</button>
              </div>
              <div class="tb-note">不少网站不接受中文，可以把词换成拼音；念法不变。</div>` : ''}
          </div>
          <div class="tb-section-title" style="margin-top:12px">破解需要多久</div>
          <div class="tb-table-wrap">
            <table class="tb-table">
              <thead><tr><th>场景</th><th>每秒尝试</th><th>全部试完约</th><th></th></tr></thead>
              <tbody>${(data.crackTimes || []).map((row) => `
                <tr><td><div>${esc(row.scenario)}</div><div class="tb-note">${esc(row.detail || '')}</div></td>
                  <td class="tb-mono">${esc(formatRate(row.rate))}</td>
                  <td class="${row.safe ? 'tb-success' : ''}">${esc(row.duration)}</td>
                  <td>${row.safe ? '<span class="tb-tag good">&gt; 100 年</span>' : '<span class="tb-tag warn">可离线试</span>'}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div class="tb-note" style="margin-top:8px">按「拿到一半信息」的平均情况（2^(bit-1)）估算；长度 ${data.length} 字符。</div>`;
        const pinyinButton = el('#gen-pp-copy-pinyin');
        if (pinyinButton) ctx.listen(pinyinButton, 'click', () => ctx.copyText(state.passphrase.pinyin, '已复制拼音写法'));
        refreshPassphraseNote();
      }
      function formatRate(rate) {
        if (rate >= 1e9) return `${rate / 1e9} 十亿次`;
        if (rate >= 1e8) return `${(rate / 1e8).toFixed(0)} 亿次`;
        if (rate >= 1e4) return `${(rate / 1e4).toFixed(0)} 万次`;
        return `${rate} 次`;
      }
      async function runPassphrase() {
        try {
          const data = await ctx.call('generator.passphrase', {
            wordlist: val('#gen-pp-words'), wordCount: num('#gen-pp-count', 7),
            separator: val('#gen-pp-sep'), capitalize: flag('#gen-pp-cap'),
            tailDigits: flag('#gen-pp-digits'), tailSymbol: flag('#gen-pp-symbol')
          });
          renderPassphrase(data);
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }

      // ---------- PIN ----------
      let pinData = null;
      function renderPin(data) {
        state.pin = data;
        pinData = data;
        el('#gen-pin-note').textContent = data.note || '';
        const guidance = el('#gen-pin-guidance');
        if (guidance) {
          const rows = Array.isArray(data.guidance) ? data.guidance : (Array.isArray(data.scenarios) ? data.scenarios : []);
          guidance.innerHTML = rows.length ? `
            <div class="tb-section-title" style="margin-top:12px">用在哪儿 / 怎么用</div>
            <div class="tb-list">${rows.map((item) => `
              <div class="tb-item">
                <div class="tb-inline">
                  <span class="tb-tag ${item.matchesLength || item.recommended ? 'good' : ''}">${esc(item.title)}</span>
                  ${item.matchesLength || item.recommended ? '<span class="tb-tag">当前位数推荐</span>' : `<span class="tb-tag">建议 ${item.recommendedLength || '—'} 位</span>`}
                </div>
                <div class="tb-note">${esc(item.advice || '')}</div>
              </div>`).join('')}</div>` : '';
        }
        const entries = data.pins.map((pin, index) => ({ value: pin, display: data.grouped ? data.grouped[index] : pin }));
        el('#gen-pin-items').innerHTML = `
          <div class="tb-card-head">
            <h2>结果（${entries.length} 个）</h2>
            <button type="button" class="secondary" id="gen-pin-copy2">复制全部</button>
          </div>
          <div class="tb-inline tb-wrap" style="margin-bottom:10px">
            <span class="tb-tag">${data.length} 位</span>
            <span class="tb-tag">空间 ${esc(data.spaceText)}</span>
            <span class="tb-tag">${data.bits.toFixed(1)} bit</span>
            <span class="tb-tag warn">连续 ${data.attempts} 次猜中的概率 ${esc(data.chanceText)}</span>
          </div>
          <div class="tb-list">${entries.map((entry, index) => `
            <div class="tb-item">
              <div class="tb-inline">
                <span class="tb-mono tgu-big-text">${esc(entry.display)}</span>
                <button type="button" class="secondary tgu-mini tgu-pin-copy" data-index="${index}">复制</button>
              </div>
            </div>`).join('')}
          </div>`;
        for (const button of el('#gen-pin-items').querySelectorAll('.tgu-pin-copy')) {
          ctx.listen(button, 'click', () => ctx.copyText(entries[Number(button.dataset.index)].value, '已复制 PIN'));
        }
        ctx.listen(el('#gen-pin-copy2'), 'click', () => ctx.copyText(entries.map((entry) => entry.value).join('\n'), '已复制全部 PIN'));
      }
      async function loadPinChoices() {
        try {
          const data = await ctx.call('generator.pin', { length: 6, count: 5 });
          el('#gen-pin-length').innerHTML = data.lengthChoices.map((length) => `<option value="${length}">${length} 位</option>`).join('');
          el('#gen-pin-count').innerHTML = data.countChoices.map((count) => `<option value="${count}">${count} 个</option>`).join('');
          el('#gen-pin-length').value = '6';
          el('#gen-pin-count').value = '5';
          renderPin(data);
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }
      async function runPin() {
        try {
          const data = await ctx.call('generator.pin', { length: Number(val('#gen-pin-length')), count: Number(val('#gen-pin-count')) });
          renderPin(data);
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }

      // ---------- 短 ID ----------
      let shortMeta = null;
      function updateShortLength() {
        const style = val('#gen-short-style');
        const info = shortMeta && shortMeta.styleInfo ? shortMeta.styleInfo.find((item) => item.id === style) : null;
        const lengthInput = el('#gen-short-length');
        if (!info) return;
        lengthInput.min = String(info.lengthRange[0]);
        lengthInput.max = String(info.lengthRange[1]);
        lengthInput.disabled = !!info.fixedLength;
        lengthInput.value = String(info.defaultLength);
        el('#gen-short-note').textContent = info.note + (info.fixedLength ? `（固定 ${info.fixedLength} 位）` : `（${info.lengthRange[0]}–${info.lengthRange[1]} 位）`);
      }
      async function loadShortMeta() {
        const data = await ctx.call('generator.short', { style: 'base62', count: num('#gen-short-count', 10), length: 12 });
        shortMeta = data;
        el('#gen-short-style').innerHTML = data.styleInfo.map((item) => `<option value="${esc(item.id)}">${esc(item.title)}</option>`).join('');
        updateShortLength();
        renderItems(el('#gen-short-items'), data.values.map((value) => ({ value })), (entry) => `<div class="tb-mono tb-break">${esc(entry.value)}</div>`, data.values.join('\n'));
      }
      async function runShort() {
        try {
          const style = val('#gen-short-style');
          const info = shortMeta && shortMeta.styleInfo ? shortMeta.styleInfo.find((item) => item.id === style) : null;
          const payload = { style, count: num('#gen-short-count', 10) };
          if (!info || !info.fixedLength) payload.length = num('#gen-short-length', info ? info.defaultLength : 12);
          const data = await ctx.call('generator.short', payload);
          const entries = data.values.map((value) => ({ value }));
          renderItems(el('#gen-short-items'), entries, (entry) => `<div class="tb-mono tb-break">${esc(entry.value)}</div>`, data.values.join('\n'));
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }

      // ---------- 雪花 ID ----------
      let sfPresets = null;
      function sfConfigFromUi() {
        const payload = {
          preset: val('#gen-sf-preset'),
          epoch: String(val('#gen-sf-epoch')).trim(),
          machineBits: String(val('#gen-sf-machine-bits')).trim(),
          sequenceBits: String(val('#gen-sf-seq-bits')).trim(),
          machineID: String(val('#gen-sf-machine')).trim()
        };
        return payload;
      }
      function formatEpochDate(milliseconds) {
        const n = Number(milliseconds);
        if (!Number.isFinite(n) || n <= 0) return '';
        try { return new Date(n).toLocaleString('zh-CN', { hour12: false }); } catch { return ''; }
      }
      function updateSfSum() {
        const machineBits = num('#gen-sf-machine-bits', 0);
        const seqBits = num('#gen-sf-seq-bits', 0);
        const sum = machineBits + seqBits;
        const target = el('#gen-sf-bits-sum');
        target.textContent = `${machineBits} + ${seqBits} = ${sum} 位`;
        target.classList.toggle('tb-error', sum > 63);
        el('#gen-sf-machine').max = String(machineBits > 0 ? Math.pow(2, machineBits) - 1 : 0);
        const epochValue = Number(String(val('#gen-sf-epoch')).trim());
        const epochText = formatEpochDate(epochValue);
        const epochDateEl = el('#gen-sf-epoch-date');
        if (epochDateEl) epochDateEl.textContent = epochText ? `≈ ${epochText}` : '';
        const meta = el('#gen-sf-meta');
        if (meta) {
          if (sum > 63 || sum < 2 || !Number.isFinite(epochValue) || epochValue <= 0) meta.textContent = '';
          else {
            const timeBits = 63 - sum;
            const lifespan = (2 ** timeBits) / 1000 / 60 / 60 / 24 / 365.25;
            meta.textContent = `位宽摘要：时间 ${timeBits} 位 · 每毫秒可产 ${(2 ** seqBits).toLocaleString()} 个 · 约可用 ${lifespan.toFixed(1)} 年`;
          }
        }
      }
      function fillSfPreset(presetId) {
        if (!sfPresets) return;
        const preset = sfPresets[presetId] || sfPresets.twitter;
        if (!preset) return;
        el('#gen-sf-epoch').value = String(preset.epoch);
        el('#gen-sf-machine-bits').value = String(preset.machineBits);
        el('#gen-sf-seq-bits').value = String(preset.sequenceBits);
        el('#gen-sf-machine').value = String(preset.machineID);
        updateSfSum();
      }
      async function loadSnowflake() {
        try {
          const data = await ctx.call('generator.snowflake', { count: 1 });
          sfPresets = data.presets;
          const presetEntries = Object.values(data.presets || {});
          el('#gen-sf-preset').innerHTML = presetEntries.map((item) => `<option value="${esc(item.id)}">${esc(item.title)}</option>`).join('') + '<option value="custom">自定义</option>';
          el('#gen-sf-preset').value = 'twitter';
          fillSfPreset('twitter');
          renderSnowflake(data.result, data.results);
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }
      function renderSnowflake(result, results) {
        const target = el('#gen-sf-result');
        if (!result) { target.innerHTML = ''; return; }
        const binary = result.binary || '';
        const segments = result.segments || [];
        const grouped = segments.map((segment) => {
          const start = 64 - segment.startBit - segment.bits;
          return { ...segment, bitsText: binary.slice(start, start + segment.bits) };
        });
        target.innerHTML = `
          <div class="tgu-output-box">
            <div class="tb-inline">
              <span class="tb-mono tgu-big-text tb-break" id="gen-sf-value">${esc(String(result.id))}</span>
              <button type="button" class="secondary tgu-mini" id="gen-sf-copy-value">复制</button>
              <button type="button" class="secondary tgu-mini" id="gen-sf-parse">解析并回填</button>
            </div>
            <div class="tb-mono tb-break tgu-binary">${esc(binary)}</div>
            <div class="tb-inline tb-wrap" style="margin-top:8px">
              <span class="tb-tag">${esc(result.date || result.time || '')}</span>
              <span class="tb-tag">纪元 ${esc(result.configDate || (result.config && result.config.epochDate) || '')}</span>
              <span class="tb-tag">机器位 ${result.config.machineBits} · 序列位 ${result.config.sequenceBits}</span>
            </div>
            <div class="tb-note" style="margin-top:8px">摘要：时间 ${esc(result.date || '')} · 纪元 ${esc(result.configDate || (result.config && result.config.epochDate) || '')} · 机器号 ${esc(String(result.machineID ?? (result.config && result.config.machineID) ?? ''))} · 序列 ${esc(String(result.sequence ?? ''))} · 机器位 ${result.config.machineBits} · 序列位 ${result.config.sequenceBits}</div>
          </div>
          <div class="tb-section-title" style="margin-top:12px">位段（按当前配置）</div>
          <div class="tb-table-wrap">
            <table class="tb-table">
              <thead><tr><th>段</th><th>位数</th><th>二进制</th><th>值</th><th>含义</th></tr></thead>
              <tbody>${grouped.map((segment) => `
                <tr><td>${esc(segment.title)}</td><td>${segment.bits}</td>
                  <td class="tb-mono tgu-binary-cell">${esc(segment.bitsText)}</td>
                  <td class="tb-mono">${esc(String(segment.value))}</td>
                  <td class="tb-note">${esc(segment.meaning || '')}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
          ${result.sanity && result.sanity.length ? `<div class="tgu-warn-box" style="margin-top:10px">${result.sanity.map((item) => `<div class="tgu-bullet"><span class="tgu-bullet-num">!</span><span>${esc(item)}</span></div>`).join('')}</div>` : ''}
          ${results && results.length > 1 ? `
            <div class="tb-section-title" style="margin-top:12px">全部 ${results.length} 个</div>
            <div class="tb-list">${results.map((item, index) => `
              <div class="tb-item">
                <div class="tb-inline">
                  <span class="tb-mono tb-break">${esc(String(item.id))}</span>
                  <button type="button" class="secondary tgu-mini tgu-sf-item-parse" data-index="${index}">解析并回填</button>
                </div>
                <div class="tb-note">${esc(item.date || '')} · 机器号 ${esc(String(item.machineID ?? ''))} · 序列 ${esc(String(item.sequence ?? ''))}</div>
              </div>`).join('')}</div>` : ''}`;
        const copyValue = el('#gen-sf-copy-value');
        if (copyValue) ctx.listen(copyValue, 'click', () => ctx.copyText(String(result.id), '已复制'));
        const fillFromResult = (item) => {
          if (!item) return;
          el('#gen-sf-decode-input').value = String(item.id);
          const cfg = item.config || result.config;
          if (cfg) {
            el('#gen-sf-epoch').value = String(cfg.epoch);
            el('#gen-sf-machine-bits').value = String(cfg.machineBits);
            el('#gen-sf-seq-bits').value = String(cfg.sequenceBits);
            el('#gen-sf-machine').value = String(cfg.machineID);
            el('#gen-sf-preset').value = Object.values(sfPresets || {}).some((preset) => preset.epoch === cfg.epoch && preset.machineBits === cfg.machineBits && preset.sequenceBits === cfg.sequenceBits && preset.machineID === cfg.machineID) ? (Object.values(sfPresets || {}).find((preset) => preset.epoch === cfg.epoch && preset.machineBits === cfg.machineBits && preset.sequenceBits === cfg.sequenceBits && preset.machineID === cfg.machineID) || {}).id || 'custom' : 'custom';
            updateSfSum();
            savePrefs();
          }
          runDecode();
        };
        const parseButton = el('#gen-sf-parse');
        if (parseButton) ctx.listen(parseButton, 'click', () => fillFromResult(result));
        for (const button of target.querySelectorAll('.tgu-sf-item-parse')) {
          ctx.listen(button, 'click', () => fillFromResult(results[Number(button.dataset.index)]));
        }
      }
      async function runSnowflake() {
        try {
          const payload = { ...sfConfigFromUi(), count: num('#gen-sf-count', 1) };
          const timestamp = String(val('#gen-sf-timestamp')).trim();
          const sequence = String(val('#gen-sf-sequence')).trim();
          if (timestamp !== '') payload.timestamp = timestamp;
          if (sequence !== '') payload.sequence = sequence;
          const data = await ctx.call('generator.snowflake', payload);
          renderSnowflake(data.result, data.results);
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }
      function renderDecode(result) {
        const target = el('#gen-sf-decode-result');
        if (!result) { target.innerHTML = ''; return; }
        const binary = result.binary || '';
        const grouped = (result.segments || []).map((segment) => {
          const start = 64 - segment.startBit - segment.bits;
          return { ...segment, bitsText: binary.slice(start, start + segment.bits) };
        });
        target.innerHTML = `
          <div style="margin-top:12px">
            <div class="tb-inline tb-wrap">
              <span class="tb-tag good">ID ${esc(String(result.id))}</span>
              <span class="tb-tag">${esc(result.date || result.time || '')}</span>
              <span class="tb-tag">纪元 ${esc(result.configDate || (result.config && result.config.epochDate) || '')}</span>
              ${Number.isFinite(result.timestampMilliseconds) ? `<span class="tb-tag tb-mono">${esc(String(result.timestampMilliseconds))} ms</span>` : ''}
              <button type="button" class="secondary tgu-mini" id="gen-sf-decode-apply">回填生成配置</button>
              <button type="button" class="secondary tgu-mini" id="gen-sf-decode-copy">复制原始 ID</button>
            </div>
            ${result.config && Number(result.config.machineBits) >= 6 ? `<div class="tb-note" style="margin-top:6px">机器号拆解：Worker ID ${esc(String(result.workerId ?? ''))} · DataCenter ID ${esc(String(result.datacenterId ?? ''))}</div>` : ''}
            <div class="tb-mono tb-break tgu-binary" style="margin-top:8px">${esc(binary)}</div>
            <div class="tb-table-wrap" style="margin-top:10px">
              <table class="tb-table">
                <thead><tr><th>段</th><th>位数</th><th>二进制</th><th>值</th><th>含义</th></tr></thead>
                <tbody>${grouped.map((segment) => `
                  <tr><td>${esc(segment.title)}</td><td>${segment.bits}</td>
                    <td class="tb-mono tgu-binary-cell">${esc(segment.bitsText)}</td>
                    <td class="tb-mono">${esc(String(segment.value))}</td>
                    <td class="tb-note">${esc(segment.meaning || '')}</td></tr>`).join('')}
                </tbody>
              </table>
            </div>
            ${result.sanity && result.sanity.length ? `<div class="tgu-warn-box" style="margin-top:10px">${result.sanity.map((item) => `<div class="tgu-bullet"><span class="tgu-bullet-num">!</span><span>${esc(item)}</span></div>`).join('')}</div>` : ''}
          </div>`;
        const apply = el('#gen-sf-decode-apply');
        const copyId = el('#gen-sf-decode-copy');
        if (copyId) ctx.listen(copyId, 'click', () => ctx.copyText(String(result.id), '已复制原始 ID'));
        if (apply) ctx.listen(apply, 'click', () => {
          const cfg = result.config;
          if (!cfg) { ctx.notify('结果里没有可用的雪花配置', true); return; }
          el('#gen-sf-epoch').value = String(cfg.epoch);
          el('#gen-sf-machine-bits').value = String(cfg.machineBits);
          el('#gen-sf-seq-bits').value = String(cfg.sequenceBits);
          el('#gen-sf-machine').value = String(cfg.machineID);
          const preset = Object.values(sfPresets || {}).find((item) => item.epoch === cfg.epoch && item.machineBits === cfg.machineBits && item.sequenceBits === cfg.sequenceBits && item.machineID === cfg.machineID);
          el('#gen-sf-preset').value = preset ? preset.id : 'custom';
          updateSfSum();
          savePrefs();
          ctx.notify('已回填雪花生成配置');
        });
      }
      async function runDecode() {
        try {
          const payload = { ...sfConfigFromUi(), id: val('#gen-sf-decode-input') };
          const data = await ctx.call('generator.snowflake.decode', payload);
          state.decode = data;
          renderDecode(data.result);
        } catch (error) {
          el('#gen-sf-decode-result').innerHTML = `<div class="tb-empty tb-error" style="margin-top:12px">${esc(error.message || String(error))}</div>`;
        }
      }

      // ---------- 事件绑定 ----------
      ToolUI.bindSeg(root, 'gen-tab', (tab) => {
        state.tab = tab;
        for (const [id] of TABS) el(`#gen-pane-${id}`).classList.toggle('tb-hidden', id !== tab);
        savePrefs();
      });

      ctx.listen(el('#gen-faker-kind'), 'change', updateFakerFields);
      ctx.listen(el('#gen-faker-run'), 'click', runFaker);
      ctx.listen(el('#gen-faker-copy'), 'click', () => {
        if (!fakerItems.length) { ctx.notify('还没有结果', true); return; }
        ctx.copyText(fakerItems.map((item) => item.value).join('\n'), '已复制全部');
      });
      ctx.listen(el('#gen-idvalidate'), 'click', validateId);
      ctx.listen(el('#gen-idvalue'), 'keydown', (event) => { if (event.key === 'Enter') validateId(); });

      ctx.listen(el('#gen-uuid-version'), 'change', updateUuidFields);
      ctx.listen(el('#gen-uuid-ns'), 'change', updateUuidFields);
      ctx.listen(el('#gen-uuid-names'), 'input', () => updateUuidFields());
      ctx.listen(el('#gen-uuid-run'), 'click', runUuid);
      ctx.listen(el('#gen-uuid-copy'), 'click', () => {
        if (!uuidEntries.length) { ctx.notify('还没有结果', true); return; }
        ctx.copyText(uuidEntries.map((entry) => entry.value).join('\n'), '已复制全部');
      });
      ctx.listen(el('#gen-uuid-parse-run'), 'click', parseUuidFromInput);
      ctx.listen(el('#gen-uuid-parse-input'), 'keydown', (event) => { if (event.key === 'Enter') parseUuidFromInput(); });

      ctx.listen(el('#gen-pp-run'), 'click', runPassphrase);
      ctx.listen(el('#gen-pp-copy'), 'click', () => {
        if (!state.passphrase) { ctx.notify('还没有结果', true); return; }
        ctx.copyText(state.passphrase.value, '已复制密码');
      });
      ctx.listen(el('#gen-pp-words'), 'change', () => {
        refreshPassphraseNote();
        savePrefs();
      });
      ctx.listen(el('#gen-pin-run'), 'click', runPin);
      ctx.listen(el('#gen-pin-copy'), 'click', () => {
        if (!pinData) { ctx.notify('还没有结果', true); return; }
        ctx.copyText(pinData.pins.join('\n'), '已复制全部 PIN');
      });

      ctx.listen(el('#gen-short-style'), 'change', updateShortLength);
      ctx.listen(el('#gen-short-run'), 'click', runShort);
      ctx.listen(el('#gen-short-copy'), 'click', () => {
        const list = Array.from(el('#gen-short-items').querySelectorAll('.tb-mono')).map((node) => node.textContent);
        if (!list.length) { ctx.notify('还没有结果', true); return; }
        ctx.copyText(list.join('\n'), '已复制全部');
      });

      ctx.listen(el('#gen-sf-preset'), 'change', () => {
        const preset = val('#gen-sf-preset');
        if (preset === 'custom') { savePrefs(); return; }
        fillSfPreset(preset);
        savePrefs();
      });
      ctx.listen(el('#gen-sf-machine-bits'), 'input', updateSfSum);
      ctx.listen(el('#gen-sf-seq-bits'), 'input', updateSfSum);
      ctx.listen(el('#gen-sf-epoch'), 'input', updateSfSum);
      ctx.listen(el('#gen-sf-epoch'), 'change', () => {
        const preset = Object.values(sfPresets || {}).find((item) => String(item.epoch) === String(val('#gen-sf-epoch')).trim());
        if (preset) el('#gen-sf-preset').value = preset.id;
        updateSfSum();
        savePrefs();
      });
      ctx.listen(el('#gen-sf-run'), 'click', runSnowflake);
      ctx.listen(el('#gen-sf-decode-run'), 'click', runDecode);
      ctx.listen(el('#gen-sf-decode-input'), 'keydown', (event) => { if (event.key === 'Enter') runDecode(); });
      ctx.listen(el('#gen-sf-copy'), 'click', () => {
        const valueNode = el('#gen-sf-value');
        if (!valueNode) { ctx.notify('还没有结果', true); return; }
        ctx.copyText(valueNode.textContent, '已复制 ID');
      });

      // 任意输入/下拉变化后保存全部面板设置
      ctx.listen(root, 'input', savePrefs);
      ctx.listen(root, 'change', savePrefs);

      async function loadAll() {
        try {
          await loadFakerOptions();
          await loadUuidMeta();
          await loadPassphraseMeta();
          await loadPinChoices();
          await loadShortMeta();
          await loadSnowflake();
          applyPrefs();
          Promise.resolve().then(() => { runUuid(); runPassphrase(); });
        } catch (error) { ctx.notify(error.message || String(error), true); }
      }
      loadAll();
    }
  });
})();
