// 大模型 API 余额：内置各家的余额/探活结果、自定义厂商与汇总。
(function () {
  if (!document.getElementById('tb-net-balance-css')) {
    const link = document.createElement('link');
    link.id = 'tb-net-balance-css';
    link.rel = 'stylesheet';
    link.href = 'tools/tool-net-balance.css';
    document.head.appendChild(link);
  }

  const LS_AUTO = 'tb.balance.auto';
  const LS_THRESHOLD = 'tb.balance.threshold';
  const LS_SHOW_CUSTOM = 'tb.balance.showCustom';
  let autoDetectDone = false;

  const STATUS_FALLBACK = {
    ok: '正常', unconfigured: '未配置', unauthorized: 'Key 无效', notFound: '无此接口',
    exhausted: '余额不足', rateLimited: '请求过频', serverError: '平台异常',
    networkError: '网络错误', parseFailed: '解析失败', malformed: '返回异常'
  };
  const CURRENCY_SYMBOL = { CNY: '¥', USD: '$', EUR: '€', HKD: 'HK$', JPY: '¥' };

  function symbol(currency) {
    const key = String(currency || '').toUpperCase();
    if (CURRENCY_SYMBOL[key]) return CURRENCY_SYMBOL[key];
    return key ? `${key} ` : '';
  }
  function money(value, currency) {
    const number = Number(value) || 0;
    const decimals = (number !== 0 && Math.abs(number) < 0.01) ? 4 : 2;
    const text = number.toLocaleString('zh-CN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    return `${symbol(currency)}${text}`;
  }
  function formatTime(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    const pad = (value) => String(value).padStart(2, '0');
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function primaryAmount(report) {
    if (!report || !Array.isArray(report.amounts) || !report.amounts.length) return null;
    return report.amounts.find((item) => item.isPrimary) || report.amounts[0];
  }
  function statusText(report) {
    return report.statusLabel || STATUS_FALLBACK[report.status] || report.status || '已检测';
  }
  function statusClass(report) {
    if (report.status === 'ok') return report.available === false ? 'warn' : 'ok';
    if (report.needsAttention === false) return 'warn';
    return 'bad';
  }
  function prettyRawBody(text) {
    const value = String(text ?? '');
    if (!value.trim()) return '（空响应）';
    try { return JSON.stringify(JSON.parse(value), null, 2); } catch { return value; }
  }

  const CUSTOM_PRESETS = {
    oneapi: {
      name: 'One-API / New-API', baseUrl: 'https://', balanceUrl: '/api/user/self', method: 'GET',
      auth: 'bearer', parser: 'oneapi', currency: 'USD',
      note: 'One-API / New-API：GET /api/user/self。在额外请求头里加 New-Api-User: 你的用户ID（不带这个头会查不到）。额度单位是 quota，÷ 500000 得美元。'
    },
    deepseek: {
      name: 'DeepSeek 兼容中转', baseUrl: 'https://', balanceUrl: '/user/balance', method: 'GET',
      auth: 'bearer', parser: 'generic', currency: 'CNY',
      note: 'DeepSeek 官方余额接口 /user/balance，中转站照搬它的返回结构时能用。'
    },
    billing: {
      name: '中转站', baseUrl: 'https://你的域名', balanceUrl: '/v1/dashboard/billing/subscription', method: 'GET',
      auth: 'bearer', parser: 'generic', currency: 'USD',
      note: '给兼容 ChatGPT-Next-Web 那套计费接口的站点用。这个端点通常只返回总额度（hard_limit_usd），不直接给剩余——想算剩余还得拉 /v1/dashboard/billing/usage 再相减，这里就不替你猜了。'
    },
    generic: {
      name: '通用 JSON 余额接口', baseUrl: 'https://', balanceUrl: '', method: 'GET',
      auth: 'bearer', parser: 'generic', currency: 'CNY',
      note: '填上余额查询地址（完整 URL 或相对接口地址的路径）。返回 JSON 里会自动识别 balance / available / credit / amount 之类的字段。'
    }
  };

  Toolbox.registerTool({
    id: 'balance', group: '网络与远程', title: 'API 余额',
    subtitle: '各家的 Key 余额、仅探活接口、自定义厂商与低余额提醒。',
    mount(root, ctx) {
      const { esc } = ctx;
      const q = ctx.q;
      let providers = [];
      let accounts = [];
      let customs = [];
      let reports = {}; // 账号 id → 检测结果
      let filter = 'all';
      let keyword = '';
      let editingAccountId = null;
      let editingCustomId = null;
      let running = false;
      const detecting = new Set();
      let showCustom = localStorage.getItem(LS_SHOW_CUSTOM) !== '0';
      let keyRevealed = false;
      const expanded = new Set();
      let threshold = Number(localStorage.getItem(LS_THRESHOLD));
      if (!Number.isFinite(threshold) || threshold < 0) threshold = 10;

      root.innerHTML = `
        <div class="tb-page tb-stack nbt-page">
          <div class="tb-card">
            <div class="tb-card-head">
              <h2>大模型 API 余额</h2>
              <div class="tb-actions">
                <button id="nb-copy" class="secondary">复制汇总</button>
                <button id="nb-detect-all">全部检测</button>
              </div>
            </div>
            <div class="nbt-stats">
              <div class="tb-stat"><span class="nbt-stat-label">已填 Key</span><strong id="nb-m-configured">0 / 0</strong></div>
              <div class="tb-stat"><span class="nbt-stat-label">有问题</span><strong id="nb-m-problem">0</strong></div>
              <div class="tb-stat"><span class="nbt-stat-label">低于阈值</span><strong id="nb-m-low">0</strong></div>
              <div class="tb-stat nbt-total"><span class="nbt-stat-label">已知余额合计（按币种）</span><strong id="nb-m-total" class="nbt-total-val">—</strong></div>
            </div>
            <div class="nbt-options">
              <label class="nbt-inline">低于 <input id="nb-threshold" type="number" min="0" step="0.01" value="${esc(String(threshold))}"> 就标黄（不区分币种）</label>
              <label class="tb-switch"><input id="nb-auto" type="checkbox"><span class="track"></span><span>打开页面时自动检测</span></label>
              <label class="tb-switch"><input id="nb-show-custom" type="checkbox"><span class="track"></span><span>显示「自定义厂商」区域</span></label>
              <span id="nb-running" class="tb-muted"></span>
            </div>
          </div>

          <div class="tb-split wide-left">
            <div class="tb-card">
              <div class="tb-toolbar">
                <input id="nb-search" placeholder="搜厂商名、域名、说明">
                <span id="nb-count" class="tb-muted"></span>
              </div>
              <div class="tb-seg" id="nb-filter">
                <button type="button" data-value="all" class="active">全部</button>
                <button type="button" data-value="configured">已填 Key</button>
                <button type="button" data-value="balance">可查余额</button>
                <button type="button" data-value="probe">仅探活</button>
                <button type="button" data-value="problem">有问题</button>
              </div>
              <div id="nb-grid" class="nbt-grid"></div>
            </div>

            <div class="tb-stack">
              <div class="tb-card" id="nb-account-card">
                <h2 id="nb-acct-title">添加 API 账号</h2>
                <div class="tb-stack">
                  <div class="tb-field"><label>平台</label><select id="nb-provider"></select></div>
                  <div class="tb-note" id="nb-provider-note"></div>
                  <div class="tb-field"><label>显示名称（可选）</label><input id="nb-acct-name" placeholder="例如：主力账号"></div>
                  <div class="tb-field"><label id="nb-base-label">接口地址（可选）</label><input id="nb-base" placeholder=""><div class="tb-note" id="nb-base-hint"></div></div>
                  <div class="tb-field"><label>API Key</label>
                    <div class="nbt-key-row">
                      <input id="nb-key" type="password" autocomplete="off" placeholder="粘贴 API Key">
                      <button id="nb-key-toggle" type="button" class="secondary">显示</button>
                      <button id="nb-key-paste" type="button" class="secondary">粘贴</button>
                    </div>
                    <div class="tb-note" id="nb-key-existing"></div>
                    <div class="tb-note" id="nb-key-hint"></div>
                  </div>
                  <div class="tb-actions">
                    <button id="nb-save">保存</button>
                    <button id="nb-cancel" class="secondary">取消</button>
                    <button id="nb-open-key" class="secondary">去申请 / 查看 Key</button>
                    <button id="nb-open-console" class="secondary">控制台</button>
                  </div>
                </div>
              </div>

              <div class="tb-card" id="nb-custom-card">
                <div class="tb-card-head">
                  <h2 id="nb-custom-title">自定义厂商</h2>
                  <button id="nb-custom-new" class="secondary">新建</button>
                </div>
                <div id="nb-custom-list" class="tb-list"></div>
                <div class="tb-section-title" id="nb-custom-form-title">添加自定义厂商</div>
                <div id="nb-custom-form" class="tb-stack">
                  <div class="tb-field"><label>预设模板</label>
                    <select id="nb-c-preset">
                      <option value="">不用模板，自己填</option>
                      <option value="oneapi">One-API / New-API</option>
                      <option value="deepseek">DeepSeek 兼容中转</option>
                      <option value="billing">OpenAI 兼容计费端点</option>
                      <option value="generic">通用 JSON 余额接口</option>
                    </select>
                  </div>
                  <div class="tb-field-row">
                    <div class="tb-field"><label>名称</label><input id="nb-c-name" placeholder="例如：我的中转站"></div>
                    <div class="tb-field"><label>币种</label>
                      <select id="nb-c-currency"><option value="CNY">CNY 人民币</option><option value="USD">USD 美元</option><option value="EUR">EUR 欧元</option><option value="HKD">HKD 港币</option><option value="JPY">JPY 日元</option></select>
                    </div>
                  </div>
                  <div class="tb-field"><label>接口地址（Base URL，用于探活和相对路径）</label><input id="nb-c-base" placeholder="https://your-site.com"></div>
                  <div class="tb-field"><label>余额查询地址（完整 URL 或相对路径）</label><input id="nb-c-url" placeholder="/api/user/self 或 https://.../balance"></div>
                  <div class="tb-field-row">
                    <div class="tb-field"><label>方法</label><select id="nb-c-method"><option value="GET">GET</option><option value="POST">POST</option></select></div>
                    <div class="tb-field"><label>认证方式</label>
                      <select id="nb-c-auth">
                        <option value="bearer">Authorization: Bearer</option>
                        <option value="x-api-key">x-api-key 请求头</option>
                        <option value="query">URL 参数 key=</option>
                        <option value="header">自定义请求头</option>
                      </select>
                    </div>
                    <div class="tb-field"><label>解析方式</label>
                      <select id="nb-c-parser"><option value="generic">generic（自动找金额字段）</option><option value="oneapi">one-api（quota ÷ 500000）</option></select>
                    </div>
                  </div>
                  <div class="tb-field-row" id="nb-c-header-row">
                    <div class="tb-field"><label>认证请求头名</label><input id="nb-c-auth-header" placeholder="Authorization"></div>
                    <div class="tb-field"><label>认证前缀</label><input id="nb-c-auth-prefix" placeholder="Bearer "></div>
                  </div>
                  <div class="tb-field"><label>额外请求头（每行一个：Name: Value）</label><textarea id="nb-c-headers" placeholder="New-Api-User: 12345&#10;X-Custom: 值"></textarea></div>
                  <div class="tb-field"><label>说明（可选）</label><input id="nb-c-note" placeholder="记一下这是哪家的什么接口"></div>
                  <div class="tb-actions">
                    <button id="nb-c-save">保存自定义厂商</button>
                    <button id="nb-c-cancel" class="secondary">重置</button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="tb-card" id="nb-help-card">
            <div class="tb-card-head"><h2>关于这个工具</h2></div>
            <div class="nbt-help">
              <div><strong>「可查余额」——官方给了接口，能直接读到钱。</strong><br>目前对照官方文档或实测确认过的有 DeepSeek、月之暗面、硅基流动、OpenRouter。字段名都核过，赠金和充值这种区分会保留下来。</div>
              <div><strong>「接口未证实」——路径是推测的，可能不存在。</strong><br>智谱和火山方舟的网关在路由之前就统一返回 401，真路径和瞎编的路径响应一模一样，没法证实。填上 key 试一把就行：返回 404 说明它确实没这个接口，不是你的问题。</div>
              <div><strong>「仅探活」——查不到钱，只能确认 key 还有效。</strong><br>大多数厂商没有用 API Key 查余额的接口：OpenAI 早就下线了 credit_grants；阿里云、腾讯云、百度云的余额在云账户层面，要用 AK/SK 签名才拿得到，跟 API Key 是两回事。所以这些只能发一个免费的 /models 请求验一下 key，余额还得去控制台。</div>
              <div><strong>Key 存在哪。</strong><br>当前 Key 使用系统安全存储加密后保存在本机配置文件中，不写进界面配置，也不发给除该厂商之外的地址。界面只显示掩码，请求时只发给该厂商自己的域名。</div>
              <div><strong>不同币种不混算。</strong><br>概览里的「已知余额合计」是按币种分开列的——人民币和美元直接相加没有意义，宁可给两行也不给一个能看不能用的数字。</div>
            </div>
          </div>
        </div>`;

      const refs = {
        search: q('#nb-search'), grid: q('#nb-grid'), filter: q('#nb-filter'), count: q('#nb-count'),
        mConfigured: q('#nb-m-configured'), mProblem: q('#nb-m-problem'), mLow: q('#nb-m-low'), mTotal: q('#nb-m-total'),
        threshold: q('#nb-threshold'), auto: q('#nb-auto'), running: q('#nb-running'),
        showCustom: q('#nb-show-custom'), helpCard: q('#nb-help-card'),
        provider: q('#nb-provider'), providerNote: q('#nb-provider-note'),
        acctTitle: q('#nb-acct-title'), acctName: q('#nb-acct-name'), baseLabel: q('#nb-base-label'), baseInput: q('#nb-base'),
        baseHint: q('#nb-base-hint'), keyInput: q('#nb-key'), keyHint: q('#nb-key-hint'),
        keyExisting: q('#nb-key-existing'), keyToggle: q('#nb-key-toggle'), keyPaste: q('#nb-key-paste'),
        save: q('#nb-save'), cancel: q('#nb-cancel'), openKey: q('#nb-open-key'), openConsole: q('#nb-open-console'),
        customCard: q('#nb-custom-card'), customList: q('#nb-custom-list'), customTitle: q('#nb-custom-form-title'),
        cPreset: q('#nb-c-preset'), cName: q('#nb-c-name'), cBase: q('#nb-c-base'), cUrl: q('#nb-c-url'),
        cMethod: q('#nb-c-method'), cAuth: q('#nb-c-auth'), cParser: q('#nb-c-parser'),
        cAuthHeader: q('#nb-c-auth-header'), cAuthPrefix: q('#nb-c-auth-prefix'), cHeaders: q('#nb-c-headers'),
        cNote: q('#nb-c-note'), cCurrency: q('#nb-c-currency')
      };

      refs.auto.checked = localStorage.getItem(LS_AUTO) !== '0';
      refs.showCustom.checked = showCustom;

      function applyShowCustom() {
        if (refs.customCard) refs.customCard.classList.toggle('tb-hidden', !showCustom);
      }

      function setKeyRevealed(value) {
        keyRevealed = !!value;
        refs.keyInput.type = keyRevealed ? 'text' : 'password';
        refs.keyToggle.textContent = keyRevealed ? '隐藏' : '显示';
      }

      function providerById(id) { return providers.find((item) => item.id === id) || null; }
      function accountById(id) { return accounts.filter((item) => item.providerId === id); }
      function providerAccounts(id) { return accounts.filter((item) => item.providerId === id); }

      // ---------------------------------------------------------------- 渲染
      function renderSummary() {
        const configured = providers.filter((provider) => accounts.some((item) => item.providerId === provider.id)).length;
        let problemProviders = 0;
        let lowCount = 0;
        const totals = {};
        for (const provider of providers) {
          let problem = false;
          for (const account of providerAccounts(provider.id)) {
            const report = reports[account.id];
            if (!report) continue;
            if (report.needsAttention === true) problem = true;
            if (report.status === 'ok') {
              const primary = primaryAmount(report);
              if (primary && primary.kind !== 'used') {
                const currency = String(primary.currency || 'CNY').toUpperCase();
                totals[currency] = (totals[currency] || 0) + primary.value;
                if (threshold > 0 && primary.value < threshold) lowCount += 1;
              }
            }
          }
          if (problem) problemProviders += 1;
        }
        refs.mConfigured.textContent = `${configured} / ${providers.length}`;
        refs.mProblem.textContent = String(problemProviders);
        refs.mLow.textContent = String(lowCount);
        const currencies = Object.keys(totals).sort();
        refs.mTotal.textContent = currencies.length ? currencies.map((currency) => money(totals[currency], currency)).join(' + ') : '—';
        refs.mTotal.classList.toggle('nbt-warn-text', lowCount > 0);
      }

      function renderProviderSelect() {
        const groups = { balance: [], probe: [], custom: [] };
        for (const provider of providers) {
          let target = provider.isCustom ? 'custom' : (provider.kind === 'balance' ? 'balance' : 'probe');
          groups[target].push(`<option value="${esc(provider.id)}">${esc(provider.name)}${provider.subtitle ? ` · ${esc(provider.subtitle)}` : ''}</option>`);
        }
        const current = refs.provider.value;
        refs.provider.innerHTML = `
          <optgroup label="可查余额">${groups.balance.join('')}</optgroup>
          <optgroup label="仅探活">${groups.probe.join('')}</optgroup>
          ${groups.custom.length ? `<optgroup label="自定义厂商">${groups.custom.join('')}</optgroup>` : ''}`;
        if (providers.some((item) => item.id === current)) refs.provider.value = current;
        else if (providers.length) refs.provider.value = providers[0].id;
        updateProviderHint();
      }

      function updateProviderHint() {
        const provider = providerById(refs.provider.value);        if (!provider) {
          refs.providerNote.textContent = '';
          return;
        }
        refs.providerNote.textContent = provider.note || '';
        refs.baseLabel.textContent = provider.customBase ? '接口地址（必填）' : '接口地址（可选）';
        refs.baseInput.placeholder = provider.customBase ? 'https://your-endpoint.example.com' : (provider.baseUrl || '留空使用默认地址');
        if (provider.customBase) refs.baseHint.textContent = '填完整地址（含 /v1 之类的前缀），会拼上 /v1/models 探活。';
        else if (provider.isCustom) refs.baseHint.textContent = '自定义厂商的地址在右侧「自定义厂商」里维护，这里留空即可。';
        else refs.baseHint.textContent = '留空就用官方地址，只有走中转 / 反代时才需要改。';
        refs.keyHint.textContent = `格式：${provider.keyPlaceholder || '平台 API Key'}${provider.isCustom ? '（这个站点给你的密钥）' : ''}`;
        const keyUrl = provider.keyPageUrl || provider.baseUrl || '';
        const consoleUrl = provider.consoleUrl || provider.baseUrl || '';
        refs.openKey.classList.toggle('tb-hidden', !keyUrl);
        refs.openConsole.classList.toggle('tb-hidden', !consoleUrl);
        refs.openKey.dataset.url = keyUrl;
        refs.openConsole.dataset.url = consoleUrl;
      }

      function guessProvidersByKey(rawKey) {
        const value = String(rawKey || '').trim().toLowerCase();
        if (!value) return [];
        const matches = [];
        for (const provider of providers) {
          const prefixes = Array.isArray(provider.keyPrefixes) ? provider.keyPrefixes.filter(Boolean) : [];
          let best = 0;
          for (const prefix of prefixes) {
            const text = String(prefix).toLowerCase();
            if (value.startsWith(text) && text.length > best) best = text.length;
          }
          if (best > 0) matches.push({ provider, length: best });
        }
        return matches;
      }

      function autoSelectProviderFromKey() {
        if (editingAccountId) return;
        const matches = guessProvidersByKey(refs.keyInput.value);
        if (!matches.length) return;
        const topLength = Math.max(...matches.map((item) => item.length));
        const top = matches.filter((item) => item.length === topLength);
        if (top.length === 1) {
          const provider = top[0].provider;
          if (refs.provider.value !== provider.id) {
            refs.provider.value = provider.id;
            updateProviderHint();
          }
          refs.keyHint.textContent = `已根据 Key 前缀自动选择平台：${provider.name}`;
        } else {
          refs.keyHint.textContent = `这个 Key 前缀可能属于：${top.map((item) => item.provider.name).join(' / ')}，请手动选择平台`;
        }
      }

      function providerCard(provider) {
        const accts = providerAccounts(provider.id);
        const configured = accts.length > 0;
        const tags = [];
        tags.push(`<span class="tb-tag ${provider.kind === 'balance' ? 'good' : ''}">${provider.kind === 'balance' ? '可查余额' : '仅探活'}</span>`);
        if (provider.isCustom) tags.push('<span class="tb-tag">自定义</span>');
        if (!provider.isCustom && provider.confidence === 'unverified') tags.push('<span class="tb-tag warn">接口未核实</span>');
        const links = [];
        if (provider.isCustom) {
          links.push(`<button type="button" class="tb-linklike" data-act="edit-custom" data-id="${esc(provider.customId || provider.id)}">编辑自定义厂商</button>`);
        } else {
          if (provider.keyPageUrl) links.push(`<button type="button" class="tb-linklike" data-act="open" data-url="${esc(provider.keyPageUrl)}">去申请 / 查看 Key</button>`);
          if (provider.consoleUrl) links.push(`<button type="button" class="tb-linklike" data-act="open" data-url="${esc(provider.consoleUrl)}">控制台</button>`);
          if (provider.balancePath) links.push(`<span class="tb-muted nbt-path tb-mono">${esc(provider.balancePath)}</span>`);
          else if (provider.probePath) links.push(`<span class="tb-muted nbt-path tb-mono">${esc(provider.probePath)}</span>`);
        }
        return `
          <div class="nbt-card ${configured ? '' : 'nbt-unconfigured'}">
            <div class="nbt-card-head">
              <div class="nbt-badge">${esc(String(provider.name || '?').slice(0, 1).toUpperCase())}</div>
              <div class="grow">
                <div class="nbt-name">${esc(provider.name)}${provider.subtitle ? ` <span class="tb-muted nbt-subtitle">${esc(provider.subtitle)}</span>` : ''}</div>
                <div class="nbt-tags">${tags.join('')}</div>
              </div>
              <button type="button" class="secondary" data-act="add-key" data-provider="${esc(provider.id)}">${configured ? '填 Key / 加账号' : '填 Key'}</button>
            </div>
            ${provider.note ? `<div class="tb-note nbt-note">${esc(provider.note)}</div>` : ''}
            ${links.length ? `<div class="nbt-links">${links.join('')}</div>` : ''}
            ${configured ? accts.map((account) => accountHtml(account)).join('') : '<div class="nbt-none">还没填 Key</div>'}
          </div>`;
      }

      function accountHtml(account) {
        const report = reports[account.id];
        let result;
        if (detecting.has(account.id)) {
          result = '<div class="nbt-result nbt-pending">检测中…</div>';
        } else if (!report) {
          result = '<div class="nbt-result nbt-pending">尚未检测</div>';
        } else {
          const primary = primaryAmount(report);
          const low = threshold > 0 && report.status === 'ok' && primary && primary.kind !== 'used' && primary.value < threshold;
          const kind = statusClass(report);
          const lowTag = low ? `<span class="tb-tag ${primary.value <= 0 ? 'bad' : 'warn'}">${primary.value <= 0 ? '已用完' : '低于阈值'}</span>` : '';
          const amounts = Array.isArray(report.amounts) && report.amounts.length > 1
            ? `<div class="nbt-amounts">${report.amounts.map((item) => `<span class="nbt-amount"><span class="tb-muted">${esc(item.label)}</span> ${esc(money(item.value, item.currency))}</span>`).join('')}</div>`
            : '';
          const models = Array.isArray(report.models) && report.models.length
            ? `<div class="nbt-models">${report.models.map((name) => `<span class="tb-tag">${esc(name)}</span>`).join('')}</div>` : '';
          const metaParts = [];
          if (report.modelCount !== undefined) metaParts.push(`模型 ${report.modelCount} 个`);
          if (report.httpStatus) metaParts.push(`HTTP ${report.httpStatus}`);
          if (report.ms) metaParts.push(`${report.ms} ms`);
          if (report.queriedAt) metaParts.push(formatTime(report.queriedAt));
          const isOpen = expanded.has(account.id);
          const raw = isOpen
            ? `<div class="nbt-raw">
                 <div class="nbt-raw-title">原始响应</div>
                 <pre class="tb-output nbt-pre">${esc(prettyRawBody(report.rawBody))}</pre>
                 ${Array.isArray(report.fields) && report.fields.length ? `<table class="tb-table nbt-fields"><thead><tr><th>字段路径</th><th>值</th></tr></thead><tbody>${report.fields.map((field) => `<tr><td class="tb-mono">${esc(field.path)}${field.isMoney ? ' <span class="tb-tag">金额</span>' : ''}</td><td>${esc(field.value)}</td></tr>`).join('')}</tbody></table>` : ''}
               </div>` : '';
          result = `
            <div class="nbt-result nbt-${kind}${low ? ' nbt-low' : ''}"${low ? ' style="border-color:#ff9f0a"' : ''}>
              <div class="nbt-result-head">
                <span class="nbt-status nbt-st-${esc(report.status || 'ok')}">${esc(statusText(report))}</span>
                <strong class="nbt-headline"${low ? ' style="color:#ff9f0a"' : ''}>${esc(report.headline || '')}</strong>
                ${lowTag}
                ${primary ? `<button type="button" class="tb-linklike nbt-copy-amount" data-act="copy-amount" data-id="${esc(account.id)}">复制金额</button>` : ''}
              </div>
              ${amounts}
              ${report.detail ? `<div class="nbt-detail">${esc(report.detail)}</div>` : ''}
              ${metaParts.length ? `<div class="nbt-meta">${esc(metaParts.join(' · '))}</div>` : ''}
              ${models}
              <div class="tb-actions nbt-result-actions">
                <button type="button" class="tb-linklike" data-act="toggle-raw" data-id="${esc(account.id)}">${isOpen ? '收起原始返回' : '查看原始返回'}</button>
                ${report.rawBody ? `<button type="button" class="tb-linklike" data-act="copy-raw" data-id="${esc(account.id)}">复制原始返回</button>` : ''}
              </div>
              ${raw}
            </div>`;
        }
        return `
          <div class="nbt-account">
            <div class="nbt-account-head">
              <div class="grow">
                <div class="nbt-account-name">${esc(account.name)} <span class="tb-muted nbt-key tb-mono">${esc(account.keyMasked || '')}</span></div>
                <div class="tb-muted nbt-small">${esc(account.baseUrl || '')}</div>
              </div>
              <div class="tb-actions">
                <button type="button" class="secondary" data-act="detect" data-id="${esc(account.id)}">检测</button>
                <button type="button" class="secondary" data-act="edit" data-id="${esc(account.id)}">编辑</button>
                <button type="button" class="secondary" data-act="delete" data-id="${esc(account.id)}">删除</button>
              </div>
            </div>
            ${result}
          </div>`;
      }

      function visibleProviders() {
        let list = providers.slice();
        if (filter === 'configured') list = list.filter((provider) => accounts.some((item) => item.providerId === provider.id));
        else if (filter === 'balance') list = list.filter((provider) => provider.kind === 'balance');
        else if (filter === 'probe') list = list.filter((provider) => provider.kind === 'probe');
        else if (filter === 'problem') {
          list = list.filter((provider) => providerAccounts(provider.id).some((account) => reports[account.id]?.needsAttention === true));
        }
        const tokens = keyword.trim().split(/[\s,，　]+/).filter(Boolean).map((token) => token.toLowerCase());
        if (tokens.length) {
          list = list.filter((provider) => {
            const accts = providerAccounts(provider.id);
            const haystack = [provider.name, provider.subtitle, provider.id, provider.note, provider.baseUrl, provider.balancePath, provider.probePath,
              ...accts.map((item) => `${item.name} ${item.keyMasked} ${item.baseUrl}`)].join(' ').toLowerCase();
            return tokens.every((token) => haystack.includes(token));
          });
        }
        return list;
      }

      function renderGrid() {
        const list = visibleProviders();
        refs.count.textContent = `${list.length} / ${providers.length} 家`;
        if (!providers.length) {
          refs.grid.innerHTML = '<div class="tb-empty">正在加载平台列表…</div>';
          return;
        }
        if (!list.length) {
          const tips = {
            all: '还没有任何平台。',
            configured: '还没填过 Key，先给一家填上。',
            balance: '没有可查余额的平台。',
            probe: '没有仅探活的平台。',
            problem: '目前没有检测出问题的账号。'
          };
          refs.grid.innerHTML = `<div class="tb-empty nbt-empty">换个关键词，或者把筛选切回「全部」。<br><span class="tb-muted">${esc(tips[filter] || '')}</span></div>`;
          return;
        }
        refs.grid.innerHTML = list.map(providerCard).join('');
      }

      function renderCustomList() {
        if (!customs.length) {
          refs.customList.innerHTML = '<div class="tb-muted nbt-custom-empty">还没有自定义厂商。下面可以加一个中转站或自建接口。</div>';
          return;
        }
        refs.customList.innerHTML = customs.map((item) => `
          <div class="tb-item">
            <div class="grow">
              <div class="nbt-custom-name">${esc(item.name)}</div>
              <div class="tb-muted nbt-small tb-mono">${esc(item.balanceUrl || item.baseUrl || '')} · ${item.method || 'GET'} · ${item.parser === 'oneapi' ? 'one-api' : 'generic'}</div>
            </div>
            <div class="tb-actions">
              <button type="button" class="secondary" data-cact="edit" data-id="${esc(item.id)}">编辑</button>
              <button type="button" class="secondary" data-cact="delete" data-id="${esc(item.id)}">删除</button>
            </div>
          </div>`).join('');
      }

      function renderAll() {
        renderSummary();
        renderGrid();
        renderCustomList();
      }

      // ---------------------------------------------------------------- 账号表单
      function scrollToCard(element) {
        if (element && typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }

      function resetAccountForm(keepProvider = true) {
        editingAccountId = null;
        refs.acctTitle.textContent = '添加 API 账号';
        refs.acctName.value = '';
        refs.baseInput.value = '';
        refs.keyInput.value = '';
        refs.keyInput.placeholder = '粘贴 API Key';
        refs.keyExisting.textContent = '';
        setKeyRevealed(false);
        refs.save.textContent = '保存';
        refs.cancel.classList.add('tb-hidden');
        if (!keepProvider && providers.length) refs.provider.value = providers[0].id;
        updateProviderHint();
      }

      function openAccountForm(accountId, providerId) {
        if (accountId) {
          const account = accounts.find((item) => item.id === accountId);
          if (!account) return;
          editingAccountId = account.id;
          refs.provider.value = account.providerId;
          refs.acctName.value = account.name || '';
          refs.baseInput.value = (account.baseUrl && account.baseUrl !== providerById(account.providerId)?.baseUrl) ? account.baseUrl : '';
          refs.keyInput.value = '';
          refs.keyInput.placeholder = `留空保留原 Key（${account.keyMasked || '已保存'}）`;
          refs.keyExisting.textContent = `当前已存：${account.keyMasked || '已保存'}`;
          setKeyRevealed(false);
          refs.acctTitle.textContent = '编辑 API 账号';
          refs.save.textContent = '保存修改';
          refs.cancel.classList.remove('tb-hidden');
          updateProviderHint();
          scrollToCard(q('#nb-account-card'));
          refs.keyInput.focus();
          return;
        }
        resetAccountForm();
        if (providerId && providerById(providerId)) refs.provider.value = providerId;
        updateProviderHint();
        scrollToCard(q('#nb-account-card'));
        refs.keyInput.focus();
      }

      async function saveAccount() {
        const providerId = refs.provider.value;
        const payload = {
          provider: providerId,
          name: refs.acctName.value.trim(),
          baseUrl: refs.baseInput.value.trim(),
          key: refs.keyInput.value.trim()
        };
        if (editingAccountId) payload.id = editingAccountId;
        const before = new Set(accounts.map((item) => item.id));
        try {
          const response = await ctx.call('balance.save', payload);
          accounts = response.accounts || [];
          const saved = editingAccountId
            ? accounts.find((item) => item.id === editingAccountId)
            : accounts.find((item) => !before.has(item.id));
          resetAccountForm();
          renderAll();
          if (saved) {
            ctx.notify('已保存，开始检测…');
            await detectAccounts([saved.id]);
          } else {
            ctx.notify('已保存');
          }
        } catch (error) {
          ToolUI.showError(ctx, null, error);
        }
      }

      async function deleteAccount(accountId) {
        const account = accounts.find((item) => item.id === accountId);
        if (!account) return;
        if (typeof window.confirm === 'function' && !window.confirm(`删除账号「${account.name}」和它保存的 Key？`)) return;
        try {
          const response = await ctx.call('balance.remove', { id: accountId });
          accounts = response.accounts || [];
          delete reports[accountId];
          expanded.delete(accountId);
          if (editingAccountId === accountId) resetAccountForm();
          renderAll();
          ctx.notify(`已删除 ${account.name}`);
        } catch (error) {
          ToolUI.showError(ctx, null, error);
        }
      }

      // ---------------------------------------------------------------- 自定义厂商
      function resetCustomForm(clearList = false) {
        editingCustomId = null;
        refs.customTitle.textContent = '添加自定义厂商';
        refs.cPreset.value = '';
        refs.cName.value = '';
        refs.cBase.value = 'https://';
        refs.cUrl.value = '';
        refs.cMethod.value = 'GET';
        refs.cAuth.value = 'bearer';
        refs.cParser.value = 'generic';
        refs.cCurrency.value = 'CNY';
        refs.cAuthHeader.value = 'Authorization';
        refs.cAuthPrefix.value = 'Bearer ';
        refs.cHeaders.value = '';
        refs.cNote.value = '';
        toggleAuthHeaderRow();
        if (clearList) refs.cPreset.focus();
      }

      function toggleAuthHeaderRow() {
        const row = q('#nb-c-header-row');
        if (row) row.classList.toggle('tb-hidden', refs.cAuth.value !== 'header');
      }

      function openCustomForm(id) {
        const item = customs.find((entry) => entry.id === id);
        if (!item) return;
        editingCustomId = item.id;
        refs.customTitle.textContent = `编辑自定义厂商：${item.name}`;
        refs.cPreset.value = '';
        refs.cName.value = item.name || '';
        refs.cBase.value = item.baseUrl || '';
        refs.cUrl.value = item.balanceUrl || '';
        refs.cMethod.value = item.method === 'POST' ? 'POST' : 'GET';
        refs.cAuth.value = item.auth || 'bearer';
        refs.cParser.value = item.parser === 'oneapi' ? 'oneapi' : 'generic';
        refs.cCurrency.value = item.currency || 'CNY';
        if (!refs.cCurrency.value) refs.cCurrency.value = 'CNY';
        refs.cAuthHeader.value = item.authHeader || 'Authorization';
        refs.cAuthPrefix.value = item.authPrefix !== undefined ? item.authPrefix : 'Bearer ';
        refs.cHeaders.value = item.headersText || '';
        refs.cNote.value = item.note || '';
        toggleAuthHeaderRow();
        scrollToCard(q('#nb-custom-card'));
      }

      function applyPreset(name) {
        const preset = CUSTOM_PRESETS[name];
        if (!preset) return;
        refs.cName.value = preset.name;
        refs.cBase.value = preset.baseUrl;
        refs.cUrl.value = preset.balanceUrl || '';
        refs.cMethod.value = preset.method;
        refs.cAuth.value = preset.auth;
        refs.cParser.value = preset.parser;
        refs.cCurrency.value = preset.currency;
        refs.cNote.value = preset.note;
        refs.cAuthHeader.value = 'Authorization';
        refs.cAuthPrefix.value = 'Bearer ';
        if (name === 'oneapi' && !refs.cHeaders.value.includes('New-Api-User')) {
          refs.cHeaders.value = 'New-Api-User: 你的用户ID';
        }
        toggleAuthHeaderRow();
        if (name === 'oneapi') ctx.notify('记得把额外请求头里的 New-Api-User 改成你的用户 ID');
      }

      async function saveCustom() {
        const payload = {
          name: refs.cName.value.trim(),
          baseUrl: refs.cBase.value.trim(),
          balanceUrl: refs.cUrl.value.trim(),
          method: refs.cMethod.value,
          auth: refs.cAuth.value,
          authHeader: refs.cAuthHeader.value.trim(),
          authPrefix: refs.cAuthPrefix.value,
          parser: refs.cParser.value,
          currency: refs.cCurrency.value,
          note: refs.cNote.value.trim(),
          headers: refs.cHeaders.value
        };
        if (editingCustomId) payload.id = editingCustomId;
        if (!payload.name) { ctx.notify('先给这个厂商起个名字', true); refs.cName.focus(); return; }
        if (!payload.baseUrl && !payload.balanceUrl) { ctx.notify('接口地址和余额查询地址至少填一个', true); refs.cBase.focus(); return; }
        try {
          await ctx.call('balance.custom.save', payload);
          const wasEditing = !!editingCustomId;
          resetCustomForm();
          await loadAll();
          renderProviderSelect();
          renderAll();
          ctx.notify(wasEditing ? '自定义厂商已更新' : '已添加自定义厂商');
        } catch (error) {
          ToolUI.showError(ctx, null, error);
        }
      }

      async function deleteCustom(id) {
        const item = customs.find((entry) => entry.id === id);
        if (!item) return;
        if (typeof window.confirm === 'function' && !window.confirm(`删除自定义厂商「${item.name}」？它下面保存的 Key 账号会一起删除。`)) return;
        try {
          await ctx.call('balance.custom.remove', { id });
          if (editingCustomId === id) resetCustomForm();
          const before = new Set(accounts.map((entry) => entry.id));
          await loadAll();
          const after = new Set(accounts.map((entry) => entry.id));
          for (const accountId of before) {
            if (!after.has(accountId)) {
              delete reports[accountId];
              expanded.delete(accountId);
            }
          }
          if (editingAccountId && !after.has(editingAccountId)) resetAccountForm();
          renderProviderSelect();
          renderAll();
          ctx.notify(`已删除 ${item.name}`);
        } catch (error) {
          ToolUI.showError(ctx, null, error);
        }
      }

      // ---------------------------------------------------------------- 检测
      function failureReport(id, name, error) {
        return {
          id, name, accountName: name, ok: false, status: 'networkError', statusLabel: '网络错误',
          headline: '检测出错', detail: error?.message || String(error || '未知错误'),
          error: error?.message || String(error || '未知错误'), amounts: [], fields: [], rawBody: '',
          available: false, needsAttention: true, queriedAt: new Date().toISOString()
        };
      }

      async function detectAccounts(ids) {
        for (const id of ids) {
          detecting.add(id);
          renderAll();
          try {
            const response = await ctx.call('balance.check', { id });
            if (response && response.result) reports[id] = response.result;
          } catch (error) {
            const account = accounts.find((item) => item.id === id);
            reports[id] = failureReport(id, account?.name || '账号', error);
          } finally {
            detecting.delete(id);
            renderAll();
          }
        }
        renderAll();
      }

      async function detectAll() {
        if (running) return;
        if (!accounts.length) { ctx.notify('还没填过 Key，先给一家填上'); return; }
        running = true;
        for (const account of accounts) detecting.add(account.id);
        renderAll();
        refs.running.textContent = `检测中 ${accounts.length} 个账号…`;
        q('#nb-detect-all').disabled = true;
        try {
          const response = await ctx.call('balance.all');
          const results = response?.results || [];
          for (const result of results) {
            if (!result || !result.id) continue;
            if (result.accountName === undefined) {
              const account = accounts.find((item) => item.id === result.id);
              result.accountName = account?.name || '';
            }
            reports[result.id] = result;
          }
        } catch (error) {
          ToolUI.showError(ctx, null, error);
        } finally {
          running = false;
          detecting.clear();
          refs.running.textContent = '';
          q('#nb-detect-all').disabled = false;
        }
        renderAll();
        let lowCount = 0;
        let problemProviders = 0;
        for (const provider of providers) {
          let problem = false;
          for (const account of providerAccounts(provider.id)) {
            const report = reports[account.id];
            if (!report) continue;
            if (report.needsAttention === true) problem = true;
            if (report.status === 'ok') {
              const primary = primaryAmount(report);
              if (threshold > 0 && primary && primary.kind !== 'used' && primary.value < threshold) lowCount += 1;
            }
          }
          if (problem) problemProviders += 1;
        }
        if (lowCount > 0) ctx.notify(`有 ${lowCount} 个账号余额低于阈值 ${threshold}`);
        else if (problemProviders > 0) ctx.notify(`有 ${problemProviders} 家需要关注`, true);
        else ctx.notify('检测完成');
      }

      // ---------------------------------------------------------------- 汇总复制
      function summaryText() {
        const lines = ['大模型 API 余额 · 检测汇总', ''];
        const configured = providers.filter((provider) => accounts.some((item) => item.providerId === provider.id));
        if (!configured.length) lines.push('（还没有配置任何 Key）');
        for (const provider of configured) {
          for (const account of providerAccounts(provider.id)) {
            const label = account.name && account.name !== provider.name ? `${provider.name}（${account.name}）` : provider.name;
            const report = reports[account.id];
            if (!report) {
              lines.push(`· ${label}：${provider.kind === 'balance' ? '可查余额' : '仅探活'}，尚未检测`);
              continue;
            }
            if (report.status === 'ok') {
              const primary = primaryAmount(report);
              if (primary) {
                let line = `· ${label}：${money(primary.value, primary.currency)}`;
                const others = (report.amounts || []).filter((item) => item !== primary).map((item) => `${item.label} ${money(item.value, item.currency)}`);
                if (others.length) line += `（${others.join('，')}）`;
                lines.push(line);
              } else {
                lines.push(`· ${label}：${report.headline || 'Key 有效'}`);
              }
            } else {
              lines.push(`· ${label}：${report.headline || statusText(report)}${report.httpStatus ? ` (HTTP ${report.httpStatus})` : ''}`);
            }
          }
        }
        const totals = {};
        for (const provider of providers) {
          for (const account of providerAccounts(provider.id)) {
            const report = reports[account.id];
            if (!report || report.status !== 'ok') continue;
            const primary = primaryAmount(report);
            if (!primary || primary.kind === 'used') continue;
            const currency = String(primary.currency || 'CNY').toUpperCase();
            totals[currency] = (totals[currency] || 0) + primary.value;
          }
        }
        const currencies = Object.keys(totals).sort();
        if (currencies.length) {
          lines.push('');
          lines.push(`已知余额合计：${currencies.map((currency) => money(totals[currency], currency)).join(' + ')}`);
        }
        lines.push('');
        lines.push('（Token 用量与账单以各平台控制台为准）');
        return lines.join('\n');
      }

      // ---------------------------------------------------------------- 事件
      async function loadAll() {
        try {
          const [providerResponse, accountResponse, customResponse] = await Promise.all([
            ctx.call('balance.providers'),
            ctx.call('balance.list'),
            ctx.call('balance.custom.list')
          ]);
          providers = providerResponse?.providers || customResponse?.providers || [];
          accounts = accountResponse?.accounts || [];
          customs = customResponse?.customProviders || [];
        } catch (error) {
          ToolUI.showError(ctx, null, error);
        }
      }

      refs.grid.addEventListener('click', async (event) => {
        const button = event.target.closest('button[data-act]');
        if (!button) return;
        const act = button.dataset.act;
        const id = button.dataset.id;
        if (act === 'open') {
          const url = button.dataset.url;
          if (!url) return;
          try { await ctx.call('balance.open', { url }); } catch (error) { ToolUI.showError(ctx, null, error); }
        } else if (act === 'add-key') {
          openAccountForm(null, button.dataset.provider);
        } else if (act === 'detect') {
          await detectAccounts([id]);
        } else if (act === 'edit') {
          openAccountForm(id);
        } else if (act === 'delete') {
          await deleteAccount(id);
        } else if (act === 'toggle-raw') {
          if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
          renderGrid();
        } else if (act === 'copy-raw') {
          const report = reports[id];
          if (report?.rawBody) { ctx.copyText(report.rawBody); ctx.notify('已复制原始返回'); }
        } else if (act === 'copy-amount') {
          const report = reports[id];
          const primary = report ? primaryAmount(report) : null;
          if (primary) {
            ctx.copyText(money(primary.value, primary.currency));
            ctx.notify('已复制金额');
          }
        } else if (act === 'edit-custom') {
          openCustomForm(id);
        }
      });

      refs.search.addEventListener('input', () => { keyword = refs.search.value; renderGrid(); });

      refs.filter.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-value]');
        if (!button) return;
        for (const item of refs.filter.querySelectorAll('button')) item.classList.remove('active');
        button.classList.add('active');
        filter = button.dataset.value;
        renderGrid();
      });

      refs.threshold.addEventListener('input', () => {
        const value = Number(refs.threshold.value);
        if (!Number.isFinite(value) || value < 0) return;
        threshold = value;
        localStorage.setItem(LS_THRESHOLD, String(threshold));
        renderSummary();
        renderGrid();
      });

      refs.auto.addEventListener('change', () => {
        localStorage.setItem(LS_AUTO, refs.auto.checked ? '1' : '0');
        ctx.notify(refs.auto.checked ? '打开页面时自动检测已开启' : '打开页面时自动检测已关闭');
      });

      refs.showCustom.addEventListener('change', () => {
        showCustom = refs.showCustom.checked;
        localStorage.setItem(LS_SHOW_CUSTOM, showCustom ? '1' : '0');
        applyShowCustom();
        ctx.notify(showCustom ? '已显示自定义厂商区域' : '已隐藏自定义厂商区域');
      });

      q('#nb-detect-all').addEventListener('click', () => { detectAll(); });
      q('#nb-copy').addEventListener('click', () => { ctx.copyText(summaryText()); ctx.notify('已复制汇总'); });

      refs.provider.addEventListener('change', () => {
        if (!editingAccountId) refs.acctName.placeholder = '例如：主力账号';
        updateProviderHint();
      });
      refs.save.addEventListener('click', () => { saveAccount(); });
      refs.cancel.addEventListener('click', () => { resetAccountForm(); renderAll(); });
      refs.openKey.addEventListener('click', async () => {
        if (!refs.openKey.dataset.url) return;
        try { await ctx.call('balance.open', { url: refs.openKey.dataset.url }); } catch (error) { ToolUI.showError(ctx, null, error); }
      });
      refs.openConsole.addEventListener('click', async () => {
        if (!refs.openConsole.dataset.url) return;
        try { await ctx.call('balance.open', { url: refs.openConsole.dataset.url }); } catch (error) { ToolUI.showError(ctx, null, error); }
      });
      refs.keyInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') saveAccount(); });
      refs.keyInput.addEventListener('input', autoSelectProviderFromKey);
      refs.keyToggle.addEventListener('click', () => setKeyRevealed(!keyRevealed));
      refs.keyPaste.addEventListener('click', async () => {
        try {
          const response = await ctx.call('balance.clipboard.read');
          const text = String(response?.text || '').trim();
          if (!text) { ctx.notify('剪贴板里没有文本', true); return; }
          refs.keyInput.value = text;
          autoSelectProviderFromKey();
          ctx.notify('已粘贴剪贴板内容');
        } catch (error) {
          ToolUI.showError(ctx, null, error);
        }
      });

      refs.cPreset.addEventListener('change', () => applyPreset(refs.cPreset.value));
      refs.cAuth.addEventListener('change', toggleAuthHeaderRow);
      refs.customList.addEventListener('click', async (event) => {
        const button = event.target.closest('button[data-cact]');
        if (!button) return;
        if (button.dataset.cact === 'edit') openCustomForm(button.dataset.id);
        else if (button.dataset.cact === 'delete') await deleteCustom(button.dataset.id);
      });
      q('#nb-c-save').addEventListener('click', () => { saveCustom(); });
      q('#nb-c-cancel').addEventListener('click', () => resetCustomForm());
      q('#nb-custom-new').addEventListener('click', () => {
        resetCustomForm();
        scrollToCard(q('#nb-custom-card'));
        refs.cName.focus();
      });

      // ---------------------------------------------------------------- 启动
      async function boot() {
        await loadAll();
        renderProviderSelect();
        resetAccountForm(false);
        resetCustomForm();
        applyShowCustom();
        renderAll();
        if (refs.auto.checked && accounts.length && !autoDetectDone) {
          autoDetectDone = true;
          ctx.timeout(() => { detectAll(); }, 80);
        }
      }

      boot();

      ctx.onCleanup(() => {
        expanded.clear();
        reports = {};
      });
    }
  });
})();
