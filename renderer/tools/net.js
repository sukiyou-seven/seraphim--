// 网络工具箱：HTTP 请求、cURL 互转、DNS、IP 归属地、Ping、Telnet、Webhook。
(function () {
  if (!document.getElementById('tb-net-balance-css')) {
    const link = document.createElement('link');
    link.id = 'tb-net-balance-css';
    link.rel = 'stylesheet';
    link.href = 'tools/tool-net-balance.css';
    document.head.appendChild(link);
  }

  const HTTP_HISTORY_KEY = 'tb.net.http.history';
  const WEBHOOK_CONFIG_KEY = 'tb.net.webhook.config';
  const WEBHOOK_RUNNING_KEY = 'tb.net.webhook.running';
  const WEBHOOK_AUTO_KEY = 'tb.net.webhook.auto';
  const WEBHOOK_EXPAND_KEY = 'tb.net.webhook.expand';
  const WEBHOOK_SOUND_KEY = 'tb.net.webhook.sound';

  const DNS_SERVERS = [
    ['', '系统默认 resolver'], ['8.8.8.8', 'Google · 8.8.8.8'], ['8.8.4.4', 'Google · 8.8.4.4'],
    ['1.1.1.1', 'Cloudflare · 1.1.1.1'], ['1.0.0.1', 'Cloudflare · 1.0.0.1'],
    ['9.9.9.9', 'Quad9 · 9.9.9.9'], ['208.67.222.222', 'OpenDNS · 208.67.222.222'],
    ['223.5.5.5', '阿里 DNS · 223.5.5.5'], ['119.29.29.29', '腾讯 DNSPod · 119.29.29.29'],
    ['114.114.114.114', '114 DNS · 114.114.114.114'], ['custom', '自定义服务器…']
  ];
  const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'SRV', 'PTR', 'CAA', 'ANY'];
  const DNS_STATUS_MEANINGS = {
    NOERROR: '查询成功', NXDOMAIN: '域名不存在', SERVFAIL: '上游解析失败',
    REFUSED: '服务器拒绝解析', FORMERR: '请求格式错误', NOTIMP: '服务器不支持该查询', TIMEOUT: '查询超时'
  };
  const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
  const PING_QUICK_TELNET = [
    ['crlf', '回车 (CRLF)'], ['ctrl-c', 'Ctrl+C'], ['ctrl-d', 'Ctrl+D'], ['ctrl-z', 'Ctrl+Z'], ['tab', 'Tab'], ['backspace', '退格'], ['clear', '清屏']
  ];
  const TELNET_TEMPLATES = { GET: 'GET / HTTP/1.0', HEAD: 'HEAD / HTTP/1.1', EHLO: 'EHLO test.local', BLANK: '' };
  const IP_SCOPE_PROVIDERS = {
    own: ['ipip', 'ipapi', 'canhazip', 'canhazip6', 'ipapiiis', 'ipinfo'],
    geo: ['ipapi', 'ipwho', 'ipapiiis']
  };
  const NET_PREF = 'tb.net.pref.';
  const PERSIST_FIELDS = [
    'nh-method', 'nh-url', 'nh-follow', 'nh-insecure', 'nh-timeout', 'nh-maxredir', 'nh-body-mode', 'nh-raw',
    'nc-cmd-input', 'nc-method', 'nc-url', 'nc-body-mode', 'nc-raw', 'nc-auth', 'nc-cookies', 'nc-ua', 'nc-referer',
    'nc-follow', 'nc-insecure', 'nc-compressed', 'nc-include', 'nc-head', 'nc-silent', 'nc-verbose', 'nc-output', 'nc-connect', 'nc-max', 'nc-style',
    'nd-domain', 'nd-type', 'nd-server', 'nd-custom', 'nd-timeout', 'nd-tcp', 'nd-dnssec', 'nd-trace',
    'ni-scope', 'ni-ip', 'ni-timeout',
    'np-host', 'np-count', 'np-interval', 'np-size', 'np-wait', 'np-ipv4', 'np-ipv6', 'np-reverse',
    'nt-host', 'nt-port', 'nt-timeout', 'nt-cols', 'nt-rows', 'nt-newline'
  ];

  function fmtTime(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    const pad = (value) => String(value).padStart(2, '0');
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }
  function shellQuote(text) {
    const value = String(text ?? '');
    if (value === '') return "''";
    if (/^[a-zA-Z0-9,./:@%+=_-]+$/.test(value)) return value;
    return `'${value.replace(/'/g, "'\\''")}'`;
  }
  function msText(value) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
    const number = Number(value);
    return number >= 1000 ? `${(number / 1000).toFixed(2)} s` : `${Math.round(number * 10) / 10} ms`;
  }
  function beep() {
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return;
      const audio = new Ctor();
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = 880;
      gain.gain.value = 0.06;
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start();
      oscillator.stop(audio.currentTime + 0.12);
      setTimeout(() => { try { audio.close(); } catch { /* 忽略 */ } }, 400);
    } catch { /* 没有音频设备就算了 */ }
  }

  // ------------------------------------------------------------------ 行编辑器
  function headerRowHtml(header = {}) {
    return `<div class="net-row" data-hrow>
      <input type="checkbox" data-henabled ${header.enabled !== false ? 'checked' : ''} title="启用">
      <input data-hname placeholder="请求头名" value="${escText(header.name)}">
      <input data-hvalue placeholder="值" value="${escText(header.value)}">
      <button type="button" class="secondary net-row-del" data-del-row title="删除这一行">×</button>
    </div>`;
  }
  function fieldRowHtml(field = {}) {
    return `<div class="net-row" data-frow>
      <input type="checkbox" data-fenabled ${field.enabled !== false ? 'checked' : ''} title="启用">
      <input data-fname placeholder="字段名" value="${escText(field.name)}">
      <input data-fvalue placeholder="字段值" value="${escText(field.value)}">
      <button type="button" class="secondary net-row-del" data-del-row title="删除这一行">×</button>
    </div>`;
  }
  function httpFileRowHtml(field = {}) {
    return `<div class="net-row net-file-row" data-frow data-file-row>
      <input type="checkbox" data-fenabled ${field.enabled !== false ? 'checked' : ''} title="启用">
      <input data-fname placeholder="字段名" value="${escText(field.name)}">
      <span class="net-file-name tb-muted">${escText(field.filename || '未选择文件')}</span>
      <input type="file" class="net-file-input" title="选择文件">
      <input data-fpath class="net-file-input" placeholder="或填本地文件路径" title="本地文件路径（可选）" value="${escText(field.path || '')}">
      <button type="button" class="secondary net-row-del" data-del-row title="删除这一行">×</button>
    </div>`;
  }
  function curlFileRowHtml(field = {}) {
    return `<div class="net-row" data-ffrow>
      <input data-ffname placeholder="文件字段名" value="${escText(field.name)}">
      <input data-ffvalue placeholder="/path/to/file" value="${escText(field.value)}">
      <button type="button" class="secondary net-row-del" data-del-row title="删除这一行">×</button>
    </div>`;
  }
  let escText = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  Toolbox.registerTool({
    id: 'net', group: '网络与远程', title: '网络工具箱',
    subtitle: 'HTTP 请求与 cURL 互转、DNS、IP 归属地、Ping、Telnet 与 Webhook。',
    mount(root, ctx) {
      const q = ctx.q;
      const esc = ctx.esc;
      escText = esc;
      const raw = (selector) => { const el = q(selector); return el ? el.value : ''; };
      const trimmed = (selector) => raw(selector).trim();
      const isChecked = (selector) => { const el = q(selector); return !!(el && el.checked); };
      const show = (selector, visible) => { const el = q(selector); if (el) el.classList.toggle('tb-hidden', !visible); };
      const setText = (selector, text) => { const el = q(selector); if (el) el.textContent = text; };
      const setHtml = (selector, html) => { const el = q(selector); if (el) el.innerHTML = html; };
      const el = (selector) => q(selector);
      const prefGet = (key, fallback = undefined) => {
        try {
          const rawValue = localStorage.getItem(NET_PREF + key);
          return rawValue === null ? fallback : JSON.parse(rawValue);
        } catch { return fallback; }
      };
      const prefSet = (key, value) => {
        try { localStorage.setItem(NET_PREF + key, JSON.stringify(value)); } catch { /* 忽略存储失败 */ }
      };

      const state = {
        activeTab: 'http',
        autoRun: {},
        http: { response: null, request: null, view: 'pretty', history: [], bodyShown: '' },
        curl: { request: null, mode: 'build' },
        ip: { providers: [], results: {}, loading: false, job: null, scope: 'own', selectedByScope: {} },
        ping: { sessionId: null, packets: [], timer: null, stats: null, info: null },
        telnet: { sessionId: null, term: null, fit: null, stats: null, connected: false, connecting: false },
        webhook: { info: null, requests: [], expanded: new Set(), keyword: '', listening: false }
      };

      root.innerHTML = `
      <div class="tb-page tb-stack net-page">
        <div class="tb-card">
          <div class="tb-card-head">
            <h2>网络工具箱</h2>
            <span class="tb-muted">网络请求都在主进程发，这里只管填参数看结果。</span>
          </div>
          ${ToolUI.seg('net-tabs', [['http', 'HTTP 请求'], ['curl', 'cURL 互转'], ['dns', 'DNS'], ['ip', 'IP 归属地'], ['ping', 'Ping'], ['telnet', 'Telnet'], ['webhook', 'Webhook']], 'http')}
        </div>

        <!-- ============================== HTTP ============================== -->
        <div class="tb-stack" data-net-panel="http">
          <div class="tb-card">
            <div class="net-request-line">
              <select id="nh-method">${METHODS.map((m) => `<option value="${m}">${m}</option>`).join('')}</select>
              <input id="nh-url" placeholder="https://example.com/api/things" spellcheck="false">
              <button type="button" id="nh-send">发送</button>
              <button type="button" id="nh-cancel" class="secondary" disabled>取消</button>
            </div>
            <div class="net-opts">
              <label class="tb-check"><input type="checkbox" id="nh-follow" checked><span>跟随重定向</span></label>
              <label class="tb-check"><input type="checkbox" id="nh-insecure"><span>信任自签证书 (-k)</span></label>
              <label class="net-opt-inline">超时 <input type="number" id="nh-timeout" min="100" max="300000" step="100" value="30000"> ms</label>
              <label class="net-opt-inline">最大重定向 <input type="number" id="nh-maxredir" min="0" max="20" value="10"></label>
              <button type="button" id="nh-copy-curl" class="secondary">复制为 cURL</button>
            </div>
            <div class="tb-section-title">请求头</div>
            <div id="nh-headers" class="net-rows"></div>
            <button type="button" id="nh-add-header" class="secondary net-add">+ 添加请求头</button>
            <div class="tb-section-title">请求体</div>
            <div class="net-opts">
              <label class="net-opt-inline">模式
                <select id="nh-body-mode">
                  <option value="none">无</option>
                  <option value="json">JSON</option>
                  <option value="raw">原始文本</option>
                  <option value="form">表单 (x-www-form-urlencoded)</option>
                  <option value="multipart">multipart 文件上传</option>
                </select>
              </label>
            </div>
            <div id="nh-body-text-wrap" class="tb-hidden">
              <textarea id="nh-raw" class="net-code" placeholder="原始请求体" spellcheck="false"></textarea>
              <button type="button" id="nh-json-beautify" class="secondary net-add">美化 JSON</button>
            </div>
            <div id="nh-body-form-wrap" class="tb-hidden">
              <div id="nh-form-fields" class="net-rows"></div>
              <button type="button" id="nh-add-form" class="secondary net-add">+ 添加表单字段</button>
            </div>
            <div id="nh-body-multipart-wrap" class="tb-hidden">
              <div class="tb-section-title">文本字段</div>
              <div id="nh-mp-text" class="net-rows"></div>
              <button type="button" id="nh-add-mp-text" class="secondary net-add">+ 添加文本字段</button>
              <div class="tb-section-title">文件字段</div>
              <div id="nh-mp-files" class="net-rows"></div>
              <button type="button" id="nh-add-mp-file" class="secondary net-add">+ 选择文件</button>
            </div>
          </div>

          <div class="tb-card tb-hidden" id="nh-result">
            <div id="nh-error" class="net-error"></div>
            <div class="net-result-head">
              <span id="nh-status" class="net-status"></span>
              <span id="nh-meta" class="tb-muted"></span>
            </div>
            <div id="nh-final-url" class="tb-muted net-small tb-mono"></div>
            <div id="nh-redirects" class="net-redirects"></div>
            <div id="nh-timings" class="net-timings"></div>
            <details class="net-details">
              <summary>响应头</summary>
              <div id="nh-resp-headers"></div>
            </details>
            <div class="net-result-actions">
              ${ToolUI.seg('nh-view-seg', [['pretty', 'JSON 美化'], ['raw', '原始文本']], 'pretty')}
              <button type="button" id="nh-copy-body" class="secondary">复制响应体</button>
              <button type="button" id="nh-copy-headers" class="secondary">复制响应头</button>
              <button type="button" id="nh-save-body" class="secondary">保存响应体</button>
              <button type="button" id="nh-copy-curl-resp" class="secondary">复制为 cURL</button>
            </div>
            <pre id="nh-body" class="tb-output net-pre"></pre>
          </div>

          <div class="tb-card">
            <div class="tb-card-head">
              <h2>请求历史</h2>
              <button type="button" id="nh-history-clear" class="secondary">清空</button>
            </div>
            <div class="tb-muted net-small">最近 20 条请求，点「载入」把参数填回上面。</div>
            <div id="nh-history" class="tb-list"></div>
          </div>
        </div>

        <!-- ============================== cURL ============================== -->
        <div class="tb-stack tb-hidden" data-net-panel="curl">
          <div class="tb-card">
            <div class="tb-card-head">
              <h2>cURL 互转</h2>
              ${ToolUI.seg('nc-mode', [['parse', '解析 cURL'], ['build', '构建 cURL']], 'build')}
            </div>
          </div>
          <div class="tb-card" data-curl-panel="parse">
            <div class="tb-card-head"><h2>解析 cURL 命令 → 表单</h2><span class="tb-muted">支持 -X / -H / -d / -F / -u / -b / -A / -e / --data-urlencode 等</span></div>
            <textarea id="nc-cmd-input" class="net-code net-cmd-input" placeholder="粘贴一条 curl 命令，例如：&#10;curl -X POST 'https://example.com/api' -H 'Content-Type: application/json' -d '{&quot;a&quot;: 1}'" spellcheck="false"></textarea>
            <div class="tb-actions">
              <button type="button" id="nc-parse">解析成表单</button>
              <button type="button" id="nc-paste" class="secondary">从剪贴板读取</button>
              <button type="button" id="nc-clear-cmd" class="secondary">清空</button>
            </div>
            <div id="nc-warnings" class="net-warnings"></div>
            <div id="nc-unknown" class="net-unknown"></div>
          </div>
          <div class="tb-card" data-curl-panel="build">
            <div class="tb-card-head"><h2>表单 → cURL 命令</h2><span class="tb-muted">三种输出风格：多行、单行、简洁（省掉调试类参数）</span></div>
            <div class="net-request-line">
              <select id="nc-method">${METHODS.map((m) => `<option value="${m}">${m}</option>`).join('')}</select>
              <input id="nc-url" placeholder="https://example.com/api" spellcheck="false">
            </div>
            <div class="tb-section-title">请求头</div>
            <div id="nc-headers" class="net-rows"></div>
            <button type="button" id="nc-add-header" class="secondary net-add">+ 添加请求头</button>
            <div class="tb-section-title">请求体</div>
            <div class="net-opts">
              <label class="net-opt-inline">模式
                <select id="nc-body-mode">
                  <option value="none">无</option>
                  <option value="json">JSON</option>
                  <option value="raw">原始文本</option>
                  <option value="form">表单 (--data-urlencode)</option>
                  <option value="multipart">multipart (-F)</option>
                </select>
              </label>
            </div>
            <div id="nc-text-wrap" class="tb-hidden">
              <textarea id="nc-raw" class="net-code" placeholder="原始请求体" spellcheck="false"></textarea>
            </div>
            <div id="nc-data-wrap" class="tb-hidden">
              <div id="nc-data" class="net-rows"></div>
              <button type="button" id="nc-add-data" class="secondary net-add">+ 添加字段</button>
            </div>
            <div id="nc-files-wrap" class="tb-hidden">
              <div id="nc-files" class="net-rows"></div>
              <button type="button" id="nc-add-file" class="secondary net-add">+ 添加文件字段</button>
            </div>
            <div class="tb-section-title">认证</div>
            <div class="net-opts">
              <label class="net-opt-inline">方式
                <select id="nc-auth">
                  <option value="none">无</option>
                  <option value="basic">Basic (-u 用户名:密码)</option>
                  <option value="bearer">Bearer Token (-H Authorization)</option>
                </select>
              </label>
            </div>
            <div id="nc-basic-wrap" class="net-opts tb-hidden">
              <label class="net-opt-inline">用户名 <input id="nc-user" placeholder="user" spellcheck="false"></label>
              <label class="net-opt-inline">密码 <input id="nc-pass" type="password" placeholder="password"></label>
            </div>
            <div id="nc-bearer-wrap" class="net-opts tb-hidden">
              <label class="net-opt-inline">Token <input id="nc-bearer" placeholder="token" spellcheck="false"></label>
            </div>
            <div class="net-opts">
              <label class="net-opt-inline">Cookie <input id="nc-cookies" placeholder="a=1; b=2" spellcheck="false"></label>
            </div>
            <div class="net-opts">
              <label class="net-opt-inline">User-Agent <input id="nc-ua" placeholder="留空不写" spellcheck="false"></label>
              <label class="net-opt-inline">Referer <input id="nc-referer" placeholder="留空不写" spellcheck="false"></label>
            </div>
            <div class="net-opts">
              <label class="tb-check"><input type="checkbox" id="nc-follow"><span>-L 跟随重定向</span></label>
              <label class="tb-check"><input type="checkbox" id="nc-insecure"><span>-k 忽略证书</span></label>
              <label class="tb-check"><input type="checkbox" id="nc-compressed"><span>--compressed</span></label>
              <label class="tb-check"><input type="checkbox" id="nc-include"><span>-i 输出响应头</span></label>
              <label class="tb-check"><input type="checkbox" id="nc-head"><span>-I 只取响应头</span></label>
              <label class="tb-check"><input type="checkbox" id="nc-silent"><span>-s 静默</span></label>
              <label class="tb-check"><input type="checkbox" id="nc-verbose"><span>-v 详细</span></label>
            </div>
            <div class="net-opts">
              <label class="net-opt-inline">输出文件 (-o) <input id="nc-output" placeholder="留空不写" spellcheck="false"></label>
              <label class="net-opt-inline">连接超时 <input id="nc-connect" placeholder="秒" spellcheck="false"></label>
              <label class="net-opt-inline">总超时 (-m) <input id="nc-max" placeholder="秒" spellcheck="false"></label>
            </div>
            <div class="tb-actions">
              <select id="nc-style">
                <option value="multiLine">多行风格（反斜杠换行）</option>
                <option value="singleLine">单行风格</option>
                <option value="pretty">简洁风格（省掉调试参数）</option>
              </select>
              <button type="button" id="nc-build">生成命令</button>
              <button type="button" id="nc-copy" class="secondary">复制命令</button>
              <button type="button" id="nc-reverse" class="secondary">反解析这条命令</button>
            </div>
            <pre id="nc-output-cmd" class="tb-output net-pre"></pre>
          </div>
        </div>

        <!-- ============================== DNS ============================== -->
        <div class="tb-stack tb-hidden" data-net-panel="dns">
          <div class="tb-card">
            <div class="net-request-line">
              <input id="nd-domain" placeholder="example.com" spellcheck="false">
              <select id="nd-type">${DNS_TYPES.map((t) => `<option value="${t}">${t}</option>`).join('')}</select>
              <select id="nd-server">${DNS_SERVERS.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>
              <input id="nd-custom" class="tb-hidden" placeholder="自定义服务器 1.2.3.4 或 DoH 主机" spellcheck="false">
              <button type="button" id="nd-query">查询</button>
            </div>
            <div class="net-opts">
              <label class="net-opt-inline">超时 <input type="number" id="nd-timeout" min="1" max="30" value="5"> 秒</label>
              <label class="tb-check"><input type="checkbox" id="nd-tcp"><span>+tcp</span></label>
              <label class="tb-check"><input type="checkbox" id="nd-dnssec"><span>+dnssec</span></label>
              <label class="tb-check"><input type="checkbox" id="nd-trace"><span>+trace（从根服务器逐级追踪）</span></label>
              <button type="button" id="nd-copy-output" class="secondary">复制 dig 原始输出</button>
            </div>
            <div id="nd-error" class="net-error"></div>
          </div>
          <div class="tb-card tb-hidden" id="nd-result">
            <div class="net-result-head"><span id="nd-summary" class="tb-muted"></span></div>
            <div class="tb-section-title">ANSWER</div>
            <div id="nd-answer"></div>
            <div class="tb-section-title">AUTHORITY</div>
            <div id="nd-authority"></div>
            <div class="tb-section-title">ADDITIONAL</div>
            <div id="nd-additional"></div>
            <details class="net-details">
              <summary>dig 原始输出</summary>
              <pre id="nd-output" class="tb-output net-pre"></pre>
            </details>
            <details class="net-details">
              <summary>整理后的记录（便于复制）</summary>
              <pre id="nd-records" class="tb-output net-pre"></pre>
            </details>
          </div>
          <div class="tb-card">
            <div class="tb-card-head">
              <h2>本机 DNS 配置</h2>
              <button type="button" id="nd-local-btn" class="secondary">读取本机配置</button>
            </div>
            <div id="nd-local" class="net-local"><div class="tb-muted">点上面的按钮读取系统 resolver 与 hosts 文件。</div></div>
          </div>
        </div>

        <!-- ============================== IP ============================== -->
        <div class="tb-stack tb-hidden" data-net-panel="ip">
          <div class="tb-card">
            <div class="tb-card-head">
              <h2>IP 归属地查询</h2>
              <button type="button" id="ni-copy" class="secondary">复制汇总</button>
            </div>
            <div class="net-request-line">
              <select id="ni-scope">
                <option value="own">本机公网 IP</option>
                <option value="geo">IP 归属地</option>
              </select>
              <input id="ni-ip" placeholder="输入要查询的 IP 或域名" spellcheck="false">
              <label class="net-opt-inline">超时 <input type="number" id="ni-timeout" min="1000" max="60000" step="1000" value="15000"> ms</label>
              <button type="button" id="ni-all">查询选中</button>
              <button type="button" id="ni-stop" class="secondary tb-hidden">停止</button>
            </div>
            <div class="tb-actions">
              <button type="button" id="ni-check-all" class="secondary">全选</button>
              <button type="button" id="ni-check-none" class="secondary">全不选</button>
              <span class="tb-muted net-small">点「单独查询」只查这一家。</span>
            </div>
            <div id="nd-error-ip" class="net-error"></div>
            <div id="ni-providers" class="net-providers"></div>
          </div>
          <div class="tb-card">
            <div class="tb-card-head"><h2>查询结果</h2><span id="ni-updated" class="tb-muted net-small"></span></div>
            <div id="ni-summary" class="tb-muted net-small"></div>
            <div id="ni-results" class="net-results"><div class="tb-muted net-empty">还没有查询结果。</div></div>
          </div>
        </div>

        <!-- ============================== Ping ============================== -->
        <div class="tb-stack tb-hidden" data-net-panel="ping">
          <div class="tb-card">
            <div class="net-request-line">
              <input id="np-host" placeholder="主机名或 IP，例如 example.com" spellcheck="false">
              <button type="button" id="np-once">Ping 一次</button>
              <button type="button" id="np-start">连续 Ping</button>
              <button type="button" id="np-stop" class="secondary" disabled>停止</button>
            </div>
            <div class="net-opts">
              <label class="net-opt-inline">次数 <input type="number" id="np-count" min="1" max="10000" value="4"></label>
              <label class="net-opt-inline">间隔 <input type="number" id="np-interval" min="0.2" max="60" step="0.1" value="1"> 秒</label>
              <label class="net-opt-inline">包大小 <input type="number" id="np-size" min="0" max="65500" value="56"> 字节</label>
              <label class="net-opt-inline">等待上限 <input type="number" id="np-wait" min="100" max="60000" step="100" value="3000"> ms</label>
            </div>
            <div class="net-opts">
              <label class="tb-check"><input type="checkbox" id="np-ipv4"><span>强制 IPv4</span></label>
              <label class="tb-check"><input type="checkbox" id="np-ipv6"><span>强制 IPv6</span></label>
              <label class="tb-check"><input type="checkbox" id="np-reverse" checked><span>反向解析主机名</span></label>
            </div>
            <div id="np-error" class="net-error"></div>
            <div id="np-status" class="tb-muted net-small"></div>
            <div id="np-info" class="tb-muted net-small tb-mono"></div>
            <div id="np-command" class="tb-muted net-small tb-mono"></div>
          </div>
          <div class="tb-card">
            <div class="tb-card-head"><h2>统计</h2><button type="button" id="np-copy-stats" class="secondary">复制统计</button></div>
            <div class="net-stat-grid" id="np-stats"></div>
            <div class="tb-section-title">延迟图</div>
            <div id="np-chart" class="net-chart"><div class="tb-muted net-chart-empty">开始 Ping 后这里会出现每次的延迟柱状图</div></div>
            <div class="tb-section-title">逐包结果</div>
            <div id="np-packets" class="net-packets"></div>
            <details class="net-details" id="np-raw-wrap">
              <summary>命令行原始输出</summary>
              <pre id="np-raw" class="tb-output net-pre"></pre>
            </details>
          </div>
        </div>

        <!-- ============================== Telnet ============================== -->
        <div class="tb-stack tb-hidden" data-net-panel="telnet">
          <div class="tb-card">
            <div class="net-request-line">
              <input id="nt-host" placeholder="主机名或 IP" spellcheck="false">
              <label class="net-opt-inline">端口 <input type="number" id="nt-port" min="1" max="65535" value="23"></label>
              <button type="button" id="nt-connect">连接</button>
              <button type="button" id="nt-test" class="secondary">端口探测</button>
              <button type="button" id="nt-disconnect" class="secondary" disabled>断开</button>
            </div>
            <div class="net-opts">
              <label class="net-opt-inline">连接超时 <input type="number" id="nt-timeout" min="500" max="60000" step="500" value="5000"> ms</label>
              <label class="net-opt-inline">终端列数 <input type="number" id="nt-cols" min="20" max="300" value="80"></label>
              <label class="net-opt-inline">终端行数 <input type="number" id="nt-rows" min="5" max="120" value="24"></label>
              <button type="button" id="nt-resize" class="secondary">调整窗口</button>
            </div>
            <div id="nt-status" class="tb-muted net-small"></div>
            <div id="nt-info" class="tb-muted net-small tb-mono"></div>
            <div id="nt-error" class="net-error"></div>
          </div>
          <div class="tb-card">
            <div class="net-opts">
              <div class="tb-seg net-quick" id="nt-quick">${PING_QUICK_TELNET.map(([value, label]) => `<button type="button" class="secondary" data-nt-quick="${value}">${label}</button>`).join('')}
                <button type="button" class="secondary" data-nt-template="GET">GET / HTTP/1.0</button>
                <button type="button" class="secondary" data-nt-template="HEAD">HEAD / HTTP/1.1</button>
                <button type="button" class="secondary" data-nt-template="EHLO">EHLO</button>
                <button type="button" class="secondary" data-nt-template="BLANK">空行</button>
              </div>
            </div>
            <div id="nt-terminal" class="net-term"></div>
            <pre id="nt-console" class="tb-output net-pre net-console tb-hidden"></pre>
            <div class="net-request-line">
              <input id="nt-input" placeholder="输入一行文字，点发送" spellcheck="false">
              <select id="nt-newline">
                <option value="crlf">CRLF (\r\n)</option>
                <option value="cr">CR (\r)</option>
                <option value="lf">LF (\n)</option>
                <option value="none">不换行</option>
              </select>
              <button type="button" id="nt-send">发送</button>
            </div>
            <div class="tb-section-title">Telnet 协商记录</div>
            <div id="nt-neg" class="tb-list net-neg"></div>
          </div>
        </div>

        <!-- ============================== Webhook ============================== -->
        <div class="tb-stack tb-hidden" data-net-panel="webhook">
          <div class="tb-card">
            <div class="tb-card-head">
              <h2>Webhook 接收器</h2>
              <div class="tb-actions">
                <button type="button" id="nw-start">启动监听</button>
                <button type="button" id="nw-stop" class="secondary" disabled>停止</button>
                <button type="button" id="nw-clear" class="secondary">清空记录</button>
              </div>
            </div>
            <div class="net-opts">
              <label class="net-opt-inline">端口 <input type="number" id="nw-port" min="1" max="65535" value="8765"></label>
              <label class="net-opt-inline">监听地址 <select id="nw-host"><option value="0.0.0.0">所有网卡（0.0.0.0）</option><option value="127.0.0.1">仅本机（127.0.0.1）</option></select></label>
              <label class="net-opt-inline">应答状态码 <input type="number" id="nw-status-code" min="100" max="599" value="200"></label>
              <label class="net-opt-inline">Content-Type <input id="nw-ctype" value="application/json; charset=utf-8" spellcheck="false"></label>
            </div>
            <div class="tb-field"><label>自定义应答内容</label><textarea id="nw-body" class="net-code" spellcheck="false">{
  "ok": true
}</textarea></div>
            <div class="tb-field"><label>额外应答头（每行一个 Name: Value）</label><textarea id="nw-headers" class="net-code" placeholder="X-Webhook-Test: 1" spellcheck="false"></textarea></div>
            <div class="net-opts">
              <label class="tb-check"><input type="checkbox" id="nw-expand" checked><span>新请求自动展开</span></label>
              <label class="tb-check"><input type="checkbox" id="nw-sound"><span>新请求提示音</span></label>
              <label class="tb-check"><input type="checkbox" id="nw-auto"><span>打开面板时自动恢复上次监听</span></label>
            </div>
            <div id="nw-error" class="net-error"></div>
            <div id="nw-info" class="net-listening">未在监听。</div>
          </div>
          <div class="tb-card">
            <div class="tb-card-head">
              <h2>收到的请求 <span id="nw-count" class="tb-muted net-small"></span></h2>
              <label class="net-opt-inline">关键字过滤 <input id="nw-filter" placeholder="路径 / 方法 / 请求头 / 正文" spellcheck="false"></label>
            </div>
            <div id="nw-requests" class="net-wh"></div>
          </div>
        </div>
      </div>`;

      // ================================================================ 偏好与持久化
      function readHeaderRows(container) {
        return Array.from(container.querySelectorAll('[data-hrow]')).map((row) => ({
          name: row.querySelector('[data-hname]')?.value || '',
          value: row.querySelector('[data-hvalue]')?.value || '',
          enabled: row.querySelector('[data-henabled]')?.checked !== false
        }));
      }
      function readFieldRows(container) {
        return Array.from(container.querySelectorAll('[data-frow]:not([data-file-row])')).map((row) => ({
          name: row.querySelector('[data-fname]')?.value || '',
          value: row.querySelector('[data-fvalue]')?.value || '',
          enabled: row.querySelector('[data-fenabled]')?.checked !== false
        }));
      }
      function readCurlFileRows(container) {
        return Array.from(container.querySelectorAll('[data-ffrow]')).map((row) => ({
          name: row.querySelector('[data-ffname]')?.value || '',
          value: row.querySelector('[data-ffvalue]')?.value || ''
        }));
      }
      function loadSavedInputs() {
        for (const id of PERSIST_FIELDS) {
          const node = el(`#${id}`);
          if (!node) continue;
          const saved = prefGet(`field.${id}`);
          if (saved === undefined) continue;
          if (node.type === 'checkbox') node.checked = !!saved;
          else node.value = String(saved ?? '');
        }
        for (const [selector, key, render] of [
          ['#nh-headers', 'rows.nh-headers', headerRowHtml],
          ['#nc-headers', 'rows.nc-headers', headerRowHtml],
          ['#nh-form-fields', 'rows.nh-form-fields', fieldRowHtml],
          ['#nh-mp-text', 'rows.nh-mp-text', fieldRowHtml],
          ['#nc-data', 'rows.nc-data', fieldRowHtml],
          ['#nc-files', 'rows.nc-files', curlFileRowHtml]
        ]) {
          const saved = prefGet(key);
          if (Array.isArray(saved) && saved.length) setHtml(selector, saved.map(render).join(''));
        }
        const selections = prefGet('ip.selection', {});
        state.ip.selectedByScope = {};
        for (const scope of ['own', 'geo']) {
          const defaults = IP_SCOPE_PROVIDERS[scope];
          const chosen = selections && Array.isArray(selections[scope]) ? selections[scope].filter((id) => defaults.includes(id)) : defaults;
          state.ip.selectedByScope[scope] = new Set(chosen);
        }
        state.ip.scope = prefGet('field.ni-scope', 'own') === 'geo' ? 'geo' : 'own';
      }
      function persistInputNode(node) {
        if (!node || !node.id) return;
        if (PERSIST_FIELDS.includes(node.id)) prefSet(`field.${node.id}`, node.type === 'checkbox' ? node.checked : node.value);
      }
      function persistRowsNode(node) {
        if (!node || !node.closest) return;
        const headerRow = node.closest('[data-hrow]');
        if (headerRow) {
          const container = headerRow.closest('#nh-headers, #nc-headers');
          if (container) prefSet(`rows.${container.id}`, readHeaderRows(container));
          return;
        }
        const fieldRow = node.closest('[data-frow]:not([data-file-row])');
        if (fieldRow) {
          const container = fieldRow.closest('#nh-form-fields, #nh-mp-text, #nc-data');
          if (container) prefSet(`rows.${container.id}`, readFieldRows(container));
          return;
        }
        const fileRow = node.closest('[data-ffrow]');
        if (fileRow) {
          const container = fileRow.closest('#nc-files');
          if (container) prefSet('rows.nc-files', readCurlFileRows(container));
        }
      }
      function providersForScope() {
        const scope = state.ip.scope;
        return state.ip.providers.filter((provider) => provider.scope === scope || provider.scope === 'both');
      }
      function updateIpScopeUi() {
        const own = state.ip.scope !== 'geo';
        const input = el('#ni-ip');
        if (input) {
          input.placeholder = own ? '查询本机公网 IP，不需要填写' : '输入要查询的 IP 或域名';
          input.classList.toggle('tb-hidden', own);
        }
      }

      // ================================================================ HTTP
      function toggleHttpBody() {
        const mode = raw('#nh-body-mode');
        show('#nh-body-text-wrap', mode === 'json' || mode === 'raw');
        show('#nh-body-form-wrap', mode === 'form');
        show('#nh-body-multipart-wrap', mode === 'multipart');
        show('#nh-json-beautify', mode === 'json');
        const textarea = el('#nh-raw');
        if (textarea) textarea.placeholder = mode === 'json' ? '{ "key": "value" }' : '原始请求体';
      }
      function httpRequestFromForm() {
        const mode = raw('#nh-body-mode');
        const headers = Array.from(q('#nh-headers').querySelectorAll('[data-hrow]')).map((row) => ({
          name: row.querySelector('[data-hname]').value.trim(),
          value: row.querySelector('[data-hvalue]').value,
          enabled: row.querySelector('[data-henabled]').checked
        })).filter((item) => item.name);
        const fieldsFrom = (container) => Array.from(container.querySelectorAll('[data-frow]:not([data-file-row])')).map((row) => ({
          name: row.querySelector('[data-fname]').value.trim(),
          value: row.querySelector('[data-fvalue]').value,
          enabled: row.querySelector('[data-fenabled]').checked
        })).filter((item) => item.enabled && item.name);
        const fileFields = mode === 'multipart' ? Array.from(q('#nh-mp-files').querySelectorAll('[data-frow]')).map((row) => ({
          name: row.querySelector('[data-fname]').value.trim(),
          filename: row.dataset.filename || 'file',
          base64: row.dataset.base64 || '',
          path: !row.dataset.base64 ? String(row.querySelector('[data-fpath]')?.value || '').trim() : '',
          contentType: row.dataset.contentType || 'application/octet-stream',
          enabled: row.querySelector('[data-fenabled]').checked
        })).filter((item) => item.enabled && item.name) : [];
        const payload = {
          url: trimmed('#nh-url'), method: raw('#nh-method'),
          headers,
          bodyMode: mode,
          rawBody: mode === 'json' || mode === 'raw' ? raw('#nh-raw') : '',
          dataFields: mode === 'form' ? fieldsFrom(q('#nh-form-fields')) : mode === 'multipart' ? fieldsFrom(q('#nh-mp-text')) : [],
          fileFields,
          followRedirects: isChecked('#nh-follow'),
          insecure: isChecked('#nh-insecure'),
          maxRedirects: Number(raw('#nh-maxredir')) || 10,
          timeout: Number(raw('#nh-timeout')) || 30000
        };
        return payload;
      }

      function populateHttpForm(request) {
        if (!request) return;
        el('#nh-url').value = request.url || '';
        const method = (request.method || 'GET').toUpperCase();
        el('#nh-method').value = METHODS.includes(method) ? method : 'GET';
        setHtml('#nh-headers', (request.headers || []).map(headerRowHtml).join(''));
        const mode = ['none', 'json', 'raw', 'form', 'multipart'].includes(request.bodyMode) ? request.bodyMode : 'none';
        el('#nh-body-mode').value = mode;
        el('#nh-raw').value = request.rawBody || '';
        setHtml('#nh-form-fields', (request.dataFields || []).map(fieldRowHtml).join(''));
        setHtml('#nh-mp-text', (request.dataFields || []).map(fieldRowHtml).join(''));
        setHtml('#nh-mp-files', (request.fileFields || []).map(httpFileRowHtml).join(''));
        Array.from(q('#nh-mp-files').children).forEach((row, index) => {
          const file = (request.fileFields || [])[index] || {};
          if (file.base64) {
            row.dataset.base64 = file.base64;
            row.dataset.filename = file.filename || 'file';
            row.dataset.contentType = file.contentType || '';
            const name = row.querySelector('.net-file-name');
            if (name) name.textContent = `${file.filename || '已选文件'}（已从历史还原）`;
          }
        });
        el('#nh-follow').checked = request.followRedirects !== false;
        el('#nh-insecure').checked = !!request.insecure;
        el('#nh-maxredir').value = request.maxRedirects !== undefined ? request.maxRedirects : 10;
        el('#nh-timeout').value = request.timeout !== undefined ? request.timeout : 30000;
        toggleHttpBody();
      }

      function prettyHttpBody(response) {
        const text = response.body ?? '';
        const looksJson = /json/i.test(response.contentType || '') || /^\s*[\[{]/.test(text);
        if (!looksJson) return text;
        try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
      }
      function renderHttpBodyView() {
        const response = state.http.response;
        if (!response) return;
        const shown = state.http.view === 'pretty' ? prettyHttpBody(response) : (response.body ?? '');
        state.http.bodyShown = shown;
        setText('#nh-body', shown);
      }
      function renderHttpResponse(response, request) {
        state.http.response = response;
        state.http.request = request;
        state.http.view = 'pretty';
        show('#nh-result', true);
        setText('#nh-error', '');
        const statusEl = el('#nh-status');
        if (statusEl) {
          statusEl.textContent = `${response.status} ${response.statusText || ''}`.trim();
          statusEl.className = `net-status ${response.status >= 200 && response.status < 400 ? 'net-status-ok' : 'net-status-bad'}`;
        }
        const meta = [];
        if (response.httpVersion) meta.push(`HTTP ${response.httpVersion}`);
        meta.push(`${response.ms} ms`);
        meta.push(`${response.bytes} 字节${response.truncated ? '（已截断）' : ''}`);
        if (response.contentType) meta.push(response.contentType);
        if (response.remoteAddress) meta.push(response.remoteAddress);
        setHtml('#nh-meta', esc(meta.join(' · ')));
        const finalUrl = response.finalUrl || response.url || request.url || '';
        setText('#nh-final-url', response.redirects && response.redirects.length ? `最终地址：${finalUrl}` : '');
        setHtml('#nh-redirects', (response.redirects || []).map((hop, index) => `<div class="net-redirect"><span class="net-redirect-no">${index + 1}</span><span class="net-status net-status-warn">${hop.status}</span><span class="tb-mono">${esc(hop.url)}</span><span class="tb-muted">→</span><span class="tb-mono">${esc(hop.location)}</span><span class="tb-muted">${esc(String(hop.ms || 0))} ms</span></div>`).join(''));
        if (response.tooManyRedirects) el('#nh-redirects').insertAdjacentHTML('beforeend', '<div class="net-error">重定向次数超过上限，已停在最后一跳。</div>');
        const timings = response.timings || {};
        const delta = (later, earlier) => (later === null || later === undefined ? null : (earlier === null || earlier === undefined ? null : Math.max(0, later - earlier)));
        const stage = {
          dns: timings.dns,
          connect: delta(timings.connect, timings.dns),
          tls: delta(timings.tls, timings.connect),
          send: timings.send === undefined ? null : timings.send,
          waiting: timings.waiting === undefined ? null : timings.waiting,
          download: timings.download,
          total: timings.total
        };
        const labels = [['dns', 'DNS'], ['connect', '建连'], ['tls', 'TLS'], ['send', '发送'], ['waiting', '等待'], ['download', '下载'], ['total', '总计']];
        setHtml('#nh-timings', labels.map(([key, label]) => `<div class="net-timing"><span class="tb-muted">${label}</span><strong>${stage[key] === null || stage[key] === undefined ? '—' : msText(stage[key])}</strong></div>`).join(''));
        const headerRows = (response.headers || []).map((item) => `<tr><td class="tb-mono">${esc(item.name)}</td><td class="tb-mono net-value">${esc(item.value)}</td></tr>`).join('');
        setHtml('#nh-resp-headers', headerRows ? `<table class="tb-table net-header-table"><tbody>${headerRows}</tbody></table>` : '<div class="tb-muted">（没有响应头）</div>');
        for (const button of root.querySelectorAll('#nh-view-seg button')) button.classList.toggle('active', button.dataset.value === 'pretty');
        renderHttpBodyView();
      }
      function copyHttpResponseHeaders() {
        const response = state.http.response;
        if (!response) { ctx.notify('还没有响应头可复制', true); return; }
        const text = (response.headers || []).map((item) => `${item.name}: ${item.value}`).join('\n');
        if (!text) { ctx.notify('没有响应头', true); return; }
        ctx.copyText(text);
        ctx.notify('已复制响应头');
      }
      function snapshotHttpRequest(request) {
        const copy = JSON.parse(JSON.stringify(request || {}));
        let big = false;
        for (const file of copy.fileFields || []) if (file.base64 && file.base64.length > 200000) big = true;
        if (big) for (const file of copy.fileFields || []) delete file.base64;
        return copy;
      }
      function loadHttpHistory() {
        try {
          const parsed = JSON.parse(localStorage.getItem(HTTP_HISTORY_KEY) || '[]');
          state.http.history = Array.isArray(parsed) ? parsed : [];
        } catch { state.http.history = []; }
      }
      function saveHttpHistory() {
        try {
          let list = state.http.history.slice(0, 20);
          while (list.length > 1 && JSON.stringify(list).length > 1500000) list = list.slice(0, list.length - 1);
          state.http.history = list;
          localStorage.setItem(HTTP_HISTORY_KEY, JSON.stringify(list));
        } catch { /* 存储满了就放弃 */ }
      }
      function renderHttpHistory() {
        const list = state.http.history;
        if (!list.length) {
          setHtml('#nh-history', '<div class="tb-muted net-empty">还没有请求历史。</div>');
          return;
        }
        setHtml('#nh-history', list.map((entry, index) => `
          <div class="tb-item">
            <div class="grow">
              <span class="net-method">${esc(entry.method || 'GET')}</span>
              <span class="tb-mono net-history-url">${esc(entry.url || '')}</span>
              <div class="tb-muted net-small">${esc(String(entry.status ?? ''))}${entry.status ? ' · ' : ''}${esc(String(entry.ms ?? ''))} ms · ${esc(fmtTime(entry.ts))}</div>
            </div>
            <div class="tb-actions">
              <button type="button" class="secondary" data-hact="load" data-index="${index}">载入</button>
              <button type="button" class="secondary" data-hact="del" data-index="${index}">删</button>
            </div>
          </div>`).join(''));
      }
      async function sendHttp() {
        const request = httpRequestFromForm();
        if (!request.url) { ToolUI.showError(ctx, el('#nh-error'), new Error('先填写 URL')); return; }
        show('#nh-result', true);
        setText('#nh-error', '');
        setText('#nh-status', '请求中…');
        el('#nh-status').className = 'net-status net-status-warn';
        setText('#nh-meta', '');
        setText('#nh-body', '');
        el('#nh-body').classList.add('tb-hidden');
        el('#nh-send').disabled = true;
        const job = `http-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        state.http.job = job;
        state.http.cancelRequested = false;
        const cancelButton = el('#nh-cancel');
        if (cancelButton) cancelButton.disabled = false;
        try {
          const result = await ctx.call('net.http', { ...request, job });
          const response = result?.response;
          if (!response) throw new Error('没有收到响应');
          el('#nh-body').classList.remove('tb-hidden');
          renderHttpResponse(response, request);
          state.http.history.unshift({
            ts: new Date().toISOString(), method: request.method, url: request.url,
            status: response.status, ms: response.ms, request: snapshotHttpRequest(request)
          });
          state.http.history = state.http.history.slice(0, 20);
          saveHttpHistory();
          renderHttpHistory();
        } catch (error) {
          el('#nh-body').classList.remove('tb-hidden');
          if (state.http.cancelRequested) {
            setText('#nh-status', '已取消');
            el('#nh-status').className = 'net-status net-status-warn';
            setText('#nh-error', '');
          } else {
            ToolUI.showError(ctx, el('#nh-error'), error);
            setText('#nh-status', '请求失败');
            el('#nh-status').className = 'net-status net-status-bad';
            setText('#nh-meta', '');
          }
        } finally {
          el('#nh-send').disabled = false;
          if (cancelButton) cancelButton.disabled = true;
          state.http.job = null;
          state.http.cancelRequested = false;
        }
      }
      async function copyRequestAsCurl(request) {
        if (!request || !request.url) { ctx.notify('先填好 URL 再复制 cURL', true); return; }
        try {
          const response = await ctx.call('net.curl.build', {
            request: {
              ...request,
              fileFields: (request.fileFields || []).map((file) => ({ name: file.name, value: file.filename || file.value || '', contentType: file.contentType || '', enabled: true })),
              authMode: 'none'
            },
            style: 'multiLine'
          });
          const command = response?.command || '';
          if (!command) throw new Error('生成命令失败');
          ctx.copyText(command);
          ctx.notify('已复制为 cURL 命令');
        } catch (error) { ToolUI.showError(ctx, el('#nh-error'), error); }
      }

      // ================================================================ cURL
      function toggleCurlBody() {
        const mode = raw('#nc-body-mode');
        show('#nc-text-wrap', mode === 'json' || mode === 'raw');
        show('#nc-data-wrap', mode === 'form' || mode === 'multipart');
        show('#nc-files-wrap', mode === 'multipart');
      }
      function toggleCurlAuth() {
        const mode = raw('#nc-auth');
        show('#nc-basic-wrap', mode === 'basic');
        show('#nc-bearer-wrap', mode === 'bearer');
      }
      function setCurlMode(value, persist = true) {
        const mode = value === 'parse' ? 'parse' : 'build';
        state.curl.mode = mode;
        for (const panel of root.querySelectorAll('[data-curl-panel]')) panel.classList.toggle('tb-hidden', panel.dataset.curlPanel !== mode);
        for (const button of root.querySelectorAll('#nc-mode button')) button.classList.toggle('active', button.dataset.value === mode);
        if (persist) prefSet('field.curl-mode', mode);
      }
      async function parseCurlCommand() {
        const command = raw('#nc-cmd-input');
        if (!command.trim()) { ctx.notify('先贴一条 curl 命令进来', true); return; }
        setHtml('#nc-warnings', '');
        setHtml('#nc-unknown', '');
        try {
          const result = await ctx.call('net.curl.parse', { command });
          populateCurlForm(result?.request || {});
          const warnings = result?.warnings || [];
          setHtml('#nc-warnings', warnings.map((item) => `<div class="net-warn-line">${escText(item)}</div>`).join(''));
          const unknown = result?.unknown || [];
          setHtml('#nc-unknown', unknown.length ? `<div class="net-warn-line">未识别、已忽略的参数：${unknown.map((item) => `<code class="tb-mono">${escText(item)}</code>`).join(' ')}</div>` : '');
          setCurlMode('build');
          ctx.notify(warnings.length || unknown.length ? '已解析，有部分参数需要留意' : '已解析成表单');
        } catch (error) { ToolUI.showError(ctx, null, error); }
      }
      async function readClipboardForCurl() {
        try {
          const result = await ctx.call('net.clipboard.read');
          const text = result?.text || '';
          if (!text.trim()) { ctx.notify('剪贴板里没有文本', true); return; }
          el('#nc-cmd-input').value = text;
          persistInputNode(el('#nc-cmd-input'));
          ctx.notify('已从剪贴板读取');
        } catch (error) { ToolUI.showError(ctx, null, error); }
      }
      function collectCurlForm() {
        const mode = raw('#nc-body-mode');
        const headers = Array.from(q('#nc-headers').querySelectorAll('[data-hrow]')).map((row) => ({
          name: row.querySelector('[data-hname]').value.trim(),
          value: row.querySelector('[data-hvalue]').value,
          enabled: row.querySelector('[data-henabled]').checked
        })).filter((item) => item.name);
        const readFields = (container) => Array.from(container.querySelectorAll('[data-frow]')).map((row) => ({
          name: row.querySelector('[data-fname]').value.trim(),
          value: row.querySelector('[data-fvalue]').value,
          enabled: row.querySelector('[data-fenabled]').checked
        })).filter((item) => item.name);
        const readFiles = () => Array.from(q('#nc-files').querySelectorAll('[data-ffrow]')).map((row) => ({
          name: row.querySelector('[data-ffname]').value.trim(),
          value: row.querySelector('[data-ffvalue]').value.trim(),
          enabled: true
        })).filter((item) => item.name);
        return {
          url: trimmed('#nc-url'), method: raw('#nc-method'),
          headers,
          bodyMode: mode,
          rawBody: mode === 'json' || mode === 'raw' ? raw('#nc-raw') : '',
          dataFields: mode === 'form' || mode === 'multipart' ? readFields(q('#nc-data')) : [],
          fileFields: mode === 'multipart' ? readFiles() : [],
          authMode: raw('#nc-auth'),
          username: raw('#nc-user'), password: raw('#nc-pass'), bearerToken: raw('#nc-bearer'),
          cookies: raw('#nc-cookies'), userAgent: raw('#nc-ua'), referer: raw('#nc-referer'),
          followRedirects: isChecked('#nc-follow'), insecure: isChecked('#nc-insecure'), compressed: isChecked('#nc-compressed'),
          includeHeaders: isChecked('#nc-include'), headOnly: isChecked('#nc-head'), silent: isChecked('#nc-silent'), verbose: isChecked('#nc-verbose'),
          outputFile: raw('#nc-output'), connectTimeout: raw('#nc-connect'), maxTime: raw('#nc-max')
        };
      }
      function populateCurlForm(request) {
        if (!request) return;
        state.curl.request = request;
        el('#nc-url').value = request.url || '';
        const method = (request.method || 'GET').toUpperCase();
        el('#nc-method').value = METHODS.includes(method) ? method : 'GET';
        setHtml('#nc-headers', (request.headers || []).map(headerRowHtml).join(''));
        const mode = ['none', 'json', 'raw', 'form', 'multipart'].includes(request.bodyMode) ? request.bodyMode : 'none';
        el('#nc-body-mode').value = mode;
        el('#nc-raw').value = request.rawBody || '';
        setHtml('#nc-data', (request.dataFields || []).map(fieldRowHtml).join(''));
        setHtml('#nc-files', (request.fileFields || []).map((file) => curlFileRowHtml({ name: file.name, value: file.value || '' })).join(''));
        const auth = ['none', 'basic', 'bearer'].includes(request.authMode) ? request.authMode : 'none';
        el('#nc-auth').value = auth;
        el('#nc-user').value = request.username || '';
        el('#nc-pass').value = request.password || '';
        el('#nc-bearer').value = request.bearerToken || '';
        el('#nc-cookies').value = request.cookies || '';
        el('#nc-ua').value = request.userAgent || '';
        el('#nc-referer').value = request.referer || '';
        el('#nc-follow').checked = !!request.followRedirects;
        el('#nc-insecure').checked = !!request.insecure;
        el('#nc-compressed').checked = !!request.compressed;
        el('#nc-include').checked = !!request.includeHeaders;
        el('#nc-head').checked = !!request.headOnly;
        el('#nc-silent').checked = !!request.silent;
        el('#nc-verbose').checked = !!request.verbose;
        el('#nc-output').value = request.outputFile || '';
        el('#nc-connect').value = request.connectTimeout || '';
        el('#nc-max').value = request.maxTime || '';
        toggleCurlBody();
        toggleCurlAuth();
      }

      // ================================================================ DNS
      function recordsTableHtml(records, emptyText) {
        if (!records || !records.length) return `<div class="tb-muted net-empty">${escText(emptyText)}</div>`;
        const copyText = (record) => `${record.name}\t${record.ttl}\tIN\t${record.type}\t${record.value}`;
        return `<table class="tb-table"><thead><tr><th>名称</th><th>TTL</th><th>类型</th><th>值</th><th>操作</th></tr></thead><tbody>${records.map((record) => `<tr><td class="tb-mono">${escText(record.name)}</td><td>${escText(String(record.ttl))}</td><td>${escText(record.type)}</td><td class="tb-mono net-value">${escText(record.value)}</td><td><button type="button" class="secondary" data-copy-record="${escText(copyText(record))}">复制</button></td></tr>`).join('')}</tbody></table>`;
      }
      async function runDns() {
        const domain = trimmed('#nd-domain');
        if (!domain) { ToolUI.showError(ctx, el('#nd-error'), new Error('先填写域名')); return; }
        const selected = raw('#nd-server');
        const server = selected === 'custom' ? trimmed('#nd-custom') : selected;
        const payload = {
          domain, type: raw('#nd-type'), server,
          tcp: isChecked('#nd-tcp'), dnssec: isChecked('#nd-dnssec'), trace: isChecked('#nd-trace'),
          timeout: Number(raw('#nd-timeout')) || 5
        };
        setText('#nd-error', '');
        el('#nd-query').disabled = true;
        try {
          const result = await ctx.call('net.dns', payload);
          show('#nd-result', true);
          const flags = [];
          if (result.flags?.tcp) flags.push('TCP');
          if (result.flags?.dnssec) flags.push('DNSSEC');
          if (result.isTrace) flags.push('TRACE');
          const summary = [
            `${result.type} ${result.domain}`, `服务器：${result.server}`,
            `${result.ms} ms`, result.usedDig ? 'dig' : 'Node 解析',
            ...(result.queryTime !== null && result.queryTime !== undefined ? [`查询 ${result.queryTime} ms`] : []),
            ...(result.status ? [`状态 ${result.status}${DNS_STATUS_MEANINGS[result.status] ? `（${DNS_STATUS_MEANINGS[result.status]}）` : ''}`] : []),
            ...(flags.length ? [flags.join(' + ')] : [])
          ];
          setText('#nd-summary', summary.join(' · '));
          setHtml('#nd-answer', recordsTableHtml(result.answer, '没有 ANSWER 记录'));
          setHtml('#nd-authority', recordsTableHtml(result.authority, '没有 AUTHORITY 记录'));
          setHtml('#nd-additional', recordsTableHtml(result.additional, '没有 ADDITIONAL 记录'));
          setText('#nd-output', result.output || '（dig 不可用或没有原始输出）');
          setText('#nd-records', JSON.stringify(result.records, null, 2));
          if (result.error) ToolUI.showError(ctx, el('#nd-error'), new Error(result.error));
        } catch (error) {
          show('#nd-result', false);
          ToolUI.showError(ctx, el('#nd-error'), error);
        } finally {
          el('#nd-query').disabled = false;
        }
      }
      async function loadLocalDns() {
        setHtml('#nd-local', '<div class="tb-muted">读取中…</div>');
        try {
          const info = await ctx.call('net.dns.local');
          const serverText = Array.isArray(info.servers) && info.servers.length ? info.servers.join('   ') : '（没读到）';
          const searchText = Array.isArray(info.searchDomains) && info.searchDomains.length ? info.searchDomains.join(' ') : '（无）';
          const hostsText = Array.isArray(info.hosts)
            ? (info.hosts.length ? info.hosts.map((item) => `${item.ip}   ${(item.names || []).join(' ')}`).join('\n') : '（hosts 文件为空）')
            : (info.hosts || '（没读到 hosts 文件）');
          const resolverRows = Array.isArray(info.resolvers) && info.resolvers.length
            ? `<div class="tb-section-title">Resolver 分组</div>${info.resolvers.map((item) => `<div class="tb-kv"><span class="tb-muted">${escText(item.id || 'resolver')}</span><span><code class="tb-mono">${escText((item.servers || []).join('  ') || '（无）')}</code>${item.domains && item.domains.length ? ` · 域 ${escText(item.domains.join(' '))}` : ''}${item.interface ? ` · 网卡 ${escText(item.interface)}` : ''}${item.flags ? ` · ${escText(item.flags)}` : ''}</span></div>`).join('')}`
            : '';
          setHtml('#nd-local', `
            <div class="tb-kv"><span class="tb-muted">Resolver 服务器</span><code class="tb-mono">${escText(serverText)}</code></div>
            ${resolverRows}
            <div class="tb-kv"><span class="tb-muted">搜索域</span><code class="tb-mono">${escText(searchText)}</code></div>
            <div class="tb-kv"><span class="tb-muted">来源</span><span>${escText(info.source || '系统')}</span></div>
            <div class="tb-kv"><span class="tb-muted">hosts 路径</span><code class="tb-mono">${escText(info.hostsPath || '')}</code></div>
            <div class="tb-section-title">hosts 文件内容</div>
            <pre class="tb-output net-pre net-hosts">${escText(hostsText)}</pre>`);
        } catch (error) { ToolUI.showError(ctx, el('#nd-error'), error); setHtml('#nd-local', '<div class="tb-muted">读取失败。</div>'); }
      }

      // ================================================================ IP
      function ipResultText(entry) {
        if (!entry.ok) return `【${entry.label || entry.provider}】查询失败：${entry.error || '未知错误'}`;
        const fields = entry.result?.fields || [];
        const parts = fields.map((field) => `${field.label}：${field.value}`);
        return `【${entry.label || entry.provider}】${parts.join(' · ') || '（没有字段）'}`;
      }
      function updateIpSummary() {
        const providers = providersForScope();
        const entries = providers.map((provider) => state.ip.results[provider.id]).filter(Boolean);
        const box = el('#ni-summary');
        if (!box) return;
        if (!entries.length) { box.innerHTML = ''; return; }
        const ok = entries.filter((entry) => entry.ok);
        const ips = [...new Set(ok.map((entry) => entry.result?.ip).filter(Boolean))];
        const first = ok[0];
        const tiles = [];
        if (ips.length) tiles.push(`<span class="tb-pill">公网地址 ${escText(ips.join(' / '))}</span>`);
        if (first?.ok && first.result) {
          const location = first.result.field || first.result.location || '';
          const org = first.result.isp || first.result.company || first.result.org || '';
          const asn = first.result.asn || '';
          if (location) tiles.push(`<span class="tb-pill">归属地 ${escText(location)}</span>`);
          if (org) tiles.push(`<span class="tb-pill">运营商 ${escText(org)}</span>`);
          if (asn) tiles.push(`<span class="tb-pill">ASN ${escText(asn)}</span>`);
        }
        tiles.push(`<span class="tb-pill">${ok.length}/${entries.length} 家成功</span>`);
        box.innerHTML = tiles.join(' ');
      }
      function renderIpProviders() {
        const providers = providersForScope();
        const selected = state.ip.selectedByScope[state.ip.scope] || new Set();
        setHtml('#ni-providers', providers.map((provider) => `
          <div class="net-prov" data-ip-provider="${escText(provider.id)}">
            <label class="tb-check"><input type="checkbox" data-ip-check ${selected.has(provider.id) ? 'checked' : ''}><span class="net-prov-name">${escText(provider.label)}</span></label>
            <span class="tb-muted net-prov-note">${escText(provider.note || '')}</span>
            <button type="button" class="secondary" data-ip-one="${escText(provider.id)}">单独查询</button>
          </div>`).join(''));
      }
      function renderIpResults() {
        const providers = providersForScope();
        const cards = [];
        for (const provider of providers) {
          const entry = state.ip.results[provider.id];
          if (!entry) continue;
          if (entry.ok) {
            const result = entry.result || {};
            const fields = (result.fields || []).map((field) => `<div class="net-field ${field.highlight ? 'net-field-hl' : ''}"><span class="tb-muted">${escText(field.label)}</span><span>${escText(field.value)}</span></div>`).join('');
            cards.push(`<div class="net-ip-card">
              <div class="net-result-head"><strong>${escText(entry.label || provider.label)}</strong>
                <span class="tb-actions"><span class="tb-muted">${escText(String(result.ms ?? ''))} ms</span><button type="button" class="secondary" data-ip-copy="${escText(provider.id)}">复制</button></span>
              </div>
              <div class="net-fields">${fields || '<span class="tb-muted">（没有字段）</span>'}</div>
            </div>`);
          } else {
            cards.push(`<div class="net-ip-card net-ip-card-bad">
              <div class="net-result-head"><strong>${escText(entry.label || provider.label)}</strong><span class="net-status net-status-bad">失败</span></div>
              <div class="net-error">${escText(entry.error || '查询失败')}</div>
            </div>`);
          }
        }
        setHtml('#ni-results', cards.length ? cards.join('') : '<div class="tb-muted net-empty">还没有查询结果。</div>');
        if (cards.length) setText('#ni-updated', `更新于 ${fmtTime(new Date().toISOString())}`);
        updateIpSummary();
      }
      function queryIpTarget() {
        return state.ip.scope === 'geo' ? trimmed('#ni-ip') : '';
      }
      async function queryIpAll() {
        const selected = Array.from(q('#ni-providers').querySelectorAll('[data-ip-check]'))
          .map((box) => ({ box, id: box.closest('[data-ip-provider]')?.dataset.ipProvider }))
          .filter((item) => item.box.checked && item.id).map((item) => item.id);
        if (!selected.length) { ctx.notify('至少勾选一家查询服务', true); return; }
        if (state.ip.loading) return;
        const ip = queryIpTarget();
        if (state.ip.scope === 'geo' && !ip) { ToolUI.showError(ctx, el('#nd-error-ip'), new Error('先填写要查询的 IP 或域名')); return; }
        state.ip.loading = true;
        const job = `net-ip-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        state.ip.job = job;
        setText('#nd-error-ip', '');
        el('#ni-all').disabled = true;
        el('#ni-stop').classList.remove('tb-hidden');
        state.ip.results = {};
        renderIpResults();
        const timeout = Number(raw('#ni-timeout')) || 15000;
        const tasks = selected.map(async (providerId) => {
          const provider = state.ip.providers.find((item) => item.id === providerId) || { id: providerId, label: providerId };
          try {
            const response = await ctx.call('net.ip', { provider: providerId, ip, timeout, job });
            if (state.ip.job !== job) return;
            state.ip.results[providerId] = { provider: providerId, label: provider.label, ok: true, result: response?.result };
          } catch (error) {
            if (state.ip.job !== job) return;
            state.ip.results[providerId] = { provider: providerId, label: provider.label, ok: false, error: error?.message || String(error) };
          }
          renderIpResults();
        });
        try {
          await Promise.all(tasks);
        } finally {
          if (state.ip.job === job) {
            state.ip.job = null;
            state.ip.loading = false;
            el('#ni-all').disabled = false;
            el('#ni-stop').classList.add('tb-hidden');
            renderIpResults();
          }
        }
      }
      async function stopIpQuery() {
        const job = state.ip.job;
        if (!job) return;
        state.ip.job = null;
        state.ip.loading = false;
        el('#ni-all').disabled = false;
        el('#ni-stop').classList.add('tb-hidden');
        try { await ctx.call('net.ip.cancel', { job }); } catch { /* 忽略 */ }
        renderIpResults();
        ctx.notify('已停止 IP 查询');
      }
      async function queryIpOne(providerId) {
        const provider = state.ip.providers.find((item) => item.id === providerId);
        if (!provider) return;
        if (state.ip.loading) { ctx.notify('正在查询中，稍等', true); return; }
        const ip = queryIpTarget();
        if (state.ip.scope === 'geo' && !ip) { ToolUI.showError(ctx, el('#nd-error-ip'), new Error('先填写要查询的 IP 或域名')); return; }
        setText('#nd-error-ip', '');
        state.ip.loading = true;
        const job = `net-ip-one-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        state.ip.job = job;
        el('#ni-all').disabled = true;
        el('#ni-stop').classList.remove('tb-hidden');
        try {
          const response = await ctx.call('net.ip', { provider: providerId, ip, timeout: Number(raw('#ni-timeout')) || 15000, job });
          if (state.ip.job !== job) return;
          state.ip.results[providerId] = { provider: providerId, label: provider.label, ok: true, result: response?.result };
        } catch (error) {
          if (state.ip.job !== job) return;
          state.ip.results[providerId] = { provider: providerId, label: provider.label, ok: false, error: error?.message || String(error) };
        } finally {
          if (state.ip.job === job) {
            state.ip.job = null;
            state.ip.loading = false;
            el('#ni-all').disabled = false;
            el('#ni-stop').classList.add('tb-hidden');
          }
        }
        renderIpResults();
      }
      function copyIpSummary() {
        const providers = providersForScope();
        const lines = [];
        for (const provider of providers) {
          const entry = state.ip.results[provider.id];
          if (entry) lines.push(ipResultText(entry));
        }
        if (!lines.length) { ctx.notify('还没有结果可以复制', true); return; }
        ctx.copyText(lines.join('\n'));
        ctx.notify('已复制 IP 查询汇总');
      }

      // ================================================================ Ping
      function statBox(label, value) {
        return `<div class="net-stat"><span class="tb-muted">${escText(label)}</span><strong>${value === null || value === undefined || value === '' ? '—' : escText(String(value))}</strong></div>`;
      }
      function renderPingStats(stats) {
        state.ping.stats = stats;
        const loss = stats && stats.loss !== null && stats.loss !== undefined ? `${Math.round(Number(stats.loss) * 10) / 10}%` : '—';
        const avg = stats && stats.average !== null && stats.average !== undefined ? msText(stats.average) : '—';
        const min = stats && stats.min !== null && stats.min !== undefined ? msText(stats.min) : '—';
        const max = stats && stats.max !== null && stats.max !== undefined ? msText(stats.max) : '—';
        const dev = stats && stats.stddev !== null && stats.stddev !== undefined ? msText(stats.stddev) : '—';
        setHtml('#np-stats', [
          statBox('已发送', stats && stats.sent !== null && stats.sent !== undefined ? stats.sent : '—'),
          statBox('已接收', stats && stats.received !== null && stats.received !== undefined ? stats.received : '—'),
          statBox('丢包率', loss), statBox('最短', min), statBox('平均', avg), statBox('最长', max), statBox('抖动 (stddev)', dev)
        ].join(''));
      }
      function drawPingChart(packets) {
        const container = el('#np-chart');
        if (!container) return;
        const list = (packets || []).slice(-120);
        container.innerHTML = '';
        if (!list.length) {
          container.innerHTML = '<div class="tb-muted net-chart-empty">开始 Ping 后这里会出现每次的延迟柱状图</div>';
          return;
        }
        const times = list.filter((packet) => !packet.timeout && Number.isFinite(packet.time)).map((packet) => packet.time);
        const max = Math.max(1, ...times);
        for (const packet of list) {
          const bar = document.createElement('div');
          bar.className = `net-bar${packet.timeout ? ' net-bar-timeout' : ''}`;
          if (packet.timeout) {
            bar.style.height = '6px';
            bar.title = `${packet.seq !== null && packet.seq !== undefined ? `#${packet.seq} ` : ''}${packet.note || '超时'}`;
          } else {
            const percent = Math.max(3, Math.min(100, (Number(packet.time) / max) * 100));
            bar.style.height = `${percent}%`;
            bar.title = `${packet.seq !== null && packet.seq !== undefined ? `#${packet.seq} ` : ''}${packet.time} ms${packet.from ? ` · ${packet.from}` : ''}`;
          }
          container.appendChild(bar);
        }
      }
      function renderPingPackets(packets) {
        const list = packets || [];
        if (!list.length) { setHtml('#np-packets', '<div class="tb-muted net-empty">还没有收到回应。</div>'); return; }
        setHtml('#np-packets', list.map((packet) => {
          const seq = packet.seq !== null && packet.seq !== undefined ? `#${packet.seq} ` : '';
          if (packet.timeout) return `<div class="net-packet net-packet-timeout">${escText(seq)}超时${packet.note ? ` · ${escText(packet.note)}` : ''}</div>`;
          const parts = [];
          if (packet.from) parts.push(escText(packet.from));
          if (packet.bytes !== undefined) parts.push(`${escText(String(packet.bytes))} 字节`);
          if (packet.ttl !== undefined) parts.push(`TTL ${escText(String(packet.ttl))}`);
          return `<div class="net-packet"><span class="tb-muted">${escText(seq)}</span><strong>${escText(String(packet.time))} ms</strong><span class="tb-muted">${parts.join(' · ')}</span></div>`;
        }).join(''));
      }
      function pingOptions(continuous) {
        return {
          host: trimmed('#np-host'), continuous,
          count: Number(raw('#np-count')) || 4,
          interval: Number(raw('#np-interval')) || 1,
          packetSize: Number(raw('#np-size')) || 0,
          wait: Number(raw('#np-wait')) || 3000,
          ipv4: isChecked('#np-ipv4'), ipv6: isChecked('#np-ipv6'),
          resolveReverse: isChecked('#np-reverse')
        };
      }
      function pingInfoText(info) {
        if (!info) return '';
        const parts = [info.host || ''];
        if (info.ip) parts.push(`→ ${info.ip}`);
        if (info.reverse) parts.push(`(${info.reverse})`);
        if (info.family === 4 || info.family === 6) parts.push(`IPv${info.family}`);
        return parts.join(' ');
      }
      function setPingInfo(info) {
        if (!info) return;
        state.ping.info = { ...(state.ping.info || {}), ...info };
        if (info.ip) el('#np-info').dataset.ip = info.ip;
        setText('#np-info', pingInfoText(info));
        setText('#np-command', info.command ? `命令：${info.command}` : '');
      }
      function pingStatsText() {
        const stats = state.ping.stats;
        if (!stats) return '';
        const info = state.ping.info || {};
        const parts = [];
        if (info.host) parts.push(`目标：${info.host}${info.ip ? `（${info.ip}）` : ''}`);
        parts.push(`发送 ${stats.sent ?? 0}，接收 ${stats.received ?? 0}，丢包 ${stats.loss !== null && stats.loss !== undefined ? `${Math.round(Number(stats.loss) * 10) / 10}%` : '—'}`);
        const fmt = (value) => (value === null || value === undefined ? '—' : msText(value));
        parts.push(`rtt min/avg/max/stddev = ${fmt(stats.min)} / ${fmt(stats.average)} / ${fmt(stats.max)} / ${fmt(stats.stddev)}`);
        return parts.join('\\n');
      }
      function copyPingStats() {
        const text = pingStatsText();
        if (!text) { ctx.notify('还没有 Ping 统计可复制', true); return; }
        ctx.copyText(text);
        ctx.notify('已复制 Ping 统计');
      }
      async function pingOnce() {
        const options = pingOptions(false);
        if (!options.host) { ToolUI.showError(ctx, el('#np-error'), new Error('先填写主机地址')); return; }
        setText('#np-error', '');
        setText('#np-status', 'Ping 中…');
        el('#np-once').disabled = true; el('#np-start').disabled = true;
        try {
          const response = await ctx.call('net.ping', options);
          const result = response?.result || {};
          renderPingStats(result);
          drawPingChart(result.packets || []);
          renderPingPackets(result.packets || []);
          setText('#np-raw', result.output || '');
          show('#np-raw-wrap', !!result.output);
          setPingInfo(result);
          setText('#np-status', result.ok ? `完成 · 耗时 ${result.ms} ms` : `失败：${result.error || '未知错误'}`);
          if (!result.ok) ToolUI.showError(ctx, el('#np-error'), new Error(result.error || 'Ping 失败'));
        } catch (error) { ToolUI.showError(ctx, el('#np-error'), error); setText('#np-status', 'Ping 失败'); }
        finally { el('#np-once').disabled = false; el('#np-start').disabled = false; }
      }
      async function pingStart() {
        if (state.ping.sessionId) { ctx.notify('Ping 正在进行中', true); return; }
        const options = pingOptions(true);
        if (!options.host) { ToolUI.showError(ctx, el('#np-error'), new Error('先填写主机地址')); return; }
        setText('#np-error', '');
        el('#np-start').disabled = true;
        try {
          const response = await ctx.call('net.ping.start', options);
          if (!response?.sessionId) throw new Error('启动失败');
          state.ping.sessionId = response.sessionId;
          state.ping.packets = [];
          el('#np-stop').disabled = false;
          drawPingChart([]);
          renderPingStats({ sent: 0, received: 0, loss: 0 });
          renderPingPackets([]);
          setText('#np-raw', '');
          show('#np-raw-wrap', false);
          setPingInfo(response);
          setText('#np-status', '连续 Ping 中… 按「停止」结束');
        } catch (error) { ToolUI.showError(ctx, el('#np-error'), error); el('#np-start').disabled = false; }
      }
      async function pingStop() {
        if (!state.ping.sessionId) return;
        el('#np-stop').disabled = true;
        setText('#np-status', '正在停止…');
        try { await ctx.call('net.ping.stop', { sessionId: state.ping.sessionId }); } catch (error) { ToolUI.showError(ctx, el('#np-error'), error); }
      }
      function livePingStats() {
        const list = state.ping.packets;
        const sent = list.length;
        const times = list.filter((packet) => !packet.timeout && Number.isFinite(packet.time)).map((packet) => packet.time);
        const received = times.length;
        if (!sent) return { sent: 0, received: 0, loss: 0 };
        const average = times.reduce((sum, value) => sum + value, 0) / (times.length || 1);
        const min = times.length ? Math.min(...times) : null;
        const max = times.length ? Math.max(...times) : null;
        const variance = times.reduce((sum, value) => sum + (value - average) ** 2, 0) / (times.length || 1);
        return { sent, received, loss: ((sent - received) / sent) * 100, min, average: times.length ? average : null, max, stddev: times.length ? Math.sqrt(variance) : null };
      }
      function handlePingEvent(data) {
        if (!data || data.sessionId !== state.ping.sessionId) return;
        if (data.type === 'info') {
          setPingInfo(data.info || data);
          setText('#np-status', '连续 Ping 中… 按「停止」结束');
        } else if (data.type === 'packet') {
          if (data.packet) state.ping.packets.push(data.packet);
          renderPingStats(livePingStats());
          drawPingChart(state.ping.packets);
          renderPingPackets(state.ping.packets);
        } else if (data.type === 'error') {
          setText('#np-status', `错误：${data.message || '未知错误'}`);
          ToolUI.showError(ctx, el('#np-error'), new Error(data.message || 'Ping 出错'));
        } else if (data.type === 'done') {
          const summary = data.summary || {};
          if (Array.isArray(summary.packets) && summary.packets.length >= state.ping.packets.length) state.ping.packets = summary.packets;
          renderPingStats(summary);
          drawPingChart(state.ping.packets);
          renderPingPackets(state.ping.packets);
          setText('#np-raw', data.raw || '');
          show('#np-raw-wrap', !!data.raw);
          const parts = ['Ping 结束'];
          if (data.stopped) parts.push('（已手动停止）');
          if (data.ms !== undefined) parts.push(`· 耗时 ${data.ms} ms`);
          if (data.error) parts.push(`· ${data.error}`);
          setText('#np-status', parts.join(' '));
          state.ping.sessionId = null;
          el('#np-stop').disabled = true;
          el('#np-start').disabled = false;
          el('#np-once').disabled = false;
        }
      }

      // ================================================================ Telnet
      function telnetConsoleAppend(text) {
        const consoleEl = el('#nt-console');
        if (!consoleEl) return;
        consoleEl.classList.remove('tb-hidden');
        let next = consoleEl.textContent + text;
        if (next.length > 60000) next = next.slice(next.length - 60000);
        consoleEl.textContent = next;
        consoleEl.scrollTop = consoleEl.scrollHeight;
      }
      function telnetInfoText() {
        const stats = state.telnet.stats || {};
        const parts = [];
        if (state.telnet.info) {
          if (state.telnet.info.handshakeMs !== undefined) parts.push(`握手 ${state.telnet.info.handshakeMs} ms`);
          if (state.telnet.info.peer) parts.push(`对端 ${state.telnet.info.peer.address || ''}:${state.telnet.info.peer.port || ''}`);
          if (state.telnet.info.local) parts.push(`本地 ${state.telnet.info.local.address || ''}:${state.telnet.info.local.port || ''}`);
          if (state.telnet.info.terminal) parts.push(`终端 ${state.telnet.info.terminal.cols}×${state.telnet.info.terminal.rows} ${state.telnet.info.terminal.term || ''}`);
        }
        if (state.telnet.term) parts.push(`窗口 ${state.telnet.term.cols}×${state.telnet.term.rows}`);
        parts.push(`字节 收 ${stats.bytesIn ?? 0} / 发 ${stats.bytesOut ?? 0}`);
        parts.push(`回显 ${stats.localEcho ? '本地' : ''}${stats.localEcho && stats.remoteEcho ? '+' : ''}${stats.remoteEcho ? '对端' : ''}${!stats.localEcho && !stats.remoteEcho ? '关闭' : ''}`);
        return parts.join(' · ');
      }
      function refreshTelnetInfo() { setText('#nt-info', telnetInfoText()); }
      function renderTelnetNegLog(entries) {
        setText('#nt-neg', '');
        const list = entries.slice(-200);
        setHtml('#nt-neg', list.map((entry) => `<div class="tb-item net-neg-item ${entry.dir === 'in' ? '' : 'net-neg-out'}">${escText(entry.text || '')}</div>`).join(''));
      }
      function ensureTelnetTerminal() {
        if (state.telnet.term || !window.Terminal) return;
        const container = el('#nt-terminal');
        if (!container) return;
        try {
          const term = new window.Terminal({
            cursorBlink: true, fontSize: 13, fontFamily: 'Menlo, Monaco, monospace',
            theme: { background: '#141416', foreground: '#e5e5ea', cursor: '#0a84ff', selectionBackground: '#264f78' },
            scrollback: 2000, cols: 80, rows: 24, convertEol: true
          });
          if (window.FitAddon && window.FitAddon.FitAddon) {
            state.telnet.fit = new window.FitAddon.FitAddon();
            term.loadAddon(state.telnet.fit);
          }
          term.open(container);
          term.onData((data) => {
            if (!state.telnet.sessionId) return;
            ctx.call('net.telnet.send', { sessionId: state.telnet.sessionId, data }).catch(() => {});
            const stats = state.telnet.stats || {};
            if (stats.localEcho && !stats.remoteEcho) term.write(data.replace(/\r/g, '\r\n').replace(/\n/g, '\r\n'));
          });
          term.onResize(() => { refreshTelnetInfo(); });
          state.telnet.term = term;
          container.classList.remove('tb-hidden');
          el('#nt-console').classList.add('tb-hidden');
          state.telnet.negEntries = [];
          refreshTelnetInfo();
        } catch { state.telnet.term = null; }
      }
      function fitTelnetTerminal() {
        if (!state.telnet.term || !state.telnet.fit) return;
        try {
          state.telnet.fit.fit();
          if (state.telnet.sessionId) {
            ctx.call('net.telnet.resize', { sessionId: state.telnet.sessionId, cols: state.telnet.term.cols, rows: state.telnet.term.rows }).catch(() => {});
          }
          refreshTelnetInfo();
        } catch { /* 窗口不可见时忽略 */ }
      }
      function handleTelnetEvent(event) {
        if (!event || event.sessionId !== state.telnet.sessionId) return;
        if (event.stats) { state.telnet.stats = event.stats; refreshTelnetInfo(); }
        if (event.type === 'info') {
          state.telnet.info = event;
          refreshTelnetInfo();
          if (event.terminal && !state.telnet.term) {
            el('#nt-cols').value = event.terminal.cols || 80;
            el('#nt-rows').value = event.terminal.rows || 24;
          }
        } else if (event.type === 'data') {
          if (state.telnet.term) state.telnet.term.write(event.text || '');
          else telnetConsoleAppend(event.text || '');
        } else if (event.type === 'input') {
          if (state.telnet.term) { /* 本地回显在 onData 里已写 */ }
          else if ((state.telnet.stats || {}).localEcho && !(state.telnet.stats || {}).remoteEcho) telnetConsoleAppend(event.text || '');
        } else if (event.type === 'negotiate') {
          if (!state.telnet.negEntries) state.telnet.negEntries = [];
          if (event.entry) state.telnet.negEntries.push(event.entry);
          renderTelnetNegLog(state.telnet.negEntries);
        } else if (event.type === 'mode') {
          refreshTelnetInfo();
        } else if (event.type === 'close') {
          setText('#nt-status', `连接已断开：${event.reason || ''}${event.durationMs !== undefined ? `（持续 ${Math.round(event.durationMs / 1000)} 秒）` : ''}`);
          if (state.telnet.term) state.telnet.term.write('\r\n[连接已关闭]\r\n');
          else telnetConsoleAppend('\n[连接已关闭]\n');
          state.telnet.sessionId = null;
          state.telnet.connected = false;
          state.telnet.connecting = false;
          el('#nt-connect').disabled = false;
          el('#nt-disconnect').disabled = true;
        } else if (event.type === 'error') {
          setText('#nt-status', `连接异常：${event.message || '未知错误'}`);
        }
      }
      async function telnetConnect() {
        const host = trimmed('#nt-host');
        const port = Number(raw('#nt-port')) || 23;
        if (!host) { ToolUI.showError(ctx, el('#nt-error'), new Error('先填写主机地址')); return; }
        setText('#nt-error', '');
        setText('#nt-status', '正在连接…');
        el('#nt-connect').disabled = true;
        state.telnet.connecting = true;
        try {
          const cols = Number(raw('#nt-cols')) || 80;
          const rows = Number(raw('#nt-rows')) || 24;
          const response = await ctx.call('net.telnet.connect', { host, port, timeout: Number(raw('#nt-timeout')) || 5000, cols, rows, term: 'xterm-256color' });
          if (!response?.sessionId) throw new Error('连接失败');
          state.telnet.sessionId = response.sessionId;
          state.telnet.info = { handshakeMs: response.handshakeMs, peer: response.peer, local: response.local, terminal: response.terminal };
          state.telnet.negEntries = [];
          state.telnet.stats = { bytesIn: 0, bytesOut: 0, localEcho: true, remoteEcho: false };
          state.telnet.connected = true;
          state.telnet.connecting = false;
          state.telnet.term?.reset();
          el('#nt-console').textContent = '';
          el('#nt-neg').innerHTML = '';
          ensureTelnetTerminal();
          if (!state.telnet.term) {
            el('#nt-terminal').classList.add('tb-hidden');
            el('#nt-console').classList.remove('tb-hidden');
          }
          el('#nt-disconnect').disabled = false;
          setText('#nt-status', `已连接 ${response.host}:${response.port}（握手 ${response.handshakeMs} ms）`);
          refreshTelnetInfo();
          try { await ctx.call('net.telnet.attach', { sessionId: response.sessionId }); } catch { /* 忽略 */ }
          ctx.timeout(() => { fitTelnetTerminal(); }, 80);
          refreshTelnetInfo();
        } catch (error) {
          state.telnet.connecting = false;
          el('#nt-connect').disabled = false;
          setText('#nt-status', '连接失败');
          ToolUI.showError(ctx, el('#nt-error'), error);
        }
      }
      async function telnetDisconnect() {
        if (!state.telnet.sessionId) return;
        try { await ctx.call('net.telnet.close', { sessionId: state.telnet.sessionId }); } catch { /* 忽略 */ }
        setText('#nt-status', '已断开');
        state.telnet.sessionId = null;
        state.telnet.connected = false;
        el('#nt-disconnect').disabled = true;
        el('#nt-connect').disabled = false;
      }
      async function telnetSendLine() {
        if (!state.telnet.sessionId) { ctx.notify('先连接再发送', true); return; }
        const text = raw('#nt-input');
        const newline = raw('#nt-newline');
        try {
          await ctx.call('net.telnet.send', { sessionId: state.telnet.sessionId, text, newline });
        } catch (error) { ToolUI.showError(ctx, el('#nt-error'), error); }
      }
      async function telnetQuick(kind) {
        if (kind === 'clear') {
          if (state.telnet.term) state.telnet.term.clear();
          else el('#nt-console').textContent = '';
          return;
        }
        if (!state.telnet.sessionId) { ctx.notify('先连接再操作', true); return; }
        const map = { crlf: { text: '', newline: 'crlf' }, 'ctrl-c': { data: '\x03' }, 'ctrl-d': { data: '\x04' }, 'ctrl-z': { data: '\x1a' }, tab: { data: '\t' }, backspace: { data: '\x7f' } };
        const action = map[kind];
        if (!action) return;
        try {
          if (action.data !== undefined) {
            await ctx.call('net.telnet.send', { sessionId: state.telnet.sessionId, data: action.data });
            if (state.telnet.term) state.telnet.term.write(kind === 'tab' ? '\t' : kind === 'backspace' ? '' : `^${kind.slice(-1).toUpperCase()}`);
          } else {
            await ctx.call('net.telnet.send', { sessionId: state.telnet.sessionId, text: action.text, newline: action.newline });
          }
        } catch (error) { ToolUI.showError(ctx, el('#nt-error'), error); }
      }
      async function telnetSendTemplate(kind) {
        if (!state.telnet.sessionId) { ctx.notify('先连接再发送', true); return; }
        const text = Object.prototype.hasOwnProperty.call(TELNET_TEMPLATES, kind) ? TELNET_TEMPLATES[kind] : '';
        try {
          await ctx.call('net.telnet.send', { sessionId: state.telnet.sessionId, text, newline: 'crlf' });
        } catch (error) { ToolUI.showError(ctx, el('#nt-error'), error); }
      }
      async function telnetTestPort() {
        const host = trimmed('#nt-host');
        const port = Number(raw('#nt-port')) || 23;
        if (!host) { ToolUI.showError(ctx, el('#nt-error'), new Error('先填写主机地址')); return; }
        setText('#nt-error', '');
        setText('#nt-status', '正在探测端口…');
        try {
          const response = await ctx.call('net.telnet', { host, port, timeout: Number(raw('#nt-timeout')) || 5000 });
          const result = response?.result || {};
          setText('#nt-status', result.ok ? `端口可达（${result.ms} ms）` : `端口不可达：${result.message || '连接失败'}`);
        } catch (error) { ToolUI.showError(ctx, el('#nt-error'), error); setText('#nt-status', '探测失败'); }
      }

      // ================================================================ Webhook
      function webhookConfigFromForm() {
        return {
          port: Number(raw('#nw-port')) || 8765,
          status: Number(raw('#nw-status-code')) || 200,
          body: raw('#nw-body'),
          contentType: raw('#nw-ctype'),
          headers: raw('#nw-headers'),
          host: raw('#nw-host') || '0.0.0.0'
        };
      }
      function applyWebhookConfig(config) {
        if (!config) return;
        if (config.host !== undefined && el('#nw-host')) {
          const hostValue = String(config.host || '0.0.0.0');
          const select = el('#nw-host');
          if (!Array.from(select.options).some((option) => option.value === hostValue)) {
            const option = document.createElement('option');
            option.value = hostValue;
            option.textContent = hostValue;
            select.appendChild(option);
          }
          select.value = hostValue;
        }
        if (config.port !== undefined) el('#nw-port').value = config.port;
        if (config.status !== undefined) el('#nw-status-code').value = config.status;
        if (config.body !== undefined) el('#nw-body').value = config.body;
        if (config.contentType !== undefined) el('#nw-ctype').value = config.contentType;
        if (config.headers !== undefined) {
          if (typeof config.headers === 'string') el('#nw-headers').value = config.headers;
          else el('#nw-headers').value = Object.entries(config.headers || {}).map(([name, value]) => `${name}: ${value}`).join('\n');
        }
      }
      function saveWebhookConfig() {
        try { localStorage.setItem(WEBHOOK_CONFIG_KEY, JSON.stringify(webhookConfigFromForm())); } catch { /* 忽略 */ }
      }
      function loadWebhookConfig() {
        try {
          const saved = JSON.parse(localStorage.getItem(WEBHOOK_CONFIG_KEY) || 'null');
          if (saved && typeof saved === 'object') applyWebhookConfig(saved);
        } catch { /* 忽略 */ }
      }
      function renderWebhookInfo() {
        const info = state.webhook.info;
        if (!info) {
          setHtml('#nw-info', '<span class="tb-muted">未在监听。</span>');
          state.webhook.listening = false;
        } else {
          const urls = (info.urls || []).map((url) => `<div class="net-listen-row"><code class="tb-mono">${escText(url)}</code><button type="button" class="secondary" data-nw-copy-url="${escText(url)}">复制</button></div>`).join('');
          setHtml('#nw-info', `<div class="net-listen-title">正在监听 <strong>${escText(String(info.port || ''))}</strong> 端口，把请求发到：</div>${urls}`);
          state.webhook.listening = true;
          el('#nw-start').textContent = '应用配置（重启）';
        }
        if (!info) el('#nw-start').textContent = '启动监听';
        el('#nw-stop').disabled = !info;
        el('#nw-start').disabled = false;
      }
      function webhookMatches(entry, tokens, keyword) {
        if (!keyword) return true;
        const headers = Object.entries(entry.headers || {}).map(([name, value]) => `${name}: ${value}`).join(' ');
        const haystack = `${entry.method || ''} ${entry.url || ''} ${entry.body || ''} ${headers}`.toLowerCase();
        return tokens.every((token) => haystack.includes(token));
      }
      function webhookInspectBody(body, contentType) {
        const text = String(body || '');
        if (!text) return { format: '空', text: '（空）' };
        const type = String(contentType || '').toLowerCase();
        if (/json/.test(type) || /^\s*[\[{]/.test(text)) {
          try { return { format: 'JSON', text: JSON.stringify(JSON.parse(text), null, 2) }; } catch { /* 按普通文本展示 */ }
        }
        if (/x-www-form-urlencoded/.test(type) || (/^[^=\s&]+=[^&\n]*(?:&[^=\s&]+=[^&\n]*)*$/.test(text.trim()) && !/\s/.test(text.trim()))) {
          try {
            const params = new URLSearchParams(text.trim());
            return { format: '表单', text: Array.from(params.entries()).map(([key, value]) => `${key} = ${value}`).join('\n') };
          } catch { /* 继续按文本 */ }
        }
        if (/html/.test(type) || /<html[\s>]/i.test(text)) return { format: 'HTML', text };
        if (/xml/.test(type) || /^\s*<\?xml/i.test(text)) return { format: 'XML', text };
        return { format: '文本', text };
      }
      function renderWebhookRequests() {
        const keyword = state.webhook.keyword.trim().toLowerCase();
        const tokens = keyword.split(/\s+/).filter(Boolean);
        const list = state.webhook.requests.slice().reverse().filter((entry) => webhookMatches(entry, tokens, keyword));
        const totalBytes = state.webhook.requests.reduce((sum, item) => sum + (Number(item.bytes) || 0), 0);
        setText('#nw-count', `${list.length} / ${state.webhook.requests.length} 条 · 已捕获 ${state.webhook.requests.length} 条 · 收到 ${totalBytes} 字节`);
        if (!list.length) {
          setHtml('#nw-requests', `<div class="tb-muted net-empty">${state.webhook.requests.length ? '没有匹配关键字的请求。' : '还没有收到请求。启动监听后，把请求发到上面的地址就会出现在这里。'}</div>`);
          return;
        }
        setHtml('#nw-requests', list.map((entry) => {
          const open = state.webhook.expanded.has(entry.id);
          const headers = Array.isArray(entry.rawHeaders) ? entry.rawHeaders : [];
          const headerRows = headers.map((header) => `<tr><td class="tb-mono">${escText(header.name)}</td><td class="tb-mono net-value">${escText(header.value)}</td></tr>`).join('');
          const bodyView = webhookInspectBody(entry.body, entry.headers && (entry.headers['content-type'] || entry.headers['Content-Type']));
          return `<div class="net-wh-item">
            <div class="net-wh-head">
              <span class="net-method net-method-${escText(String(entry.method || 'GET').toLowerCase())}">${escText(entry.method || '')}</span>
              <code class="tb-mono net-wh-url">${escText(entry.url || '')}</code>
              <span class="tb-muted net-small">${escText(fmtTime(entry.time))} · ${escText(String(entry.bytes ?? 0))} 字节${entry.truncated ? '（已截断）' : ''}${entry.remote ? ` · ${escText(entry.remote)}` : ''}${entry.replyStatus !== undefined ? ` · 回 ${escText(String(entry.replyStatus))}` : ''}</span>
              <div class="tb-actions">
                <button type="button" class="secondary" data-nw-toggle="${escText(entry.id)}">${open ? '收起' : '展开'}</button>
                <button type="button" class="secondary" data-nw-curl="${escText(entry.id)}">复制为 cURL 重放</button>
                <button type="button" class="secondary" data-nw-remove="${escText(entry.id)}">删除</button>
              </div>
            </div>
            ${open ? `<div class="net-wh-detail">
              <div class="tb-section-title">请求头</div>
              <table class="tb-table net-header-table"><tbody>${headerRows || '<tr><td class="tb-muted">（没有请求头）</td></tr>'}</tbody></table>
              <div class="tb-section-title">请求体 <span class="tb-tag">${escText(bodyView.format)}</span></div>
              <pre class="tb-output net-pre">${escText(bodyView.text)}</pre>
            </div>` : ''}
          </div>`;
        }).join(''));
      }
      async function startWebhook() {
        const config = webhookConfigFromForm();
        setText('#nw-error', '');
        el('#nw-start').disabled = true;
        try {
          if (state.webhook.info) {
            await ctx.call('net.webhook.stop');
            state.webhook.info = null;
          }
          const response = await ctx.call('net.webhook.start', config);
          state.webhook.info = response?.info || null;
          if (response?.config) applyWebhookConfig(response.config);
          saveWebhookConfig();
          try { localStorage.setItem(WEBHOOK_RUNNING_KEY, '1'); } catch { /* 忽略 */ }
          renderWebhookInfo();
          if (state.webhook.info) ctx.notify(`Webhook 已开始监听端口 ${state.webhook.info.port}`);
        } catch (error) {
          state.webhook.info = null;
          renderWebhookInfo();
          ToolUI.showError(ctx, el('#nw-error'), error);
        }
      }
      async function stopWebhook() {
        try { await ctx.call('net.webhook.stop'); } catch (error) { ToolUI.showError(ctx, el('#nw-error'), error); }
        state.webhook.info = null;
        try { localStorage.setItem(WEBHOOK_RUNNING_KEY, '0'); } catch { /* 忽略 */ }
        renderWebhookInfo();
        ctx.notify('Webhook 已停止');
      }
      function handleWebhookRequest(entry) {
        if (!entry || !entry.id) return;
        if (!state.webhook.requests.some((item) => item.id === entry.id)) state.webhook.requests.push(entry);
        if (el('#nw-expand').checked) state.webhook.expanded.add(entry.id);
        if (el('#nw-sound').checked) beep();
        renderWebhookRequests();
      }
      function buildWebhookCurl(entry) {
        const port = state.webhook.info?.port || entry.port || 8765;
        const url = `http://127.0.0.1:${port}${entry.url || '/'}`;
        const parts = ['curl'];
        if (entry.method && entry.method !== 'GET') parts.push(`-X ${entry.method}`);
        parts.push(shellQuote(url));
        for (const header of entry.rawHeaders || []) {
          if (header.enabled === false) continue;
          if (/^(host|content-length|connection)$/i.test(header.name)) continue;
          parts.push(`-H ${shellQuote(`${header.name}: ${header.value}`)}`);
        }
        if (entry.body && entry.method !== 'GET' && entry.method !== 'HEAD') parts.push(`--data-raw ${shellQuote(entry.body)}`);
        return parts.join(' \\\n  ');
      }

      // ================================================================ 页面事件
      const WEBHOOK_CONFIG_FIELDS = new Set(['nw-port', 'nw-host', 'nw-status-code', 'nw-ctype', 'nw-headers', 'nw-body']);
      const persistDuringInput = (event) => {
        const target = event.target;
        if (!target) return;
        persistInputNode(target);
        persistRowsNode(target);
        if (target.id && WEBHOOK_CONFIG_FIELDS.has(target.id)) saveWebhookConfig();
      };
      root.addEventListener('input', persistDuringInput);
      root.addEventListener('change', persistDuringInput);
      root.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
        if (state.activeTab === 'webhook') return;
        event.preventDefault();
        if (state.activeTab === 'http') sendHttp();
        else if (state.activeTab === 'curl') parseCurlCommand();
        else if (state.activeTab === 'dns') runDns();
        else if (state.activeTab === 'ip') queryIpAll();
        else if (state.activeTab === 'ping') pingStart();
        else if (state.activeTab === 'telnet') telnetConnect();
      });
      root.addEventListener('click', (event) => {
        const deleteButton = event.target.closest('[data-del-row]');
        if (deleteButton) {
          const row = deleteButton.closest('[data-hrow],[data-frow],[data-ffrow]');
          if (row) row.remove();
          return;
        }
        const recordButton = event.target.closest('button[data-copy-record]');
        if (recordButton) {
          ctx.copyText(recordButton.dataset.copyRecord || '');
          ctx.notify('已复制解析记录');
        }
      });

      // HTTP 事件
      el('#nh-send').addEventListener('click', sendHttp);
      el('#nh-cancel').addEventListener('click', async () => {
        if (!state.http.job) return;
        state.http.cancelRequested = true;
        try { await ctx.call('net.http.cancel', { job: state.http.job }); }
        catch (error) { ToolUI.showError(ctx, el('#nh-error'), error); }
      });
      el('#nh-url').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) sendHttp(); });
      el('#nh-copy-headers').addEventListener('click', copyHttpResponseHeaders);
      el('#nh-add-header').addEventListener('click', () => { q('#nh-headers').insertAdjacentHTML('beforeend', headerRowHtml()); });
      el('#nh-add-form').addEventListener('click', () => { q('#nh-form-fields').insertAdjacentHTML('beforeend', fieldRowHtml()); });
      el('#nh-add-mp-text').addEventListener('click', () => { q('#nh-mp-text').insertAdjacentHTML('beforeend', fieldRowHtml()); });
      el('#nh-add-mp-file').addEventListener('click', () => { q('#nh-mp-files').insertAdjacentHTML('beforeend', httpFileRowHtml()); });
      el('#nh-body-mode').addEventListener('change', toggleHttpBody);
      el('#nh-json-beautify').addEventListener('click', () => {
        const textarea = el('#nh-raw');
        try { textarea.value = JSON.stringify(JSON.parse(textarea.value), null, 2); }
        catch { ToolUI.showError(ctx, el('#nh-error'), new Error('请求体不是合法的 JSON，没法美化')); }
      });
      el('#nh-mp-files').addEventListener('change', (event) => {
        const input = event.target.closest('input[type=file]');
        if (!input || !input.files || !input.files[0]) return;
        const file = input.files[0];
        if (file.size > 64 * 1024 * 1024) { ctx.notify('文件超过 64MB，不往里传了', true); input.value = ''; return; }
        const row = input.closest('[data-file-row]');
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const comma = dataUrl.indexOf(',');
          row.dataset.base64 = comma >= 0 ? dataUrl.slice(comma + 1) : '';
          row.dataset.filename = file.name;
          row.dataset.contentType = file.type || 'application/octet-stream';
          const label = row.querySelector('.net-file-name');
          if (label) label.textContent = `${file.name}（${(file.size / 1024).toFixed(1)} KB）`;
        };
        reader.onerror = () => ctx.notify('读取文件失败', true);
        reader.readAsDataURL(file);
      });
      el('#nh-view-seg').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-value]');
        if (!button) return;
        state.http.view = button.dataset.value;
        renderHttpBodyView();
      });
      el('#nh-copy-body').addEventListener('click', () => { if (state.http.bodyShown) { ctx.copyText(state.http.bodyShown); ctx.notify('已复制响应体'); } });
      el('#nh-save-body').addEventListener('click', async () => {
        const response = state.http.response;
        if (!response) return;
        let filename = 'response.txt';
        try {
          const pathname = new URL(response.finalUrl || response.url || 'https://x/').pathname;
          const base = pathname.split('/').filter(Boolean).pop();
          if (base) filename = base;
          else filename = 'response.txt';
        } catch { /* 忽略 */ }
        if (/;/.test(response.contentType || '')) {
          const match = /charset=([^;]+)/i.exec(response.contentType || '');
          if (match) filename = `${filename}.txt`;
        }
        try {
          const result = await ctx.call('net.http.save', { filename, text: response.body ?? '' });
          if (result?.canceled) ctx.notify('已取消保存');
          else if (result?.saved) ctx.notify(`已保存到 ${result.path}（${result.bytes} 字节）`);
        } catch (error) { ToolUI.showError(ctx, el('#nh-error'), error); }
      });
      el('#nh-copy-curl').addEventListener('click', () => copyRequestAsCurl(httpRequestFromForm()));
      el('#nh-copy-curl-resp').addEventListener('click', () => copyRequestAsCurl(state.http.request || httpRequestFromForm()));
      el('#nh-history').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-hact]');
        if (!button) return;
        const index = Number(button.dataset.index);
        const entry = state.http.history[index];
        if (!entry) return;
        if (button.dataset.hact === 'load') {
          populateHttpForm(entry.request || { url: entry.url, method: entry.method });
          show('#nh-result', false);
          ctx.notify('已载入历史请求的参数');
        } else if (button.dataset.hact === 'del') {
          state.http.history.splice(index, 1);
          saveHttpHistory();
          renderHttpHistory();
        }
      });
      el('#nh-history-clear').addEventListener('click', () => {
        state.http.history = [];
        saveHttpHistory();
        renderHttpHistory();
        ctx.notify('请求历史已清空');
      });

      // cURL 事件
      el('#nc-add-header').addEventListener('click', () => { q('#nc-headers').insertAdjacentHTML('beforeend', headerRowHtml()); });
      el('#nc-add-data').addEventListener('click', () => { q('#nc-data').insertAdjacentHTML('beforeend', fieldRowHtml()); });
      el('#nc-add-file').addEventListener('click', () => { q('#nc-files').insertAdjacentHTML('beforeend', curlFileRowHtml()); });
      el('#nc-body-mode').addEventListener('change', toggleCurlBody);
      el('#nc-auth').addEventListener('change', toggleCurlAuth);
      el('#nc-parse').addEventListener('click', parseCurlCommand);
      el('#nc-paste').addEventListener('click', readClipboardForCurl);
      ToolUI.bindSeg(root, 'nc-mode', (value) => setCurlMode(value));
      el('#nc-reverse').addEventListener('click', async () => {
        const command = el('#nc-output-cmd').textContent || '';
        if (!command) { ctx.notify('先生成命令再反解析', true); return; }
        el('#nc-cmd-input').value = command;
        persistInputNode(el('#nc-cmd-input'));
        setCurlMode('parse');
        await parseCurlCommand();
      });
      el('#nc-clear-cmd').addEventListener('click', () => { el('#nc-cmd-input').value = ''; setHtml('#nc-warnings', ''); setHtml('#nc-unknown', ''); });
      let curlBuildTimer = null;
      async function buildCurlFromForm(manual = false) {
        try {
          const result = await ctx.call('net.curl.build', { request: collectCurlForm(), style: raw('#nc-style') });
          setText('#nc-output-cmd', result?.command || '');
          if (manual && !result?.command) ctx.notify('表单里还没有可生成的内容', true);
        } catch (error) { if (manual) ToolUI.showError(ctx, null, error); }
      }
      function scheduleCurlBuild() {
        clearTimeout(curlBuildTimer);
        curlBuildTimer = setTimeout(() => { buildCurlFromForm(false); }, 180);
      }
      ctx.onCleanup(() => clearTimeout(curlBuildTimer));
      ctx.listen(root, 'input', (event) => {
        if (state.activeTab !== 'curl' || state.curl.mode !== 'build') return;
        if (!event.target.closest || !event.target.closest('[data-curl-panel="build"]')) return;
        scheduleCurlBuild();
      });
      ctx.listen(root, 'change', (event) => {
        if (state.activeTab !== 'curl' || state.curl.mode !== 'build') return;
        if (!event.target.closest || !event.target.closest('[data-curl-panel="build"]')) return;
        scheduleCurlBuild();
      });
      el('#nc-build').addEventListener('click', () => buildCurlFromForm(true));
      el('#nc-copy').addEventListener('click', async () => {
        const text = el('#nc-output-cmd').textContent;
        if (!text) { ctx.notify('先生成命令再复制', true); return; }
        ctx.copyText(text);
        ctx.notify('已复制 cURL 命令');
      });

      // DNS 事件
      el('#nd-server').addEventListener('change', () => show('#nd-custom', raw('#nd-server') === 'custom'));
      el('#nd-type').addEventListener('change', () => { if (trimmed('#nd-domain')) runDns(); });
      el('#nd-query').addEventListener('click', runDns);
      el('#nd-domain').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) runDns(); });
      el('#nd-copy-output').addEventListener('click', () => {
        const text = el('#nd-output').textContent;
        if (!text) { ctx.notify('还没有 dig 输出可复制', true); return; }
        ctx.copyText(text);
        ctx.notify('已复制 dig 原始输出');
      });
      el('#nd-local-btn').addEventListener('click', loadLocalDns);

      // IP 事件
      el('#ni-all').addEventListener('click', queryIpAll);
      el('#ni-copy').addEventListener('click', copyIpSummary);
      function saveIpSelection() {
        const ids = Array.from(q('#ni-providers').querySelectorAll('[data-ip-provider]'))
          .filter((item) => item.querySelector('[data-ip-check]')?.checked)
          .map((item) => item.dataset.ipProvider)
          .filter(Boolean);
        state.ip.selectedByScope[state.ip.scope] = new Set(ids);
        prefSet('ip.selection', {
          own: Array.from(state.ip.selectedByScope.own || []),
          geo: Array.from(state.ip.selectedByScope.geo || [])
        });
      }
      el('#ni-check-all').addEventListener('click', () => { for (const box of q('#ni-providers').querySelectorAll('[data-ip-check]')) box.checked = true; saveIpSelection(); });
      el('#ni-check-none').addEventListener('click', () => { for (const box of q('#ni-providers').querySelectorAll('[data-ip-check]')) box.checked = false; saveIpSelection(); });
      el('#ni-providers').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-ip-one]');
        if (button) { queryIpOne(button.dataset.ipOne); return; }
      });
      el('#ni-providers').addEventListener('change', (event) => {
        if (event.target.closest('[data-ip-check]')) saveIpSelection();
      });
      el('#ni-scope').addEventListener('change', async () => {
        state.ip.scope = raw('#ni-scope') === 'geo' ? 'geo' : 'own';
        prefSet('field.ni-scope', state.ip.scope);
        state.ip.results = {};
        updateIpScopeUi();
        renderIpProviders();
        renderIpResults();
        if (state.ip.scope === 'own') await queryIpAll();
      });
      el('#ni-stop').addEventListener('click', stopIpQuery);
      el('#ni-results').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-ip-copy]');
        if (!button) return;
        const entry = state.ip.results[button.dataset.ipCopy];
        if (!entry) return;
        ctx.copyText(ipResultText(entry));
        ctx.notify('已复制该服务结果');
      });

      // Ping 事件
      el('#np-once').addEventListener('click', pingOnce);
      el('#np-start').addEventListener('click', pingStart);
      el('#np-stop').addEventListener('click', pingStop);
      el('#np-host').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) pingOnce(); });
      el('#np-ipv4').addEventListener('change', () => { if (el('#np-ipv4').checked) el('#np-ipv6').checked = false; });
      el('#np-ipv6').addEventListener('change', () => { if (el('#np-ipv6').checked) el('#np-ipv4').checked = false; });
      el('#np-copy-stats').addEventListener('click', copyPingStats);

      // Telnet 事件
      el('#nt-connect').addEventListener('click', telnetConnect);
      el('#nt-disconnect').addEventListener('click', telnetDisconnect);
      el('#nt-test').addEventListener('click', telnetTestPort);
      el('#nt-send').addEventListener('click', telnetSendLine);
      el('#nt-input').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) telnetSendLine(); });
      el('#nt-quick').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-nt-quick]');
        if (button) telnetQuick(button.dataset.ntQuick);
        const template = event.target.closest('button[data-nt-template]');
        if (template) telnetSendTemplate(template.dataset.ntTemplate);
      });
      el('#nt-resize').addEventListener('click', async () => {
        const cols = Number(raw('#nt-cols')) || 80;
        const rows = Number(raw('#nt-rows')) || 24;
        if (state.telnet.term) {
          try { state.telnet.term.resize(cols, rows); } catch { /* 忽略 */ }
        }
        if (state.telnet.sessionId) {
          try { await ctx.call('net.telnet.resize', { sessionId: state.telnet.sessionId, cols, rows }); } catch (error) { ToolUI.showError(ctx, el('#nt-error'), error); }
        }
        refreshTelnetInfo();
      });
      if (state.telnet.term === null) {
        el('#nt-terminal').classList.toggle('tb-hidden', true);
        el('#nt-console').classList.remove('tb-hidden');
      }

      // Webhook 事件
      el('#nw-start').addEventListener('click', startWebhook);
      el('#nw-stop').addEventListener('click', stopWebhook);
      el('#nw-clear').addEventListener('click', async () => {
        try { await ctx.call('net.webhook.clear'); } catch (error) { ToolUI.showError(ctx, el('#nw-error'), error); }
        state.webhook.requests = [];
        state.webhook.expanded.clear();
        renderWebhookRequests();
        ctx.notify('Webhook 记录已清空');
      });
      el('#nw-filter').addEventListener('input', () => { state.webhook.keyword = raw('#nw-filter'); renderWebhookRequests(); });
      el('#nw-expand').addEventListener('change', () => { try { localStorage.setItem(WEBHOOK_EXPAND_KEY, el('#nw-expand').checked ? '1' : '0'); } catch { /* 忽略 */ } });
      el('#nw-sound').addEventListener('change', () => { try { localStorage.setItem(WEBHOOK_SOUND_KEY, el('#nw-sound').checked ? '1' : '0'); } catch { /* 忽略 */ } });
      el('#nw-auto').addEventListener('change', () => { try { localStorage.setItem(WEBHOOK_AUTO_KEY, el('#nw-auto').checked ? '1' : '0'); } catch { /* 忽略 */ } });
      el('#nw-info').addEventListener('click', (event) => {
        const button = event.target.closest('button[data-nw-copy-url]');
        if (!button) return;
        ctx.copyText(button.dataset.nwCopyUrl || '');
        ctx.notify('已复制监听地址');
      });
      el('#nw-requests').addEventListener('click', async (event) => {
        const toggle = event.target.closest('button[data-nw-toggle]');
        if (toggle) {
          const id = toggle.dataset.nwToggle;
          if (state.webhook.expanded.has(id)) state.webhook.expanded.delete(id); else state.webhook.expanded.add(id);
          renderWebhookRequests();
          return;
        }
        const curlButton = event.target.closest('button[data-nw-curl]');
        if (curlButton) {
          const entry = state.webhook.requests.find((item) => item.id === curlButton.dataset.nwCurl);
          if (!entry) return;
          ctx.copyText(buildWebhookCurl(entry));
          ctx.notify('已复制 cURL 重放命令');
          return;
        }
        const removeButton = event.target.closest('button[data-nw-remove]');
        if (removeButton) {
          const id = removeButton.dataset.nwRemove;
          try { await ctx.call('net.webhook.remove', { id }); } catch (error) { ToolUI.showError(ctx, el('#nw-error'), error); return; }
          state.webhook.requests = state.webhook.requests.filter((item) => item.id !== id);
          state.webhook.expanded.delete(id);
          renderWebhookRequests();
          ctx.notify('已删除这条请求记录');
        }
      });

      // 顶部 Tab
      function setNetTab(value, persist = true) {
        state.activeTab = value;
        for (const panel of root.querySelectorAll('[data-net-panel]')) {
          panel.classList.toggle('tb-hidden', panel.dataset.netPanel !== value);
        }
        for (const button of root.querySelectorAll('#net-tabs button')) button.classList.toggle('active', button.dataset.value === value);
        if (persist) prefSet('field.net-tabs', value);
        if (value === 'telnet') ctx.timeout(() => { ensureTelnetTerminal(); fitTelnetTerminal(); }, 40);
        runAutoForTab(value);
      }
      function runAutoForTab(tab) {
        if (!['dns', 'ip', 'ping'].includes(tab) || state.autoRun[tab]) return;
        if (tab === 'ip' && !state.ip.providers.length) return;
        state.autoRun[tab] = true;
        if (tab === 'dns') {
          if (trimmed('#nd-domain')) runDns();
        } else if (tab === 'ip') {
          if (state.ip.scope === 'own') queryIpAll();
        } else if (tab === 'ping') {
          if (trimmed('#np-host')) pingStart();
        }
      }
      ToolUI.bindSeg(root, 'net-tabs', (value) => setNetTab(value));

      // 主进程事件（Ping / Telnet / Webhook）
      if (typeof ctx.onEvent === 'function') {
        ctx.onEvent((name, data) => {
          if (name === 'net.ping.event') handlePingEvent(data);
          else if (name === 'telnet.event') handleTelnetEvent(data);
          else if (name === 'webhook.request') handleWebhookRequest(data);
        });
      }
      if (typeof ctx.listen === 'function') {
        ctx.listen(window, 'resize', () => { if (state.activeTab === 'telnet') fitTelnetTerminal(); });
      }

      // 启动
      async function boot() {
        // 历史与显示偏好
        loadHttpHistory();
        renderHttpHistory();
        // 初始行
        setHtml('#nh-headers', headerRowHtml({ name: '', value: '' }));
        setHtml('#nc-headers', headerRowHtml({ name: '', value: '' }));
        setHtml('#nc-data', fieldRowHtml({ name: '', value: '' }));
        setHtml('#nh-form-fields', fieldRowHtml({ name: '', value: '' }));
        setHtml('#nh-mp-text', fieldRowHtml({ name: '', value: '' }));
        loadSavedInputs();
        toggleHttpBody();
        toggleCurlBody();
        toggleCurlAuth();
        setCurlMode(prefGet('field.curl-mode', 'build'), false);
        updateIpScopeUi();
        setNetTab(prefGet('field.net-tabs', 'http'), false);
        state.webhook.keyword = '';
        try {
          const expandSaved = localStorage.getItem(WEBHOOK_EXPAND_KEY);
          const soundSaved = localStorage.getItem(WEBHOOK_SOUND_KEY);
          const autoSaved = localStorage.getItem(WEBHOOK_AUTO_KEY);
          el('#nw-expand').checked = expandSaved !== '0';
          el('#nw-sound').checked = soundSaved === '1';
          el('#nw-auto').checked = autoSaved === '1';
        } catch { /* 忽略 */ }
        loadWebhookConfig();
        drawPingChart([]);
        renderPingStats(null);
        renderPingPackets([]);

        // IP 服务列表
        try {
          const providers = await ctx.call('net.providers');
          state.ip.providers = providers?.providers || [];
          renderIpProviders();
          renderIpResults();
          runAutoForTab(state.activeTab);
        } catch (error) { ToolUI.showError(ctx, el('#nd-error-ip'), error); }

        // Webhook 现状
        try {
          const status = await ctx.call('net.webhook.status');
          if (status?.config) applyWebhookConfig(status.config);
          state.webhook.info = status?.info || null;
          state.webhook.requests = Array.isArray(status?.requests) ? status.requests : [];
          renderWebhookInfo();
          renderWebhookRequests();
        } catch { renderWebhookInfo(); renderWebhookRequests(); }

        // 打开面板时自动恢复监听
        try {
          const autoRestore = el('#nw-auto').checked;
          const wasRunning = localStorage.getItem(WEBHOOK_RUNNING_KEY) === '1';
          if (autoRestore && wasRunning && !state.webhook.info) {
            await startWebhook();
          }
        } catch { /* 忽略 */ }
      }
      boot();

      ctx.onCleanup(() => {
        const sessionId = state.ping.sessionId;
        if (sessionId) { ctx.call('net.ping.stop', { sessionId }).catch(() => {}); }
        if (state.telnet.sessionId) { ctx.call('net.telnet.close', { sessionId: state.telnet.sessionId }).catch(() => {}); }
        try { if (state.telnet.term) state.telnet.term.dispose(); } catch { /* 忽略 */ }
        if (state.webhook.info) {
          try { localStorage.setItem(WEBHOOK_RUNNING_KEY, '1'); } catch { /* 忽略 */ }
        }
      });
    }
  });
})();
