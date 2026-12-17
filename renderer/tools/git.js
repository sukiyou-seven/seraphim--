// Git 工具：仓库、克隆、SSH 密钥、平台账号。
(function () {
  if (!document.getElementById('tb-ssh-git-css')) {
    const link = document.createElement('link');
    link.id = 'tb-ssh-git-css';
    link.rel = 'stylesheet';
    link.href = 'tools/tool-ssh-git.css';
    document.head.appendChild(link);
  }

  const SSH_HOSTS = [
    ['github.com', 'GitHub'],
    ['gitee.com', 'Gitee'],
    ['gitlab.com', 'GitLab'],
    ['bitbucket.org', 'Bitbucket'],
    ['custom', '自定义平台']
  ];

  function formatDate(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    return date.toLocaleString('zh-CN', { hour12: false });
  }

  function strengthTitle(info) {
    const type = String(info?.type || '').replace(/^ssh-/, '').replace(/^ecdsa-sha2-/, 'ECDSA ');
    const title = type.toUpperCase() || '未知';
    return info?.bits ? `${title} · ${info.bits} 位` : title;
  }

  function statusLabel(code) {
    const map = { M: '修改', A: '新增', D: '删除', R: '重命名', C: '复制', U: '冲突', '?': '未跟踪' };
    return map[code] || code;
  }

  function statusText(status) {
    if (!status) return '';
    const parts = [];
    if (status.ahead) parts.push(`领先远程 ${status.ahead} 个提交`);
    if (status.behind) parts.push(`落后远程 ${status.behind} 个提交`);
    return parts.length ? parts.join('，') : '和远程同步';
  }

  window.Toolbox.registerTool({
    id: 'git',
    group: '开发与计算',
    title: 'Git 工具',
    subtitle: '仓库状态、提交推送与平台账号',
    mount(root, ctx) {
      const { esc, call, copyText, notify } = ctx;
      const q = (selector) => root.querySelector(selector);
      const value = (selector) => {
        const element = q(selector);
        return element ? element.value : '';
      };
      const ToolUI = window.ToolUI;

      let tab = 'repo';
      let dir = '';
      try { dir = localStorage.getItem('seraphim.git.dir') || ''; } catch { dir = ''; }
      let repo = null;
      let branches = [];
      let log = [];
      let identity = null;
      let diffText = '';
      let task = null;
      let accounts = [];
      let gitSsh = null;
      let sshResult = null;
      let sshHost = 'github.com';
      let sshCustomHost = '';
      let sshKeyChoice = '';
      let accHost = 'github.com';
      let cloneUrl = '';
      let cloneParent = '';
      let cloneInfo = null;
      let cloneSuggestion = null;
      let cloneDir = '';
      let cloneShallow = true;
      let cloneDone = null;
      let cloneSeq = 0;
      let cloneDebounce = null;
      let gitAvailable = null;
      const CLONE_STORAGE = 'seraphim.git.clone';
      try {
        const saved = JSON.parse(localStorage.getItem(CLONE_STORAGE) || 'null');
        if (saved && typeof saved === 'object') {
          if (typeof saved.url === 'string') cloneUrl = saved.url;
          if (typeof saved.parent === 'string') cloneParent = saved.parent;
          if (typeof saved.shallow === 'boolean') cloneShallow = saved.shallow;
        }
      } catch { /* 忽略损坏的旧参数 */ }

      root.innerHTML = `
        <div class="tb-page git-page">
          <div class="tb-card git-repo-drop" id="git-repo-drop">
            <div class="tb-card-head">
              <div>
                <h2>仓库位置</h2>
                <div class="tb-note">选一个本地 Git 仓库，下面的状态和操作都以它为准。</div>
              </div>
              <div class="tb-actions">
                <button type="button" id="git-browse" class="secondary">选择目录</button>
                <button type="button" id="git-open" class="secondary">在访达中显示</button>
                <button type="button" id="git-refresh" class="secondary">刷新</button>
              </div>
            </div>
            <input id="git-dir" class="tb-full" placeholder="/Users/you/code/project" value="${esc(dir)}" />
            <div class="tb-note git-drop-hint">也可以把 Git 仓库文件夹直接拖到这里。</div>
          </div>
          <div class="tb-card tb-hidden" id="git-missing-banner"></div>
          <div class="tb-tabs-wrap">${ToolUI.seg('git-tabs', [
            ['repo', '仓库'],
            ['clone', '克隆'],
            ['ssh', 'SSH 密钥'],
            ['accounts', '平台账号']
          ], 'repo')}</div>
          <div id="git-panel"></div>
        </div>`;

      async function withButton(button, runner) {
        if (!button) return runner();
        const label = button.textContent;
        button.disabled = true;
        button.textContent = '处理中…';
        return Promise.resolve().then(runner).finally(() => {
          button.disabled = false;
          button.textContent = label;
        });
      }

      function saveCloneParams() {
        try {
          localStorage.setItem(CLONE_STORAGE, JSON.stringify({
            url: cloneUrl,
            parent: cloneParent,
            shallow: cloneShallow
          }));
        } catch { /* 忽略 */ }
      }

      async function readClipboardText() {
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
            const text = await navigator.clipboard.readText();
            if (text) return String(text);
          }
        } catch { /* 继续尝试主进程剪贴板 */ }
        try {
          const result = await call('image.pasteText');
          return String(result?.text || '');
        } catch {
          return '';
        }
      }

      async function fillCloneFromClipboard(silent) {
        if (cloneUrl.trim()) return false;
        const text = (await readClipboardText()).trim();
        if (!text) {
          if (!silent) notify('剪贴板里没有文本', true);
          return false;
        }
        let info = null;
        try { info = await call('git.parseUrl', { url: text }); } catch { info = null; }
        if (!info || !info.ok) {
          if (!silent) notify(info?.error || '剪贴板里不是仓库地址', true);
          return false;
        }
        if (cloneUrl.trim()) return false;
        cloneUrl = text;
        const input = q('#git-clone-url');
        if (input) input.value = text;
        saveCloneParams();
        await refreshCloneInfo();
        if (!silent) notify('已从剪贴板填入仓库地址');
        return true;
      }

      function fileUrlToPath(uri) {
        try {
          const url = new URL(uri);
          if (url.protocol !== 'file:') return '';
          let pathname = decodeURIComponent(url.pathname);
          if (/^\/[A-Za-z]:/.test(pathname)) pathname = pathname.slice(1);
          return pathname.replace(/\/+$/, '') || '/';
        } catch {
          return '';
        }
      }

      function pathFromDrop(dataTransfer) {
        if (!dataTransfer) return '';
        const uris = String(dataTransfer.getData?.('text/uri-list') || '')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith('#'));
        if (uris.length) {
          const path = fileUrlToPath(uris[0]);
          if (path) return path;
        }
        const plain = String(dataTransfer.getData?.('text/plain') || '').trim();
        if (plain && !plain.includes('\n')) {
          if (plain.startsWith('file://')) {
            const path = fileUrlToPath(plain);
            if (path) return path;
          } else if (/^(\/|[A-Za-z]:[\\/])/.test(plain)) {
            return plain;
          }
        }
        for (const file of Array.from(dataTransfer.files || [])) {
          if (file?.path) return file.path;
        }
        return '';
      }

      function setDropActive(active) {
        const page = q('.git-page');
        if (page) page.classList.toggle('git-drop-active', !!active);
      }

      // ---------- 任务与进度 ----------
      function taskStatus(t) {
        if (!t) return '';
        if (t.status === '进行中') return `${t.label}中…`;
        if (t.status === '已取消') return `${t.label}已取消`;
        if (t.status === '失败') return `${t.label}失败：${String(t.error || '').split('\n')[0]}`;
        return `${t.label}完成`;
      }

      function taskHtml(kinds, prefix, emptyText) {
        if (!task || !kinds.includes(task.kind)) {
          return emptyText ? `<p class="tb-note ssh-gap-top">${esc(emptyText)}</p>` : '';
        }
        const state = task.status === '进行中' ? '' : (task.error ? 'bad' : task.status === '已取消' ? 'warn' : 'good');
        const logId = prefix === 'git-clone' ? 'git-clone-out' : 'git-task-log';
        return `
          <div class="ssh-task">
            <div class="tb-inline">
              <span class="tb-tag ${state}">${esc(taskStatus(task))}</span>
              <button type="button" id="${prefix}-cancel" class="mini secondary" ${task.busy ? '' : 'hidden'}>取消</button>
            </div>
            <div class="tb-progress ssh-gap-top"><span id="${prefix}-bar" style="width:${Math.max(0, Math.min(100, Number(task.percent) || 0))}%"></span></div>
            <div class="tb-output ssh-gap-top" id="${logId}">${esc((task.log || []).slice(-80).join('\n'))}</div>
          </div>`;
      }

      function updateTaskAreas() {
        const repoArea = q('#git-task-area');
        if (repoArea) repoArea.innerHTML = taskHtml(['push', 'pull'], 'git-task', '还没有进行中的操作。');
        const cloneArea = q('#git-clone-area');
        if (cloneArea) cloneArea.innerHTML = taskHtml(['clone'], 'git-clone', '');
        const cloneButton = q('#git-clone');
        if (cloneButton) {
          const busy = !!(task && task.kind === 'clone' && task.busy);
          cloneButton.disabled = busy;
          cloneButton.textContent = busy ? '正在克隆…' : '一键克隆';
        }
        const pushing = !!(task && ['push', 'pull'].includes(task.kind) && task.busy);
        for (const id of ['git-push', 'git-pull', 'git-pull-push']) {
          const button = q(`#${id}`);
          if (button) button.disabled = pushing;
        }
      }

      async function runTask(kind, label, action, payload, onDone) {
        if (task && task.busy) {
          notify('还有操作在跑，先等它结束或者取消它', true);
          return;
        }
        const id = `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        task = { id, kind, label, busy: true, status: '进行中', percent: 0, log: [], error: '' };
        updateTaskAreas();
        try {
          const result = await call(action, { ...payload, taskId: id });
          task.busy = false;
          task.status = '完成';
          task.percent = 100;
          if (onDone) await onDone(result);
          notify(`${label}完成`);
        } catch (error) {
          const message = error?.message || String(error);
          task.busy = false;
          if (message === '已取消') {
            task.status = '已取消';
            notify(`${label}已取消`);
          } else {
            task.status = '失败';
            task.error = message;
            notify(message, true);
          }
          if (kind === 'push' || kind === 'pull') {
            try { await refreshRepo(); } catch { /* 忽略 */ }
          }
        } finally {
          updateTaskAreas();
          if (kind === 'clone' && tab === 'clone') renderTab();
        }
      }

      async function cancelTask() {
        if (!task || !task.busy) return;
        try {
          await call('git.cancel', { taskId: task.id });
          notify('正在取消…');
        } catch (error) {
          notify(error.message || String(error), true);
        }
      }

      ctx.onEvent((name, data) => {
        if (name !== 'git.event' || !data || !task || data.taskId !== task.id) return;
        if (data.type === 'line') {
          const line = String(data.line || '');
          if (line) {
            task.log.push(line);
            if (task.log.length > 150) task.log.splice(0, task.log.length - 150);
          }
          if (typeof data.percent === 'number' && Number.isFinite(data.percent)) {
            task.percent = Math.max(Number(task.percent) || 0, data.percent);
          }
          updateTaskAreas();
        } else if (data.type === 'progress') {
          if (typeof data.percent === 'number' && Number.isFinite(data.percent)) {
            task.percent = Math.max(Number(task.percent) || 0, data.percent);
            updateTaskAreas();
          }
        } else if (data.type === 'done') {
          task.percent = 100;
          updateTaskAreas();
        }
      });

      // ---------- 仓库 ----------
      function applyDir(next) {
        dir = String(next || '').trim();
        try { localStorage.setItem('seraphim.git.dir', dir); } catch { /* 忽略 */ }
        const input = q('#git-dir');
        if (input) input.value = dir;
        task = null;
        return refreshRepo();
      }

      async function refreshRepo() {
        if (!dir) {
          repo = { isRepo: false, message: '先选一个目录' };
          branches = [];
          log = [];
          identity = null;
          if (tab === 'repo') renderTab();
          return;
        }
        try {
          const status = await call('git.status', { dir });
          repo = status;
          if (status && status.isRepo) {
            const [branchData, logData, identityData] = await Promise.all([
              call('git.branches', { dir }),
              call('git.log', { dir, limit: 15 }),
              call('git.identity', { dir })
            ]);
            branches = branchData.branches || [];
            log = logData.commits || [];
            identity = identityData;
          } else {
            branches = [];
            log = [];
            identity = null;
          }
        } catch (error) {
          repo = { isRepo: false, message: error.message || String(error) };
          notify(error.message || String(error), true);
        }
        if (tab === 'repo') renderTab();
      }

      function remoteFetchUrl() {
        const lines = repo?.remotes || [];
        const fetchLine = lines.find((line) => line.includes('(fetch)')) || lines[0] || '';
        const match = fetchLine.match(/^\S+\s+(\S+)\s+\(/);
        return match ? match[1] : '';
      }

      async function ensureIdentityForCommit() {
        if (!identity || !identity.needsIdentity) return true;
        const name = value('#git-id-name').trim();
        const email = value('#git-id-email').trim();
        if (!name || !email) {
          notify('先填一下提交身份的名字和邮箱', true);
          const input = q('#git-id-name') || q('#git-id-email');
          if (input) input.focus();
          return false;
        }
        try {
          const saved = await call('git.identity.save', { dir, name, email, scope: dir ? 'local' : 'global' });
          identity = saved;
          return true;
        } catch (error) {
          notify(error.message || String(error), true);
          return false;
        }
      }

      async function commitIfDirty() {
        const files = repo?.status?.files || [];
        if (!files.length) return true;
        const message = value('#git-commit-msg').trim();
        if (!message) {
          notify('先写一下这次改了什么，再推', true);
          const input = q('#git-commit-msg');
          if (input) input.focus();
          return false;
        }
        if (!(await ensureIdentityForCommit())) return false;
        try {
          await call('git.stage', { dir });
          const result = await call('git.commit', { dir, message });
          notify(result.shortHash ? `已提交 ${result.shortHash}` : '已提交');
          return true;
        } catch (error) {
          notify(error.message || String(error), true);
          return false;
        }
      }

      async function checkGitAvailability() {
        try {
          const info = await call('git.version');
          gitAvailable = !!(info && info.ok);
          const banner = q('#git-missing-banner');
          if (banner) {
            banner.classList.toggle('tb-hidden', gitAvailable);
            if (!gitAvailable) {
              banner.innerHTML = `<strong>找不到可用的 git 命令。</strong> <span class="tb-note">${esc(info?.message || '请先安装 Git，或确认 git 在 PATH 里')}。克隆、提交和推送都会用不了。</span>`;
            }
          }
        } catch (error) {
          gitAvailable = false;
          const banner = q('#git-missing-banner');
          if (banner) {
            banner.classList.remove('tb-hidden');
            banner.innerHTML = `<strong>找不到可用的 git 命令。</strong> <span class="tb-note">${esc(error?.message || String(error))}</span>`;
          }
        }
      }

      function renderAccountSummaryCard() {
        const sshKeys = gitSsh?.keys || [];
        const sshLabel = sshKeys.length ? `${sshKeys.length} 把 SSH 密钥` : '还没有 SSH 密钥';
        const accLabel = accounts.length ? `${accounts.length} 个平台账号` : '还没有平台账号';
        const hosts = accounts.map((account) => account.host).filter(Boolean).join('、');
        return `<details class="tb-card">
          <summary><strong>账号与密钥</strong> · ${esc(sshLabel)} · ${esc(accLabel)}</summary>
          <p class="tb-note">用 SSH 地址时，先把 SSH 公钥加到平台；用 HTTPS 地址时，在「平台账号」保存访问令牌。令牌只存在本机钥匙串里，不会出现在命令行参数中。</p>
          ${hosts ? `<div class="tb-note">已保存平台账号：${esc(hosts)}</div>` : ''}
          <div class="tb-actions ssh-gap-top">
            <button type="button" class="secondary" data-act="goto-ssh">管理 SSH 密钥</button>
            <button type="button" class="secondary" data-act="goto-accounts">管理平台账号</button>
          </div>
        </details>`;
      }

      function renderIdentityCard() {
        if (!identity) return '';
        const id = identity;
        const source = id.local?.name ? '仅此仓库' : (id.global?.name ? '全局设置' : '');
        const name = id.effective?.name || '';
        const email = id.effective?.email || '';
        return `
          <div class="tb-card" id="git-identity-card">
            <div class="tb-card-head">
              <h2>${id.needsIdentity ? '先留个名字' : '推送身份'}</h2>
              <span class="tb-pill">${id.needsIdentity ? '还没设置' : `${esc(name)} <${esc(email)}>`}${source ? ` · ${source}` : ''}</span>
            </div>
            <p class="tb-note">每次提交都会记下名字和邮箱，平台靠它认人。没有设置的话，git 会拒绝提交。</p>
            <div class="tb-field-row ssh-gap-top">
              <div class="tb-field">
                <label for="git-id-name">名字</label>
                <input id="git-id-name" value="${esc(id.local?.name || id.global?.name || '')}" placeholder="你的名字" />
              </div>
              <div class="tb-field">
                <label for="git-id-email">邮箱</label>
                <input id="git-id-email" value="${esc(id.local?.email || id.global?.email || '')}" placeholder="you@example.com" />
              </div>
            </div>
            <div class="tb-actions ssh-gap-top">
              <button type="button" id="git-id-save-global">记住（全局）</button>
              <button type="button" id="git-id-save-local" class="secondary" ${dir ? '' : 'disabled'}>只用于这个仓库</button>
            </div>
            <div class="tb-note ssh-gap-top">当前生效：${id.needsIdentity ? '还没有身份' : `${esc(name)} <${esc(email)}>`}${source ? `（来源：${source}）` : ''}</div>
          </div>`;
      }

      function renderRepoTab() {
        const panel = q('#git-panel');
        if (!panel) return;
        if (!dir) {
          panel.innerHTML = '<div class="tb-empty">先在上面的「仓库位置」里选一个目录。</div>';
          return;
        }
        if (!repo) {
          panel.innerHTML = '<div class="tb-empty">正在读取仓库状态…</div>';
          return;
        }
        if (!repo.isRepo) {
          panel.innerHTML = `
            <div class="tb-stack">
              <div class="tb-card">
                <h2>这里还不是 Git 仓库</h2>
                <p class="tb-note">${esc(repo.message || '这个目录里没有 .git。')}</p>
                <div class="tb-actions ssh-gap-top">
                  <button type="button" id="git-init">在这里建一个 Git 仓库</button>
                </div>
                <div class="tb-section-title">关联远程仓库（可选）</div>
                <div class="tb-inline">
                  <input id="git-remote-url" placeholder="git@github.com:you/repo.git" />
                  <button type="button" id="git-remote-save" class="secondary">保存远程</button>
                </div>
                <p class="tb-note ssh-gap-top">建好以后回到「仓库」页，就可以暂存、提交和推送了。</p>
              </div>
            </div>`;
          return;
        }
        const status = repo.status || { branch: '', ahead: 0, behind: 0, files: [], clean: true };
        const files = status.files || [];
        const fileRows = files.length ? files.map((file, index) => {
          const tag = file.untracked ? '未跟踪' : `${statusLabel(file.index)} / ${statusLabel(file.worktree)}`;
          const canStage = file.untracked || file.worktree !== ' ';
          const canUnstage = !file.untracked && file.index !== ' ';
          return `
            <div class="tb-item">
              <div class="grow">
                <div class="tb-inline">
                  <span class="tb-mono tb-break">${esc(file.path)}</span>
                  <span class="tb-tag">${esc(tag)}</span>
                </div>
              </div>
              <div class="tb-actions">
                ${canStage ? `<button type="button" class="mini secondary" data-act="stage" data-index="${index}">暂存</button>` : ''}
                ${canUnstage ? `<button type="button" class="mini secondary" data-act="unstage" data-index="${index}">取消暂存</button>` : ''}
                <button type="button" class="mini secondary" data-act="diff" data-index="${index}">看改动</button>
              </div>
            </div>`;
        }).join('') : '<div class="tb-empty">工作区是干净的，没有未提交的改动。</div>';
        const branchOptions = branches.map((branch) => `<option value="${esc(branch.name)}" ${branch.current ? 'selected' : ''}>${esc(branch.label || branch.name)}</option>`).join('');
        const logHtml = log.length ? log.map((commit) => `
          <div class="tb-item ssh-commit">
            <div class="grow">
              <div class="tb-inline">
                <strong class="tb-mono">${esc(commit.shortHash)}</strong>
                <span class="tb-break">${esc(commit.subject)}</span>
                ${commit.refs ? `<span class="tb-tag good">${esc(commit.refs)}</span>` : ''}
              </div>
              <div class="tb-small tb-muted">${esc(commit.author)} · ${esc(commit.date)}</div>
            </div>
          </div>`).join('') : '<div class="tb-empty">还没有提交记录。</div>';
        const taskArea = taskHtml(['push', 'pull'], 'git-task', '还没有进行中的操作。');
        panel.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <div class="tb-card-head">
                <div class="tb-inline">
                  <h2>仓库状态</h2>
                  <span class="tb-pill tb-mono">${esc(status.branch || '（没有分支）')}</span>
                  ${status.ahead ? `<span class="tb-tag good">领先 ${status.ahead}</span>` : ''}
                  ${status.behind ? `<span class="tb-tag warn">落后 ${status.behind}</span>` : ''}
                </div>
                <div class="tb-actions">
                  <button type="button" class="secondary mini" id="git-refresh-status">刷新</button>
                  <button type="button" class="secondary mini" data-act="open-browser">在浏览器打开</button>
                </div>
              </div>
              <p class="tb-note">${status.clean ? '工作区是干净的。' : `有 ${files.length} 个文件有改动。`} ${esc(statusText(status))}</p>
              <div class="ssh-gap-top" id="git-repo-meta"><span class="tb-small tb-muted tb-mono tb-break">${esc(repo.root || dir)}</span></div>
            </div>
            ${renderIdentityCard()}
            ${renderAccountSummaryCard()}
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>推送与拉取</h2>
                <div class="tb-actions">
                  <button type="button" id="git-pull" class="secondary" ${gitAvailable === false ? 'disabled' : ''}>拉取远程</button>
                  ${status.behind ? `<button type="button" id="git-pull-push" class="secondary" ${gitAvailable === false ? 'disabled' : ''}>先拉取远程的 ${status.behind} 个更新，再推</button>` : ''}
                  <button type="button" id="git-push" ${gitAvailable === false ? 'disabled' : ''}>推送</button>
                </div>
              </div>
              <p class="tb-note">有未提交改动时会先全部暂存并提交，再推送；推不上去时如果远程有你本地没有的提交，会先自动拉取一次再重试（只做快进合并，不会自动产生合并提交）。</p>
              <div id="git-task-area" class="ssh-gap-top">${taskArea}</div>
            </div>
            <div class="tb-split">
              <div class="tb-stack">
                <div class="tb-card">
                  <div class="tb-card-head">
                    <h2>改动</h2>
                    <div class="tb-actions">
                      <button type="button" id="git-stage-all" class="secondary mini" ${files.length ? '' : 'disabled'}>全部暂存</button>
                      <button type="button" id="git-unstage-all" class="secondary mini" ${files.length ? '' : 'disabled'}>全部取消暂存</button>
                    </div>
                  </div>
                  <div class="tb-list" id="git-files">${fileRows}</div>
                  <div class="tb-section-title">提交</div>
                  <textarea id="git-commit-msg" class="tb-textarea short" placeholder="这次改了什么？"></textarea>
                  <div class="tb-actions ssh-gap-top">
                    <button type="button" id="git-commit" ${gitAvailable === false ? 'disabled' : ''}>提交</button>
                  </div>
                  <div class="tb-section-title">改动内容</div>
                  <div id="git-diff" class="tb-output">${esc(diffText || '点「看改动」查看具体差异。')}</div>
                </div>
              </div>
              <div class="tb-card">
                <div class="tb-card-head">
                  <h2>分支与历史</h2>
                </div>
                <div class="tb-inline">
                  <select id="git-branches" class="tb-full">${branchOptions || '<option value="">（没有分支）</option>'}</select>
                  <button type="button" id="git-checkout" class="secondary">切换</button>
                </div>
                <div class="tb-inline ssh-gap-top">
                  <input id="git-newbranch" placeholder="新分支名" />
                  <button type="button" id="git-newbranch-btn" class="secondary">新建并切换</button>
                </div>
                <div class="tb-list ssh-gap-top" id="git-log">${logHtml}</div>
              </div>
            </div>
          </div>`;
      }

      // ---------- 克隆 ----------
      function scheduleCloneInfo() {
        if (cloneDebounce) clearTimeout(cloneDebounce);
        cloneDebounce = setTimeout(() => {
          cloneDebounce = null;
          refreshCloneInfo();
        }, 250);
      }

      async function refreshCloneInfo() {
        const seq = ++cloneSeq;
        const url = cloneUrl.trim();
        if (!url) {
          cloneInfo = null;
          cloneSuggestion = null;
          cloneDir = '';
          updateCloneInfoDom();
          return;
        }
        try {
          const info = await call('git.parseUrl', { url });
          if (seq !== cloneSeq) return;
          cloneInfo = info;
          if (info.ok) {
            const suggestion = await call('git.suggestDir', { url, parent: cloneParent || undefined });
            if (seq !== cloneSeq) return;
            cloneSuggestion = suggestion;
            cloneDir = suggestion.ok ? suggestion.dir : '';
            cloneInfo.exists = !!(suggestion && suggestion.exists);
          } else {
            cloneSuggestion = null;
            cloneDir = '';
          }
        } catch (error) {
          if (seq !== cloneSeq) return;
          cloneInfo = { ok: false, error: error.message || String(error) };
          cloneSuggestion = null;
          cloneDir = '';
        }
        updateCloneInfoDom();
      }

      function updateCloneInfoDom() {
        const infoBox = q('#git-clone-info');
        if (infoBox) {
          if (!cloneInfo) infoBox.innerHTML = '<span class="tb-small tb-muted">粘贴仓库地址后，这里会显示平台和仓库名。</span>';
          else if (!cloneInfo.ok) infoBox.innerHTML = `<span class="tb-error">${esc(cloneInfo.error || '这个地址看不懂')}</span>`;
          else infoBox.innerHTML = `
            <span class="tb-tag">${esc(cloneInfo.hostTitle || cloneInfo.host)}</span>
            <span class="tb-mono tb-break">${esc(cloneInfo.slug || '')}</span>
            <span class="tb-small tb-muted">仓库名：<span class="tb-mono">${esc(cloneInfo.folderName || '')}</span></span>
            ${cloneInfo.exists ? '<span class="tb-tag warn">同名目录已存在，会自动加序号</span>' : ''}`;
        }
        const dirInput = q('#git-clone-dir');
        if (dirInput) dirInput.value = cloneDir || '';
        const webButton = q('#git-clone-web');
        if (webButton) {
          webButton.classList.toggle('tb-hidden', !(cloneInfo && cloneInfo.ok));
          webButton.dataset.url = cloneInfo?.webURL || '';
        }
        for (const [id, key] of [['#git-clone-copy-https', 'httpsURL'], ['#git-clone-copy-ssh', 'sshURL']]) {
          const button = q(id);
          if (!button) continue;
          const url = cloneInfo && cloneInfo.ok ? cloneInfo[key] || '' : '';
          button.classList.toggle('tb-hidden', !url);
          button.dataset.url = url;
        }
      }

      function renderCloneTab() {
        const panel = q('#git-panel');
        if (!panel) return;
        panel.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <h2>克隆仓库</h2>
              <div class="tb-field ssh-gap-top">
                <label for="git-clone-url">仓库地址</label>
                <div class="tb-inline">
                  <input id="git-clone-url" class="tb-full" placeholder="git@github.com:you/repo.git 或 https://github.com/you/repo.git" value="${esc(cloneUrl)}" spellcheck="false" />
                  <button type="button" id="git-clone-paste" class="secondary">粘贴</button>
                  <button type="button" id="git-clone-clear" class="secondary">清空</button>
                </div>
                <div class="tb-note" id="git-clone-info"></div>
                <div class="tb-actions">
                  <button type="button" class="linklike tb-small" id="git-clone-web">在浏览器打开仓库</button>
                  <button type="button" class="linklike tb-small tb-hidden" id="git-clone-copy-https">复制 HTTPS 地址</button>
                  <button type="button" class="linklike tb-small tb-hidden" id="git-clone-copy-ssh">复制 SSH 地址</button>
                </div>
              </div>
              <div class="tb-field-row ssh-gap-top">
                <div class="tb-field">
                  <label for="git-clone-parent">保存到哪个目录</label>
                  <div class="tb-inline">
                    <input id="git-clone-parent" placeholder="留空就用主目录" value="${esc(cloneParent)}" spellcheck="false" />
                    <button type="button" id="git-clone-browse" class="secondary">换个位置</button>
                  </div>
                </div>
              </div>
              <div class="tb-field ssh-gap-top">
                <label for="git-clone-dir">实际保存位置</label>
                <input id="git-clone-dir" class="tb-mono tb-full" readonly placeholder="粘贴地址后自动算出来" value="${esc(cloneDir)}" />
                <div class="tb-note">同名目录已存在时会自动加序号，不会覆盖。</div>
              </div>
              <label class="tb-check ssh-gap-top">
                <input type="checkbox" id="git-clone-shallow" ${cloneShallow ? 'checked' : ''} />
                只下最新的一个版本（更快）
              </label>
              <div class="tb-actions ssh-gap-top">
                <button type="button" id="git-clone" ${gitAvailable === false ? 'disabled' : ''}>一键克隆</button>
              </div>
              <div id="git-clone-area" class="ssh-gap-top">${taskHtml(['clone'], 'git-clone', '')}</div>
            </div>
            ${renderAccountSummaryCard()}
            ${cloneDone ? `
            <div class="tb-card">
              <h2>克隆完成</h2>
              <p class="tb-note">已经放在 <span class="tb-mono tb-break">${esc(cloneDone.dir)}</span></p>
              <div class="tb-actions ssh-gap-top">
                <button type="button" id="git-clone-goto-push" data-act="clone-goto-push">去仓库页推送</button>
                <button type="button" id="git-clone-open" class="secondary" data-act="clone-open-dir">打开目录</button>
                <button type="button" class="secondary" data-act="clone-reveal">在访达中显示</button>
                ${cloneDone.webURL ? '<button type="button" class="secondary" data-act="clone-open-web">在浏览器打开仓库</button>' : ''}
              </div>
            </div>` : ''}
          </div>`;
        updateCloneInfoDom();
        updateTaskAreas();
      }

      // ---------- Git 的 SSH 密钥 ----------
      async function loadGitSsh() {
        gitSsh = await call('git.ssh.list');
      }

      function sshTargetHost() {
        return sshHost === 'custom' ? sshCustomHost.trim() : sshHost;
      }

      function renderSshResult() {
        const box = q('#git-ssh-result');
        if (!box) return;
        if (!sshResult) { box.innerHTML = ''; return; }
        const item = sshResult;
        box.innerHTML = `
          <div class="tb-card ssh-probe-card ${item.ok ? 'ssh-ok' : 'ssh-fail'}">
            <div class="tb-inline">
              <span class="tb-tag ${item.ok ? 'good' : 'bad'}">${item.ok ? '连上了' : '没连上'}</span>
              <strong>${esc(item.message || '')}</strong>
            </div>
            ${item.account ? `<div class="tb-note ssh-gap-top">平台账号：<span class="tb-mono">${esc(item.account)}</span></div>` : ''}
            <details class="ssh-gap-top">
              <summary class="tb-small tb-muted">看看 ssh 的原始输出</summary>
              <div class="tb-output ssh-gap-top">${esc(item.output || item.rawOutput || '')}</div>
            </details>
            <div class="tb-actions ssh-gap-top">
              <button type="button" class="secondary mini" data-act="ssh-open" data-kind="ssh">去平台添加公钥</button>
              <button type="button" class="secondary mini" data-act="ssh-open" data-kind="token">打开令牌页</button>
            </div>
          </div>`;
      }

      function renderSshTab() {
        const panel = q('#git-panel');
        if (!panel) return;
        const keys = gitSsh?.keys || [];
        const customHidden = sshHost === 'custom' ? '' : 'tb-hidden';
        panel.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <div class="tb-card-head">
                <div>
                  <h2>Git 用的 SSH 密钥</h2>
                  <div class="tb-note tb-mono tb-break">${esc(gitSsh?.dir || '~/.ssh')}</div>
                </div>
                <div class="tb-actions">
                  <button type="button" class="secondary" id="git-ssh-refresh">刷新</button>
                  <button type="button" class="secondary" id="git-ssh-reveal">在访达中显示</button>
                </div>
              </div>
              <div class="tb-list" id="git-ssh-list">
                ${keys.length ? keys.map((key) => `
                  <div class="tb-item" data-name="${esc(key.name)}">
                    <div class="grow">
                      <div class="tb-inline">
                        <strong class="tb-mono">${esc(key.name)}</strong>
                        <span class="tb-tag">${esc(strengthTitle(key))}</span>
                        ${key.encrypted ? '<span class="tb-tag warn">有密码短语</span>' : ''}
                        ${key.hasPublic ? '' : '<span class="tb-tag warn">缺公钥文件</span>'}
                      </div>
                      <div class="tb-small tb-muted tb-mono tb-break">${esc(key.sha256 || '算不出指纹')}</div>
                      <div class="tb-small tb-muted">${esc(key.comment || '（没有备注）')}</div>
                    </div>
                    <div class="tb-actions">
                      <button type="button" class="mini secondary" data-act="git-ssh-copy" data-name="${esc(key.name)}" ${key.publicKey ? '' : 'disabled'}>复制公钥</button>
                    </div>
                  </div>`).join('') : '<div class="tb-empty">本机还没有 SSH 密钥。下面生成一把吧。</div>'}
              </div>
            </div>
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>生成 ED25519 密钥</h2>
                <span class="tb-note">钥匙留在本机，不会上传</span>
              </div>
              <div class="tb-field-row">
                <div class="tb-field">
                  <label for="git-ssh-name">文件名</label>
                  <input id="git-ssh-name" placeholder="留空就是 id_ed25519" value="${esc((gitSsh?.keys || []).some((key) => key.name === 'id_ed25519') ? 'id_ed25519_git' : '')}" spellcheck="false" />
                </div>
                <div class="tb-field">
                  <label for="git-ssh-comment">备注</label>
                  <input id="git-ssh-comment" placeholder="例如：工作电脑" />
                </div>
                <div class="tb-field">
                  <label for="git-ssh-pass">密码短语（可以不填）</label>
                  <input id="git-ssh-pass" type="password" autocomplete="new-password" placeholder="填了以后每次用都得解锁" />
                </div>
              </div>
              <div class="tb-actions ssh-gap-top">
                <button type="button" id="git-ssh-generate">生成 ED25519 密钥</button>
              </div>
            </div>
            <div class="tb-card">
              <h2>测试连通</h2>
              <p class="tb-note">用 ssh -T 去敲平台的门。平台认这把钥匙，就说明公钥加对了。</p>
              <div class="tb-field-row ssh-gap-top">
                <div class="tb-field">
                  <label for="git-ssh-host">目标平台</label>
                  <select id="git-ssh-host">
                    ${SSH_HOSTS.map(([host, label]) => `<option value="${host}" ${host === sshHost ? 'selected' : ''}>${label}</option>`).join('')}
                  </select>
                </div>
                <div class="tb-field ${customHidden}" id="git-ssh-custom-wrap">
                  <label for="git-ssh-custom-host">自定义主机名</label>
                  <input id="git-ssh-custom-host" placeholder="git.example.com" value="${esc(sshCustomHost)}" />
                </div>
                <div class="tb-field">
                  <label for="git-ssh-test-key">用哪把钥匙</label>
                  <select id="git-ssh-test-key">
                    <option value="">自动选（agent + 默认钥匙）</option>
                    ${keys.map((key) => `<option value="${esc(key.name)}" ${sshKeyChoice === key.name ? 'selected' : ''}>${esc(key.name)}（${esc(strengthTitle(key))}）</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="tb-actions ssh-gap-top">
                <button type="button" id="git-ssh-test-run">测试连通</button>
                <button type="button" class="secondary" data-act="ssh-open" data-kind="ssh">打开平台 SSH 设置</button>
                <button type="button" class="secondary" data-act="ssh-open" data-kind="token">打开平台令牌页</button>
              </div>
              <div id="git-ssh-result" class="ssh-gap-top"></div>
            </div>
          </div>`;
        renderSshResult();
      }

      // ---------- 平台账号 ----------
      function renderAccountTab() {
        const panel = q('#git-panel');
        if (!panel) return;
        panel.innerHTML = `
          <div class="tb-stack">
            <div class="tb-card">
              <h2>平台访问令牌</h2>
              <p class="tb-note">令牌用系统钥匙串加密保存，界面永远不会显示明文。填好一次，拉取和推送 HTTPS 远程仓库时自动带上。</p>
              <div class="tb-field-row ssh-gap-top">
                <div class="tb-field">
                  <label for="git-acc-host">平台域名</label>
                  <input id="git-acc-host" list="git-acc-host-list" value="${esc(accHost || 'github.com')}" placeholder="github.com" spellcheck="false" />
                  <datalist id="git-acc-host-list">
                    <option value="github.com"></option>
                    <option value="gitee.com"></option>
                    <option value="gitlab.com"></option>
                    <option value="bitbucket.org"></option>
                  </datalist>
                </div>
                <div class="tb-field">
                  <label for="git-acc-user">用户名（HTTPS 认证用）</label>
                  <input id="git-acc-user" placeholder="github 留空就是 x-access-token，其它平台是 oauth2" />
                </div>
                <div class="tb-field">
                  <label for="git-acc-name">备注</label>
                  <input id="git-acc-name" placeholder="例如：个人 GitHub" />
                </div>
                <div class="tb-field">
                  <label for="git-acc-token">访问令牌</label>
                  <input id="git-acc-token" type="password" autocomplete="new-password" placeholder="ghp_… / 私人令牌" />
                </div>
              </div>
              <div class="tb-actions ssh-gap-top">
                <button type="button" id="git-acc-save">保存令牌</button>
                <button type="button" class="secondary" id="git-acc-open-token">打开令牌页</button>
              </div>
              <p class="tb-note ssh-gap-top">GitHub 勾选 repo 权限；Gitee 勾选 projects 权限。令牌只保存在本机。</p>
            </div>
            <div class="tb-card">
              <div class="tb-card-head">
                <h2>已保存的账号</h2>
                <span class="tb-pill">${accounts.length} 个</span>
              </div>
              <div class="tb-list" id="git-acc-list">
                ${accounts.length ? accounts.map((account) => `
                  <div class="tb-item">
                    <div class="grow">
                      <div class="tb-inline">
                        <strong>${esc(account.name || account.host)}</strong>
                        <span class="tb-tag">${esc(account.host)}</span>
                        <span class="tb-tag good">已保存</span>
                      </div>
                      <div class="tb-small tb-muted">用户：<span class="tb-mono">${esc(account.username || '')}</span> · 令牌存在系统钥匙串里${account.createdAt ? ` · ${esc(formatDate(account.createdAt))}` : ''}</div>
                    </div>
                    <div class="tb-actions">
                      <button type="button" class="mini secondary" data-act="account-open" data-host="${esc(account.host)}">打开令牌页</button>
                      <button type="button" class="mini danger" data-act="account-remove" data-id="${esc(account.id)}">删除</button>
                    </div>
                  </div>`).join('') : '<div class="tb-empty">还没有保存的账号。填好令牌后点「保存令牌」。</div>'}
              </div>
            </div>
          </div>`;
      }

      async function loadAccounts() {
        const result = await call('git.accounts');
        accounts = result.accounts || [];
      }

      function setTab(value) {
        tab = value;
        const seg = q('#git-tabs');
        if (seg) {
          for (const button of seg.querySelectorAll('button[data-value]')) {
            button.classList.toggle('active', button.dataset.value === value);
          }
        }
        if (tab === 'repo') { refreshRepo(); renderTab(); return; }
        if (tab === 'clone') {
          renderTab();
          fillCloneFromClipboard(true).catch(() => {});
          return;
        }
        renderTab();
      }

      function renderTab() {
        if (tab === 'repo') renderRepoTab();
        else if (tab === 'clone') renderCloneTab();
        else if (tab === 'ssh') renderSshTab();
        else if (tab === 'accounts') renderAccountTab();
      }

      async function openTabContent() {
        try {
          if (!gitSsh) await loadGitSsh();
          if (!accounts.length) await loadAccounts();
          renderTab();
        } catch (error) {
          notify(error.message || String(error), true);
          renderTab();
        }
      }

      async function chooseDirectory() {
        try {
          if (window.sera?.chooseDirectory) {
            const picked = await window.sera.chooseDirectory();
            if (picked) return picked;
          }
        } catch (error) {
          notify(error.message || String(error), true);
        }
        return '';
      }

      async function loadDiff(file, index) {
        try {
          let text = await call('git.diff', { dir, file: file.path });
          if (!text.diff) {
            const staged = await call('git.diff', { dir, file: file.path, staged: true });
            if (staged.diff) text = staged;
          }
          diffText = text.diff || '没有可以显示的差异（新文件提交后才能看到内容）。';
          const box = q('#git-diff');
          if (box) box.textContent = diffText;
        } catch (error) {
          notify(error.message || String(error), true);
        }
        void index;
      }

      // ---------- 事件委托 ----------
      ctx.listen(root, 'click', async (event) => {
        const tabButton = event.target.closest('#git-tabs button[data-value]');
        if (tabButton) {
          setTab(tabButton.dataset.value);
          openTabContent();
          return;
        }
        const gotoAction = event.target.closest('[data-act="goto-ssh"], [data-act="goto-accounts"]');
        if (gotoAction) {
          setTab(gotoAction.dataset.act === 'goto-ssh' ? 'ssh' : 'accounts');
          await openTabContent();
          return;
        }
        if (event.target.closest('#git-clone-goto-push')) {
          if (cloneDone?.dir) await applyDir(cloneDone.dir);
          setTab('repo');
          await openTabContent();
          return;
        }
        if (event.target.closest('#git-refresh')) {
          const button = event.target.closest('#git-refresh');
          await withButton(button, async () => {
            await refreshRepo();
            notify('已刷新');
          });
          return;
        }
        if (event.target.closest('#git-refresh-status')) {
          try { await refreshRepo(); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#git-browse')) {
          const picked = await chooseDirectory();
          if (picked) await applyDir(picked);
          return;
        }
        if (event.target.closest('#git-open')) {
          if (!dir) { notify('先选择仓库目录', true); return; }
          try { await call('git.reveal', { path: dir }); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#git-init')) {
          const button = event.target.closest('#git-init');
          await withButton(button, async () => {
            try {
              await call('git.init', { dir });
              await refreshRepo();
              notify('仓库已经建好了');
            } catch (error) { notify(error.message, true); }
          });
          return;
        }
        if (event.target.closest('#git-remote-save')) {
          try {
            await call('git.remote', { dir, url: value('#git-remote-url').trim(), remote: 'origin' });
            await refreshRepo();
            notify('远程仓库已关联');
          } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#git-stage-all')) {
          try { await call('git.stage', { dir }); await refreshRepo(); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#git-unstage-all')) {
          try { await call('git.unstage', { dir }); await refreshRepo(); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#git-commit')) {
          const button = event.target.closest('#git-commit');
          if (gitAvailable === false) { notify('找不到可用的 git 命令', true); return; }
          await withButton(button, async () => {
            const message = value('#git-commit-msg').trim();
            if (!message) { notify('先写一下这次改了什么', true); return; }
            if (!(await ensureIdentityForCommit())) return;
            try {
              const result = await call('git.commit', { dir, message });
              notify(result.shortHash ? `已提交 ${result.shortHash}` : '已提交');
              await refreshRepo();
            } catch (error) {
              notify(error.message || String(error), true);
              if (/身份|名字和邮箱/.test(error.message || '')) {
                const nameInput = q('#git-id-name');
                if (nameInput) nameInput.focus();
              }
            }
          });
          return;
        }
        if (event.target.closest('#git-checkout')) {
          const branch = value('#git-branches');
          if (!branch) { notify('先选一个分支', true); return; }
          try {
            await call('git.checkout', { dir, branch });
            await refreshRepo();
            notify(`已切换到 ${branch}`);
          } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#git-newbranch-btn')) {
          const branch = value('#git-newbranch').trim();
          if (!branch) { notify('先写新分支名字', true); return; }
          try {
            await call('git.newBranch', { dir, branch });
            await refreshRepo();
            notify(`已新建并切换到 ${branch}`);
          } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#git-push')) {
          if (gitAvailable === false) { notify('找不到可用的 git 命令', true); return; }
          if (!(await commitIfDirty())) return;
          await runTask('push', '推送', 'git.push', { dir, remote: 'origin', setUpstream: true, pullThenRetry: true }, async () => {
            await refreshRepo();
          });
          return;
        }
        if (event.target.closest('#git-pull')) {
          if (gitAvailable === false) { notify('找不到可用的 git 命令', true); return; }
          await runTask('pull', '拉取', 'git.pull', { dir, remote: 'origin' }, async () => {
            await refreshRepo();
          });
          return;
        }
        if (event.target.closest('#git-pull-push')) {
          if (gitAvailable === false) { notify('找不到可用的 git 命令', true); return; }
          if (!(await commitIfDirty())) return;
          await runTask('push', '先拉取再推', 'git.push', { dir, remote: 'origin', setUpstream: true, pullFirst: true }, async () => {
            await refreshRepo();
          });
          return;
        }
        if (event.target.closest('#git-task-cancel') || event.target.closest('#git-clone-cancel')) {
          await cancelTask();
          return;
        }
        if (event.target.closest('#git-id-save-global') || event.target.closest('#git-id-save-local')) {
          const button = event.target.closest('button');
          const scope = button.id === 'git-id-save-local' ? 'local' : 'global';
          await withButton(button, async () => {
            try {
              const saved = await call('git.identity.save', {
                dir,
                name: value('#git-id-name').trim(),
                email: value('#git-id-email').trim(),
                scope
              });
              identity = saved;
              notify(scope === 'global' ? '已记住，之后所有仓库都用这个身份' : '已保存为这个仓库的专属身份');
              await refreshRepo();
            } catch (error) { notify(error.message || String(error), true); }
          });
          return;
        }
        // 文件和差异
        const fileAction = event.target.closest('[data-act]');
        if (fileAction) {
          const act = fileAction.dataset.act;
          if (act === 'stage' || act === 'unstage' || act === 'diff') {
            const index = Number(fileAction.dataset.index);
            const file = repo?.status?.files?.[index];
            if (!file) return;
            try {
              if (act === 'stage') await call('git.stage', { dir, files: [file.path] });
              else if (act === 'unstage') await call('git.unstage', { dir, files: [file.path] });
              else { await loadDiff(file, index); return; }
              await refreshRepo();
            } catch (error) { notify(error.message, true); }
            return;
          }
          if (act === 'open-browser') {
            const url = remoteFetchUrl();
            if (!url) { notify('还没有关联远程仓库', true); return; }
            try {
              const parsed = await call('git.parseUrl', { url });
              if (!parsed.ok) { notify(parsed.error || '远程地址看不懂', true); return; }
              await call('git.openUrl', { url: parsed.webURL });
            } catch (error) { notify(error.message, true); }
            return;
          }
          if (act === 'clone-open-dir') {
            if (!cloneDone) return;
            try { await call('git.openPath', { path: cloneDone.dir }); } catch (error) { notify(error.message, true); }
            return;
          }
          if (act === 'clone-reveal') {
            if (!cloneDone) return;
            try { await call('git.reveal', { path: cloneDone.dir }); } catch (error) { notify(error.message, true); }
            return;
          }
          if (act === 'clone-open-web') {
            if (!cloneDone || !cloneDone.webURL) return;
            try { await call('git.openUrl', { url: cloneDone.webURL }); } catch (error) { notify(error.message, true); }
            return;
          }
          if (act === 'git-ssh-copy') {
            const key = (gitSsh?.keys || []).find((item) => item.name === fileAction.dataset.name);
            if (key?.publicKey) copyText(key.publicKey, '公钥已复制');
            else notify('这把密钥没有公钥文件', true);
            return;
          }
          if (act === 'ssh-open') {
            const host = sshTargetHost() || 'github.com';
            try {
              const result = await call('git.openPlatform', { host, kind: fileAction.dataset.kind === 'token' ? 'token' : 'ssh' });
              if (result.generic) notify(`这个平台没有固定入口，已打开 ${result.url}`);
            } catch (error) { notify(error.message, true); }
            return;
          }
          if (act === 'account-open') {
            try {
              const result = await call('git.openPlatform', { host: fileAction.dataset.host || accHost || 'github.com', kind: 'token' });
              if (result.generic) notify(`这个平台没有固定入口，已打开 ${result.url}`);
            } catch (error) { notify(error.message, true); }
            return;
          }
          if (act === 'account-remove') {
            const id = fileAction.dataset.id;
            if (!window.confirm('确定删除这个保存的令牌吗？删除后需要重新填写。')) return;
            try {
              const result = await call('git.account.remove', { id });
              accounts = result.accounts || [];
              renderAccountTab();
              notify('已删除');
            } catch (error) { notify(error.message, true); }
            return;
          }
        }

        // 克隆
        if (event.target.closest('#git-clone-clear')) {
          cloneUrl = '';
          cloneInfo = null;
          cloneSuggestion = null;
          cloneDir = '';
          saveCloneParams();
          const input = q('#git-clone-url');
          if (input) input.value = '';
          updateCloneInfoDom();
          return;
        }
        if (event.target.closest('#git-clone-paste')) {
          await fillCloneFromClipboard(false);
          return;
        }
        if (event.target.closest('#git-clone-copy-https') || event.target.closest('#git-clone-copy-ssh')) {
          const button = event.target.closest('#git-clone-copy-https') || event.target.closest('#git-clone-copy-ssh');
          const url = button.dataset.url || '';
          if (!url) return;
          copyText(url, '仓库地址已复制');
          return;
        }
        if (event.target.closest('#git-clone-web')) {
          const url = event.target.closest('#git-clone-web')?.dataset.url || cloneInfo?.webURL;
          if (!url) return;
          try { await call('git.openUrl', { url }); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#git-clone-browse')) {
          const picked = await chooseDirectory();
          if (!picked) return;
          cloneParent = picked;
          saveCloneParams();
          const input = q('#git-clone-parent');
          if (input) input.value = picked;
          await refreshCloneInfo();
          return;
        }
        if (event.target.closest('#git-clone')) {
          if (gitAvailable === false) { notify('找不到可用的 git 命令', true); return; }
          cloneUrl = value('#git-clone-url').trim();
          cloneParent = value('#git-clone-parent').trim();
          const shallowInput = q('#git-clone-shallow');
          cloneShallow = shallowInput ? shallowInput.checked : cloneShallow;
          saveCloneParams();
          if (!cloneUrl) { notify('先粘贴仓库地址', true); return; }
          await refreshCloneInfo();
          if (!cloneInfo || !cloneInfo.ok) {
            notify(cloneInfo?.error || '这个地址看不懂', true);
            return;
          }
          if (!cloneDir) {
            const suggestion = await call('git.suggestDir', { url: cloneUrl, parent: cloneParent || undefined });
            cloneSuggestion = suggestion;
            cloneDir = suggestion.ok ? suggestion.dir : '';
          }
          if (!cloneDir) { notify('算不出保存位置，检查一下目录', true); return; }
          const targetDir = cloneDir;
          cloneDone = null;
          await runTask('clone', '克隆', 'git.clone', {
            url: cloneUrl,
            dir: targetDir,
            depth: cloneShallow ? 1 : 0
          }, async (result) => {
            cloneDone = {
              dir: result.dir || targetDir,
              webURL: cloneInfo?.webURL || ''
            };
            await refreshCloneInfo();
            if (cloneDone.dir) await applyDir(cloneDone.dir);
          });
          return;
        }

        // Git SSH
        if (event.target.closest('#git-ssh-refresh')) {
          try { await loadGitSsh(); renderSshTab(); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#git-ssh-reveal')) {
          try { await call('git.reveal', { path: gitSsh?.dir || '' }); } catch (error) { notify(error.message, true); }
          return;
        }
        if (event.target.closest('#git-ssh-generate')) {
          const button = event.target.closest('#git-ssh-generate');
          await withButton(button, async () => {
            try {
              const created = await call('git.ssh.generate', {
                name: value('#git-ssh-name').trim() || undefined,
                comment: value('#git-ssh-comment').trim() || undefined,
                passphrase: value('#git-ssh-pass')
              });
              notify(`已生成 ${created.name}，指纹 ${created.sha256 || ''}`);
              await loadGitSsh();
              await renderTab();
            } catch (error) { notify(error.message || String(error), true); }
          });
          return;
        }
        if (event.target.closest('#git-ssh-test-run')) {
          const button = event.target.closest('#git-ssh-test-run');
          await withButton(button, async () => {
            const host = sshTargetHost();
            if (!host) { notify('先填平台主机名', true); return; }
            try {
              sshKeyChoice = value('#git-ssh-test-key');
              sshResult = await call('git.ssh.test', { host, name: sshKeyChoice || undefined, key: sshKeyChoice || undefined });
              renderSshResult();
            } catch (error) { notify(error.message || String(error), true); }
          });
          return;
        }

        // 账号
        if (event.target.closest('#git-acc-save')) {
          const button = event.target.closest('#git-acc-save');
          await withButton(button, async () => {
            try {
              accHost = value('#git-acc-host').trim() || 'github.com';
              const result = await call('git.account.save', {
                host: accHost,
                username: value('#git-acc-user').trim(),
                name: value('#git-acc-name').trim(),
                token: value('#git-acc-token')
              });
              accounts = result.accounts || [];
              renderAccountTab();
              notify('令牌已保存到系统钥匙串');
            } catch (error) { notify(error.message || String(error), true); }
          });
          return;
        }
        if (event.target.closest('#git-acc-open-token')) {
          try {
            const host = value('#git-acc-host').trim() || 'github.com';
            accHost = host;
            const result = await call('git.openPlatform', { host, kind: 'token' });
            if (result.generic) notify(`这个平台没有固定入口，已打开 ${result.url}`);
          } catch (error) { notify(error.message, true); }
          return;
        }
      });

      ctx.listen(root, 'input', (event) => {
        if (event.target.id === 'git-clone-url') {
          cloneUrl = event.target.value;
          saveCloneParams();
          scheduleCloneInfo();
        } else if (event.target.id === 'git-clone-parent') {
          cloneParent = event.target.value;
          saveCloneParams();
          scheduleCloneInfo();
        } else if (event.target.id === 'git-ssh-custom-host') {
          sshCustomHost = event.target.value;
        } else if (event.target.id === 'git-clone-dir') {
          // 只读展示
        }
      });

      ctx.listen(root, 'change', (event) => {
        if (event.target.id === 'git-dir') {
          const next = event.target.value.trim();
          if (next !== dir) applyDir(next);
        } else if (event.target.id === 'git-clone-shallow') {
          cloneShallow = event.target.checked;
          saveCloneParams();
        } else if (event.target.id === 'git-ssh-host') {
          sshHost = event.target.value;
          const wrap = q('#git-ssh-custom-wrap');
          if (wrap) wrap.classList.toggle('tb-hidden', sshHost !== 'custom');
        } else if (event.target.id === 'git-ssh-test-key') {
          sshKeyChoice = event.target.value;
        } else if (event.target.id === 'git-acc-host') {
          accHost = event.target.value.trim();
        } else if (event.target.id === 'git-branches') {
          // 仅选择
        }
      });

      ctx.listen(root, 'dragover', (event) => {
        if (tab !== 'repo') return;
        const types = Array.from(event.dataTransfer?.types || []);
        if (!types.some((type) => ['Files', 'text/uri-list', 'text/plain'].includes(type))) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        setDropActive(true);
      });

      ctx.listen(root, 'dragleave', (event) => {
        if (tab !== 'repo') return;
        if (!event.relatedTarget || !root.contains(event.relatedTarget)) setDropActive(false);
      });

      ctx.listen(root, 'drop', async (event) => {
        if (tab !== 'repo') return;
        const path = pathFromDrop(event.dataTransfer);
        if (!path) return;
        event.preventDefault();
        setDropActive(false);
        if (path === dir) return;
        await applyDir(path);
        notify('已选用拖入的仓库目录');
      });

      ctx.onCleanup(() => {
        if (cloneDebounce) clearTimeout(cloneDebounce);
        cloneDebounce = null;
      });

      // 初始加载
      (async () => {
        try {
          await loadAccounts();
        } catch { /* 账号读不出来不影响仓库 */ }
        await checkGitAvailability();
        if (dir) await refreshRepo();
        else renderTab();
      })();
    }
  });
})();
