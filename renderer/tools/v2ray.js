/* V2Ray / Xray 代理节点页面（渲染层，只通过 ctx.call 找主进程做事） */
(function () {
  if (typeof window === 'undefined' || !window.Toolbox) return;

  const STYLE_ID = 'v2ray-tool-style';
  const STYLE_HREF = 'tools/tool-v2ray.css';
  const CLOUD_MODE_INFO = {
    vlessReality: {
      name: 'VLESS + REALITY',
      detail: '用 TLS 伪装成一个正常 HTTPS 网站，不需要自己的域名和证书，也不容易被识别。默认端口 443。',
      port: 443, sni: true, path: false
    },
    vlessWebSocket: {
      name: 'VLESS + WebSocket',
      detail: 'VLESS 走 WebSocket，适合要套 CDN 或已有反向代理的场景。默认端口 8080。',
      port: 8080, sni: false, path: true
    },
    vmessWebSocket: {
      name: 'VMess + WebSocket',
      detail: '经典 VMess 协议走 WebSocket，兼容老一点的客户端。默认端口 8080。',
      port: 8080, sni: false, path: true
    }
  };
  const PROTOCOL_LABEL = {
    vless: 'VLESS', vmess: 'VMess', trojan: 'Trojan', shadowsocks: 'SS',
    socks: 'SOCKS', http: 'HTTP'
  };

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const link = document.createElement('link');
    link.id = STYLE_ID;
    link.rel = 'stylesheet';
    link.href = STYLE_HREF;
    document.head.appendChild(link);
  }

  function buildMarkup() {
    return `
<div class="tb-page v2-page">
  <div id="v2-prev" class="v2-banner hidden">
    <div class="v2-banner-head">
      <span>上次会话有错误记录</span>
      <div class="tb-inline">
        <button id="v2-prev-copy-log" class="secondary">复制日志路径</button>
        <button id="v2-prev-close" class="secondary">知道了</button>
      </div>
    </div>
    <div id="v2-prev-lines" class="v2-banner-lines"></div>
  </div>

  <div class="tb-card">
    <div class="tb-card-head">
      <h2>运行状态 <span id="v2-state-pill" class="tb-pill">未运行</span></h2>
      <div class="tb-inline">
        <button id="v2-toggle" title="启动 (⌘↩)">启动</button>
        <button id="v2-restart" class="secondary">重启</button>
        <button id="v2-status-toggle" class="secondary" aria-expanded="false">展开</button>
      </div>
    </div>
    <div id="v2-status-body" class="hidden">
      <dl class="tb-kv">
        <dt>当前节点</dt><dd id="v2-cur-node">—</dd>
        <dt>已运行</dt><dd id="v2-uptime">—</dd>
        <dt>本地代理</dt><dd id="v2-cur-ports">—</dd>
        <dt>内核</dt><dd id="v2-cur-core" class="tb-break">—</dd>
        <dt>配置路径</dt><dd id="v2-config-path" class="tb-break tb-mono">—</dd>
        <dt>会话日志</dt><dd id="v2-log-path" class="tb-break tb-mono">—</dd>
      </dl>
      <div class="tb-inline">
        <button id="v2-copy-config" class="secondary">复制配置路径</button>
        <button id="v2-copy-log" class="secondary">复制日志路径</button>
      </div>
      <div class="tb-inline">
        <button id="v2-verify" class="secondary">连通性自检</button>
        <span id="v2-health" class="tb-muted tb-small">还没测过</span>
      </div>
    </div>
  </div>

  <div class="tb-split wide-left">
    <div class="tb-card">
      <div class="tb-card-head">
        <h2>节点</h2>
        <div class="tb-inline">
          <button id="v2-test-all" class="secondary">全部测速</button>
          <button id="v2-clip-import" class="secondary">从剪贴板导入</button>
        </div>
      </div>
      <div id="v2-nodes" class="tb-list"></div>
      <div class="tb-section-title">导入节点链接（每行一个）</div>
      <div class="tb-field">
        <textarea id="v2-import-text" class="tb-textarea short" placeholder="vmess://...  vless://...  trojan://...  ss://...  socks5://user:pass@host:port  https://user:pass@host:port"></textarea>
      </div>
      <div class="tb-actions"><button id="v2-import">导入节点</button></div>
      <div id="v2-import-note" class="tb-note"></div>
    </div>

    <div class="tb-stack">
      <div class="tb-card">
        <h2>启动选项</h2>
        <div class="tb-field-row">
          <div class="tb-field"><label>SOCKS 端口</label><input id="v2-socks" type="number" min="1" max="65535" value="10808"></div>
          <div class="tb-field"><label>HTTP 端口</label><input id="v2-http" type="number" min="1" max="65535" value="10809"></div>
        </div>
        <div class="tb-check-row">
          <label class="tb-check"><input type="checkbox" id="v2-lan" checked>绕过局域网与私有地址</label>
          <label class="tb-check"><input type="checkbox" id="v2-cn" checked>绕过中国大陆（需 geosite.dat）</label>
          <label class="tb-check"><input type="checkbox" id="v2-sniff" checked>HTTP 入站 sniffing</label>
          <label class="tb-check"><input type="checkbox" id="v2-sys">同时设置系统代理</label>
          <label class="tb-check"><input type="checkbox" id="v2-auto">启动应用时自动连接</label>
        </div>
        <div id="v2-opt-note" class="tb-note"></div>
        <div class="tb-actions"><button id="v2-port-check" class="secondary">检查端口占用</button></div>
      </div>

      <div class="tb-card">
        <div class="tb-card-head">
          <h2>系统代理</h2>
          <span id="v2-sys-pill" class="tb-pill">未开启</span>
        </div>
        <div class="tb-actions">
          <button id="v2-sys-on" class="secondary">开启系统代理</button>
          <button id="v2-sys-off" class="secondary">关闭并还原</button>
          <button id="v2-sys-check" class="secondary">核对系统当前状态</button>
        </div>
        <div id="v2-sys-status" class="tb-note tb-break"></div>
      </div>

      <div class="tb-card">
        <div class="tb-card-head">
          <h2>内核</h2>
          <div class="tb-inline">
            <button id="v2-core-scan" class="secondary">扫描</button>
            <button id="v2-core-pick" class="secondary">选择文件…</button>
          </div>
        </div>
        <div class="tb-field">
          <label>可用内核</label>
          <select id="v2-core-select"></select>
        </div>
        <div id="v2-core-info" class="tb-note tb-break"></div>
        <div class="tb-actions">
          <button id="v2-core-dl-xray" class="secondary">下载 Xray</button>
          <button id="v2-core-dl-v2ray" class="secondary">下载 V2Ray</button>
        </div>
        <div id="v2-core-progress" class="tb-small tb-muted"></div>
      </div>
    </div>
  </div>

  <div class="tb-card">
    <div class="tb-card-head">
      <h2>云端一键安装</h2>
      <div class="tb-inline">
        <span class="tb-muted tb-small">在服务器上装好 Xray 服务端，装完把节点链接直接塞回上面的列表</span>
        <span id="v2-cloud-badge" class="tb-pill warn hidden">安装中</span>
        <button id="v2-cloud-toggle" class="secondary">展开</button>
        <button id="v2-cloud-cancel" class="secondary danger hidden">取消</button>
      </div>
    </div>
    <div id="v2-cloud-body" class="hidden">
      <div class="v2-cloud-grid">
        <div class="tb-field"><label>服务器</label><input id="v2-cloud-host" placeholder="IP 或域名"></div>
        <div class="tb-field"><label>SSH 端口</label><input id="v2-cloud-sshport" type="number" min="1" max="65535" value="22"></div>
        <div class="tb-field"><label>用户</label><input id="v2-cloud-user" value="root"></div>
        <div class="tb-field"><label>登录方式</label><select id="v2-cloud-auth"><option value="key">私钥</option><option value="password">密码</option></select></div>
        <div class="tb-field" id="v2-cloud-keywrap"><label>私钥路径</label><input id="v2-cloud-key" value="~/.ssh/id_rsa"></div>
        <div class="tb-field" id="v2-cloud-passwrap"><label>登录密码（不保存）</label><input id="v2-cloud-pass" type="password" autocomplete="off"></div>
        <div class="tb-field" id="v2-cloud-phrasewrap"><label>私钥口令（可选，不保存）</label><input id="v2-cloud-phrase" type="password" autocomplete="off"></div>
      </div>
      <div class="tb-section-title">装什么</div>
      <div class="tb-seg" id="v2-cloud-mode">
        <button type="button" data-value="vlessReality" class="active">VLESS + REALITY</button>
        <button type="button" data-value="vlessWebSocket">VLESS + WebSocket</button>
        <button type="button" data-value="vmessWebSocket">VMess + WebSocket</button>
      </div>
      <div id="v2-cloud-mode-detail" class="tb-note"></div>
      <div class="v2-cloud-grid">
        <div class="tb-field"><label>服务端口</label><input id="v2-cloud-port" type="number" min="1" max="65535" value="443"></div>
        <div class="tb-field" id="v2-cloud-sniwrap"><label>伪装域名</label><input id="v2-cloud-sni" value="www.microsoft.com"></div>
        <div class="tb-field" id="v2-cloud-pathwrap"><label>WS 路径</label><input id="v2-cloud-path" value="/seraphim"></div>
        <div class="tb-field"><label>节点备注</label><input id="v2-cloud-remark" value="云端节点"></div>
      </div>
      <div class="tb-actions">
        <button id="v2-cloud-check" class="secondary">测试连接</button>
        <button id="v2-cloud-install">一键安装</button>
      </div>
      <div id="v2-cloud-note" class="tb-note tb-break"></div>
      <div id="v2-cloud-steps" class="v2-steps"></div>
      <div class="tb-inline">
        <button id="v2-cloud-log-toggle" class="secondary hidden">看原始输出</button>
      </div>
      <div id="v2-cloud-log" class="tb-output tb-mono v2-cloud-log hidden"></div>
    </div>
  </div>

  <div class="tb-card">
    <div class="tb-card-head">
      <h2>运行日志</h2>
      <div class="tb-inline">
        <span id="v2-log-hint" class="tb-muted tb-small">只显示本次启动之后的输出，历史在“会话日志”文件里</span>
        <button id="v2-log-toggle" class="secondary">收起日志</button>
        <button id="v2-log-clear" class="secondary">清空</button>
      </div>
    </div>
    <div id="v2-log" class="tb-output tb-mono v2-log"></div>
  </div>
</div>`;
  }

  function mount(root, ctx) {
    injectStyle();
    root.innerHTML = buildMarkup();
    const esc = ctx.esc;
    const q = (selector) => root.querySelector(selector);
    const call = (action, payload) => ctx.call(action, payload);
    const notify = (text) => { try { ctx.notify(text); } catch { /* ignore */ } };

    const state = {
      running: false, status: null, nodes: [], selectedId: '',
      latency: {}, options: {}, platform: '',
      cores: [], corePaths: [], selectedCorePath: '', coreInfo: null,
      cloud: { running: false, checking: false, steps: [], log: [], node: null, failure: '', checkNote: '' },
      cloudSettings: {}, cloudExpanded: false, cloudLogVisible: false,
      health: null, sys: null, previousErrors: [], prevDismissed: false,
      loadingOptions: false, coreBusy: false, cloudBusy: false,
      logExpanded: true, statusExpanded: false, coreBundledError: ''
    };

    // ---------- 小工具 ----------
    const chip = (element, text, kind) => {
      if (!element) return;
      element.textContent = text;
      element.className = `tb-pill${kind ? ` ${kind}` : ''}`;
    };
    const setNote = (selector, text, isError) => {
      const element = q(selector);
      if (!element) return;
      element.textContent = text || '';
      element.className = `tb-note${isError ? ' tb-error' : text ? ' tb-success' : ''}`;
    };
    const formatUptime = (ms) => {
      const total = Math.max(0, Math.floor(Number(ms || 0) / 1000));
      const hours = Math.floor(total / 3600);
      const minutes = Math.floor((total % 3600) / 60);
      const seconds = total % 60;
      if (hours > 0) return `${hours} 小时 ${minutes} 分 ${seconds} 秒`;
      if (minutes > 0) return `${minutes} 分 ${seconds} 秒`;
      return `${seconds} 秒`;
    };
    const healthText = (health) => {
      if (!health) return '还没测过';
      if (health.testing) return '正在检测…';
      if (health.ok) return `已连通 · SOCKS ${health.socksMs} ms · HTTP ${health.httpMs} ms`;
      if (health.detail && String(health.detail).startsWith('部分不通')) return health.detail;
      if (health.detail) return `没连出去：${health.detail}`;
      return '还没测过';
    };
    const latencyText = (id) => {
      const value = state.latency ? state.latency[id] : undefined;
      if (value === undefined || value === null) return '—';
      if (value < 0) return '超时';
      return `${value} ms`;
    };
    const appendLog = (text, isError) => {
      const box = q('#v2-log');
      if (!box) return;
      const lines = String(text === undefined || text === null ? '' : text).split(/\r?\n/);
      for (const line of lines) {
        const content = line.trimEnd();
        if (!content) continue;
        const row = document.createElement('div');
        row.className = `v2-log-line${isError ? ' error' : ''}`;
        row.textContent = content;
        box.appendChild(row);
      }
      while (box.childElementCount > 600) box.removeChild(box.firstElementChild);
      box.scrollTop = box.scrollHeight;
    };
    const clearLog = () => {
      const box = q('#v2-log');
      if (box) box.textContent = '';
    };
    const copyValue = async (text) => {
      const value = String(text === undefined || text === null ? '' : text);
      if (!value.trim()) return false;
      if (ctx.copyText) await ctx.copyText(value);
      else if (typeof window !== 'undefined' && window.sera && window.sera.clipboardWrite) await window.sera.clipboardWrite(value);
      else if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(value);
      else return false;
      return true;
    };
    const copyLabeledPath = async (value, label, emptyText) => {
      const text = String(value || '').trim();
      if (!text || text === '—') { notify(`${label}${emptyText || '还没有生成'}`); return; }
      try {
        const ok = await copyValue(text);
        notify(ok ? `${label}已复制` : `复制${label}失败`);
      } catch (error) { notify(`复制${label}失败：${error.message}`); }
    };
    const importSummary = (result, prefix) => {
      const added = Number(result && result.imported) || 0;
      const updated = Number(result && result.updated) || 0;
      const duplicates = Number(result && result.duplicates) || 0;
      const parts = [];
      if (added) parts.push(`新增 ${added} 个`);
      if (updated) parts.push(`更新 ${updated} 个备注`);
      if (duplicates) parts.push(`跳过 ${duplicates} 个重复节点`);
      if (!parts.length) parts.push('没有新增节点');
      return `${prefix}${parts.join('，')}`;
    };

    // ---------- 节点 ----------
    const renderNodes = () => {
      const box = q('#v2-nodes');
      if (!box) return;
      if (!state.nodes.length) {
        box.innerHTML = '<div class="tb-empty">还没有节点。粘贴链接导入，或者用下面的“云端一键安装”装一个。</div>';
        return;
      }
      box.innerHTML = state.nodes.map((node) => {
        const active = node.id === state.selectedId;
        const proto = PROTOCOL_LABEL[node.protocol] || node.protocol || '';
        const extra = [node.network || 'tcp', node.security && node.security !== 'none' ? node.security : ''].filter(Boolean).join(' · ');
        const latency = latencyText(node.id);
        const latencyClass = latency === '超时' ? ' v2-bad' : (latency !== '—' ? ' v2-good' : '');
        return `
<div class="tb-item${active ? ' active' : ''}" data-id="${esc(node.id)}">
  <div class="grow">
    <div class="tb-item-title">${esc(node.name || '未命名')} <span class="tb-tag">${esc(proto)}</span></div>
    <div class="tb-muted tb-small tb-break">${esc(node.address)}:${esc(String(node.port))} · ${esc(extra)}</div>
  </div>
  <span class="v2-latency${latencyClass}">${esc(latency)}</span>
  <div class="tb-inline">
    <button type="button" class="secondary" data-act="select">${active ? '已选' : '选它'}</button>
    <button type="button" class="secondary" data-act="latency">测速</button>
    <button type="button" class="secondary" data-act="start">${state.running && active ? '运行中' : '启动'}</button>
    <button type="button" class="secondary" data-act="link">复制链接</button>
    <button type="button" class="secondary danger" data-act="remove">删除</button>
  </div>
</div>`;
      }).join('');
    };

    const refreshNodes = async () => {
      const result = await call('v2ray.nodes');
      state.nodes = Array.isArray(result.nodes) ? result.nodes : [];
      state.latency = result.latency || {};
      state.selectedId = result.selectedId || '';
      state.options = result.options || state.options;
      state.platform = result.platform || state.platform;
      state.cloudSettings = result.cloud || state.cloudSettings;
      renderNodes();
      applyOptionsToForm();
    };

    const selectNode = async (id) => {
      state.selectedId = id;
      renderNodes();
      try { await call('v2ray.options', { selectedId: id }); } catch (error) { notify(error.message); }
    };

    const importUris = async (uris) => {
      if (!uris.length) { setNote('#v2-import-note', '先粘贴节点链接', true); return; }
      try {
        const result = await call('v2ray.import', { uris });
        await refreshNodes();
        const errors = result.errors || [];
        const summary = importSummary(result, '');
        if (errors.length) {
          setNote('#v2-import-note', `${summary}，${errors.length} 行没认出来：${errors[0].error}`, true);
        } else {
          setNote('#v2-import-note', summary, false);
          q('#v2-import-text').value = '';
        }
      } catch (error) { setNote('#v2-import-note', error.message, true); }
    };

    const readOptionsFromForm = () => ({
      socksPort: Number(q('#v2-socks').value),
      httpPort: Number(q('#v2-http').value),
      bypassLAN: q('#v2-lan').checked,
      bypassChina: q('#v2-cn').checked,
      sniffing: q('#v2-sniff').checked,
      systemProxy: q('#v2-sys').checked,
      autoConnect: q('#v2-auto').checked
    });

    const applyOptionsToForm = () => {
      const options = state.options || {};
      state.loadingOptions = true;
      try {
        if (options.socksPort) q('#v2-socks').value = String(options.socksPort);
        if (options.httpPort) q('#v2-http').value = String(options.httpPort);
        q('#v2-lan').checked = options.bypassLAN !== false;
        q('#v2-cn').checked = !!options.bypassChina;
        q('#v2-sniff').checked = options.sniffing !== false;
        q('#v2-sys').checked = !!options.systemProxy;
        q('#v2-auto').checked = !!options.autoConnect;
      } finally { state.loadingOptions = false; }
    };

    const saveOptions = async () => {
      if (state.loadingOptions) return;
      const payload = readOptionsFromForm();
      if (!(payload.socksPort >= 1 && payload.socksPort <= 65535) || !(payload.httpPort >= 1 && payload.httpPort <= 65535)) {
        setNote('#v2-opt-note', '端口要在 1 到 65535 之间', true);
        return;
      }
      if (payload.socksPort === payload.httpPort) {
        setNote('#v2-opt-note', 'SOCKS 端口和 HTTP 端口不能相同', true);
        return;
      }
      setNote('#v2-opt-note', '');
      try {
        const result = await call('v2ray.options', payload);
        state.options = result.options || state.options;
        if (state.running) setNote('#v2-opt-note', '端口改动要重启代理后才生效', false);
      } catch (error) { setNote('#v2-opt-note', error.message, true); }
    };

    const startSelected = async (id) => {
      const target = id || state.selectedId || (state.nodes[0] && state.nodes[0].id);
      if (!target) { notify('还没有节点，先导入或安装一个'); return; }
      const options = readOptionsFromForm();
      const busy = q('#v2-toggle');
      if (busy) busy.disabled = true;
      try {
        const result = await call('v2ray.start', { id: target, ...options });
        if (result && result.systemProxyError) {
          appendLog(`系统代理设置失败：${result.systemProxyError}`, true);
          notify(`代理已启动，但系统代理没设上：${result.systemProxyError}`);
        } else {
          notify('代理已启动');
        }
      } catch (error) {
        appendLog(`启动失败：${error.message}`, true);
        notify(`启动失败：${error.message}`);
      } finally {
        if (busy) busy.disabled = false;
        await refreshAllLight();
      }
    };

    const stopProxy = async () => {
      try { await call('v2ray.stop'); notify('代理已停止'); }
      catch (error) { notify(`停止失败：${error.message}`); }
      finally { await refreshAllLight(); }
    };

    const restartProxy = async () => {
      const options = readOptionsFromForm();
      try {
        const result = await call('v2ray.restart', { ...options });
        if (result && result.systemProxyError) notify(`重启了，但系统代理没设上：${result.systemProxyError}`);
        else notify('代理已重启');
      } catch (error) { appendLog(`重启失败：${error.message}`, true); notify(`重启失败：${error.message}`); }
      finally { await refreshAllLight(); }
    };

    // ---------- 内核 ----------
    const coreLabel = (core) => {
      if (!core) return '';
      const source = core.source || '';
      const kind = core.kind || 'xray';
      const version = core.version || '版本未知';
      return `${source} · ${kind} · ${version}`;
    };

    const renderCore = () => {
      const select = q('#v2-core-select');
      if (!select) return;
      const current = state.selectedCorePath || '';
      const items = state.cores.slice();
      if (current && !items.some((item) => item.path === current)) {
        items.push({ path: current, kind: 'xray', source: '当前选择', version: '', exists: true });
      }
      select.innerHTML = '<option value="">（不选，启动时自动找）</option>' + items.map((item) => {
        const label = `${coreLabel(item)}${item.exists === false ? '（不存在）' : ''} · ${item.path}`;
        return `<option value="${esc(item.path)}">${esc(label)}</option>`;
      }).join('');
      select.value = items.some((item) => item.path === current) ? current : '';
      const selected = items.find((item) => item.path === current) || state.coreInfo;
      const infoLines = [];
      if (state.coreBundledError) infoLines.push(`内置内核释放失败：${state.coreBundledError}`);
      if (selected && selected.path) {
        infoLines.push(`当前：${selected.kind || 'xray'} · ${selected.version || '版本没读到'} · ${selected.path}`);
        infoLines.push(selected.geo === false ? '没找到 geosite.dat：绕过中国大陆会被自动跳过' : '已找到 geosite.dat');
      } else {
        infoLines.push('还没选内核。点“扫描”看看机器上有没有，或者直接“下载 Xray / V2Ray”。');
      }
      if (state.platform === 'darwin' && state.bundled !== false) infoLines.push('macOS arm64 可以解压内置 Xray（首次启动时自动）');
      q('#v2-core-info').textContent = infoLines.join('\n');
      q('#v2-core-info').style.whiteSpace = 'pre-wrap';
    };

    const refreshCores = async (quiet) => {
      try {
        const result = await call('v2ray.cores');
        state.cores = result.cores || [];
        state.selectedCorePath = result.selected || '';
        state.selectedCore = result.selectedCore || null;
        state.coreInfo = result.selectedCore || null;
        state.bundled = result.bundled;
        state.managedDir = result.managedDir;
        state.coreBundledError = result.bundledError || '';
        renderCore();
      } catch (error) {
        if (!quiet) setNote('#v2-core-info', `读取内核列表失败：${error.message}`, true);
      }
    };

    const coreDownload = async (kind) => {
      if (state.coreBusy) return;
      state.coreBusy = true;
      const buttons = [q('#v2-core-dl-xray'), q('#v2-core-dl-v2ray')];
      buttons.forEach((button) => { if (button) button.disabled = true; });
      q('#v2-core-progress').textContent = `准备下载 ${kind === 'v2ray' ? 'V2Ray' : 'Xray'}…`;
      try {
        const result = await call('v2ray.core.download', { kind });
        q('#v2-core-progress').textContent = `下载完成：${result.kind} · ${result.version || '版本没读到'} · ${result.path}`;
        notify(`内核下载完成：${result.kind}`);
      } catch (error) {
        q('#v2-core-progress').textContent = `下载失败：${error.message}`;
        notify(error.message);
      } finally {
        state.coreBusy = false;
        buttons.forEach((button) => { if (button) button.disabled = false; });
        await refreshCores(true);
        await refreshStatus();
      }
    };

    // ---------- 系统代理 ----------
    const applySysProxy = (result) => {
      state.sys = result;
      if (!result) return;
      const enabled = !!result.enabled || (Array.isArray(result.pointingAtUs) && result.pointingAtUs.length > 0);
      chip(q('#v2-sys-pill'), enabled ? '已开启' : '未开启', enabled ? 'good' : '');
      const lines = [];
      if (result.message && result.message !== result.text) lines.push(result.message);
      if (result.text) lines.push(result.text);
      if (Array.isArray(result.pointingAtUs) && result.pointingAtUs.length) {
        lines.push(`当前指向本机端口的服务：${result.pointingAtUs.join('、')}`);
      }
      const note = q('#v2-sys-status');
      note.textContent = lines.join('\n') || '还没有读到系统代理状态';
      note.className = `tb-note tb-break${result.supported === false ? ' tb-error' : ''}`;
      note.style.whiteSpace = 'pre-wrap';
      const on = q('#v2-sys-on');
      if (on) on.disabled = result.supported === false;
    };

    const sysProxyAction = async (action) => {
      try {
        const result = await call('v2ray.systemProxy', { action });
        applySysProxy(result);
        if (action === 'enable' || action === 'disable') {
          applySysProxy(result);
          const checkbox = q('#v2-sys');
          if (checkbox) checkbox.checked = action === 'enable';
          state.options.systemProxy = action === 'enable';
          await call('v2ray.options', { systemProxy: action === 'enable' }).catch(() => {});
        }
        if (result.message) notify(result.message);
      } catch (error) {
        notify(error.message);
        setNote('#v2-sys-status', error.message, true);
      }
    };

    // ---------- 状态 ----------
    const updateHealth = () => {
      const label = q('#v2-health');
      if (!label) return;
      label.textContent = healthText(state.health);
      label.className = `tb-small ${state.health && state.health.ok ? 'tb-success' : state.health && (state.health.detail || state.health.socksMs != null) ? 'tb-muted' : 'tb-muted'}`;
    };

    const updateStatus = () => {
      const status = state.status || {};
      const config = status.config || null;
      state.running = !!status.running;
      chip(q('#v2-state-pill'), state.running ? '运行中' : '未运行', state.running ? 'good' : '');
      const toggle = q('#v2-toggle');
      if (toggle) {
        toggle.textContent = state.running ? '停止' : '启动';
        toggle.className = state.running ? 'danger' : '';
      }
      const node = config ? state.nodes.find((item) => item.id === config.nodeId) : null;
      q('#v2-cur-node').textContent = config ? (config.nodeName || (node && node.name) || '—') : '—';
      const uptimeEl = q('#v2-uptime');
      if (uptimeEl) uptimeEl.textContent = state.running && config && config.startedAt ? formatUptime(Date.now() - config.startedAt) : '—';
      q('#v2-cur-ports').textContent = config ? `SOCKS 127.0.0.1:${config.socksPort} · HTTP 127.0.0.1:${config.httpPort}` : '—';
      const coreInfo = status.coreInfo || {};
      if (status.core) {
        q('#v2-cur-core').textContent = `${status.coreKind || coreInfo.kind || 'xray'}${status.coreVersion ? ` · ${status.coreVersion}` : ''} · ${status.core}`;
      } else {
        q('#v2-cur-core').textContent = status.coreExists === false ? '还没准备好内核' : '—';
      }
      q('#v2-config-path').textContent = status.configPath || '—';
      q('#v2-log-path').textContent = status.logPath || '—';
      if (status.health !== undefined) state.health = status.health;
      updateHealth();
      if (status.systemProxy) {
        applySysProxy({
          enabled: status.systemProxy.enabled,
          supported: status.systemProxy.supported,
          pointingAtUs: status.systemProxy.pointingAtUs || [],
          text: status.systemProxy.text || '',
          message: ''
        });
      }
      if (status.options) state.options = status.options;
      if (status.selectedId !== undefined) state.selectedId = status.selectedId;
      if (status.latency) state.latency = status.latency;
      if (status.cloud) applyCloudSnapshot(status.cloud);
      if (status.cloudSettings) {
        const before = JSON.stringify(state.cloudSettings);
        state.cloudSettings = status.cloudSettings;
        const after = JSON.stringify(state.cloudSettings);
        if (after !== before || !state.cloudPopulated) { populateCloudSettings(state.cloudSettings); state.cloudPopulated = true; }
      }
      if (status.previousErrors && status.previousErrors.length) {
        state.previousErrors = status.previousErrors;
        if (!state.prevDismissed) renderPreviousErrors();
      }
      renderNodes();
    };

    const renderPreviousErrors = () => {
      const banner = q('#v2-prev');
      if (!banner) return;
      if (!state.previousErrors.length || state.prevDismissed) { banner.classList.add('hidden'); return; }
      banner.classList.remove('hidden');
      const lines = state.previousErrors;
      q('#v2-prev-lines').innerHTML = lines.map((line) => `<div class="v2-log-line error">${esc(line)}</div>`).join('');
    };

    ctx.interval(() => {
      if (!state.running || !state.status || !state.status.config || !state.status.config.startedAt) return;
      const uptimeEl = q('#v2-uptime');
      if (uptimeEl) uptimeEl.textContent = formatUptime(Date.now() - state.status.config.startedAt);
    }, 1000);

    const refreshStatus = async () => {
      const status = await call('v2ray.status');
      state.status = status;
      updateStatus();
    };

    const refreshAllLight = async () => {
      try { await refreshStatus(); } catch { /* ignore */ }
      try { await refreshNodes(); } catch { /* ignore */ }
      applyOptionsToForm();
    };

    // ---------- 日志动作 ----------
    const verify = async () => {
      const button = q('#v2-verify');
      if (button) button.disabled = true;
      try {
        state.health = { testing: true };
        updateHealth();
        const result = await call('v2ray.verify', {});
        state.health = result;
        updateHealth();
      } catch (error) {
        notify(error.message);
        updateHealth();
      } finally { if (button) button.disabled = false; }
    };

    // ---------- 云端安装 ----------
    function readCloudPayload() {
      return {
        host: q('#v2-cloud-host').value.trim(),
        sshPort: Number(q('#v2-cloud-sshport').value) || 22,
        user: q('#v2-cloud-user').value.trim() || 'root',
        authMode: q('#v2-cloud-auth').value,
        password: q('#v2-cloud-pass').value,
        keyPath: q('#v2-cloud-key').value.trim(),
        passphrase: q('#v2-cloud-phrase').value,
        mode: currentCloudMode(),
        port: Number(q('#v2-cloud-port').value) || 443,
        serverName: q('#v2-cloud-sni').value.trim(),
        wsPath: q('#v2-cloud-path').value.trim(),
        remark: q('#v2-cloud-remark').value.trim(),
        corePath: state.selectedCorePath || ''
      };
    }

    const currentCloudMode = () => {
      const active = q('#v2-cloud-mode').querySelector('button.active');
      return active ? active.dataset.value : 'vlessReality';
    };

    const updateCloudModeUi = (applyDefaults) => {
      const mode = currentCloudMode();
      const info = CLOUD_MODE_INFO[mode] || CLOUD_MODE_INFO.vlessReality;
      q('#v2-cloud-mode-detail').textContent = info.detail;
      q('#v2-cloud-sniwrap').classList.toggle('hidden', !info.sni);
      q('#v2-cloud-pathwrap').classList.toggle('hidden', !info.path);
      if (applyDefaults) q('#v2-cloud-port').value = String(info.port);
    };

    const updateCloudAuthUi = () => {
      const mode = q('#v2-cloud-auth').value;
      q('#v2-cloud-keywrap').classList.toggle('hidden', mode !== 'key');
      q('#v2-cloud-phrasewrap').classList.toggle('hidden', mode !== 'key');
      q('#v2-cloud-passwrap').classList.toggle('hidden', mode !== 'password');
    };

    const populateCloudSettings = (settings) => {
      if (!settings) return;
      const value = (selector, text) => { const element = q(selector); if (element) element.value = text === undefined || text === null ? '' : String(text); };
      value('#v2-cloud-host', settings.host || '');
      value('#v2-cloud-sshport', settings.sshPort || 22);
      value('#v2-cloud-user', settings.user || 'root');
      value('#v2-cloud-auth', settings.authMode === 'password' ? 'password' : 'key');
      value('#v2-cloud-key', settings.keyPath || '~/.ssh/id_rsa');
      value('#v2-cloud-mode', '');
      const mode = CLOUD_MODE_INFO[settings.mode] ? settings.mode : 'vlessReality';
      for (const button of q('#v2-cloud-mode').querySelectorAll('button')) {
        button.classList.toggle('active', button.dataset.value === mode);
      }
      value('#v2-cloud-port', settings.port || 443);
      value('#v2-cloud-sni', settings.serverName || 'www.microsoft.com');
      value('#v2-cloud-path', settings.wsPath || '/seraphim');
      value('#v2-cloud-remark', settings.remark || '云端节点');
      updateCloudAuthUi();
      updateCloudModeUi(false);
    };

    const renderCloudSteps = () => {
      const box = q('#v2-cloud-steps');
      if (!box) return;
      if (!state.cloud.steps.length) { box.innerHTML = ''; return; }
      const icon = { pending: '○', running: '…', done: '✓', failed: '✗' };
      box.innerHTML = state.cloud.steps.map((step) => `
<div class="v2-step ${esc(step.state || 'pending')}">
  <span class="v2-step-icon">${icon[step.state] || '○'}</span>
  <div class="v2-step-text">
    <div class="v2-step-title">${esc(step.title)}</div>
    <div class="v2-step-detail">${esc(step.detail || '')}</div>
  </div>
</div>`).join('');
    };

    const renderCloudLog = () => {
      const box = q('#v2-cloud-log');
      if (!box) return;
      box.textContent = state.cloud.log.join('\n');
      box.scrollTop = box.scrollHeight;
      const toggle = q('#v2-cloud-log-toggle');
      if (toggle) toggle.classList.toggle('hidden', state.cloud.log.length === 0);
    };

    const updateCloudUi = () => {
      const cloud = state.cloud;
      const badge = q('#v2-cloud-badge');
      if (badge) {
        badge.classList.toggle('hidden', !cloud.running);
        badge.textContent = cloud.running ? '安装中' : '测试中';
      }
      const cancel = q('#v2-cloud-cancel');
      if (cancel) cancel.classList.toggle('hidden', !cloud.running && !cloud.checking);
      const install = q('#v2-cloud-install');
      const check = q('#v2-cloud-check');
      if (install) {
        install.disabled = cloud.running || cloud.checking;
        install.textContent = cloud.running ? '正在安装…' : '一键安装';
      }
      if (check) {
        check.disabled = cloud.running || cloud.checking;
        check.textContent = cloud.checking ? '测试中…' : '测试连接';
      }
      const note = q('#v2-cloud-note');
      if (note) {
        const text = cloud.checkNote || cloud.failure || '';
        note.textContent = text;
        note.className = `tb-note tb-break${cloud.failure ? ' tb-error' : text ? ' tb-success' : ''}`;
      }
      renderCloudSteps();
      renderCloudLog();
    };

    const applyCloudSnapshot = (snapshot) => {
      if (!snapshot) return;
      state.cloud = {
        running: !!snapshot.running,
        checking: !!snapshot.checking,
        steps: Array.isArray(snapshot.steps) ? snapshot.steps : [],
        log: Array.isArray(snapshot.log) ? snapshot.log.slice() : [],
        node: snapshot.node || null,
        failure: snapshot.failure || '',
        checkNote: snapshot.checkNote || ''
      };
      updateCloudUi();
    };

    const handleCloudEvent = (data) => {
      if (!data) return;
      if (data.type === 'state') {
        state.cloud.running = !!data.running;
        state.cloud.checking = !!data.checking;
        if (data.failure !== undefined) state.cloud.failure = data.failure;
        if (data.checkNote !== undefined) state.cloud.checkNote = data.checkNote;
        updateCloudUi();
      } else if (data.type === 'steps') {
        state.cloud.steps = data.steps || [];
        renderCloudSteps();
      } else if (data.type === 'log') {
        state.cloud.log.push(data.line);
        if (state.cloud.log.length > 400) state.cloud.log.shift();
        renderCloudLog();
      } else if (data.type === 'logClear') {
        state.cloud.log = [];
        renderCloudLog();
      } else if (data.type === 'node') {
        state.cloud.node = data.node;
        state.cloud.checkNote = '装好了，节点已经放到上面的列表里';
        updateCloudUi();
        refreshNodes().catch(() => {});
      }
    };

    const cloudCheck = async () => {
      if (state.cloud.running || state.cloud.checking) return;
      setNote('#v2-cloud-note', '正在连接服务器…', false);
      try {
        const result = await call('v2ray.cloud.check', readCloudPayload());
        state.cloud.checkNote = result.ok ? `连上了：${result.detail}` : `连不上：${result.detail}`;
        if (!result.ok) state.cloud.failure = result.detail;
        else state.cloud.failure = '';
        updateCloudUi();
      } catch (error) {
        state.cloud.failure = error.message;
        updateCloudUi();
      }
    };

    const cloudInstall = async () => {
      if (state.cloud.running || state.cloud.checking) return;
      if (!state.selectedCorePath) {
        notify('先用“内核”里的扫描/下载/选择文件准备一个本地内核，REALITY 密钥要靠它生成');
        return;
      }
      state.cloudBusy = true;
      try {
        const result = await call('v2ray.cloud.install', readCloudPayload());
        if (result.ok && result.node) {
          state.cloud.failure = '';
          state.cloud.checkNote = `装好了：${result.node.name}，已经放到节点列表`;
          state.cloud.node = result.node;
          await refreshNodes();
        } else if (result.cancelled) {
          state.cloud.checkNote = '';
        } else {
          state.cloud.failure = result.failure || '安装失败';
        }
        updateCloudUi();
      } catch (error) {
        state.cloud.failure = error.message;
        updateCloudUi();
      } finally {
        state.cloudBusy = false;
        try { await refreshStatus(); } catch { /* ignore */ }
      }
    };

    const cloudCancel = async () => {
      try { await call('v2ray.cloud.cancel'); } catch (error) { notify(error.message); }
    };

    // ---------- 事件 ----------
    const offEvent = ctx.onEvent((name, payload) => {
      if (name !== 'v2ray.event' || !payload) return;
      const data = payload.data;
      switch (payload.name) {
        case 'logline':
          if (data) appendLog(data.text, !!data.isError);
          break;
        case 'exit':
          appendLog(`核心已退出（代码 ${data && data.code}${data && data.signal ? ` · 信号 ${data.signal}` : ''}）`, !(data && data.expected));
          refreshAllLight().catch(() => {});
          break;
        case 'error':
          appendLog(`内核错误：${data}`, true);
          break;
        case 'health':
          state.health = data;
          updateHealth();
          break;
        case 'cloud':
          handleCloudEvent(data);
          break;
        case 'core':
          if (data && data.type === 'progress') {
            q('#v2-core-progress').textContent = data.percent ? `${data.percent}% · ${data.message || ''}` : (data.message || '');
          }
          break;
        case 'notice':
          if (typeof data === 'string') notify(data);
          break;
        case 'log':
          // 兼容旧事件通道：新界面用 logline，这里不重复显示
          break;
        default:
          break;
      }
    });
    if (typeof offEvent === 'function' && typeof ctx.onCleanup === 'function') ctx.onCleanup(offEvent);

    // ---------- 绑定 ----------
    const bind = (selector, event, handler) => {
      const element = q(selector);
      if (element) element.addEventListener(event, handler);
    };

    // 运行控制
    bind('#v2-toggle', 'click', () => {
      if (state.running) stopProxy(); else startSelected();
    });
    bind('#v2-restart', 'click', () => restartProxy());
    bind('#v2-verify', 'click', () => verify());
    bind('#v2-port-check', 'click', async () => {
      const note = q('#v2-opt-note');
      const socksPort = Number(q('#v2-socks').value);
      const httpPort = Number(q('#v2-http').value);
      try {
        const result = await call('v2ray.portCheck', { socksPort, httpPort });
        const text = (result.busy || []).length
          ? `端口 ${result.busy.join('、')} 已被占用`
          : '两个本地端口都空闲';
        if (note) note.textContent = text;
        notify(text);
      } catch (error) { notify(error.message); }
    });

    // 节点列表
    bind('#v2-nodes', 'click', async (event) => {
      const button = event.target.closest('button[data-act]');
      const item = event.target.closest('.tb-item');
      if (!item) return;
      const id = item.dataset.id;
      if (!button) {
        if (id !== state.selectedId) await selectNode(id);
        return;
      }
      const act = button.dataset.act;
      if (act === 'select') await selectNode(id);
      else if (act === 'latency') {
        button.disabled = true;
        try {
          const result = await call('v2ray.latency', { id });
          state.latency = result.latency || state.latency;
          renderNodes();
        } catch (error) { notify(error.message); }
        finally { button.disabled = false; }
      } else if (act === 'start') {
        if (!state.running) await startSelected(id);
        else if (id !== state.selectedId) {
          const options = readOptionsFromForm();
          try { await call('v2ray.restart', { id, ...options }); notify('已切换节点并重启'); }
          catch (error) { notify(error.message); }
          finally { await refreshAllLight(); }
        }
      } else if (act === 'link') {
        try {
          const result = await call('v2ray.link', { id });
          if (ctx.copyText) ctx.copyText(result.link);
          else if (ctx.clipboard && ctx.clipboard.writeText) await ctx.clipboard.writeText(result.link);
          notify('分享链接已复制');
        } catch (error) { notify(error.message); }
      } else if (act === 'remove') {
        try {
          if (state.running && state.status && state.status.config && state.status.config.nodeId === id) {
            notify('这个节点正在运行，先停掉再删');
            return;
          }
          await call('v2ray.remove', { id });
          await refreshNodes();
          notify('节点已删除');
        } catch (error) { notify(error.message); }
      }
    });
    bind('#v2-test-all', 'click', async (event) => {
      const button = event.currentTarget;
      if (!state.nodes.length) { notify('还没有节点'); return; }
      button.disabled = true;
      button.textContent = '测速中…';
      try {
        const result = await call('v2ray.latency', { all: true });
        state.latency = result.latency || state.latency;
        renderNodes();
      } catch (error) { notify(error.message); }
      finally { button.disabled = false; button.textContent = '全部测速'; }
    });
    bind('#v2-import', 'click', () => {
      const text = q('#v2-import-text').value;
      importUris(text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    });
    bind('#v2-clip-import', 'click', async () => {
      try {
        const result = await call('v2ray.importClipboard');
        await refreshNodes();
        const errors = result.errors || [];
        const summary = importSummary(result, '从剪贴板');
        if (errors.length) setNote('#v2-import-note', `${summary}，${errors.length} 行没认出来：${errors[0].error}`, true);
        else { setNote('#v2-import-note', summary, false); notify(summary); }
      } catch (error) { setNote('#v2-import-note', error.message, true); notify(error.message); }
    });

    // 选项
    for (const selector of ['#v2-socks', '#v2-http', '#v2-lan', '#v2-cn', '#v2-sniff', '#v2-sys', '#v2-auto']) {
      bind(selector, 'change', () => { saveOptions(); });
    }

    // 内核
    bind('#v2-core-scan', 'click', async () => {
      await refreshCores(false);
      notify('已重新扫描内核');
    });
    bind('#v2-core-pick', 'click', async () => {
      try {
        const result = await call('v2ray.core.manual', { path: '' });
        if (result && result.canceled) return;
        notify(`已选择内核：${result.kind || 'xray'}${result.version ? ` · ${result.version}` : ''}`);
      } catch (error) { notify(error.message); }
      finally { await refreshCores(true); }
    });
    bind('#v2-core-select', 'change', async (event) => {
      try {
        const result = await call('v2ray.core.select', { path: event.currentTarget.value });
        state.selectedCorePath = result.selected || '';
        if (result.selected) notify('内核已切换');
      } catch (error) { notify(error.message); }
      finally { await refreshCores(true); await refreshStatus().catch(() => {}); }
    });
    bind('#v2-core-dl-xray', 'click', () => coreDownload('xray'));
    bind('#v2-core-dl-v2ray', 'click', () => coreDownload('v2ray'));

    // 系统代理
    bind('#v2-sys-on', 'click', () => sysProxyAction('enable'));
    bind('#v2-sys-off', 'click', () => sysProxyAction('disable'));
    bind('#v2-sys-check', 'click', () => sysProxyAction('status'));

    // 云端安装
    bind('#v2-cloud-toggle', 'click', (event) => {
      state.cloudExpanded = !state.cloudExpanded;
      q('#v2-cloud-body').classList.toggle('hidden', !state.cloudExpanded);
      event.currentTarget.textContent = state.cloudExpanded ? '收起' : '展开';
    });
    bind('#v2-cloud-auth', 'change', () => updateCloudAuthUi());
    bind('#v2-cloud-mode', 'click', (event) => {
      const button = event.target.closest('button[data-value]');
      if (!button) return;
      for (const item of q('#v2-cloud-mode').querySelectorAll('button')) item.classList.toggle('active', item === button);
      updateCloudModeUi(true);
    });
    bind('#v2-cloud-check', 'click', () => cloudCheck());
    bind('#v2-cloud-install', 'click', () => cloudInstall());
    bind('#v2-cloud-cancel', 'click', () => cloudCancel());
    bind('#v2-cloud-log-toggle', 'click', (event) => {
      state.cloudLogVisible = !state.cloudLogVisible;
      q('#v2-cloud-log').classList.toggle('hidden', !state.cloudLogVisible);
      event.currentTarget.textContent = state.cloudLogVisible ? '收起原始输出' : '看原始输出';
    });

    // 日志
    bind('#v2-log-clear', 'click', async () => {
      clearLog();
      try { await call('v2ray.logs', { clear: true }); } catch { /* ignore */ }
    });
    bind('#v2-log-toggle', 'click', (event) => {
      state.logExpanded = !state.logExpanded;
      const box = q('#v2-log');
      if (box) box.classList.toggle('hidden', !state.logExpanded);
      const button = event.currentTarget;
      if (button) button.textContent = state.logExpanded ? '收起日志' : '展开日志';
    });
    bind('#v2-status-toggle', 'click', (event) => {
      state.statusExpanded = !state.statusExpanded;
      const body = q('#v2-status-body');
      if (body) body.classList.toggle('hidden', !state.statusExpanded);
      const button = event.currentTarget;
      if (button) {
        button.textContent = state.statusExpanded ? '收起' : '展开';
        button.setAttribute('aria-expanded', state.statusExpanded ? 'true' : 'false');
      }
    });
    const copyConfigPath = () => copyLabeledPath(state.status && state.status.configPath, '配置路径');
    const copyLogPath = () => copyLabeledPath(state.status && state.status.logPath, '日志路径');
    bind('#v2-copy-config', 'click', copyConfigPath);
    bind('#v2-copy-log', 'click', copyLogPath);
    bind('#v2-prev-copy-log', 'click', copyLogPath);
    bind('#v2-prev-close', 'click', () => {
      state.prevDismissed = true;
      q('#v2-prev').classList.add('hidden');
    });

    const onKeydown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        if (!state.running) startSelected();
      }
    };
    root.addEventListener('keydown', onKeydown);
    if (typeof ctx.onCleanup === 'function') ctx.onCleanup(() => root.removeEventListener('keydown', onKeydown));

    // 初始装载
    (async () => {
      try {
        await refreshNodes();
        await refreshStatus();
        await refreshCores(true);
        applyOptionsToForm();
        updateCloudUi();
      } catch (error) {
        appendLog(`初始化失败：${error.message}`, true);
      }
    })();

    // 首次进入就测一次系统代理真实状态
    call('v2ray.systemProxy', { action: 'status' }).then((result) => applySysProxy(result)).catch(() => {});
  }

  window.Toolbox.registerTool({
    id: 'v2ray',
    group: '网络与远程',
    title: '代理节点',
    subtitle: 'V2Ray / Xray 节点、内核、系统代理与云端一键安装',
    mount
  });
})();
