(function () {
  function formatSize(size) {
    const value = Number(size) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }
  function formatTime(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function joinRemote(dir, name) {
    const base = String(dir || '.').replace(/\/+$/, '');
    if (!base || base === '.') return name;
    return `${base}/${name}`;
  }
  function remoteParent(dir) {
    const value = String(dir || '.').replace(/\/+$/, '') || '.';
    if (value === '.' || value === '/') return value;
    if (value === '~') return '.';
    const index = value.lastIndexOf('/');
    if (index < 0) return '.';
    if (index === 0) return '/';
    return value.slice(0, index);
  }
  function posixDirname(target) {
    const value = String(target || '');
    const index = value.lastIndexOf('/');
    if (index < 0) return '.';
    if (index === 0) return '/';
    return value.slice(0, index);
  }
  function baseName(target) {
    const value = String(target || '').replace(/\/+$/, '');
    const index = value.lastIndexOf('/');
    return index < 0 ? value : value.slice(index + 1);
  }

  Toolbox.registerTool({
    id: 'remote', group: '网络与远程', title: '远程终端',
    subtitle: '保存 SSH 主机、浏览器内终端与本地—远程双栏 SFTP。',
    mount(root, ctx) {
      const { esc } = ctx;
      const mainView = document.querySelector('main');
      if (mainView) mainView.classList.add('rt-main-fit');
      ctx.onCleanup(() => { if (mainView) mainView.classList.remove('rt-main-fit'); });
      root.innerHTML = `
        <div class="tb-page rt-page">
          <div id="rt-modal-mask" class="rt-modal-mask tb-hidden"></div>
          <div class="tb-card rt-topbar">
            <div class="rt-topbar-main">
              <h2>远程终端</h2>
              <span id="rt-current-host" class="tb-muted tb-small">未选择主机</span>
            </div>
            <div class="tb-inline rt-topbar-actions">
              <label class="rt-host-pick">主机
                <select id="rt-host-select" aria-label="选择主机"><option value="">还没有主机</option></select>
              </label>
              <button id="rt-side-toggle" class="secondary" aria-expanded="false">主机与连接</button>
            </div>
          </div>
          <div class="rt-layout" id="rt-layout">
            <aside id="rt-side" class="tb-stack rt-side tb-hidden" role="dialog" aria-modal="true" aria-label="主机与连接">
              <div class="tb-card">
                <div class="tb-card-head"><h2>远程主机</h2><div class="tb-inline"><button id="rt-refresh" class="secondary mini">刷新</button><button id="rt-new-host" class="secondary mini">新建主机</button><button id="rt-side-close" class="secondary mini">关闭</button></div></div>
                <div id="rt-list" class="tb-list"></div>
              </div>
            <div class="tb-card">
              <h2 id="rt-form-title">添加主机</h2>
              <div class="tb-stack">
                <div class="tb-field-row">
                  <div class="tb-field"><label>名称</label><input id="rt-name" placeholder="例如 生产服务器"></div>
                  <div class="tb-field"><label>主机</label><input id="rt-host" placeholder="192.168.1.10 或 example.com"></div>
                  <div class="tb-field"><label>端口</label><input id="rt-port" type="number" value="22"></div>
                </div>
                <div class="tb-field-row">
                  <div class="tb-field"><label>用户名</label><input id="rt-user" placeholder="留空使用当前系统用户"></div>
                  <div class="tb-field"><label>认证方式</label><select id="rt-auth"><option value="password">密码</option><option value="key">私钥</option><option value="agent">SSH Agent</option></select></div>
                </div>
                <div class="tb-field" id="rt-keyfile-field"><label>私钥路径（留空尝试 ~/.ssh 默认密钥）</label><div class="tb-inline"><input id="rt-keyfile" placeholder="~/.ssh/id_ed25519（可留空）"><button id="rt-choose-key" class="secondary">选择</button></div></div>
                <div class="tb-field-row" id="rt-cred-row">
                  <div class="tb-field"><label>密码 / 备用密码</label><input id="rt-password" type="password" placeholder="密码会加密保存"></div>
                  <div class="tb-field"><label>私钥口令（可选）</label><input id="rt-passphrase" type="password" placeholder="私钥有口令时填写"></div>
                </div>
                <div id="rt-cred-hint" class="tb-note tb-hidden"></div>
                <div class="tb-field-row">
                  <div class="tb-field"><label>登录后命令（可选）</label><input id="rt-initial" placeholder="例如 bm；多行会逐行执行"></div>
                  <div class="tb-field"><label>备注（可选）</label><input id="rt-note" placeholder="这台主机用来做什么"></div>
                </div>
                <div class="tb-actions"><button id="rt-save">保存</button><button id="rt-cancel" class="secondary tb-hidden">取消编辑</button></div>
              </div>
            </div>
            </aside>
            <div class="tb-stack rt-main">
              <div class="tb-tabs-wrap">${ToolUI.seg('rt-mode', [['terminal', '终端'], ['files', '文件']], 'terminal')}</div>
              <div class="tb-card rt-terminal-card" id="rt-terminal-card">
              <div class="tb-card-head"><h2 id="rt-session-title">终端</h2><div class="tb-inline"><button id="rt-copy-screen" class="secondary">复制屏幕内容</button><button id="rt-reconnect" class="secondary" disabled>重连</button><button id="rt-disconnect" class="secondary danger" disabled>断开</button></div></div>
              <div id="rt-terminal" class="tb-terminal"></div>
              <div id="rt-status" class="tb-note tb-hidden"></div>
              <div class="tb-note">直接输入 · Tab 补全 · ↑↓ 历史 · Ctrl+C 中断</div>
            </div>
            <div id="rt-sftp" class="tb-card tb-hidden">
              <div class="tb-card-head"><h2>SFTP 文件</h2><div class="tb-inline"><button id="rt-sftp-refresh" class="secondary">刷新</button><button id="rt-newdir" class="secondary">新建目录</button><button id="rt-upload" class="secondary">上传</button><button id="rt-download" class="secondary">下载</button></div></div>
              <div class="rt-panes">
                <div class="rt-pane">
                  <div class="rt-pane-head"><strong>本地</strong><div class="tb-inline"><input id="rt-local-path" placeholder="本地路径"><button id="rt-local-go" class="secondary">前往</button><button id="rt-local-up" class="secondary">上级</button></div></div>
                  <div id="rt-local-list" class="tb-list rt-file-list"></div>
                </div>
                <div class="rt-pane">
                  <div class="rt-pane-head"><strong>远程</strong><div class="tb-inline"><input id="rt-sftp-path" placeholder="."><button id="rt-sftp-go" class="secondary">前往</button><button id="rt-sftp-up" class="secondary">上一级</button></div></div>
                  <div id="rt-sftp-list" class="tb-list rt-file-list"></div>
                </div>
              </div>
              <div id="rt-sftp-editor" class="rt-editor tb-hidden">
                <div class="tb-card-head">
                  <strong id="rt-sftp-editor-title">文件</strong>
                  <div class="tb-inline">
                    <button id="rt-sftp-save" class="secondary" disabled>保存</button>
                    <button id="rt-sftp-close" class="secondary">关闭</button>
                  </div>
                </div>
                <textarea id="rt-sftp-editor-text" class="tb-textarea" spellcheck="false" readonly></textarea>
                <div id="rt-sftp-editor-note" class="tb-note"></div>
              </div>
              <div class="tb-section-title" style="display:flex;align-items:center;justify-content:space-between;gap:8px">传输记录 <button type="button" id="rt-transfers-clear" class="secondary">清空</button></div>
              <div id="rt-transfers" class="tb-list"><div class="tb-empty">暂无传输</div></div>
            </div>
            </div>
          </div>
        </div>`;

      let servers = [];
      let editing = null;
      let sessionId = null;
      let term = null;
      let fit = null;
      let resizeHandler = null;
      let sftpPath = '.';
      let localPath = null;
      let localItems = [];
      let remoteItems = [];
      let selectedLocal = null;
      let selectedRemotePath = null;
      let selectedServerID = null;
      let connectedServer = null;
      let connecting = false;
      let initialized = false;
      let editorPath = null;
      let editorReadOnly = false;
      const transfers = new Map();
      const statusEl = ctx.q('#rt-status');

      let modalOpen = false;
      function openHostModal(open) {
        modalOpen = !!open;
        const modal = ctx.q('#rt-side');
        const mask = ctx.q('#rt-modal-mask');
        if (modal) modal.classList.toggle('tb-hidden', !modalOpen);
        if (mask) mask.classList.toggle('tb-hidden', !modalOpen);
        const toggle = ctx.q('#rt-side-toggle');
        if (toggle) {
          toggle.classList.toggle('active', modalOpen);
          toggle.setAttribute('aria-expanded', modalOpen ? 'true' : 'false');
        }
        if (modalOpen) {
          const close = ctx.q('#rt-side-close');
          if (close && typeof close.focus === 'function') close.focus();
        }
      }
      openHostModal(false);

      function setStatus(text, error) {
        statusEl.textContent = text;
        statusEl.className = `tb-note ${error ? 'tb-error' : ''}`;
        if (text) statusEl.classList.remove('tb-hidden'); else statusEl.classList.add('tb-hidden');
      }
      function selectedServer() {
        return servers.find((item) => item.id === selectedServerID) || null;
      }
      function updateSessionHeader() {
        const server = connectedServer || selectedServer();
        ctx.q('#rt-session-title').textContent = server ? `终端 · ${server.name}` : '终端';
        ctx.q('#rt-reconnect').disabled = !selectedServer() || connecting || !!(sessionId || connectedServer);
        const current = ctx.q('#rt-current-host');
        if (current) current.textContent = connectedServer ? `已连接：${connectedServer.name}` : (server ? `当前主机：${server.name}` : '未选择主机');
      }
      function persistPaths() {
        if (!initialized) return;
        ctx.call('remote.paths', { localPath: localPath || '', remotePath: sftpPath || '.' }).catch(() => {});
      }
      function selectServer(server) {
        selectedServerID = server?.id || null;
        renderList();
        updateSessionHeader();
        ctx.call('remote.select', { id: selectedServerID }).catch(() => {});
      }
      function renderHostSelect() {
        const select = ctx.q('#rt-host-select');
        if (!select) return;
        if (!servers.length) {
          select.innerHTML = '<option value="">还没有主机</option>';
          select.disabled = true;
          return;
        }
        select.disabled = false;
        select.innerHTML = servers.map((item) => `<option value="${esc(item.id)}">${esc(item.name)} · ${esc(item.host)}</option>`).join('');
        const wanted = selectedServerID || servers[0].id;
        select.value = servers.some((item) => item.id === wanted) ? wanted : servers[0].id;
      }
      function renderList() {
        renderHostSelect();
        const list = ctx.q('#rt-list');
        if (!servers.length) { list.innerHTML = '<div class="tb-empty">还没有保存主机</div>'; return; }
        list.innerHTML = servers.map((s) => {
          const active = s.id === editing?.id || s.id === selectedServerID ? 'active' : '';
          const user = s.username ? `${esc(s.username)}@` : '';
          const saved = `${s.authType}${s.hasPassword ? ' · 密码已存' : ''}${s.hasPassphrase ? ' · 口令已存' : ''}`;
          return `
          <div class="tb-item ${active}" data-id="${esc(s.id)}">
            <div class="grow">
              <div class="tb-item-title">${esc(s.name)}</div>
              <div class="tb-muted tb-small">${user}${esc(s.host)}:${esc(s.port)} · ${esc(saved)}${s.note ? ` · ${esc(s.note)}` : ''}</div>
              ${s.initialCommand ? `<div class="tb-muted tb-small">登录后命令：${esc(s.initialCommand)}</div>` : ''}
            </div>
            <div class="tb-inline">
              <button data-act="connect">连接</button>
              <button class="secondary" data-act="edit">编辑</button>
              <button class="secondary danger" data-act="remove">删除</button>
            </div>
          </div>`;
        }).join('');
      }
      function renderForm() {
        ctx.q('#rt-form-title').textContent = editing ? `编辑：${editing.name}` : '添加主机';
        ctx.q('#rt-cancel').classList.toggle('tb-hidden', !editing);
        const passwordInput = ctx.q('#rt-password');
        const passphraseInput = ctx.q('#rt-passphrase');
        const hint = ctx.q('#rt-cred-hint');
        if (editing) {
          ctx.q('#rt-name').value = editing.name; ctx.q('#rt-host').value = editing.host; ctx.q('#rt-port').value = editing.port;
          ctx.q('#rt-user').value = editing.username; ctx.q('#rt-auth').value = editing.authType;
          ctx.q('#rt-keyfile').value = editing.privateKeyPath || '';
          ctx.q('#rt-initial').value = editing.initialCommand || '';
          ctx.q('#rt-note').value = editing.note || '';
          passwordInput.value = ''; passphraseInput.value = '';
          passwordInput.placeholder = editing.hasPassword ? '已保存密码，留空表示不修改' : '密码会加密保存';
          passphraseInput.placeholder = editing.hasPassphrase ? '已保存口令，留空表示不修改' : '私钥有口令时填写';
          const hasSecret = editing.hasPassword || editing.hasPassphrase;
          hint.textContent = hasSecret ? '已保存的密码 / 口令会保留，只有填写新值才会覆盖。' : '';
          hint.classList.toggle('tb-hidden', !hasSecret);
        } else {
          ctx.q('#rt-name').value = ''; ctx.q('#rt-host').value = ''; ctx.q('#rt-port').value = '22';
          ctx.q('#rt-user').value = ''; ctx.q('#rt-auth').value = 'password';
          ctx.q('#rt-keyfile').value = '';
          ctx.q('#rt-initial').value = ''; ctx.q('#rt-note').value = '';
          passwordInput.value = ''; passphraseInput.value = '';
          passwordInput.placeholder = '密码会加密保存';
          passphraseInput.placeholder = '私钥有口令时填写';
          hint.textContent = '';
          hint.classList.add('tb-hidden');
        }
        updateAuthUi();
      }
      function updateAuthUi() {
        const auth = ctx.q('#rt-auth').value;
        const keyField = ctx.q('#rt-keyfile-field');
        const keyInput = ctx.q('#rt-keyfile');
        keyInput.disabled = auth !== 'key';
        keyField.style.opacity = auth === 'key' ? 1 : 0.45;
        const passwordInput = ctx.q('#rt-password');
        const passphraseInput = ctx.q('#rt-passphrase');
        const hint = ctx.q('#rt-cred-hint');
        passwordInput.disabled = auth === 'agent';
        passphraseInput.disabled = auth !== 'key';
        ctx.q('#rt-cred-row').style.opacity = auth === 'agent' ? 0.45 : 1;
        if (auth === 'agent') passwordInput.placeholder = 'SSH Agent 认证无需密码';
        else if (auth === 'key') passwordInput.placeholder = editing?.hasPassword ? '已保存备用密码，留空表示不修改' : '可选：密钥认证失败时尝试的备用密码';
        else passwordInput.placeholder = editing?.hasPassword ? '已保存密码，留空表示不修改' : '密码会加密保存';
        passphraseInput.placeholder = editing?.hasPassphrase ? '已保存口令，留空表示不修改' : '私钥有口令时填写';
        if (editing) {
          const parts = [];
          if (editing.hasPassword) parts.push(auth === 'key' ? '已保存备用密码：私钥认证失败时会自动尝试。' : '已保存密码。');
          if (editing.hasPassphrase) parts.push('已保存私钥口令。');
          if (parts.length) {
            hint.textContent = `${parts.join(' ')}留空表示不修改。`;
            hint.classList.remove('tb-hidden');
          } else {
            hint.textContent = '';
            hint.classList.add('tb-hidden');
          }
        }
      }
      async function load() {
        try {
          const result = await ctx.call('remote.list');
          servers = result.servers || [];
          selectedServerID = servers.some((item) => item.id === result.selectedID) ? result.selectedID : null;
          if (!initialized) {
            initialized = true;
            if (result.lastLocalPath) localPath = result.lastLocalPath;
            if (result.lastRemotePath) sftpPath = result.lastRemotePath || '.';
            ctx.q('#rt-local-path').value = localPath || '';
            ctx.q('#rt-sftp-path').value = sftpPath || '.';
          }
          renderList();
          updateSessionHeader();
        }
        catch (error) { ctx.notify(error.message, true); }
      }

      function renderTransfers() {
        const list = ctx.q('#rt-transfers');
        const items = Array.from(transfers.values()).slice(-30).reverse();
        if (!items.length) { list.innerHTML = '<div class="tb-empty">暂无传输</div>'; return; }
        list.innerHTML = items.map((item) => {
          const percent = Math.round(Math.max(0, Math.min(1, Number(item.progress) || 0)) * 100);
          const failed = String(item.state || '').startsWith('失败');
          const done = item.state === '完成';
          const label = item.direction === 'upload'
            ? `上传：${baseName(item.localPath)} → ${item.remotePath || ''}`
            : `下载：${item.remotePath || ''} → ${item.localPath || ''}`;
          return `<div class="tb-item rt-transfer">
            <div class="grow">
              <div class="tb-item-title tb-break">${esc(label)}</div>
              <div class="tb-progress"><span style="width:${percent}%"></span></div>
              <div class="tb-muted tb-small ${failed ? 'tb-error' : done ? 'tb-success' : ''}">${esc(item.state || '等待')} · ${percent}%</div>
            </div>
          </div>`;
        }).join('');
      }

      function renderLocal() {
        const list = ctx.q('#rt-local-list');
        if (!localItems.length) { list.innerHTML = '<div class="tb-empty">空目录</div>'; return; }
        list.innerHTML = localItems.map((item) => `
          <div class="tb-item rt-file ${item.path === selectedLocal ? 'active' : ''}" data-local-path="${esc(item.path)}" data-kind="${item.isDirectory ? 'dir' : 'file'}">
            <div class="grow">
              <div class="tb-item-title">${item.isDirectory ? '📁 ' : '📄 '}${esc(item.name)}</div>
              <div class="tb-muted tb-small">${item.isDirectory ? '文件夹' : formatSize(item.size)} · ${formatTime(item.mtime)}</div>
            </div>
            <div class="tb-inline">
              ${item.isDirectory
                ? '<button class="secondary tb-small" data-local-act="open">打开</button>'
                : '<button class="secondary tb-small" data-local-act="upload">上传</button>'}
            </div>
          </div>`).join('');
      }
      function renderRemote() {
        const list = ctx.q('#rt-sftp-list');
        if (!remoteItems.length) { list.innerHTML = '<div class="tb-empty">空目录</div>'; return; }
        list.innerHTML = remoteItems.map((item) => {
          const active = item.path === selectedRemotePath ? 'active' : '';
          const tag = item.isSymlink ? '🔗 ' : item.isDirectory ? '📁 ' : '📄 ';
          const meta = `${formatSize(item.size)} · ${formatTime(item.mtime)}${item.permissions ? ` · ${item.permissions}` : ''}`;
          return `<div class="tb-item rt-file ${active}" data-remote-name="${esc(item.name)}" data-remote-path="${esc(item.path)}" data-kind="${item.isDirectory ? 'dir' : 'file'}">
            <div class="grow">
              <div class="tb-item-title">${tag}${esc(item.name)}</div>
              <div class="tb-muted tb-small tb-mono">${esc(meta)}</div>
            </div>
            <div class="tb-inline">
              ${item.isDirectory
                ? '<button class="secondary tb-small" data-remote-act="open">打开</button>'
                : '<button class="secondary tb-small" data-remote-act="read">编辑</button>'}
              <button class="secondary tb-small" data-remote-act="download">下载</button>
              <button class="secondary tb-small" data-remote-act="rename">重命名</button>
              <button class="secondary danger tb-small" data-remote-act="remove">删除</button>
            </div>
          </div>`;
        }).join('');
      }
      function remoteItem(target) {
        return remoteItems.find((item) => item.path === target) || null;
      }

      async function loadLocal(target) {
        const list = ctx.q('#rt-local-list');
        list.innerHTML = '<div class="tb-empty">读取中…</div>';
        try {
          const result = await ctx.call('remote.local.list', target ? { path: target } : {});
          localPath = result.path;
          ctx.q('#rt-local-path').value = localPath;
          localItems = result.items;
          if (selectedLocal && !localItems.some((item) => item.path === selectedLocal)) selectedLocal = null;
          renderLocal();
          persistPaths();
        } catch (error) {
          list.innerHTML = `<div class="tb-error">${esc(error.message)}</div>`;
        }
      }
      async function loadRemote(target) {
        if (!sessionId) return;
        const list = ctx.q('#rt-sftp-list');
        list.innerHTML = '<div class="tb-empty">读取中…</div>';
        try {
          const path = target || sftpPath || '.';
          const result = await ctx.call('remote.sftp.list', { sessionId, path });
          sftpPath = result.path;
          ctx.q('#rt-sftp-path').value = sftpPath;
          remoteItems = [...result.items].sort((a, b) => (a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1));
          if (selectedRemotePath && !remoteItems.some((item) => item.path === selectedRemotePath)) selectedRemotePath = null;
          renderRemote();
          persistPaths();
        } catch (error) {
          list.innerHTML = `<div class="tb-error">${esc(error.message)}</div>`;
        }
      }
      async function showSftp() {
        if (!sessionId) return;
        await loadLocal(localPath || undefined);
        await loadRemote(sftpPath || '.');
      }
      async function uploadPath(target) {
        if (!sessionId) return;
        try {
          const result = await ctx.call('remote.local.upload', { sessionId, localPath: target, remoteDir: sftpPath });
          ctx.notify(`已上传到 ${result.path}`);
          await loadRemote(sftpPath);
        } catch (error) { ctx.notify(error.message, true); }
      }
      async function downloadPath(target) {
        if (!sessionId) return;
        if (!localPath) await loadLocal();
        try {
          const result = await ctx.call('remote.sftp.download', { sessionId, remotePath: target, localDir: localPath || '' });
          ctx.notify(`已下载到 ${result.localPath}`);
          await loadLocal(localPath);
        } catch (error) { ctx.notify(error.message, true); }
      }
      async function previewFile(item) {
        const editor = ctx.q('#rt-sftp-editor');
        const textarea = ctx.q('#rt-sftp-editor-text');
        const note = ctx.q('#rt-sftp-editor-note');
        const saveBtn = ctx.q('#rt-sftp-save');
        editor.classList.remove('tb-hidden');
        ctx.q('#rt-sftp-editor-title').textContent = `编辑 · ${item.name}`;
        textarea.value = '';
        textarea.readOnly = true;
        saveBtn.disabled = true;
        editorPath = item.path;
        editorReadOnly = true;
        note.className = 'tb-note';
        note.textContent = '读取中…';
        try {
          const result = await ctx.call('remote.sftp.read', { sessionId, path: item.path });
          if (editorPath !== item.path) return;
          const binary = String(result.content).includes('\u0000');
          const readOnly = !!result.truncated || binary;
          editorReadOnly = readOnly;
          textarea.value = result.content;
          textarea.readOnly = readOnly;
          saveBtn.disabled = readOnly;
          if (binary) {
            note.className = 'tb-note';
            note.textContent = '这是二进制或不可编辑的文件，只能查看，不能保存。';
          } else if (result.truncated) {
            note.className = 'tb-note tb-error';
            note.textContent = `文件较大（${formatSize(result.size)}），仅显示前 512KB，只能查看，不能直接编辑保存。`;
          } else {
            note.className = 'tb-note';
            note.textContent = `可编辑文本（${formatSize(result.size)}），保存后写回远程文件。`;
          }
        } catch (error) {
          if (editorPath !== item.path) return;
          editorReadOnly = true;
          saveBtn.disabled = true;
          note.className = 'tb-note tb-error';
          note.textContent = `错误：${error.message}`;
        }
      }
      function closeRemoteEditor() {
        ctx.q('#rt-sftp-editor').classList.add('tb-hidden');
        ctx.q('#rt-sftp-editor-text').value = '';
        editorPath = null;
        editorReadOnly = true;
        ctx.q('#rt-sftp-save').disabled = true;
      }
      async function saveRemoteEditor() {
        if (!sessionId || !editorPath || editorReadOnly) return;
        const saveBtn = ctx.q('#rt-sftp-save');
        const note = ctx.q('#rt-sftp-editor-note');
        saveBtn.disabled = true;
        try {
          await ctx.call('remote.sftp.write', { sessionId, path: editorPath, content: ctx.q('#rt-sftp-editor-text').value });
          ctx.notify('远程文件已保存');
          note.className = 'tb-note tb-success';
          note.textContent = '已保存。';
          await loadRemote(sftpPath);
        } catch (error) {
          note.className = 'tb-note tb-error';
          note.textContent = `保存失败：${error.message}`;
          ctx.notify(error.message, true);
        } finally {
          saveBtn.disabled = editorReadOnly;
        }
      }
      async function createRemoteDirectory() {
        if (!sessionId) return;
        const name = window.prompt('新建远程目录名称');
        if (!name || !name.trim()) return;
        try {
          await ctx.call('remote.sftp.mkdir', { sessionId, path: joinRemote(sftpPath, name.trim()) });
          ctx.notify('目录已创建');
          await loadRemote(sftpPath);
        } catch (error) { ctx.notify(error.message, true); }
      }
      async function renameRemote(item) {
        if (!sessionId) return;
        const next = window.prompt('重命名', item.name);
        if (!next || !next.trim() || next.trim() === item.name) return;
        try {
          const parent = posixDirname(item.path);
          const to = parent === '.' ? next.trim() : joinRemote(parent, next.trim());
          await ctx.call('remote.sftp.rename', { sessionId, from: item.path, to });
          ctx.notify('已重命名');
          await loadRemote(sftpPath);
        } catch (error) { ctx.notify(error.message, true); }
      }
      async function removeRemote(item) {
        if (!sessionId) return;
        const kind = item.isDirectory ? '目录' : '文件';
        const extra = item.isDirectory ? '（会递归删除其中的内容）' : '';
        if (!window.confirm(`删除远程${kind} ${item.name}？${extra}`)) return;
        try {
          await ctx.call('remote.sftp.remove', { sessionId, path: item.path, isDirectory: item.isDirectory });
          ctx.notify('已删除');
          await loadRemote(sftpPath);
        } catch (error) { ctx.notify(error.message, true); }
      }

      function ensureTerminal() {
        if (term) return;
        const container = ctx.q('#rt-terminal');
        container.innerHTML = '';
        const TerminalCtor = window.Terminal;
        term = new TerminalCtor({ cursorBlink: true, fontSize: 13, fontFamily: 'Menlo, Monaco, monospace', theme: { background: '#141416', foreground: '#e5e5ea', cursor: '#0a84ff', selectionBackground: '#264f78' } });
        if (window.FitAddon && window.FitAddon.FitAddon) {
          fit = new window.FitAddon.FitAddon();
          term.loadAddon(fit);
        }
        term.open(container);
        term.onData((data) => { if (sessionId) ctx.call('remote.write', { sessionId, data }).catch(() => {}); });
        resizeHandler = () => { try { fit?.fit(); if (sessionId) ctx.call('remote.resize', { sessionId, cols: term.cols, rows: term.rows }).catch(() => {}); } catch { /* 忽略 */ } };
        window.addEventListener('resize', resizeHandler);
        if (typeof ResizeObserver === 'function') {
          let rafId = 0;
          const observer = new ResizeObserver(() => {
            cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => resizeHandler?.());
          });
          observer.observe(container);
          ctx.onCleanup(() => { cancelAnimationFrame(rafId); observer.disconnect(); });
        }
        resizeHandler();
      }
      ctx.onCleanup(() => {
        if (resizeHandler) window.removeEventListener('resize', resizeHandler);
        try { term?.dispose(); } catch { /* 忽略 */ }
        if (sessionId) ctx.call('remote.disconnect', { sessionId }).catch(() => {});
      });
      async function connect(server) {
        if (sessionId) { try { await ctx.call('remote.disconnect', { sessionId }); } catch { /* 忽略 */ } sessionId = null; }
        connectedServer = null;
        connecting = true;
        selectServer(server);
        const label = `${server.username ? `${server.username}@` : ''}${server.host}`;
        setStatus(`正在连接 ${label}…`);
        ensureTerminal();
        term.clear(); term.reset();
        updateSessionHeader();
        try {
          const result = await ctx.call('remote.connect', { id: server.id });
          sessionId = result.sessionId;
          connectedServer = server;
          connecting = false;
          ctx.q('#rt-disconnect').disabled = false;
          updateSessionHeader();
          setStatus('已连接');
          setTimeout(() => resizeHandler?.(), 100);
          selectedRemotePath = null;
          closeRemoteEditor();
          transfers.clear();
          renderTransfers();
          if (modalOpen) openHostModal(false);
          await showSftp();
          resizeHandler?.();
          setTimeout(() => resizeHandler?.(), 80);
        } catch (error) {
          connecting = false;
          setStatus(`连接失败：${error.message}`, true);
          sessionId = null;
          connectedServer = null;
          ctx.q('#rt-disconnect').disabled = true;
          updateSessionHeader();
        }
      }
      const off = ctx.onEvent('remote.event', (payload) => {
        if (!payload) return;
        if (payload.type === 'transfer') {
          if (sessionId && payload.sessionId === sessionId && payload.data) {
            transfers.set(payload.data.id, payload.data);
            renderTransfers();
          }
          return;
        }
        if (!sessionId || payload.sessionId !== sessionId) return;
        if (payload.type === 'data') {
          const raw = atob(payload.data || '');
          const bytes = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
          term?.write(bytes);
        } else if (payload.type === 'error') setStatus(`连接错误：${payload.data}`, true);
        else if (payload.type === 'banner') setStatus(`服务器公告：${payload.data}`);
        else if (payload.type === 'close') {
          setStatus('连接已断开'); sessionId = null; connectedServer = null;
          ctx.q('#rt-disconnect').disabled = true;
          closeRemoteEditor();
          updateSessionHeader();
        }
      });
      ctx.onCleanup(() => { if (typeof off === 'function') off(); });

      ctx.q('#rt-refresh').onclick = load;
      ctx.q('#rt-side-toggle').onclick = () => openHostModal(!modalOpen);
      ctx.q('#rt-side-close').onclick = () => openHostModal(false);
      ctx.q('#rt-modal-mask').addEventListener('click', () => openHostModal(false));
      ctx.listen(document, 'keydown', (event) => { if (event.key === 'Escape' && modalOpen) openHostModal(false); });
      ctx.q('#rt-new-host').onclick = () => {
        editing = null;
        renderForm();
        renderList();
        const nameInput = ctx.q('#rt-name');
        if (nameInput) nameInput.focus();
      };
      ctx.q('#rt-host-select').addEventListener('change', (event) => {
        const server = servers.find((item) => item.id === event.target.value);
        if (!server) return;
        selectServer(server);
        connect(server);
      });
      ctx.q('#rt-list').addEventListener('click', async (event) => {
        const item = event.target.closest('[data-id]');
        const act = event.target.closest('[data-act]');
        if (!item) return;
        const server = servers.find((s) => s.id === item.dataset.id);
        if (!server) return;
        if (!act) { selectServer(server); return; }
        if (act.dataset.act === 'connect') connect(server);
        if (act.dataset.act === 'edit') { editing = server; renderForm(); renderList(); }
        if (act.dataset.act === 'remove') {
          if (!window.confirm(`删除 ${server.name}？`)) return;
          try {
            const result = await ctx.call('remote.remove', { id: server.id });
            servers = result.servers;
            selectedServerID = servers.some((entry) => entry.id === result.selectedID) ? result.selectedID : null;
            if (editing?.id === server.id) { editing = null; renderForm(); }
            if (connectedServer?.id === server.id) {
              sessionId = null; connectedServer = null;
              ctx.q('#rt-disconnect').disabled = true;
              closeRemoteEditor();
              setStatus('已断开');
            }
            renderList();
            updateSessionHeader();
          }
          catch (error) { ctx.notify(error.message, true); }
        }
      });
      ctx.q('#rt-cancel').onclick = () => { editing = null; renderForm(); renderList(); };
      ctx.q('#rt-auth').onchange = updateAuthUi;
      ctx.q('#rt-choose-key').onclick = async () => {
        const picked = await window.sera.chooseSSHKey?.();
        if (picked) ctx.q('#rt-keyfile').value = picked;
      };
      ctx.q('#rt-save').onclick = async () => {
        try {
          const passwordValue = ctx.q('#rt-password').value;
          const passphraseValue = ctx.q('#rt-passphrase').value;
          const payload = {
            id: editing?.id, name: ctx.q('#rt-name').value, host: ctx.q('#rt-host').value, port: Number(ctx.q('#rt-port').value),
            username: ctx.q('#rt-user').value, authType: ctx.q('#rt-auth').value, privateKeyPath: ctx.q('#rt-keyfile').value,
            initialCommand: ctx.q('#rt-initial').value, note: ctx.q('#rt-note').value
          };
          // 编辑时留空不覆盖已保存的凭据；只有输入了新值才提交。
          if (!editing) {
            payload.password = passwordValue;
            payload.passphrase = passphraseValue;
          } else {
            if (passwordValue) payload.password = passwordValue;
            if (passphraseValue) payload.passphrase = passphraseValue;
          }
          const result = await ctx.call('remote.save', payload);
          servers = result.servers;
          if (result.selectedID !== undefined) selectedServerID = result.selectedID;
          editing = null; renderForm(); renderList(); updateSessionHeader(); ctx.notify('主机已保存');
        } catch (error) { ctx.notify(error.message, true); }
      };
      ctx.q('#rt-disconnect').onclick = async () => {
        if (sessionId) { try { await ctx.call('remote.disconnect', { sessionId }); } catch { /* 忽略 */ } }
        sessionId = null; connectedServer = null; ctx.q('#rt-disconnect').disabled = true;
        setStatus('已断开');
        closeRemoteEditor(); updateSessionHeader();
      };
      ctx.q('#rt-reconnect').onclick = () => {
        const server = selectedServer();
        if (server && !sessionId) connect(server);
      };
      ctx.q('#rt-copy-screen').onclick = () => {
        const buffer = term?.buffer?.active;
        if (!buffer) { ctx.notify('还没有终端内容', true); return; }
        const lines = [];
        for (let i = 0; i < buffer.length; i += 1) {
          const line = buffer.getLine(i);
          if (line) lines.push(line.translateToString(true));
        }
        const text = lines.join('\n').replace(/\s+$/g, '');
        ctx.copyText(text, '已复制终端可见内容');
      };
      let rtMode = 'terminal';
      function setRtMode(mode) {
        rtMode = mode === 'files' ? 'files' : 'terminal';
        ctx.q('#rt-terminal-card')?.classList.toggle('tb-hidden', rtMode !== 'terminal');
        ctx.q('#rt-sftp')?.classList.toggle('tb-hidden', rtMode !== 'files');
        for (const button of root.querySelectorAll('#rt-mode button')) button.classList.toggle('active', button.dataset.value === rtMode);
        if (rtMode === 'files') {
          if (sessionId) showSftp().catch(() => {});
        } else {
          resizeHandler?.();
        }
      }
      ToolUI.bindSeg(root, 'rt-mode', (value) => setRtMode(value));
      setRtMode('terminal');
      ctx.q('#rt-transfers-clear').onclick = () => { transfers.clear(); renderTransfers(); ctx.notify('传输记录已清空'); };
      ctx.q('#rt-sftp-save').onclick = saveRemoteEditor;
      ctx.q('#rt-sftp-close').onclick = closeRemoteEditor;
      ctx.q('#rt-sftp-refresh').onclick = () => { if (sessionId) { loadRemote(sftpPath); loadLocal(localPath); } };
      ctx.q('#rt-local-go').onclick = () => loadLocal(ctx.q('#rt-local-path').value.trim() || undefined);
      ctx.q('#rt-local-up').onclick = () => {
        if (!localPath) return;
        const parent = localPath.replace(/[\\/]+$/, '');
        const index = Math.max(parent.lastIndexOf('/'), parent.lastIndexOf('\\'));
        if (index <= 0) return;
        loadLocal(parent.slice(0, index));
      };
      ctx.q('#rt-sftp-go').onclick = () => { sftpPath = ctx.q('#rt-sftp-path').value.trim() || '.'; loadRemote(sftpPath); };
      ctx.q('#rt-sftp-up').onclick = () => { sftpPath = remoteParent(sftpPath); ctx.q('#rt-sftp-path').value = sftpPath; loadRemote(sftpPath); };
      ctx.q('#rt-newdir').onclick = createRemoteDirectory;
      ctx.q('#rt-upload').onclick = () => {
        if (!sessionId) { ctx.notify('请先连接远程主机', true); return; }
        if (!selectedLocal) { ctx.notify('请先在本地栏选择一个文件或文件夹', true); return; }
        uploadPath(selectedLocal);
      };
      ctx.q('#rt-download').onclick = () => {
        if (!sessionId) { ctx.notify('请先连接远程主机', true); return; }
        if (!selectedRemotePath) { ctx.notify('请先在远程栏选择一个文件或文件夹', true); return; }
        downloadPath(selectedRemotePath);
      };
      ctx.q('#rt-local-path').addEventListener('keydown', (event) => { if (event.key === 'Enter') { loadLocal(ctx.q('#rt-local-path').value.trim() || undefined); } });
      ctx.q('#rt-sftp-path').addEventListener('keydown', (event) => { if (event.key === 'Enter') { sftpPath = ctx.q('#rt-sftp-path').value.trim() || '.'; loadRemote(sftpPath); } });
      ctx.q('#rt-local-list').addEventListener('click', (event) => {
        const row = event.target.closest('[data-local-path]');
        if (!row) return;
        const item = localItems.find((entry) => entry.path === row.dataset.localPath);
        if (!item) return;
        selectedLocal = item.path;
        renderLocal();
        const act = event.target.closest('[data-local-act]');
        if (!act) return;
        if (act.dataset.localAct === 'open') loadLocal(item.path);
        else if (act.dataset.localAct === 'upload') uploadPath(item.path);
      });
      ctx.q('#rt-local-list').addEventListener('dblclick', (event) => {
        const row = event.target.closest('[data-local-path]');
        if (!row || row.dataset.kind !== 'dir') return;
        loadLocal(row.dataset.localPath);
      });
      ctx.q('#rt-sftp-list').addEventListener('click', (event) => {
        const row = event.target.closest('[data-remote-path]');
        if (!row) return;
        const item = remoteItem(row.dataset.remotePath);
        if (!item) return;
        selectedRemotePath = item.path;
        renderRemote();
        const act = event.target.closest('[data-remote-act]');
        if (!act) return;
        if (act.dataset.remoteAct === 'open') loadRemote(item.path);
        else if (act.dataset.remoteAct === 'read') previewFile(item);
        else if (act.dataset.remoteAct === 'download') downloadPath(item.path);
        else if (act.dataset.remoteAct === 'rename') renameRemote(item);
        else if (act.dataset.remoteAct === 'remove') removeRemote(item);
      });
      ctx.q('#rt-sftp-list').addEventListener('dblclick', (event) => {
        const row = event.target.closest('[data-remote-path]');
        if (!row) return;
        const item = remoteItem(row.dataset.remotePath);
        if (!item) return;
        if (item.isDirectory) loadRemote(item.path);
        else previewFile(item);
      });

      (async () => { renderForm(); await load(); })();
    }
  });
})();
