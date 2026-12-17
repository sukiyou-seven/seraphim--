// SSH 密钥工具：密钥管理、权限体检、ssh-agent、连通测试、主机与配置。
(function () {
  if (!document.getElementById('tb-ssh-git-css')) {
    const link = document.createElement('link');
    link.id = 'tb-ssh-git-css';
    link.rel = 'stylesheet';
    link.href = 'tools/tool-ssh-git.css';
    document.head.appendChild(link);
  }

  const PROBE_HOSTS = {
    github: { host: 'github.com', port: 22, label: 'GitHub' },
    gitee: { host: 'gitee.com', port: 22, label: 'Gitee' },
    gitlab: { host: 'gitlab.com', port: 22, label: 'GitLab' },
    bitbucket: { host: 'bitbucket.org', port: 22, label: 'Bitbucket' },
    custom: { host: '', port: 22, label: '自定义' }
  };

  function formatDate(iso) {
    if (!iso) return '读不到';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    return date.toLocaleString('zh-CN', { hour12: false });
  }

  function algorithmTitle(info) {
    const type = String(info?.type || '').replace(/^ssh-/, '').replace(/^ecdsa-sha2-/, 'ECDSA ');
    if (type.toUpperCase() === 'ED25519') return 'ED25519';
    if (type.toUpperCase() === 'RSA') return 'RSA';
    const upper = type.toUpperCase();
    return upper || '未知';
  }

  function strengthTitle(info) {
    const title = algorithmTitle(info);
    return info?.bits ? `${title} · ${info.bits} 位` : title;
  }

  function shortFingerprint(value) {
    const text = String(value || '');
    if (!text) return '算不出指纹';
    return text.length > 24 ? `${text.slice(0, 24)}…` : text;
  }

  function fingerprintOf(key, style) {
    const value = style === 'md5' ? (key.md5 || '') : (key.sha256 || '');
    return value || '算不出来';
  }

  window.Toolbox.registerTool({
    id: 'sshkey',
    group: '安全与密钥',
    title: 'SSH 密钥',
    subtitle: '管理本机密钥、权限与 ssh-agent',
    mount(root, ctx) {
      const { esc, call, copyText, notify } = ctx;
      const q = (selector) => root.querySelector(selector);
      const qa = (selector) => Array.from(root.querySelectorAll(selector));
      const ToolUI = window.ToolUI;

      let tab = 'keys';
      let keys = [];
      let dir = '';
      let current = null;
      let fingerprintStyle = 'sha256';
      let audit = null;
      let agentState = null;
      let knownHosts = { exists: false, lines: [] };
      let config = { exists: false, content: '', blocks: [] };
      let authorized = { exists: false, keys: [] };
      let editingConfig = false;
      let editingAuthorized = false;
      let probeKey = '';
      let probeTarget = 'github';
      let probeUser = 'git';
      let probeHostValue = '';
      let probePort = 22;
      let probeResult = null;
      let generated = null;
      let hostQuery = '';
      let busy = false;

      const PROBE_STORAGE_KEY = 'seraphim.ssh.probe';

      function loadProbeState() {
        try {
          const raw = window.localStorage.getItem(PROBE_STORAGE_KEY);
          if (!raw) return;
          const saved = JSON.parse(raw);
          if (saved && PROBE_HOSTS[saved.target]) probeTarget = saved.target;
          if (typeof saved.key === 'string') probeKey = saved.key;
          if (typeof saved.user === 'string' && saved.user.trim()) probeUser = saved.user;
          if (typeof saved.host === 'string') probeHostValue = saved.host;
          if (Number(saved.port) > 0) probePort = Number(saved.port);
        } catch { /* 忽略无法读取的持久化状态 */ }
      }

      function saveProbeState() {
        try {
          window.localStorage.setItem(PROBE_STORAGE_KEY, JSON.stringify({
            target: probeTarget,
            key: probeKey,
            user: probeUser,
            host: probeHostValue,
            port: probePort
          }));
        } catch { /* 忽略写入失败 */ }
      }

      loadProbeState();

      root.innerHTML = `
        <div class="tb-page ssh-page">
          <div class="tb-card">
            <div class="tb-card-head">
              <div>
                <h2>本机 SSH 密钥</h2>
                <div class="tb-note">钥匙留在本机，~/.ssh 就是你的钥匙串。</div>
              </div>
              <div class="tb-actions">
                <button type="button" id="ssh-refresh" class="secondary">刷新</button>
                <button type="button" id="ssh-open-dir" class="secondary">在访达中显示</button>
              </div>
            </div>
            <div class="tb-mono tb-small tb-break" id="ssh-dir">~/.ssh</div>
            <div id="ssh-summary" class="tb-note"></div>
          </div>
          <div class="tb-tabs-wrap">${ToolUI.seg('ssh-tabs', [
            ['keys', '密钥管理'],
            ['audit', '权限体检'],
            ['agent', 'ssh-agent'],
            ['probe', '连通测试'],
            ['hosts', '主机与配置']
          ], 'keys')}</div>
          <div id="ssh-panel"></div>
        </div>`;

      function busyNote(message, error) {
        if (message) notify(message, !!error);
      }

      function withButton(button, task) {
        if (!button) return task();
        const label = button.textContent;
        button.disabled = true;
        button.textContent = '处理中…';
        return Promise.resolve().then(task).finally(() => {
          button.disabled = false;
          button.textContent = label;
        });
      }

      async function loadKeys() {
        const result = await call('sshkey.list');
        dir = result.dir || dir;
        keys = result.keys || [];
        const dirElement = q('#ssh-dir');
        if (dirElement) dirElement.textContent = dir || '~/.ssh';
        if (current && !keys.some((key) => key.name === current.name)) {
          current = null;
        }
        if (current) {
          const fresh = keys.find((key) => key.name === current.name);
          if (fresh) current = { ...current, ...fresh };
        }
        refreshSummary();
      }

      async function refreshSummary() {
        const box = q('#ssh-summary');
        if (!box) return;
        const bad = keys.filter((key) => (key.mode && key.mode !== '600') || !key.hasPublic).length;
        let agentText = 'agent 状态未知';
        try {
          const agent = await call('sshkey.agentStatus');
          agentState = agent;
          agentText = agent.available ? `agent 已加载 ${(agent.keys || []).length} 把` : 'agent 没在跑';
        } catch { /* 忽略 */ }
        box.innerHTML = `共 <b>${keys.length}</b> 把密钥 · 权限/公钥问题 <b>${bad}</b> 把 · ${esc(agentText)}`;
      }

      async function inspect(name, style) {
        try {
          current = await call('sshkey.inspect', { name, style: style || fingerprintStyle });
          if (tab !== 'keys') { tab = 'keys'; }
          renderTab();
        } catch (error) {
          notify(error.message || String(error), true);
        }
      }

      async function refreshKeys() {
        await loadKeys();
        if (tab === 'keys') renderTab();
      }

      // ---------- 密钥管理 ----------
      function renderKeyDetail() {
        const box = q('#ssh-detail');
        if (!box) return;
        if (!current) {
          box.innerHTML = '<p class="tb-muted tb-small">点左边的一把钥匙，看看它的详情。</p>';
          return;
        }
        const info = current;
        const tags = [
          `<span class="tb-tag">${esc(strengthTitle(info))}</span>`,
          info.encrypted ? '<span class="tb-tag warn">有密码短语</span>' : '<span class="tb-tag good">无密码短语</span>',
          info.hasPublic ? '' : '<span class="tb-tag warn">缺少公钥文件</span>',
          info.mode && info.mode !== '600' ? `<span class="tb-tag bad">私钥权限 ${esc(info.mode)}</span>` : ''
        ].join('');
        box.innerHTML = `
          <div class="ssh-detail-head">
            <div class="tb-inline">
              <strong class="tb-mono">${esc(info.name)}</strong>
              ${tags}
            </div>
            <div class="tb-actions">
              <button type="button" class="mini secondary" data-act="fp" data-style="sha256" title="SHA256 指纹">SHA256</button>
              <button type="button" class="mini secondary" data-act="fp" data-style="md5" title="MD5 指纹">MD5</button>
              <button type="button" class="mini secondary" id="ssh-copy-fp">复制指纹</button>
            </div>
          </div>
          <div class="tb-output ssh-fp" id="ssh-fingerprint">${esc(fingerprintOf(info, fingerprintStyle))}</div>
          <dl class="tb-kv">
            <dt>算法 / 位宽</dt><dd>${esc(strengthTitle(info))}</dd>
            <dt>密码短语</dt><dd>${info.encrypted ? '有（每次用都要解锁）' : '没有，用起来不用输密码'}</dd>
            <dt>备注</dt><dd>${esc(info.comment || '（没有写备注）')}</dd>
            <dt>私钥文件</dt><dd class="tb-mono tb-break">${esc(info.path)}</dd>
            <dt>私钥权限</dt><dd>${esc(info.mode || '读不到')}${info.mode && info.mode !== '600' ? ' <span class="tb-error">（建议 600）</span>' : ''}</dd>
            <dt>公钥文件</dt><dd class="tb-mono tb-break">${info.hasPublic ? esc(info.publicPath) : '缺少公钥文件'}${info.hasPublic && info.publicMode ? `（${esc(info.publicMode)}）` : ''}</dd>
            <dt>文件大小</dt><dd>${esc(info.size ?? '未知')} 字节</dd>
            <dt>创建时间</dt><dd>${esc(formatDate(info.createdAt))}</dd>
            <dt>修改时间</dt><dd>${esc(formatDate(info.modifiedAt))}</dd>
          </dl>
          <div class="tb-section-title">公钥</div>
          ${info.publicKey ? `<div class="tb-output" id="ssh-pubkey">${esc(info.publicKey)}</div>` : `<p class="tb-note">没有公钥文件。${info.encrypted ? '私钥有密码短语，得先在终端解锁才能补出公钥。' : '可以从私钥补出来。'}</p>`}
          <div class="tb-actions ssh-detail-actions">
            ${info.publicKey ? '<button type="button" id="ssh-copy-pub">复制公钥</button>' : ''}
            ${info.mode && info.mode !== '600' ? `<button type="button" class="secondary" data-act="chmod" data-name="${esc(info.name)}">修复权限（600）</button>` : ''}
            ${!info.encrypted ? '<button type="button" class="secondary" data-act="rebuild" data-name="' + esc(info.name) + '">从私钥补出公钥</button>' : ''}
            <button type="button" class="secondary" data-act="reveal" data-name="${esc(info.name)}">在访达中显示</button>
          </div>`;
        const copyButton = q('#ssh-copy-pub');
        if (copyButton) {
          ctx.listen(copyButton, 'click', () => copyText(info.publicKey, '公钥已复制'));
        }
        const copyFpButton = q('#ssh-copy-fp');
        if (copyFpButton) {
          ctx.listen(copyFpButton, 'click', () => copyText(fingerprintOf(info, fingerprintStyle), '指纹已复制'));
        }
      }

      function renderGeneratedCard() {
        const box = q('#ssh-generated');
        if (!box) return;
        if (!generated) { box.innerHTML = ''; return; }
        const item = generated;
        box.innerHTML = `
          <div class="ssh-generated">
            <div class="tb-inline">
              <span class="tb-tag good">已生成</span>
              <strong class="tb-mono">${esc(item.name)}</strong>
              <span class="tb-tag">${esc(strengthTitle(item))}</span>
              ${item.encrypted ? '<span class="tb-tag warn">有密码短语</span>' : '<span class="tb-tag good">无密码短语</span>'}
            </div>
            <dl class="tb-kv">
              <dt>指纹（SHA256）</dt><dd class="tb-mono tb-break">${esc(item.sha256 || item.fingerprint || '—')}</dd>
              <dt>私钥路径</dt><dd class="tb-mono tb-break">${esc(item.path)}</dd>
              <dt>公钥路径</dt><dd class="tb-mono tb-break">${esc(item.publicPath || `${item.path}.pub`)}</dd>
              <dt>备注</dt><dd>${esc(item.comment || '—')}</dd>
            </dl>
            <div class="tb-actions ssh-field-gap">
              <button type="button" class="secondary" id="ssh-generated-copy" ${item.publicKey ? '' : 'disabled'}>复制公钥</button>
              <button type="button" class="secondary" id="ssh-generated-open">在访达中显示</button>
              <button type="button" class="secondary" data-open-platform="github.com">去 GitHub 添加公钥</button>
              <button type="button" class="secondary" data-open-platform="gitee.com">Gitee</button>
              <button type="button" class="secondary" data-open-platform="gitlab.com">GitLab</button>
            </div>
          </div>`;
        for (const button of box.querySelectorAll('[data-open-platform]')) {
          ctx.listen(button, 'click', async () => {
            try {
              const result = await call('sshkey.openPlatform', { host: button.dataset.openPlatform, kind: 'ssh' });
              if (result && result.generic) notify(`已打开 ${result.url}`);
            } catch (error) { notify(error.message, true); }
          });
        }
      }

      function renderKeysTab() {
        const panel = q('#ssh-panel');
        if (!panel) return;
        panel.innerHTML = `
          <div class="tb-split wide-left">
            <div class="tb-stack">
              <div class="tb-card">
                <div class="tb-card-head">
                  <h2>密钥文件</h2>
                  <span class="tb-pill">${keys.length} 把</span>
                </div>
                <div class="tb-list" id="ssh-list">
                  ${keys.length ? keys.map((key) => `
                    <div class="tb-item ${current && current.name === key.name ? 'active' : ''}" data-name="${esc(key.name)}">
                      <div class="grow">
                        <div class="tb-inline">
                          <strong class="tb-mono">${esc(key.name)}</strong>
                          <span class="tb-tag">${esc(strengthTitle(key))}</span>
                          ${key.encrypted ? '<span class="tb-tag warn">有密码短语</span>' : '<span class="tb-tag good">无密码短语</span>'}
                          ${key.hasPublic ? '' : '<span class="tb-tag warn">缺公钥文件</span>'}
                          ${key.mode !== '600' ? `<span class="tb-tag bad">权限 ${esc(key.mode)}</span>` : ''}
                        </div>
                        <div class="tb-small tb-muted tb-mono tb-break">${esc(shortFingerprint(key.sha256))}</div>
                        <div class="tb-small tb-muted">${esc(key.comment || '（没有备注）')}</div>
                      </div>
                      <div class="tb-actions">
                        <button type="button" class="mini secondary" data-act="inspect" data-name="${esc(key.name)}">详情</button>
                        <button type="button" class="mini secondary" data-act="copy" data-name="${esc(key.name)}" ${key.publicKey ? '' : 'disabled'}>复制公钥</button>
                        <button type="button" class="mini secondary" data-act="agent-add" data-name="${esc(key.name)}">加入 agent</button>
                        <button type="button" class="mini secondary" data-act="agent-add-keychain" data-name="${esc(key.name)}">存进钥匙串</button>
                        <button type="button" class="mini danger" data-act="delete" data-name="${esc(key.name)}">删除</button>
                      </div>
                    </div>`).join('') : `<div class="tb-empty">还没有密钥。右边生成一把，或者把已有的密钥放进 ${esc(dir || '~/.ssh')}</div>`}
                </div>
              </div>
              <div class="tb-card">
                <div class="tb-card-head"><h2>密钥详情</h2></div>
                <div id="ssh-detail"></div>
              </div>
            </div>
            <div class="tb-card">
              <h2>生成新密钥</h2>
              <div class="tb-field">
                <label for="ssh-type">类型</label>
                <select id="ssh-type">
                  <option value="ed25519">ED25519（推荐，短又快）</option>
                  <option value="rsa2048">RSA 2048</option>
                  <option value="rsa3072">RSA 3072</option>
                  <option value="rsa4096">RSA 4096</option>
                  <option value="ecdsa256">ECDSA 256</option>
                  <option value="ecdsa384">ECDSA 384</option>
                  <option value="ecdsa521">ECDSA 521</option>
                </select>
              </div>
              <div class="tb-field ssh-field-gap">
                <label for="ssh-name">文件名</label>
                <input id="ssh-name" placeholder="留空按类型使用 id_ed25519 / id_rsa / id_ecdsa" />
              </div>
              <div class="tb-field ssh-field-gap">
                <label for="ssh-comment">备注</label>
                <input id="ssh-comment" placeholder="例如：公司电脑" />
              </div>
              <div class="tb-field ssh-field-gap">
                <label for="ssh-pass">密码短语（可以不填）</label>
                <div class="ssh-pass-row">
                  <input id="ssh-pass" type="password" autocomplete="new-password" placeholder="填了以后每次用都得解锁" />
                  <button type="button" id="ssh-pass-toggle" class="secondary mini">显示</button>
                </div>
              </div>
              <div class="tb-actions ssh-field-gap">
                <button type="button" id="ssh-generate">生成一把新钥匙</button>
              </div>
              <p class="tb-note ssh-field-gap">私钥会保存成 600 权限，公钥保存成 644。生成后记得把公钥复制到平台账号里。</p>
              <div id="ssh-generated"></div>
            </div>
          </div>`;
        renderKeyDetail();
        renderGeneratedCard();
      }

      // ---------- 权限体检 ----------
      function auditLevelTag(level) {
        if (level === 'critical') return '<span class="tb-tag bad">必须修</span>';
        if (level === 'warning') return '<span class="tb-tag warn">建议修</span>';
        return '<span class="tb-tag good">正常</span>';
      }

      async function loadAudit() {
        const result = await call('sshkey.audit');
        audit = result;
      }

      function renderAuditTab() {
        const panel = q('#ssh-panel');
        if (!panel) return;
        if (!audit) { panel.innerHTML = '<div class="tb-empty">正在检查权限…</div>'; return; }
        const reports = audit.reports || [];
        const problems = reports.filter((item) => item.problem);
        const fixable = reports.filter((item) => item.canFix);
        panel.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>权限体检</h2>
                <div class="tb-actions">
                  <button type="button" class="secondary" id="ssh-audit-reload">重新检查</button>
                  <button type="button" id="ssh-audit-fix" ${fixable.length ? '' : 'disabled'}>${fixable.length ? `一键修复（${fixable.length} 项）` : '一切正常'}</button>
                </div>
              </div>
              <p class="tb-note">权限太开时，ssh 会拒绝使用私钥。这里列出每一项应该是什么样、现在是什么样。</p>
              ${problems.length ? '' : '<p class="tb-success ssh-gap-top">目录、私钥、公钥、配置文件的权限都没问题了。</p>'}
              <div class="tb-list ssh-gap-top">
                ${reports.map((item) => `
                  <div class="tb-item ${item.problem ? 'ssh-problem' : ''}">
                    <span class="ssh-dot ${item.level}"></span>
                    <div class="grow">
                      <div class="tb-inline">
                        <strong>${esc(item.label)}</strong>
                        ${auditLevelTag(item.level)}
                        <span class="tb-small tb-muted">应 ${esc(item.expectedText)} · 现 ${esc(item.actualText)}</span>
                      </div>
                      <div class="tb-small tb-muted tb-break">${esc(item.reason)}</div>
                      <div class="tb-small tb-muted tb-mono tb-break">${esc(item.path)}</div>
                    </div>
                  </div>`).join('')}
              </div>
            </div>
            <div class="tb-card">
              <h2>公钥导出</h2>
              <p class="tb-note">把公钥交给平台或服务器。也可以导出成文件，方便拖到网页里。</p>
              <div class="tb-list ssh-gap-top">
                ${keys.length ? keys.map((key) => `
                  <div class="tb-item">
                    <div class="grow">
                      <div class="tb-inline"><strong class="tb-mono">${esc(key.name)}</strong><span class="tb-tag">${esc(strengthTitle(key))}</span></div>
                      <div class="tb-small tb-muted">${esc(key.comment || '（没有备注）')}</div>
                    </div>
                    <div class="tb-actions">
                      <button type="button" class="mini secondary" data-act="copy" data-name="${esc(key.name)}" ${key.publicKey ? '' : 'disabled'}>复制公钥</button>
                      <button type="button" class="mini secondary" data-act="export" data-name="${esc(key.name)}" ${key.hasPublic ? '' : 'disabled'}>导出到文件…</button>
                    </div>
                  </div>`).join('') : '<div class="tb-empty">还没有公钥可以导出</div>'}
              </div>
            </div>
          </div>`;
      }

      // ---------- ssh-agent ----------
      async function loadAgent() {
        agentState = await call('sshkey.agentStatus');
      }

      function renderAgentTab() {
        const panel = q('#ssh-panel');
        if (!panel) return;
        if (!agentState) { panel.innerHTML = '<div class="tb-empty">正在问 ssh-agent…</div>'; return; }
        const loaded = agentState.keys || [];
        const loadedFingerprints = new Set(loaded.map((item) => item.fingerprint));
        panel.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <div class="tb-card-head">
                <div>
                  <h2>ssh-agent</h2>
                  <div class="tb-note">${esc(agentState.message || '')}</div>
                </div>
                <div class="tb-actions">
                  <button type="button" class="secondary" id="ssh-agent-refresh">刷新</button>
                  <button type="button" class="secondary" data-act="agent-remove-all" ${loaded.length ? '' : 'disabled'}>全部移除</button>
                </div>
              </div>
              <div class="tb-inline">
                <span class="tb-pill">${agentState.available ? '<span class="tb-success">agent 在跑</span>' : '<span class="tb-error">agent 没在跑</span>'}</span>
                ${agentState.socket ? `<span class="tb-mono tb-small tb-muted tb-break">${esc(agentState.socket)}</span>` : ''}
              </div>
              <div class="tb-section-title">已加载的钥匙（${loaded.length}）</div>
              <div class="tb-list">
                ${loaded.length ? loaded.map((item) => {
                  const local = keys.find((key) => key.sha256 === item.fingerprint);
                  return `
                  <div class="tb-item">
                    <div class="grow">
                      <div class="tb-inline">
                        <strong class="tb-mono">${esc(item.comment || '（没有备注）')}</strong>
                        <span class="tb-tag">${esc(item.algorithm || '未知')}${item.bits ? ` · ${esc(item.bits)} 位` : ''}</span>
                      </div>
                      <div class="tb-small tb-mono tb-break">${esc(item.fingerprint)}</div>
                    </div>
                    <div class="tb-actions">
                      <button type="button" class="mini secondary" data-act="agent-remove" data-name="${local ? esc(local.name) : ''}" data-fp="${esc(item.fingerprint)}" ${local ? '' : 'disabled'} title="${local ? '从 agent 移除' : '本机找不到对应的私钥文件，只能在终端移除'}">移除</button>
                    </div>
                  </div>`;
                }).join('') : '<div class="tb-empty">agent 里还没有钥匙。</div>'}
              </div>
            </div>
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>本机密钥</h2>
                <div class="tb-inline">
                  <button type="button" class="secondary mini" data-act="agent-add-all" ${keys.length ? '' : 'disabled'}>全部加载</button>
                  <label class="tb-check" title="macOS 上把密码短语存进钥匙串，之后不用再输">
                    <input type="checkbox" id="ssh-agent-keychain" /> 用钥匙串保存密码短语
                  </label>
                </div>
              </div>
              <p class="tb-note">把钥匙加进 agent，之后用它连服务器就不用反复输入密码短语。</p>
              <div class="tb-list ssh-gap-top">
                ${keys.length ? keys.map((key) => {
                  const isLoaded = key.sha256 ? loadedFingerprints.has(key.sha256) : false;
                  return `
                  <div class="tb-item">
                    <div class="grow">
                      <div class="tb-inline">
                        <strong class="tb-mono">${esc(key.name)}</strong>
                        <span class="tb-tag">${esc(strengthTitle(key))}</span>
                        ${isLoaded ? '<span class="tb-tag good">已加载</span>' : ''}
                        ${key.encrypted ? '<span class="tb-tag warn">有密码短语</span>' : ''}
                      </div>
                      <div class="tb-small tb-muted">${esc(key.comment || '（没有备注）')}</div>
                    </div>
                    <div class="tb-actions">
                      <button type="button" class="mini" data-act="agent-add" data-name="${esc(key.name)}" ${isLoaded ? 'disabled' : ''}>加入 agent</button>
                    </div>
                  </div>`;
                }).join('') : '<div class="tb-empty">还没有密钥。先到「密钥管理」生成一把。</div>'}
              </div>
            </div>
          </div>`;
      }

      // ---------- 连通测试 ----------
      function probeHost() {
        const input = String(q('#ssh-probe-host')?.value || '').trim();
        if (input) return input;
        const preset = PROBE_HOSTS[probeTarget] || PROBE_HOSTS.custom;
        return probeTarget === 'custom' ? '' : preset.host;
      }

      function renderProbeResult() {
        const box = q('#ssh-probe-result');
        if (!box) return;
        if (!probeResult) { box.innerHTML = ''; return; }
        const item = probeResult;
        box.innerHTML = `
          <div class="tb-card ssh-probe-card ${item.ok ? 'ssh-ok' : 'ssh-fail'}">
            <div class="tb-inline">
              <span class="tb-tag ${item.ok ? 'good' : 'bad'}">${item.ok ? '连上了' : '没连上'}</span>
              <strong>${esc(item.message || '')}</strong>
            </div>
            ${item.account ? `<div class="tb-note ssh-gap-top">平台账号：<span class="tb-mono">${esc(item.account)}</span></div>` : ''}
            ${item.acceptedKey ? `<div class="tb-note">这把钥匙被接受了：<span class="tb-mono">${esc(item.acceptedKey)}</span></div>` : ''}
            ${item.offeredKeys && item.offeredKeys.length ? `<div class="tb-note">尝试过的钥匙：<span class="tb-mono">${esc(item.offeredKeys.join('、'))}</span></div>` : ''}
            <details class="ssh-gap-top">
              <summary class="tb-small tb-muted">看看 ssh 的原始输出</summary>
              <div class="tb-output ssh-gap-top">${esc(item.rawOutput || '')}</div>
            </details>
          </div>`;
      }

      function renderProbeTab() {
        const panel = q('#ssh-panel');
        if (!panel) return;
        const preset = PROBE_HOSTS[probeTarget] || PROBE_HOSTS.custom;
        const hostValue = probeHostValue || preset.host || '';
        const portValue = probePort || preset.port || 22;
        panel.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <h2>连通测试</h2>
              <p class="tb-note">用选定的一把钥匙去敲平台的门（ssh -T）。平台认这把钥匙，就说明公钥加对了。</p>
              <div class="tb-field-row ssh-gap-top">
                <div class="tb-field">
                  <label for="ssh-probe-target">目标平台</label>
                  <select id="ssh-probe-target">
                    ${Object.entries(PROBE_HOSTS).map(([value, item]) => `<option value="${value}" ${value === probeTarget ? 'selected' : ''}>${esc(item.label)}</option>`).join('')}
                  </select>
                </div>
                <div class="tb-field">
                  <label for="ssh-probe-host">主机名</label>
                  <input id="ssh-probe-host" value="${esc(hostValue)}" placeholder="github.com" />
                </div>
                <div class="tb-field">
                  <label for="ssh-probe-port">端口</label>
                  <input id="ssh-probe-port" type="number" min="1" max="65535" value="${esc(portValue)}" />
                </div>
                <div class="tb-field">
                  <label for="ssh-probe-user">用户名</label>
                  <input id="ssh-probe-user" value="${esc(probeUser || 'git')}" placeholder="git" list="ssh-probe-user-list" />
                  <datalist id="ssh-probe-user-list">
                    <option value="git"></option><option value="root"></option><option value="ubuntu"></option>
                    <option value="deploy"></option><option value="ec2-user"></option>
                  </datalist>
                </div>
                <div class="tb-field">
                  <label for="ssh-probe-key">用哪把钥匙</label>
                  <select id="ssh-probe-key">
                    <option value="">自动选（agent + 默认钥匙）</option>
                    ${keys.map((key) => `<option value="${esc(key.name)}" ${probeKey === key.name ? 'selected' : ''}>${esc(key.name)}（${esc(strengthTitle(key))}）</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="tb-actions ssh-gap-top">
                <button type="button" id="ssh-probe-run">测试连通</button>
                <button type="button" class="secondary" id="ssh-probe-open">去平台添加公钥</button>
              </div>
            </div>
            <div id="ssh-probe-result"></div>
            <p class="tb-note">如果平台上还没有这把公钥，测试会提示「平台不认这把钥匙」。先点「去平台添加公钥」，把公钥粘进去再回来测。</p>
          </div>`;
        renderProbeResult();
      }

      // ---------- 主机与配置 ----------
      async function loadHosts() {
        const [known, cfg, auth] = await Promise.all([
          call('sshkey.knownHosts'),
          call('sshkey.config'),
          call('sshkey.authorizedKeys')
        ]);
        knownHosts = known || { exists: false, lines: [] };
        config = { ...(cfg || {}), blocks: cfg?.blocks || [] };
        authorized = auth || { exists: false, keys: [] };
      }

      function renderConfigSection() {
        const box = q('#ssh-config-section');
        if (!box) return;
        const blocks = config.blocks || [];
        const missing = blocks.filter((block) => block.missingIdentityFiles && block.missingIdentityFiles.length);
        if (editingConfig) {
          box.innerHTML = `
            <div class="tb-card-head">
              <h2>config 原始内容</h2>
              <div class="tb-actions">
                <button type="button" class="secondary" id="ssh-config-cancel">取消</button>
                <button type="button" id="ssh-config-save">保存</button>
              </div>
            </div>
            <textarea id="ssh-config-editor" class="tb-textarea" spellcheck="false">${esc(config.content || '')}</textarea>
            <p class="tb-note ssh-gap-top">保存后文件权限会保持 600。改坏了可以随时再编辑。</p>`;
          return;
        }
        box.innerHTML = `
          <div class="tb-card-head">
            <h2>config</h2>
            <div class="tb-actions">
              ${missing.length ? `<button type="button" id="ssh-config-fix">修复缺失的密钥引用（${missing.reduce((sum, block) => sum + block.missingIdentityFiles.length, 0)} 处）</button>` : ''}
              <button type="button" class="secondary" id="ssh-config-edit">原始编辑</button>
            </div>
          </div>
          ${config.exists ? '' : '<p class="tb-note">还没有 config 文件。没有它，ssh 只会用默认的钥匙。</p>'}
          ${missing.length ? `<div class="tb-note tb-error ssh-gap-top">有 ${missing.length} 个 Host 段引用了不存在的私钥文件，ssh 可能会悄悄换成别的钥匙，或者直接连不上。</div>` : ''}
          <div class="tb-list ssh-gap-top">
            ${blocks.length ? blocks.map((block) => `
              <div class="tb-item ssh-config-block ${block.missingIdentityFiles.length ? 'ssh-problem' : ''}">
                <div class="grow">
                  <div class="tb-inline">
                    <strong class="tb-mono">${esc(block.title || block.patterns.join(' '))}</strong>
                    ${block.isGlobal ? '<span class="tb-tag">全局</span>' : ''}
                    ${block.forwardAgent ? '<span class="tb-tag">ForwardAgent</span>' : ''}
                    ${block.missingIdentityFiles.length ? '<span class="tb-tag bad">缺失密钥</span>' : ''}
                  </div>
                  <div class="tb-small tb-muted">第 ${esc(block.lineNumber)} 行 · ${esc(block.summary || '')}</div>
                  ${block.identityFiles.length ? `<div class="tb-small tb-mono tb-break">IdentityFile：${block.identityFiles.map((file) => esc(file)).join('、')}</div>` : ''}
                  ${block.missingIdentityFiles.length ? `<div class="tb-small tb-error tb-break">找不到：${block.missingIdentityFiles.map((file) => esc(file)).join('、')}</div>` : ''}
                </div>
              </div>`).join('') : '<div class="tb-empty">还没有 Host 配置段。原始编辑里可以自己加。</div>'}
          </div>`;
      }

      function renderHostsTab() {
        const panel = q('#ssh-panel');
        if (!panel) return;
        const query = hostQuery.trim().toLowerCase();
        const lines = (knownHosts.lines || []).filter((line) => {
          if (!query) return true;
          return (line.hosts || []).some((host) => host.toLowerCase().includes(query))
            || (line.host || '').toLowerCase().includes(query)
            || (line.type || '').toLowerCase().includes(query)
            || (line.fingerprint || '').toLowerCase().includes(query);
        });
        const authKeys = authorized.keys || [];
        panel.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>known_hosts</h2>
                <span class="tb-pill">${(knownHosts.lines || []).length} 条记录</span>
              </div>
              <p class="tb-note">记住连过的主机指纹的地方。重装服务器、换域名后 ssh 报指纹变了，就来这里删掉旧记录。</p>
              <div class="tb-toolbar ssh-gap-top">
                <input id="ssh-known-search" placeholder="按主机名或指纹筛选" value="${esc(hostQuery)}" />
              </div>
              <div class="tb-inline ssh-gap-top">
                <input id="ssh-known-input" placeholder="要忘掉的主机，例如 github.com" />
                <button type="button" class="secondary" id="ssh-known-remove">忘掉这个主机</button>
              </div>
              <div class="tb-list ssh-gap-top">
                ${lines.length ? lines.map((line) => `
                  <div class="tb-item">
                    <div class="grow">
                      <div class="tb-inline">
                        ${line.marker ? `<span class="tb-tag">${esc(line.marker)}</span>` : ''}
                        <strong class="tb-mono">${esc(line.isHashed ? '（哈希主机名）' : line.hosts.join('、'))}</strong>
                        <span class="tb-tag">${esc(line.type)}</span>
                        <span class="tb-small tb-muted">第 ${esc(line.lineNumber)} 行</span>
                      </div>
                      <div class="tb-small tb-muted tb-mono tb-break">${esc(line.fingerprint || '算不出指纹')}</div>
                    </div>
                    <div class="tb-actions">
                      <button type="button" class="mini danger" data-act="known-remove" data-id="${line.id}">删除</button>
                    </div>
                  </div>`).join('') : `<div class="tb-empty">${(knownHosts.lines || []).length ? '没有匹配的主机' : '还没有记录。第一次连某台机器之后，它才会出现在这里。'}</div>`}
              </div>
            </div>
            <div class="tb-card" id="ssh-config-card">
              <div id="ssh-config-section"></div>
            </div>
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>authorized_keys</h2>
                <span class="tb-pill">${authKeys.length} 把钥匙</span>
              </div>
              <p class="tb-note">这里的每一条，都是一把能直接登进这台机器的钥匙。删掉一条，对方就进不来了。</p>
              <div class="tb-list ssh-gap-top">
                ${authKeys.length ? authKeys.map((key) => `
                  <div class="tb-item">
                    <div class="grow">
                      <div class="tb-inline">
                        <strong class="tb-mono">${esc(key.comment || '（没有备注）')}</strong>
                        <span class="tb-tag">${esc(key.type)}${key.bits ? ` · ${esc(key.bits)} 位` : ''}</span>
                        <span class="tb-small tb-muted">第 ${esc(key.lineNumber)} 行</span>
                      </div>
                      <div class="tb-small tb-muted tb-mono tb-break">${esc(key.sha256)}</div>
                    </div>
                    <div class="tb-actions">
                      <button type="button" class="mini danger" data-act="authorized-remove" data-index="${authKeys.indexOf(key)}">移除</button>
                    </div>
                  </div>`).join('') : `<div class="tb-empty">${authorized.exists ? '这里还没有钥匙。' : '这台机器还没有 authorized_keys 文件。'}</div>`}
              </div>
              <div class="tb-section-title">添加一把允许登入的钥匙</div>
              <div class="tb-inline">
                <input id="ssh-authkey-input" placeholder="把对方给你的公钥粘在这里（ssh-ed25519 AAAA…）" />
                <button type="button" id="ssh-authkey-add">添加</button>
              </div>
            </div>
          </div>`;
        renderConfigSection();
      }

      function renderTab() {
        const seg = q('#ssh-tabs');
        if (seg) {
          for (const button of seg.querySelectorAll('button[data-value]')) {
            button.classList.toggle('active', button.dataset.value === tab);
          }
        }
        const renderers = { keys: renderKeysTab, audit: renderAuditTab, agent: renderAgentTab, probe: renderProbeTab, hosts: renderHostsTab };
        const panel = q('#ssh-panel');
        if (!panel) return;
        (renderers[tab] || renderKeysTab)();
      }

      async function switchTab(value) {
        tab = value;
        if (tab === 'keys') {
          try { await refreshKeys(); } catch (error) { notify(error.message || String(error), true); renderTab(); }
          return;
        }
        renderTab();
        try {
          if (tab === 'audit') { await loadAudit(); renderTab(); }
          else if (tab === 'agent') { await loadAgent(); renderTab(); }
          else if (tab === 'hosts') { await loadHosts(); renderTab(); }
        } catch (error) {
          notify(error.message || String(error), true);
        }
      }

      // 事件委托
      ctx.listen(root, 'click', async (event) => {
        const tabButton = event.target.closest('#ssh-tabs button[data-value]');
        if (tabButton) {
          switchTab(tabButton.dataset.value);
          return;
        }
        if (event.target.closest('#ssh-refresh')) {
          await refreshKeys();
          renderTab();
          notify('已刷新');
          return;
        }
        if (event.target.closest('#ssh-open-dir')) {
          try { await call('sshkey.reveal', {}); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#ssh-generate')) {
          const button = event.target.closest('#ssh-generate');
          await withButton(button, async () => {
            try {
              const preset = String(ToolUI.value(root, '#ssh-type') || 'ed25519');
              let type = 'ed25519';
              let bits;
              if (/^rsa(2048|3072|4096)$/.test(preset)) {
                type = 'rsa';
                bits = Number(preset.slice(3));
              } else if (/^ecdsa(256|384|521)$/.test(preset)) {
                type = 'ecdsa';
                bits = Number(preset.slice(5));
              } else if (preset === 'rsa' || preset === 'ecdsa') {
                type = preset;
                bits = preset === 'rsa' ? 4096 : 256;
              }
              const payload = {
                type,
                bits,
                name: ToolUI.value(root, '#ssh-name').trim() || undefined,
                comment: ToolUI.value(root, '#ssh-comment').trim() || undefined,
                passphrase: ToolUI.value(root, '#ssh-pass')
              };
              const created = await call('sshkey.generate', payload);
              generated = created;
              const passInput = q('#ssh-pass');
              if (passInput) passInput.value = '';
              notify(`已生成 ${created.name}`);
              await loadKeys();
              await inspect(created.name);
            } catch (error) {
              notify(error.message || String(error), true);
            }
          });
          return;
        }
        if (event.target.closest('#ssh-pass-toggle')) {
          const input = q('#ssh-pass');
          const toggle = event.target.closest('#ssh-pass-toggle');
          if (!input) return;
          const reveal = input.type === 'password';
          input.type = reveal ? 'text' : 'password';
          toggle.textContent = reveal ? '隐藏' : '显示';
          return;
        }
        if (event.target.closest('#ssh-generated-copy')) {
          if (generated && generated.publicKey) copyText(generated.publicKey, '公钥已复制');
          else notify('这把密钥没有公钥', true);
          return;
        }
        if (event.target.closest('#ssh-generated-open')) {
          if (!generated) return;
          try { await call('sshkey.reveal', { name: generated.name }); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#ssh-audit-reload')) {
          try { await loadAudit(); renderTab(); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#ssh-audit-fix')) {
          const button = event.target.closest('#ssh-audit-fix');
          await withButton(button, async () => {
            try {
              const result = await call('sshkey.audit.fix');
              audit = { ...(audit || {}), reports: result.reports || [] };
              await loadKeys();
              renderTab();
              notify(result.fixed?.length ? `修好了 ${result.fixed.length} 项：${result.fixed.join('、')}` : '没有需要修的');
            } catch (error) {
              notify(error.message || String(error), true);
            }
          });
          return;
        }
        if (event.target.closest('#ssh-agent-refresh')) {
          try { await loadAgent(); await loadKeys(); renderTab(); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#ssh-probe-run')) {
          const button = event.target.closest('#ssh-probe-run');
          await withButton(button, async () => {
            try {
              const host = probeHost();
              if (!host) { notify('先填个主机名', true); return; }
              const port = Number(ToolUI.value(root, '#ssh-probe-port')) || 22;
              probeKey = ToolUI.value(root, '#ssh-probe-key');
              probeUser = (ToolUI.value(root, '#ssh-probe-user') || 'git').trim() || 'git';
              probeHostValue = host;
              probePort = port;
              saveProbeState();
              probeResult = await call('sshkey.probe', { host, port, user: probeUser, name: probeKey || undefined });
              renderProbeResult();
            } catch (error) {
              notify(error.message || String(error), true);
            }
          });
          return;
        }
        if (event.target.closest('#ssh-probe-open')) {
          try { await call('sshkey.openPlatform', { host: probeHost() || PROBE_HOSTS[probeTarget]?.host || 'github.com', kind: 'ssh' }); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#ssh-known-remove')) {
          const input = q('#ssh-known-input');
          const host = input ? input.value.trim() : '';
          if (!host) { notify('先填个要忘掉的主机', true); return; }
          if (!window.confirm(`确定忘掉 ${host} 的主机记录吗？下次连接会重新确认指纹。`)) return;
          try {
            await call('sshkey.knownHosts.remove', { host });
            if (input) input.value = '';
            await loadHosts();
            renderTab();
            notify(`已删掉 ${host} 的记录`);
          } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#ssh-config-edit')) { editingConfig = true; renderConfigSection(); return; }
        if (event.target.closest('#ssh-config-cancel')) { editingConfig = false; renderConfigSection(); return; }
        if (event.target.closest('#ssh-config-save')) {
          const button = event.target.closest('#ssh-config-save');
          await withButton(button, async () => {
            try {
              const content = ToolUI.value(root, '#ssh-config-editor');
              const result = await call('sshkey.config.save', { content });
              config = { ...config, exists: true, content: result.content || content, blocks: result.blocks || [] };
              editingConfig = false;
              renderConfigSection();
              notify('config 已保存');
            } catch (error) { notify(error.message, true); }
          });
          return;
        }
        if (event.target.closest('#ssh-config-fix')) {
          const button = event.target.closest('#ssh-config-fix');
          await withButton(button, async () => {
            try {
              const result = await call('sshkey.config.fix');
              config = { ...config, exists: result.exists !== false, content: result.content || '', blocks: result.blocks || [] };
              renderConfigSection();
              notify(result.fixed?.length ? `已注释掉 ${result.fixed.length} 处缺失的密钥引用：${result.fixed.join('、')}` : '没有需要修复的');
            } catch (error) { notify(error.message, true); }
          });
          return;
        }
        if (event.target.closest('#ssh-authkey-add')) {
          const input = q('#ssh-authkey-input');
          const key = input ? input.value.trim() : '';
          if (!key) { notify('先粘贴公钥内容', true); return; }
          try {
            const result = await call('sshkey.authorizedAdd', { key });
            if (input) input.value = '';
            await loadHosts();
            renderTab();
            notify(result.duplicate ? '这把钥匙已经在列表里了' : `已添加，现在一共 ${result.count} 把`);
          } catch (error) { notify(error.message, true); }
          return;
        }
        const actionEl = event.target.closest('[data-act]');
        if (!actionEl) return;
        const action = actionEl.dataset.act;
        const name = actionEl.dataset.name || '';
        if (action === 'inspect') {
          await inspect(name);
          return;
        }
        if (action === 'fp') {
          fingerprintStyle = actionEl.dataset.style === 'md5' ? 'md5' : 'sha256';
          renderKeyDetail();
          return;
        }
        if (action === 'copy') {
          const key = keys.find((item) => item.name === name);
          if (key?.publicKey) copyText(key.publicKey, '公钥已复制');
          else notify('这把密钥没有公钥文件', true);
          return;
        }
        if (action === 'rebuild') {
          await withButton(actionEl, async () => {
            try {
              const result = await call('sshkey.rebuild', { name });
              notify('公钥已经补出来了');
              await loadKeys();
              await inspect(name);
              if (result.publicKey) renderKeyDetail();
            } catch (error) { notify(error.message, true); }
          });
          return;
        }
        if (action === 'delete') {
          if (!window.confirm(`确定删除 ${name} 和它的公钥文件吗？删除后会移到废纸篓，可从废纸篓恢复。`)) return;
          try {
            const result = await call('sshkey.delete', { name });
            if (current && current.name === name) current = null;
            if (generated && generated.name === name) generated = null;
            await loadKeys();
            renderTab();
            notify(result.trashed ? `已移到废纸篓：${name}` : `已删除 ${name}`);
          } catch (error) { notify(error.message, true); }
          return;
        }
        if (action === 'chmod') {
          await withButton(actionEl, async () => {
            try {
              await call('sshkey.chmod', { name });
              await loadKeys();
              await inspect(name);
              notify(`${name} 的私钥权限已修复为 600`);
            } catch (error) { notify(error.message, true); }
          });
          return;
        }
        if (action === 'reveal') {
          try { await call('sshkey.reveal', { name }); } catch (error) { notify(error.message, true); }
          return;
        }
        if (action === 'export') {
          try {
            const result = await call('sshkey.export', { name });
            if (result.ok) notify(`公钥已导出到 ${result.path}`);
          } catch (error) { notify(error.message, true); }
          return;
        }
        if (action === 'agent-add') {
          await withButton(actionEl, async () => {
            try {
              const keychain = !!(q('#ssh-agent-keychain') && q('#ssh-agent-keychain').checked);
              await call('sshkey.agentAdd', { name, keychain });
              await loadAgent();
              renderTab();
              notify(`已把 ${name} 加入 agent`);
            } catch (error) { notify(error.message, true); }
          });
          return;
        }
        if (action === 'agent-add-keychain') {
          await withButton(actionEl, async () => {
            try {
              await call('sshkey.agentAdd', { name, keychain: true });
              await loadAgent();
              renderTab();
              notify(`已把 ${name} 存进钥匙串并加入 agent`);
            } catch (error) { notify(error.message, true); }
          });
          return;
        }
        if (action === 'agent-add-all') {
          const names = keys.map((key) => key.name);
          if (!names.length) { notify('还没有密钥', true); return; }
          await withButton(actionEl, async () => {
            try {
              const keychain = !!(q('#ssh-agent-keychain') && q('#ssh-agent-keychain').checked);
              await call('sshkey.agentAdd', { names, keychain });
              await loadAgent();
              renderTab();
              notify(`已把 ${names.length} 把密钥加入 agent`);
            } catch (error) { notify(error.message, true); }
          });
          return;
        }
        if (action === 'agent-remove') {
          if (!name) { notify('本机找不到对应的私钥文件，只能在终端里用 ssh-add -d 移除', true); return; }
          try {
            await call('sshkey.agentRemove', { name });
            await loadAgent();
            renderTab();
            notify(`已从 agent 移除 ${name}`);
          } catch (error) { notify(error.message, true); }
          return;
        }
        if (action === 'agent-remove-all') {
          if (!window.confirm('确定把 agent 里的钥匙全部移除吗？')) return;
          try {
            await call('sshkey.agentRemove', { all: true });
            await loadAgent();
            renderTab();
            notify('agent 里的钥匙已全部移除');
          } catch (error) { notify(error.message, true); }
          return;
        }
        if (action === 'known-remove') {
          const id = Number(actionEl.dataset.id);
          const line = (knownHosts.lines || []).find((item) => item.id === id);
          if (!line) return;
          const label = line.isHashed ? '这条哈希记录' : line.hosts.join('、');
          if (!window.confirm(`确定删掉 ${label} 的主机记录吗？`)) return;
          try {
            if (line.isHashed || !line.hosts.length) await call('sshkey.knownHosts.remove', { rawLine: line.raw });
            else await call('sshkey.knownHosts.remove', { host: line.hosts[0] });
            await loadHosts();
            renderTab();
            notify('已删除');
          } catch (error) { notify(error.message, true); }
          return;
        }
        if (action === 'authorized-remove') {
          const index = Number(actionEl.dataset.index);
          const key = (authorized.keys || [])[index];
          if (!key) return;
          if (!window.confirm(`确定移除「${key.comment || key.type}」这把钥匙吗？移除后对方就登不进来了。`)) return;
          try {
            await call('sshkey.authorizedRemove', { fingerprint: key.sha256, line: key.raw, lineNumber: key.lineNumber });
            await loadHosts();
            renderTab();
            notify('已移除');
          } catch (error) { notify(error.message, true); }
          return;
        }
      });

      ctx.listen(root, 'change', (event) => {
        if (event.target.id === 'ssh-probe-target') {
          probeTarget = event.target.value;
          const preset = PROBE_HOSTS[probeTarget] || PROBE_HOSTS.custom;
          probeHostValue = preset.host || '';
          probePort = preset.port || 22;
          if (probeTarget !== 'custom') probeUser = 'git';
          const hostInput = q('#ssh-probe-host');
          const portInput = q('#ssh-probe-port');
          const userInput = q('#ssh-probe-user');
          if (hostInput) hostInput.value = probeHostValue;
          if (portInput) portInput.value = String(probePort);
          if (userInput) userInput.value = probeUser;
          saveProbeState();
        }
        if (event.target.id === 'ssh-probe-key') { probeKey = event.target.value; saveProbeState(); }
        if (event.target.id === 'ssh-probe-host') { probeHostValue = event.target.value.trim(); saveProbeState(); }
        if (event.target.id === 'ssh-probe-port') { probePort = Number(event.target.value) || 22; saveProbeState(); }
        if (event.target.id === 'ssh-probe-user') { probeUser = event.target.value.trim() || 'git'; saveProbeState(); }
      });

      ctx.listen(root, 'input', (event) => {
        if (event.target.id === 'ssh-known-search') {
          hostQuery = event.target.value;
          const active = document.activeElement;
          renderHostsTab();
          const search = q('#ssh-known-search');
          if (search) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
          void active;
        } else if (['ssh-probe-host', 'ssh-probe-port', 'ssh-probe-user'].includes(event.target.id)) {
          if (event.target.id === 'ssh-probe-host') probeHostValue = event.target.value.trim();
          else if (event.target.id === 'ssh-probe-port') probePort = Number(event.target.value) || 22;
          else probeUser = event.target.value.trim() || 'git';
          saveProbeState();
        }
      });

      // 初始加载
      (async () => {
        try {
          await loadKeys();
          renderTab();
        } catch (error) {
          notify(error.message || String(error), true);
        }
      })();
    }
  });
})();
