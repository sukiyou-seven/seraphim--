// TOTP 动态令牌、编码转换与字符集、二维码生成与识别。
(function () {
  /* ============================== TOTP ============================== */
  const TOTP_ALGS = [['sha1', 'SHA-1'], ['sha256', 'SHA-256'], ['sha512', 'SHA-512']];
  const TOTP_DIGITS = [['6', '6 位'], ['8', '8 位']];
  const RING_LENGTH = 2 * Math.PI * 15;

  function totpNormalizeSecret(value) {
    return String(value || '').toUpperCase().replace(/[\s-]/g, '').replace(/=+$/g, '');
  }

  function totpSecretError(value) {
    const secret = totpNormalizeSecret(value);
    if (!secret) return '请输入 Base32 secret。';
    if (!/^[A-Z2-7]+$/.test(secret)) return 'secret 不是合法的 Base32：只认 A–Z 和 2–7。';
    if (secret.length < 8) return `secret 至少需要 8 位 Base32（当前 ${secret.length} 位）。`;
    return '';
  }

  function totpPeriodError(value) {
    const text = String(value ?? '').trim();
    if (!text) return '请输入周期（10–3600 秒）。';
    if (!/^\d+$/.test(text)) return '周期需为 10–3600 之间的整数。';
    const period = Number(text);
    if (!Number.isFinite(period) || period < 10 || period > 3600) return '周期需为 10–3600 之间的整数。';
    return '';
  }

  function totpFormatCode(code) {
    if (!code) return '------';
    const text = String(code);
    if (text.length === 8) return `${text.slice(0, 4)} ${text.slice(4)}`;
    if (text.length === 6) return `${text.slice(0, 3)} ${text.slice(3)}`;
    return text;
  }

  function optionList(items, selected) {
    return items.map(([value, label]) => `<option value="${value}" ${String(value) === String(selected) ? 'selected' : ''}>${label}</option>`).join('');
  }

  Toolbox.registerTool({
    id: 'totp',
    group: '安全与密钥',
    title: 'TOTP 动态令牌',
    subtitle: '本地保存的 TOTP 条目：倒计时、复制验证码、查看 Secret 详情与编辑。',
    async mount(root, ctx) {
      const { esc } = ctx;
      const openIds = new Set();
      const revealed = new Set();
      let entries = [];
      let baseTime = Date.now();
      let busy = false;

      root.innerHTML = `
        <div class="tb-page">
          <div class="tb-card">
            <div class="tb-card-head"><h2>添加 TOTP 条目</h2><span class="tb-muted">Secret 至少 8 位 Base32（A–Z、2–7）</span></div>
            <div class="tb-grid">
              <div class="tb-field"><label>发行方</label><input id="tt-issuer" placeholder="例如 GitHub" autocomplete="off"></div>
              <div class="tb-field"><label>账户</label><input id="tt-account" placeholder="name@example.com" autocomplete="off"></div>
            </div>
            <div class="tb-field">
              <label>Secret（Base32）</label>
              <div class="tb-inline">
                <input id="tt-secret" class="tb-grow" placeholder="例如 JBSWY3DPEHPK3PXP" autocomplete="off" spellcheck="false">
                <button type="button" id="tt-random" class="secondary">随机密钥</button>
              </div>
              <div id="tt-secret-error" class="tb-error-box"></div>
            </div>
            <div class="tb-field-row">
              <div class="tb-field"><label>算法</label><select id="tt-algorithm">${optionList(TOTP_ALGS, 'sha1')}</select></div>
              <div class="tb-field"><label>位数</label><select id="tt-digits">${optionList(TOTP_DIGITS, '6')}</select></div>
              <div class="tb-field"><label>周期（秒）</label><input id="tt-period" type="number" min="10" max="3600" step="1" value="30" autocomplete="off"></div>
            </div>
            <div id="tt-period-error" class="tb-error-box"></div>
            ${ToolUI.actions([['tt-add', '添加条目'], ['tt-clear-form', '清空表单', 'secondary']])}
            <hr class="tb-divider">
            <div class="tb-field">
              <label>从 otpauth:// URI 导入</label>
              <div class="tb-inline">
                <input id="tt-uri" class="tb-grow" placeholder="otpauth://totp/Issuer:account?secret=...&issuer=..." autocomplete="off" spellcheck="false">
                <button type="button" id="tt-import" class="secondary">导入 URI</button>
              </div>
            </div>
            <div id="tt-form-error" class="tb-error-box"></div>
          </div>
          <div class="tb-card">
            <div class="tb-card-head"><h2>条目</h2><button type="button" id="tt-refresh" class="secondary">刷新</button></div>
            <div id="tt-list" class="tb-totp-list"></div>
          </div>
        </div>`;

      function entryHtml(entry) {
        const id = esc(entry.id);
        const open = openIds.has(entry.id);
        const shownSecret = revealed.has(entry.id);
        const secret = String(entry.secret || '');
        const info = entry.codeInfo || null;
        const period = info ? info.period : (Number(entry.period) || 30);
        const remaining = info ? info.remaining : period;
        const algorithm = String(entry.algorithm || 'sha1').toUpperCase();
        const digits = Number(entry.digits) || 6;
        const title = entry.issuer || '未命名条目';
        const account = entry.account || '';
        const offset = RING_LENGTH * (1 - remaining / period);
        return `<div class="tb-totp-card" data-id="${id}">
          <div class="tb-totp-head">
            <div class="tb-totp-meta">
              <strong>${esc(title)}</strong>
              ${account ? `<span class="tb-totp-account">${esc(account)}</span>` : ''}
              <span class="tb-totp-tags">
                <span class="tb-badge muted">${esc(algorithm)}</span>
                <span class="tb-badge muted">${digits} 位</span>
                <span class="tb-badge muted">${period} 秒</span>
              </span>
            </div>
            <button type="button" class="tb-totp-code-btn" data-copy-code title="点击复制验证码">
              <span class="tb-totp-code" data-code>${esc(totpFormatCode(entry.code))}</span>
              <span class="tb-totp-copy-hint">点击复制</span>
            </button>
            <div class="tb-ring-wrap" title="剩余 ${remaining} 秒">
              <svg class="tb-ring${remaining <= 5 ? ' low' : ''}" viewBox="0 0 38 38" aria-hidden="true">
                <circle class="tb-ring-bg" cx="19" cy="19" r="15"></circle>
                <circle class="tb-ring-arc" cx="19" cy="19" r="15" transform="rotate(-90 19 19)" stroke-dasharray="${RING_LENGTH.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"></circle>
              </svg>
              <span class="tb-ring-text" data-remaining>${remaining}</span>
            </div>
            <button type="button" class="tb-chip small" data-toggle-detail>${open ? '收起' : '详情'}</button>
          </div>
          <div class="tb-totp-detail${open ? '' : ' tb-hidden'}">
            <div class="tb-secret-line">
              <code class="tb-secret" data-secret>${esc(shownSecret ? secret : '•'.repeat(secret.length))}</code>
              <button type="button" class="tb-chip small" data-toggle-secret>${shownSecret ? '隐藏' : '显示'}</button>
              <button type="button" class="tb-chip small" data-copy-secret>复制 Secret</button>
              <button type="button" class="tb-chip small" data-edit>编辑</button>
              <button type="button" class="tb-chip small" data-remove>删除</button>
            </div>
            <div class="tb-kv-row"><span class="tb-kv-key">当前码</span><span class="tb-kv-val" data-detail-code>${esc(totpFormatCode(entry.code))}</span></div>
            <div class="tb-kv-row"><span class="tb-kv-key">参数</span><span class="tb-kv-val">${esc(algorithm)} · ${digits} 位 · ${period} 秒</span></div>
            <div class="tb-kv-row"><span class="tb-kv-key">添加时间</span><span class="tb-kv-val">${esc(entry.createdAt ? new Date(entry.createdAt).toLocaleString('zh-CN', { hour12: false }) : '—')}</span></div>
            <div class="tb-kv-row"><span class="tb-kv-key">时长</span><span class="tb-kv-val">每 ${period} 秒刷新一次，剩余时间见右侧圆环</span></div>
            <div class="tb-totp-form tb-hidden" data-edit-form>
              <div class="tb-totp-form-title"><strong>编辑条目</strong><span class="tb-muted">Secret 留空保持不变</span></div>
              <div class="tb-field-row">
                <div class="tb-field"><label>发行方</label><input data-edit-issuer value="${esc(entry.issuer || '')}" autocomplete="off"></div>
                <div class="tb-field"><label>账户</label><input data-edit-account value="${esc(entry.account || '')}" autocomplete="off"></div>
              </div>
              <div class="tb-field"><label>Secret（可选）</label><input data-edit-secret placeholder="留空保持不变" autocomplete="off" spellcheck="false"></div>
              <div class="tb-field-row">
                <div class="tb-field"><label>算法</label><select data-edit-algorithm>${optionList(TOTP_ALGS, String(entry.algorithm || 'sha1').toLowerCase())}</select></div>
                <div class="tb-field"><label>位数</label><select data-edit-digits>${optionList(TOTP_DIGITS, digits)}</select></div>
                <div class="tb-field"><label>周期（秒）</label><input data-edit-period type="number" min="10" max="3600" step="1" value="${period}" autocomplete="off"></div>
              </div>
              <div data-edit-error class="tb-error-box"></div>
              <div class="tb-actions">
                <button type="button" data-save-edit>保存修改</button>
                <button type="button" data-cancel-edit class="secondary">取消</button>
              </div>
            </div>
          </div>
        </div>`;
      }

      function renderList() {
        const list = ctx.q('#tt-list');
        if (!entries.length) {
          list.innerHTML = '<div class="tb-empty">还没有条目。在上方填入 Secret 添加，或导入 otpauth:// URI。</div>';
          return;
        }
        list.innerHTML = entries.map(entryHtml).join('');
      }

      async function reload() {
        entries = await ctx.call('totp.list');
        baseTime = Date.now();
        renderList();
      }

      function applyLive(card, entry) {
        const info = entry.codeInfo;
        if (!info) return;
        const codeEl = card.querySelector('[data-code]');
        if (codeEl) codeEl.textContent = totpFormatCode(entry.code);
        const detailCode = card.querySelector('[data-detail-code]');
        if (detailCode) detailCode.textContent = totpFormatCode(entry.code);
        const arc = card.querySelector('.tb-ring-arc');
        if (arc) arc.setAttribute('stroke-dashoffset', (RING_LENGTH * (1 - info.remaining / info.period)).toFixed(2));
        const ring = card.querySelector('.tb-ring');
        if (ring) ring.classList.toggle('low', info.remaining <= 5);
        const remainingEl = card.querySelector('[data-remaining]');
        if (remainingEl) remainingEl.textContent = String(info.remaining);
        const wrap = card.querySelector('.tb-ring-wrap');
        if (wrap) wrap.title = `剩余 ${info.remaining} 秒`;
      }

      async function refreshCodes() {
        if (busy) return;
        busy = true;
        try {
          const list = await ctx.call('totp.list');
          const same = list.length === entries.length && list.every((entry, index) => entry.id === entries[index].id);
          entries = list;
          baseTime = Date.now();
          if (!same) {
            renderList();
            return;
          }
          const cards = ctx.qa('.tb-totp-card');
          for (let i = 0; i < cards.length; i++) {
            if (entries[i]) applyLive(cards[i], entries[i]);
          }
        } catch (error) {
          /* 下一轮继续尝试 */
        } finally {
          busy = false;
        }
      }

      function tick() {
        const cards = ctx.qa('.tb-totp-card');
        const elapsed = Math.floor((Date.now() - baseTime) / 1000);
        let expired = false;
        for (let i = 0; i < cards.length; i++) {
          const entry = entries[i];
          if (!entry || !entry.codeInfo) continue;
          const info = entry.codeInfo;
          const remaining = Math.max(0, info.remaining - elapsed);
          const arc = cards[i].querySelector('.tb-ring-arc');
          if (arc) arc.setAttribute('stroke-dashoffset', (RING_LENGTH * (1 - remaining / info.period)).toFixed(2));
          const ring = cards[i].querySelector('.tb-ring');
          if (ring) ring.classList.toggle('low', remaining <= 5);
          const remainingEl = cards[i].querySelector('[data-remaining]');
          if (remainingEl) remainingEl.textContent = String(remaining);
          if (remaining <= 0) expired = true;
        }
        if (expired) refreshCodes();
      }

      ctx.interval(tick, 1000);

      ctx.listen(root, 'click', async (event) => {
        const button = event.target.closest('button');
        if (!button || !button.id) return;
        const id = button.id;
        const secretInput = ctx.q('#tt-secret');
        const secretBox = ctx.q('#tt-secret-error');
        const formError = ctx.q('#tt-form-error');

        if (id === 'tt-add') {
          formError.textContent = '';
          secretBox.textContent = '';
          const issuer = ctx.q('#tt-issuer').value.trim();
          const account = ctx.q('#tt-account').value.trim();
          if (!issuer && !account) {
            formError.textContent = '发行方和账户至少填一个。';
            return;
          }
          const secretErrorText = totpSecretError(secretInput.value);
          if (secretErrorText) {
            secretBox.textContent = secretErrorText;
            secretInput.focus();
            return;
          }
          const periodInput = ctx.q('#tt-period');
          const periodErrorText = totpPeriodError(periodInput.value);
          if (periodErrorText) {
            ctx.q('#tt-period-error').textContent = periodErrorText;
            periodInput.focus();
            return;
          }
          try {
            await ctx.call('totp.add', {
              issuer,
              account,
              secret: secretInput.value,
              algorithm: ctx.q('#tt-algorithm').value,
              digits: Number(ctx.q('#tt-digits').value),
              period: Number(periodInput.value)
            });
            ctx.q('#tt-issuer').value = '';
            ctx.q('#tt-account').value = '';
            secretInput.value = '';
            await reload();
            ctx.notify('已添加条目');
          } catch (error) {
            formError.textContent = error?.message || String(error);
            ctx.notify(error?.message || String(error), true);
          }
          return;
        }

        if (id === 'tt-random') {
          try {
            const secret = await ctx.call('totp.randomSecret', { bytes: 20 });
            secretInput.value = secret;
            secretBox.textContent = '';
            ctx.notify('已生成随机 Secret，可继续编辑长度');
          } catch (error) {
            secretBox.textContent = error?.message || String(error);
          }
          return;
        }

        if (id === 'tt-import') {
          formError.textContent = '';
          const uriInput = ctx.q('#tt-uri');
          const uri = uriInput.value.trim();
          if (!uri) {
            formError.textContent = '请先粘贴 otpauth:// URI。';
            return;
          }
          try {
            await ctx.call('totp.importUri', { uri });
            uriInput.value = '';
            await reload();
            ctx.notify('已导入 URI');
          } catch (error) {
            formError.textContent = error?.message || String(error);
            ctx.notify(error?.message || String(error), true);
          }
          return;
        }

        if (id === 'tt-clear-form') {
          ctx.q('#tt-issuer').value = '';
          ctx.q('#tt-account').value = '';
          secretInput.value = '';
          ctx.q('#tt-algorithm').value = 'sha1';
          ctx.q('#tt-digits').value = '6';
          ctx.q('#tt-period').value = '30';
          ctx.q('#tt-period-error').textContent = '';
          secretBox.textContent = '';
          formError.textContent = '';
          return;
        }

        if (id === 'tt-refresh') {
          try {
            await reload();
            ctx.notify('已刷新');
          } catch (error) {
            ToolUI.showError(ctx, formError, error);
          }
        }
      });

      ctx.listen(ctx.q('#tt-secret'), 'input', () => {
        const input = ctx.q('#tt-secret');
        ctx.q('#tt-secret-error').textContent = input.value.trim() ? totpSecretError(input.value) : '';
      });
      ctx.listen(ctx.q('#tt-period'), 'input', () => {
        const input = ctx.q('#tt-period');
        ctx.q('#tt-period-error').textContent = input.value.trim() ? totpPeriodError(input.value) : '';
      });

      ctx.listen(ctx.q('#tt-list'), 'click', async (event) => {
        const card = event.target.closest('.tb-totp-card');
        if (!card) return;
        const button = event.target.closest('button');
        if (!button) return;
        const id = card.dataset.id;
        const entry = entries.find((item) => item.id === id);
        if (!entry) return;

        if (button.matches('[data-copy-code]')) {
          if (!entry.code) {
            ctx.notify('验证码还没生成好，稍等一下', true);
            return;
          }
          ctx.copyText(entry.code, '验证码已复制');
          return;
        }

        if (button.matches('[data-toggle-detail]')) {
          const detail = card.querySelector('.tb-totp-detail');
          const willOpen = detail.classList.contains('tb-hidden');
          detail.classList.toggle('tb-hidden', !willOpen);
          button.textContent = willOpen ? '收起' : '详情';
          if (willOpen) openIds.add(id);
          else openIds.delete(id);
          return;
        }

        if (button.matches('[data-toggle-secret]')) {
          const secretEl = card.querySelector('[data-secret]');
          const secret = String(entry.secret || '');
          const isHidden = revealed.has(id);
          if (isHidden) revealed.delete(id);
          else revealed.add(id);
          secretEl.textContent = isHidden ? secret : '•'.repeat(secret.length);
          button.textContent = isHidden ? '显示' : '隐藏';
          return;
        }

        if (button.matches('[data-copy-secret]')) {
          ctx.copyText(String(entry.secret || ''), 'Secret 已复制');
          return;
        }

        if (button.matches('[data-edit]')) {
          const form = card.querySelector('[data-edit-form]');
          form.classList.toggle('tb-hidden');
          if (!form.classList.contains('tb-hidden')) {
            form.querySelector('[data-edit-issuer]').value = entry.issuer || '';
            form.querySelector('[data-edit-account]').value = entry.account || '';
            form.querySelector('[data-edit-secret]').value = '';
            form.querySelector('[data-edit-algorithm]').value = String(entry.algorithm || 'sha1').toLowerCase();
            form.querySelector('[data-edit-digits]').value = String(Number(entry.digits) || 6);
            form.querySelector('[data-edit-period]').value = String(Number(entry.period) || 30);
            form.querySelector('[data-edit-error]').textContent = '';
          }
          return;
        }

        if (button.matches('[data-cancel-edit]')) {
          card.querySelector('[data-edit-form]').classList.add('tb-hidden');
          return;
        }

        if (button.matches('[data-save-edit]')) {
          const form = card.querySelector('[data-edit-form]');
          const errorBox = form.querySelector('[data-edit-error]');
          errorBox.textContent = '';
          const issuer = form.querySelector('[data-edit-issuer]').value.trim();
          const account = form.querySelector('[data-edit-account]').value.trim();
          if (!issuer && !account) {
            errorBox.textContent = '发行方和账户至少填一个。';
            return;
          }
          const secretRaw = form.querySelector('[data-edit-secret]').value;
          if (secretRaw.trim()) {
            const secretErrorText = totpSecretError(secretRaw);
            if (secretErrorText) {
              errorBox.textContent = secretErrorText;
              return;
            }
          }
          const editPeriodInput = form.querySelector('[data-edit-period]');
          const editPeriodError = totpPeriodError(editPeriodInput.value);
          if (editPeriodError) {
            errorBox.textContent = editPeriodError;
            editPeriodInput.focus();
            return;
          }
          const payload = {
            id,
            issuer,
            account,
            algorithm: form.querySelector('[data-edit-algorithm]').value,
            digits: Number(form.querySelector('[data-edit-digits]').value),
            period: Number(editPeriodInput.value)
          };
          if (secretRaw.trim()) payload.secret = secretRaw;
          try {
            await ctx.call('totp.update', payload);
            openIds.add(id);
            await reload();
            ctx.notify('条目已更新');
          } catch (error) {
            errorBox.textContent = error?.message || String(error);
            ctx.notify(error?.message || String(error), true);
          }
          return;
        }

        if (button.matches('[data-remove]')) {
          if (button.dataset.busy) return;
          if (!window.confirm('确定删除这个 TOTP 条目吗？')) return;
          button.dataset.busy = '1';
          try {
            await ctx.call('totp.remove', { id });
            openIds.delete(id);
            revealed.delete(id);
            await reload();
            ctx.notify('条目已删除');
          } catch (error) {
            ToolUI.showError(ctx, card.querySelector('[data-edit-error]'), error);
          } finally {
            delete button.dataset.busy;
          }
        }
      });

      try {
        await reload();
      } catch (error) {
        ToolUI.showError(ctx, ctx.q('#tt-form-error'), error);
      }
    }
  });

  /* ============================== Codec ============================== */
  const CODEC_ALGS = [
    ['base64', 'Base64'], ['base32', 'Base32'], ['hex', 'Hex 十六进制'], ['binary', '二进制'],
    ['octal', '八进制'], ['decimal', '十进制字节'], ['url', 'URL 编码'], ['html', 'HTML 实体'],
    ['unicode', 'Unicode 转义'], ['jsonString', 'JSON 字符串']
  ];
  const CODEC_SEPARATORS = [
    ['none', '无分隔'], ['space', '空格'], ['colon', '冒号'], ['dash', '连字符'], ['comma', '逗号'], ['newline', '每字节一行']
  ];
  const CODEC_SAMPLE = '你好，Seraphim 工具箱！ https://example.com/a?x=1&y=2';
  const CODEC_SAMPLES = {
    base64: { plain: '爸爸的工具箱 🧰', encoded: '54i45aaI55qE5bel5YW3566xIPCfpLA=' },
    url: { plain: '搜索 关键词 & 参数=值', encoded: '%E6%90%9C%E7%B4%A2%20%E5%85%B3%E9%94%AE%E8%AF%8D%20%26%20%E5%8F%82%E6%95%B0%3D%E5%80%BC' },
    hex: { plain: 'Seraphim', encoded: '53 65 72 61 70 68 69 6D' },
    base32: { plain: 'Hello', encoded: 'JBSWY3DP' },
    binary: { plain: 'Hi', encoded: '01001000 01101001' },
    octal: { plain: 'Hi', encoded: '110 151' },
    decimal: { plain: 'Hi', encoded: '72 105' },
    html: { plain: '<a href="x">&</a>', encoded: '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;' },
    unicode: { plain: '中文 abc', encoded: '\\u4E2D\\u6587 abc' },
    jsonString: { plain: '行1\n行2\t"引用"', encoded: '"行1\\n行2\\t\\"引用\\""' }
  };

  Toolbox.registerTool({
    id: 'codec',
    group: '文本与编码',
    title: '编码与字符集',
    subtitle: 'Base64、Base32、URL、HTML、Hex、JSON 转义与字符集转换，实时互转。',
    async mount(root, ctx) {
      const { esc } = ctx;
      const opts = {
        urlSafe: false, keepPadding: true, wrap76: false,
        uppercase: true, prefix: false, separator: 'space', wrapEvery: 0,
        urlStrict: true, urlPlusAsSpace: false, numericOnly: false,
        braced: false, escapeASCII: false, escapeUnicode: false
      };
      let mode = 'encode';
      let alg = 'base64';
      let charsetKind = 'text';
      let charsetFrom = 'gb18030';
      let charsetTo = 'utf8';
      let charsetList = [];
      let timer = null;
      let seq = 0;
      let lastValue = '';

      root.innerHTML = `
        <div class="tb-page">
          <div class="tb-card">
            <div class="tb-card-head"><h2>编码与字符集转换</h2><span class="tb-muted">全部在本地计算，输入后实时转换</span></div>
            ${ToolUI.seg('cd-mode', [['encode', '编码'], ['decode', '解码'], ['charset', '字符集转换']], 'encode')}
            <div class="tb-split" style="margin-top:12px">
              <div class="tb-stack">
                <div class="tb-field">
                  <label>输入</label>
                  <textarea id="cd-input" rows="9" spellcheck="false" placeholder="在这里输入或粘贴文本…"></textarea>
                </div>
                <div id="cd-options" class="tb-stack"></div>
                <div class="tb-chips">
                  <button type="button" id="cd-sample" class="tb-chip">示例</button>
                  <button type="button" id="cd-paste" class="tb-chip">粘贴</button>
                  <button type="button" id="cd-clear" class="tb-chip">清空</button>
                </div>
              </div>
              <div class="tb-stack">
                <div class="tb-subhead"><h3>结果</h3></div>
                <div id="cd-output" class="tb-output tall mono-warm" aria-live="polite"></div>
                <div id="cd-meta" class="tb-status-line"></div>
                <div id="cd-extra" class="tb-stack"></div>
                <div class="tb-actions">
                  <button type="button" id="cd-copy">复制结果</button>
                  <button type="button" id="cd-save" class="secondary">保存文件</button>
                  <button type="button" id="cd-swap" class="secondary">交换</button>
                </div>
              </div>
            </div>
          </div>
        </div>`;

      ctx.onCleanup(() => clearTimeout(timer));

      function setSegActive(id, value) {
        const seg = ctx.q(`#${id}`);
        if (!seg) return;
        for (const button of seg.querySelectorAll('button[data-value]')) button.classList.toggle('active', button.dataset.value === value);
      }

      function checkOpt(key, label) {
        return `<label class="tb-check"><input type="checkbox" data-opt="${key}" ${opts[key] ? 'checked' : ''}><span>${label}</span></label>`;
      }

      function charsetOptions(selected) {
        return charsetList.map((item) => `<option value="${esc(item.id)}" ${item.id === selected ? 'selected' : ''}>${esc(item.name)}（${esc(item.id)}）</option>`).join('');
      }

      function renderOptions() {
        const box = ctx.q('#cd-options');
        if (mode === 'charset') {
          box.innerHTML = `
            <div class="tb-field-row">
              <div class="tb-field"><label>来源编码（字节从哪种编码来）</label><select id="cd-from">${charsetList.length ? charsetOptions(charsetFrom) : '<option value="">加载中…</option>'}</select></div>
              <div class="tb-field"><label>目标编码（字节按哪种编码读）</label><select id="cd-to">${charsetList.length ? charsetOptions(charsetTo) : '<option value="">加载中…</option>'}</select></div>
            </div>
            <div class="tb-chips"><button type="button" id="cd-swap-charset" class="tb-chip">互换来源 / 目标</button></div>
            <div class="tb-field"><label>输入形式</label><div>${ToolUI.seg('cd-kind', [['text', '文本'], ['hex', 'Hex'], ['base64', 'Base64']], charsetKind)}</div></div>
            <div class="tb-note">输入文本先按“来源”编码成字节，再把同一串字节按“目标”解释——用来还原以错误编码读出的乱码。输入形式为 Hex / Base64 时，“来源”不参与，直接解码字节。</div>`;
          ToolUI.bindSeg(root, 'cd-kind', (value) => { charsetKind = value; schedule(); });
          return;
        }
        let fields = '';
        if (mode === 'encode') {
          if (alg === 'base64') {
            fields += checkOpt('urlSafe', 'URL 安全（用 - 和 _）') + checkOpt('keepPadding', '保留 = 填充') + checkOpt('wrap76', '每 76 字符换行');
          }
          if (alg === 'hex') fields += checkOpt('uppercase', '十六进制大写') + checkOpt('prefix', '加 0x 前缀');
          if (['hex', 'binary', 'octal', 'decimal'].includes(alg)) {
            fields += `<div class="tb-field"><label>分隔符</label><select data-opt="separator">${CODEC_SEPARATORS.map(([value, label]) => `<option value="${value}" ${opts.separator === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>`;
            fields += `<div class="tb-field"><label>每行字节数（0 = 不换行）</label><input type="number" min="0" max="64" step="1" data-opt="wrapEvery" value="${opts.wrapEvery}"></div>`;
          }
          if (alg === 'url') fields += checkOpt('urlStrict', "严格模式：把 !'()* 也转义");
          if (alg === 'html') fields += checkOpt('numericOnly', '只输出数字实体（&#…;）');
          if (alg === 'unicode') fields += checkOpt('braced', '用 \\u{…} 花括号写法') + checkOpt('escapeASCII', 'ASCII 字符也转义');
          if (alg === 'jsonString') fields += checkOpt('escapeUnicode', '非 ASCII 字符转义成 \\uXXXX');
        } else {
          if (alg === 'url') fields += checkOpt('urlPlusAsSpace', '把 + 当作空格');
          fields += '<div class="tb-note">解码会自动识别常见写法：Base64 的 -_ 与缺失填充、Hex 的 0x 前缀与空格分隔、Unicode 的多种转义写法等。</div>';
        }
        box.innerHTML = `
          <div class="tb-field"><label>算法</label><select id="cd-alg">${CODEC_ALGS.map(([value, label]) => `<option value="${value}" ${value === alg ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
          ${fields || '<div class="tb-note">这个算法没有额外选项。</div>'}`;
      }

      function setOption(element) {
        const key = element.dataset.opt;
        if (!key) return;
        if (element.type === 'checkbox') opts[key] = element.checked;
        else if (key === 'wrapEvery') opts[key] = Math.max(0, Math.min(64, Math.round(Number(element.value) || 0)));
        else opts[key] = element.value;
      }

      function collectOptions() {
        return {
          urlSafe: opts.urlSafe, keepPadding: opts.keepPadding, wrap76: opts.wrap76,
          uppercase: opts.uppercase, prefix: opts.prefix, separator: opts.separator, wrapEvery: opts.wrapEvery,
          urlStrict: opts.urlStrict, urlPlusAsSpace: opts.urlPlusAsSpace, numericOnly: opts.numericOnly,
          braced: opts.braced, escapeASCII: opts.escapeASCII, escapeUnicode: opts.escapeUnicode
        };
      }

      function schedule() {
        clearTimeout(timer);
        timer = setTimeout(() => { run().catch(() => {}); }, 160);
      }

      async function run() {
        const my = ++seq;
        const input = ctx.q('#cd-input').value;
        const output = ctx.q('#cd-output');
        const meta = ctx.q('#cd-meta');
        const extra = ctx.q('#cd-extra');
        try {
          if (mode === 'charset') {
            const result = await ctx.call('codec.charset', { text: input, from: charsetFrom, to: charsetTo, inputKind: charsetKind });
            if (my !== seq) return;
            lastValue = String(result.text ?? '');
            output.textContent = lastValue;
            meta.innerHTML = `<span class="tb-badge info">${esc(result.from.name)} → ${esc(result.to.name)}</span><span class="tb-status-text">${result.bytes} 字节</span>${result.dumpTruncated ? '<span class="tb-badge warn">hex dump 只显示前 256 字节</span>' : ''}`;
            extra.innerHTML = `
              <div class="tb-kv-row"><span class="tb-kv-key">Base64</span><span class="tb-kv-val tb-mono-wrap">${esc(result.base64 || '（空）')}</span></div>
              <div class="tb-kv-row"><span class="tb-kv-key">Hex</span><span class="tb-kv-val tb-mono-wrap">${esc(result.hex || '（空）')}</span></div>
              <pre class="tb-hex-dump">${esc(result.dump || '')}</pre>`;
          } else {
            const result = await ctx.call(mode === 'encode' ? 'codec.encode' : 'codec.decode', {
              algorithm: alg, text: input, options: collectOptions()
            });
            if (my !== seq) return;
            lastValue = String(result.value ?? '');
            output.textContent = lastValue;
            const bytes = new TextEncoder().encode(lastValue).length;
            meta.innerHTML = `<span class="tb-status-text">${[...lastValue].length} 字符 · ${bytes} 字节</span>`;
            extra.innerHTML = '';
          }
        } catch (error) {
          if (my !== seq) return;
          lastValue = '';
          output.textContent = '';
          meta.innerHTML = '';
          extra.innerHTML = `<div class="tb-error-box">${esc(error?.message || String(error))}</div>`;
        }
      }

      async function fillSample() {
        clearTimeout(timer);
        if (mode === 'charset') {
          charsetFrom = 'gb18030';
          charsetTo = 'utf8';
          charsetKind = 'text';
          renderOptions();
          setSegActive('cd-kind', 'text');
          ctx.q('#cd-input').value = '浣犲ソ';
          schedule();
          return;
        }
        const sample = CODEC_SAMPLES[alg];
        if (sample) {
          ctx.q('#cd-input').value = mode === 'encode' ? sample.plain : sample.encoded;
          schedule();
          return;
        }
        if (mode === 'encode') {
          ctx.q('#cd-input').value = CODEC_SAMPLE;
          schedule();
          return;
        }
        try {
          const result = await ctx.call('codec.encode', { algorithm: alg, text: CODEC_SAMPLE, options: collectOptions() });
          ctx.q('#cd-input').value = String(result.value ?? '');
          schedule();
        } catch (error) {
          ctx.notify(error?.message || String(error), true);
        }
      }

      const box = ctx.q('#cd-options');
      ctx.listen(box, 'change', (event) => {
        const target = event.target;
        if (target.id === 'cd-alg') {
          alg = target.value;
          renderOptions();
          schedule();
          return;
        }
        if (target.id === 'cd-from') { charsetFrom = target.value; schedule(); return; }
        if (target.id === 'cd-to') { charsetTo = target.value; schedule(); return; }
        if (target.dataset.opt) { setOption(target); schedule(); }
      });
      ctx.listen(box, 'input', (event) => {
        if (event.target.dataset.opt) { setOption(event.target); schedule(); }
      });
      ctx.listen(box, 'click', (event) => {
        if (event.target.closest('#cd-swap-charset')) {
          const swap = charsetFrom;
          charsetFrom = charsetTo;
          charsetTo = swap;
          renderOptions();
          schedule();
        }
      });

      ctx.listen(ctx.q('#cd-input'), 'input', schedule);

      ToolUI.bindSeg(root, 'cd-mode', (value) => {
        mode = value;
        renderOptions();
        schedule();
      });

      ctx.listen(root, 'click', async (event) => {
        const button = event.target.closest('button');
        if (!button || !button.id) return;
        const id = button.id;
        if (id === 'cd-sample') { await fillSample(); return; }
        if (id === 'cd-paste') {
          try {
            const result = await ctx.call('codec.readClipboard');
            if (!result.text) { ctx.notify('剪贴板里没有文本', true); return; }
            ctx.q('#cd-input').value = result.text;
            schedule();
          } catch (error) {
            ctx.notify(error?.message || String(error), true);
          }
          return;
        }
        if (id === 'cd-clear') {
          ctx.q('#cd-input').value = '';
          ctx.q('#cd-output').textContent = '';
          ctx.q('#cd-meta').innerHTML = '';
          ctx.q('#cd-extra').innerHTML = '';
          lastValue = '';
          return;
        }
        if (id === 'cd-copy') {
          if (!lastValue) { ctx.notify('还没有可复制的结果', true); return; }
          ctx.copyText(lastValue, '结果已复制');
          return;
        }
        if (id === 'cd-save') {
          if (!lastValue) { ctx.notify('还没有可保存的结果', true); return; }
          try {
            const suffix = mode === 'charset' ? `${charsetFrom}-${charsetTo}` : alg;
            const result = await ctx.call('codec.saveFile', { text: lastValue, suggestedName: `seraphim-${mode}-${suffix}.txt` });
            if (result && result.saved) ctx.notify(`已保存到 ${result.path}`);
          } catch (error) {
            ctx.notify(error?.message || String(error), true);
          }
          return;
        }
        if (id === 'cd-swap') {
          if (!lastValue) { ctx.notify('还没有可以交换的结果', true); return; }
          ctx.q('#cd-input').value = lastValue;
          if (mode === 'charset') {
            const swap = charsetFrom;
            charsetFrom = charsetTo;
            charsetTo = swap;
            charsetKind = 'text';
            renderOptions();
          } else {
            mode = mode === 'encode' ? 'decode' : 'encode';
            setSegActive('cd-mode', mode);
            renderOptions();
          }
          schedule();
        }
      });

      renderOptions();
      try {
        const listed = await ctx.call('codec.charsets');
        charsetList = Array.isArray(listed) ? listed : (listed && Array.isArray(listed.charsets) ? listed.charsets : []);
      } catch (error) {
        charsetList = [];
        ctx.notify(error?.message || String(error), true);
      }
      if (!charsetList.some((item) => item.id === charsetFrom)) charsetFrom = charsetList[0]?.id || 'utf8';
      if (!charsetList.some((item) => item.id === charsetTo)) charsetTo = charsetList[0]?.id || 'utf8';
      if (mode === 'charset') { renderOptions(); schedule(); }
    }
  });

  /* ============================== QRCode ============================== */
  const QR_TEMPLATES = [
    ['url', '网址'], ['text', '文本'], ['wifi', 'Wi-Fi'], ['contact', '名片'],
    ['email', '邮件'], ['phone', '电话'], ['sms', '短信'], ['location', '位置']
  ];
  const QR_FIELDS = {
    url: [['url', '网址', 'input', 'https://example.com/page']],
    text: [['text', '文本', 'textarea', '要放进二维码的任意文本…']],
    wifi: [
      ['wifiSsid', '网络名称（SSID）', 'input', ''],
      ['wifiPassword', '密码', 'input', ''],
      ['wifiType', '加密方式', 'select', [['WPA', 'WPA/WPA2'], ['WEP', 'WEP'], ['nopass', '无密码']]],
      ['wifiHidden', '隐藏网络', 'checkbox', '']
    ],
    contact: [
      ['name', '姓名', 'input', ''], ['phone', '电话', 'input', ''], ['email', '邮箱', 'input', ''],
      ['org', '公司', 'input', ''], ['title', '职位', 'input', ''], ['contactUrl', '网址', 'input', ''], ['address', '地址', 'input', '']
    ],
    email: [['mailTo', '收件人', 'input', ''], ['mailSubject', '主题', 'input', ''], ['mailBody', '正文', 'textarea', '']],
    phone: [['telNumber', '电话号码', 'input', '']],
    sms: [['smsNumber', '电话号码', 'input', ''], ['smsBody', '短信内容', 'textarea', '']],
    location: [['lat', '纬度', 'input', '39.9042'], ['lon', '经度', 'input', '116.4074']]
  };
  const QR_SIZE_PRESETS = [256, 384, 512, 768, 1024];
  const QR_ONE_D_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'upc_ean_extension'];
  const QR_FORMAT_LABELS = {
    qr_code: 'QR Code', ean_13: 'EAN-13', ean_8: 'EAN-8', upc_a: 'UPC-A', upc_e: 'UPC-E',
    code_128: 'Code 128', code_39: 'Code 39', code_93: 'Code 93', itf: 'ITF', codabar: 'Codabar',
    data_matrix: 'Data Matrix', aztec: 'Aztec', pdf417: 'PDF417', maxicode: 'MaxiCode',
    rss_14: 'RSS-14', rss_expanded: 'RSS Expanded', upc_ean_extension: 'UPC/EAN Extension'
  };

  function qrWifiEscape(value) {
    return String(value || '').replace(/([\\;,":])/g, '\\$1');
  }

  function qrVcardEscape(value) {
    return String(value || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  }

  function qrLoadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('图片无法读取或格式不支持。'));
      image.src = src;
    });
  }

  function qrReadFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取图片文件失败。'));
      reader.readAsDataURL(file);
    });
  }

  function qrPayloadKind(payload) {
    const value = String(payload ?? '').trim();
    if (/^https?:\/\//i.test(value)) return { id: 'url', label: '链接' };
    if (/^WIFI:/i.test(value)) return { id: 'wifi', label: 'Wi-Fi' };
    if (/BEGIN:VCARD/i.test(value)) return { id: 'vcard', label: '名片' };
    if (/^mailto:/i.test(value)) return { id: 'email', label: '邮件' };
    if (/^tel:/i.test(value)) return { id: 'phone', label: '电话' };
    if (/^smsto:/i.test(value)) return { id: 'sms', label: '短信' };
    if (/^geo:/i.test(value)) return { id: 'geo', label: '位置' };
    return { id: 'text', label: '文本' };
  }

  function qrFormatTime(ms) {
    if (!ms) return '';
    const date = new Date(Number(ms));
    if (Number.isNaN(date.getTime())) return '';
    const pad = (value) => String(value).padStart(2, '0');
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function zxingFormatName(format) {
    const ZX = window.ZXing;
    const raw = ZX && ZX.BarcodeFormat ? ZX.BarcodeFormat[format] : format;
    return String(raw || '').toLowerCase();
  }

  function zxingResultBox(result, scale) {
    try {
      const points = typeof result.getResultPoints === 'function' ? result.getResultPoints() : [];
      if (!points || !points.length) return null;
      const xs = [];
      const ys = [];
      for (const point of points) {
        const x = typeof point.getX === 'function' ? point.getX() : Number(point.x);
        const y = typeof point.getY === 'function' ? point.getY() : Number(point.y);
        if (Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y); }
      }
      if (!xs.length) return null;
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);
      return {
        x: minX / scale,
        y: minY / scale,
        w: Math.max(2 / scale, (maxX - minX) / scale),
        h: Math.max(2 / scale, (maxY - minY) / scale)
      };
    } catch (error) {
      return null;
    }
  }

  function decodeWithZxing(canvas, scale, allowOneD = true) {
    const ZX = window.ZXing;
    if (!ZX || typeof ZX.MultiFormatReader !== 'function') return [];
    try {
      const hints = new Map();
      hints.set(ZX.DecodeHintType.TRY_HARDER, true);
      const allFormats = [
        ZX.BarcodeFormat.QR_CODE, ZX.BarcodeFormat.EAN_13, ZX.BarcodeFormat.EAN_8,
        ZX.BarcodeFormat.UPC_A, ZX.BarcodeFormat.UPC_E, ZX.BarcodeFormat.CODE_128,
        ZX.BarcodeFormat.CODE_39, ZX.BarcodeFormat.CODE_93, ZX.BarcodeFormat.ITF,
        ZX.BarcodeFormat.CODABAR, ZX.BarcodeFormat.DATA_MATRIX, ZX.BarcodeFormat.AZTEC,
        ZX.BarcodeFormat.PDF_417
      ];
      const formats = allFormats.filter((value) => value !== undefined && (allowOneD || value === ZX.BarcodeFormat.QR_CODE));
      hints.set(ZX.DecodeHintType.POSSIBLE_FORMATS, formats);
      const reader = new ZX.MultiFormatReader();
      reader.setHints(hints);
      const luminance = new ZX.HTMLCanvasElementLuminanceSource(canvas);
      const bitmap = new ZX.BinaryBitmap(new ZX.HybridBinarizer(luminance));
      let result = null;
      try {
        result = reader.decodeWithState(bitmap);
      } catch (error) {
        result = null;
      }
      if (!result) {
        try {
          const inverted = new ZX.BinaryBitmap(new ZX.HybridBinarizer(new ZX.InvertedLuminanceSource(luminance)));
          result = reader.decodeWithState(inverted);
        } catch (error) {
          result = null;
        }
      }
      try { reader.reset(); } catch (error) { /* ignore */ }
      if (!result) return [];
      const payload = typeof result.getText === 'function' ? String(result.getText() ?? '') : '';
      if (!payload) return [];
      return [{
        format: zxingFormatName(typeof result.getBarcodeFormat === 'function' ? result.getBarcodeFormat() : ''),
        payload,
        box: zxingResultBox(result, scale)
      }];
    } catch (error) {
      return [];
    }
  }

  async function qrLoadImagePrepared(dataUrl, load) {
    try {
      const image = await qrLoadImage(dataUrl);
      return { image, dataUrl, converted: false };
    } catch (originalError) {
      let prepared;
      try {
        prepared = await load('qrcode.prepareImage', { dataUrl });
      } catch (prepareError) {
        const detail = prepareError?.message || String(prepareError || '');
        throw new Error(detail ? `${originalError.message} ${detail}` : originalError.message);
      }
      if (!prepared || !prepared.dataUrl) throw originalError;
      const image = await qrLoadImage(prepared.dataUrl);
      return { image, dataUrl: prepared.dataUrl, converted: !!prepared.converted };
    }
  }

  Toolbox.registerTool({
    id: 'qrcode',
    group: '文本与编码',
    title: '二维码',
    subtitle: '生成与识别二维码：8 种内容模板、尺寸与纠错设置，支持图片、剪贴板与摄像头。',
    async mount(root, ctx) {
      const { esc } = ctx;
      const fields = {
        url: 'https://', text: '',
        wifiSsid: '', wifiPassword: '', wifiType: 'WPA', wifiHidden: false,
        name: '', phone: '', email: '', org: '', title: '', contactUrl: '', address: '',
        mailTo: '', mailSubject: '', mailBody: '',
        telNumber: '', smsNumber: '', smsBody: '', lat: '', lon: ''
      };
      let tpl = 'url';
      let text = '';
      let size = 768;
      let level = 'M';
      let margin = 4;
      let foreground = '#000000';
      let background = '#ffffff';
      let transparent = false;
      let result = null;
      let genSeq = 0;
      let genTimer = null;
      let qrMode = 'generate';
      let scanResults = [];
      let currentScan = null;
      let expanded = new Set();
      let scanSeq = 0;
      let cameraStream = null;
      let cameraTimer = null;
      let camBusy = false;
      let camLastKey = '';
      let barcodeApiPromise = null;

      root.innerHTML = `
        <div class="tb-page">
          <div class="tb-card">
            <div class="tb-card-head"><h2>二维码</h2>${ToolUI.seg('qr-mode', [['generate', '生成'], ['scan', '识别']], 'generate')}</div>
          </div>

          <div class="tb-card" id="qr-gen">
            <div class="tb-split">
              <div class="tb-stack">
                <div class="tb-subhead"><h3>内容模板</h3></div>
                <div id="qr-tpl" class="tb-chips">${QR_TEMPLATES.map(([value, label]) => `<button type="button" class="tb-chip" data-tpl="${value}">${label}</button>`).join('')}</div>
                <div id="qr-fields" class="tb-stack"></div>
                <div class="tb-field">
                  <label>最终内容（可手动修改）</label>
                  <textarea id="qr-text" rows="4" spellcheck="false" placeholder="二维码内容…"></textarea>
                </div>
                <div class="tb-status-line" id="qr-counts"></div>
                <div class="tb-chips">
                  <button type="button" id="qr-paste" class="tb-chip">粘贴</button>
                  <button type="button" id="qr-clear" class="tb-chip">清空</button>
                </div>
              </div>
              <div class="tb-stack">
                <div class="tb-subhead"><h3>样式与尺寸</h3></div>
                <div class="tb-field-row">
                  <div class="tb-field"><label>纠错等级</label><select id="qr-level">${optionList([['L', 'L（约 7%）'], ['M', 'M（约 15%）'], ['Q', 'Q（约 25%）'], ['H', 'H（约 30%）']], 'M')}</select></div>
                  <div class="tb-field"><label>静默区（模块）</label><input id="qr-margin" type="number" min="0" max="16" step="1" value="4"></div>
                </div>
                <div class="tb-field-row">
                  <div class="tb-field"><label>前景色</label><input id="qr-fg" type="color" value="#000000"></div>
                  <div class="tb-field"><label>背景色</label><input id="qr-bg" type="color" value="#ffffff"></div>
                  <label class="tb-check"><input id="qr-transparent" type="checkbox"><span>透明背景</span></label>
                </div>
                <div class="tb-field-row">
                  <div class="tb-field"><label>尺寸预设</label><div id="qr-sizes" class="tb-chips">${QR_SIZE_PRESETS.map((value) => `<button type="button" class="tb-chip" data-size="${value}">${value}</button>`).join('')}</div></div>
                  <div class="tb-field"><label>自定义尺寸（128–2048 px）</label><input id="qr-size" type="number" min="128" max="2048" step="32" value="768"></div>
                </div>
                <div id="qr-margin-warn" class="tb-warning-box"></div>
                <div id="qr-error" class="tb-error-box"></div>
              </div>
            </div>
            <hr class="tb-divider">
            <div class="tb-split">
              <div class="tb-stack">
                <div class="tb-qr-preview" id="qr-preview"><div class="tb-qr-placeholder">在上方填写内容，二维码会实时出现在这里。</div></div>
                <div class="tb-status-line" id="qr-status"></div>
              </div>
              <div class="tb-stack">
                <div class="tb-subhead"><h3>输出</h3></div>
                <div class="tb-actions">
                  <button type="button" id="qr-copy-image">复制图像</button>
                  <button type="button" id="qr-save-png" class="secondary">保存 PNG</button>
                  <button type="button" id="qr-save-svg" class="secondary">保存 SVG</button>
                  <button type="button" id="qr-copy-content" class="secondary">复制内容</button>
                </div>
                <div class="tb-note">PNG 与 SVG 会带上当前颜色、透明背景、静默区设置；保存与复制图像走主进程。内容为空时不生成。</div>
              </div>
            </div>
          </div>

          <div class="tb-card tb-hidden" id="qr-scan">
            <div class="tb-card-head"><h2>识别二维码 / 条码</h2><span class="tb-muted">二维码与 1D 条码由本地 jsQR / ZXing 解码</span></div>
            <div class="tb-actions">
              <button type="button" id="qr-scan-file">选择图片</button>
              <button type="button" id="qr-scan-paste" class="secondary">从剪贴板读图</button>
              <button type="button" id="qr-scan-cam" class="secondary">打开摄像头</button>
              <button type="button" id="qr-scan-stop" class="secondary">关闭摄像头</button>
              <button type="button" id="qr-scan-rescan" class="secondary">重新识别</button>
              <button type="button" id="qr-scan-clear" class="secondary">清空</button>
            </div>
            <input type="file" id="qr-scan-input" accept="image/*,.heic,.heif,.tif,.tiff,.avif,.webp" class="tb-hidden">
            <label class="tb-check"><input type="checkbox" id="qr-allow-1d" checked><span>同时识别一维码（EAN / Code 128 / PDF417 等）</span></label>
            <div id="qr-cam-wrap" class="tb-hidden">
              <div class="tb-camera">
                <video id="qr-cam-video" playsinline muted></video>
                <div class="tb-camera-frame"></div>
              </div>
              <div id="qr-cam-note" class="tb-camera-note"></div>
              <button type="button" id="qr-cam-settings" class="secondary tb-hidden">打开系统设置 → 摄像头</button>
            </div>
            <div id="qr-scan-stage" class="tb-scan-stage tb-hidden"></div>
            <div id="qr-one-d" class="tb-note"></div>
            <div id="qr-scan-notice" class="tb-warning-box"></div>
            <div id="qr-scan-status" class="tb-status-line"></div>
            <div id="qr-scan-results" class="tb-scan-results"></div>
          </div>
        </div>`;

      ctx.onCleanup(() => {
        clearTimeout(genTimer);
        stopCamera();
      });

      function setSegActive(id, value) {
        const seg = ctx.q(`#${id}`);
        if (!seg) return;
        for (const button of seg.querySelectorAll('button[data-value]')) button.classList.toggle('active', button.dataset.value === value);
      }

      function assembleContent() {
        const f = fields;
        switch (tpl) {
          case 'url': return String(f.url || '').trim();
          case 'text': return String(f.text || '');
          case 'wifi': {
            const type = f.wifiType === 'nopass' ? 'nopass' : (f.wifiType === 'WEP' ? 'WEP' : 'WPA');
            const parts = [`T:${type};`, `S:${qrWifiEscape(f.wifiSsid)};`];
            if (type !== 'nopass') parts.push(`P:${qrWifiEscape(f.wifiPassword)};`);
            if (f.wifiHidden) parts.push('H:true;');
            return `WIFI:${parts.join('')};`;
          }
          case 'contact': {
            const esc2 = qrVcardEscape;
            const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${esc2(f.name)}`, `FN:${esc2(f.name)}`];
            if (f.org) lines.push(`ORG:${esc2(f.org)}`);
            if (f.title) lines.push(`TITLE:${esc2(f.title)}`);
            if (f.phone) lines.push(`TEL;TYPE=CELL:${esc2(f.phone)}`);
            if (f.email) lines.push(`EMAIL:${esc2(f.email)}`);
            if (f.contactUrl) lines.push(`URL:${esc2(f.contactUrl)}`);
            if (f.address) lines.push(`ADR;TYPE=HOME:;;${esc2(f.address)};;;;`);
            lines.push('END:VCARD');
            return lines.join('\n');
          }
          case 'email': {
            const params = [];
            if (f.mailSubject) params.push(`subject=${encodeURIComponent(f.mailSubject)}`);
            if (f.mailBody) params.push(`body=${encodeURIComponent(f.mailBody)}`);
            return `mailto:${String(f.mailTo || '').trim()}${params.length ? `?${params.join('&')}` : ''}`;
          }
          case 'phone': return `tel:${String(f.telNumber || '').trim()}`;
          case 'sms': return `SMSTO:${String(f.smsNumber || '').trim()}:${String(f.smsBody || '')}`;
          case 'location': {
            const lat = String(f.lat || '').trim();
            const lon = String(f.lon || '').trim();
            if (!lat && !lon) return '';
            return `geo:${lat},${lon}`;
          }
          default: return '';
        }
      }

      function renderFields() {
        const defs = QR_FIELDS[tpl] || [];
        ctx.q('#qr-fields').innerHTML = defs.map(([key, label, type, extra]) => {
          if (type === 'select') {
            return `<div class="tb-field"><label>${esc(label)}</label><select data-field="${key}">${extra.map(([value, text2]) => `<option value="${value}" ${fields[key] === value ? 'selected' : ''}>${text2}</option>`).join('')}</select></div>`;
          }
          if (type === 'checkbox') {
            return `<label class="tb-check"><input type="checkbox" data-field="${key}" ${fields[key] ? 'checked' : ''}><span>${esc(label)}</span></label>`;
          }
          if (type === 'textarea') {
            return `<div class="tb-field"><label>${esc(label)}</label><textarea data-field="${key}" rows="3" spellcheck="false" placeholder="${esc(extra)}">${esc(fields[key] || '')}</textarea></div>`;
          }
          return `<div class="tb-field"><label>${esc(label)}</label><input data-field="${key}" value="${esc(fields[key] || '')}" placeholder="${esc(extra)}" autocomplete="off"></div>`;
        }).join('');
        for (const chip of ctx.qa('#qr-tpl [data-tpl]')) chip.classList.toggle('active', chip.dataset.tpl === tpl);
      }

      function updateCounts() {
        const chars = [...text].length;
        const bytes = new TextEncoder().encode(text).length;
        ctx.q('#qr-counts').innerHTML = `<span class="tb-badge ${chars ? 'info' : 'muted'}">字符 ${chars}</span><span class="tb-badge ${bytes ? 'info' : 'muted'}">字节 ${bytes}</span><span class="tb-muted tb-small">二维码容量受纠错等级与内容长度限制</span>`;
      }

      function updateMarginWarning() {
        const box = ctx.q('#qr-margin-warn');
        box.textContent = margin < 4 ? `静默区（margin）只有 ${margin} 个模块，低于建议的 4 个——部分扫码器可能无法识别。` : '';
      }

      function applySize(value) {
        size = Math.max(128, Math.min(2048, Math.round(Number(value) || 768)));
        const input = ctx.q('#qr-size');
        if (input) input.value = String(size);
        for (const chip of ctx.qa('#qr-sizes [data-size]')) chip.classList.toggle('active', Number(chip.dataset.size) === size);
        scheduleGenerate();
      }

      function scheduleGenerate() {
        clearTimeout(genTimer);
        genTimer = setTimeout(() => { generate().catch(() => {}); }, 180);
      }

      async function generate() {
        const my = ++genSeq;
        const status = ctx.q('#qr-status');
        const preview = ctx.q('#qr-preview');
        const errorBox = ctx.q('#qr-error');
        const textNow = text;
        if (!textNow.trim()) {
          result = null;
          preview.innerHTML = '<div class="tb-qr-placeholder">在上方填写内容，二维码会实时出现在这里。</div>';
          preview.classList.remove('checker');
          status.innerHTML = '<span class="tb-badge muted">等待内容</span>';
          errorBox.textContent = '';
          return;
        }
        status.innerHTML = '<span class="tb-badge muted">生成中…</span>';
        try {
          const generated = await ctx.call('qrcode.generate', {
            text: textNow, size, level, margin, foreground, background, transparent
          });
          if (my !== genSeq) return;
          result = generated;
          preview.innerHTML = `<img alt="二维码预览" src="${generated.dataUrl}">`;
          preview.classList.toggle('checker', !!transparent);
          status.innerHTML = `<span class="tb-badge good">已生成</span><span class="tb-status-text">${generated.actualSize}×${generated.actualSize} px · ${generated.modules} 模块 · 纠错 ${esc(generated.level)} · 每模块 ${generated.pixelsPerModule} px · 静默区 ${generated.margin} 模块</span>`;
          errorBox.textContent = '';
        } catch (error) {
          if (my !== genSeq) return;
          result = null;
          preview.innerHTML = '<div class="tb-qr-placeholder">生成失败，请检查内容或参数。</div>';
          preview.classList.remove('checker');
          status.innerHTML = '<span class="tb-badge bad">生成失败</span>';
          errorBox.textContent = error?.message || String(error);
        }
      }

      function fieldsChanged() {
        if (tpl === 'text') {
          text = String(fields.text || '');
        } else {
          text = assembleContent();
        }
        ctx.q('#qr-text').value = text;
        updateCounts();
        scheduleGenerate();
      }

      function clearGenerate() {
        for (const key of Object.keys(fields)) {
          if (key === 'wifiType') fields[key] = 'WPA';
          else if (key === 'wifiHidden') fields[key] = false;
          else fields[key] = '';
        }
        text = '';
        renderFields();
        ctx.q('#qr-text').value = '';
        updateCounts();
        updateMarginWarning();
        errorBoxClear();
        clearTimeout(genTimer);
        generate().catch(() => {});
      }

      function errorBoxClear() {
        const box = ctx.q('#qr-error');
        if (box) box.textContent = '';
      }

      function showMode(value) {
        qrMode = value;
        ctx.q('#qr-gen').classList.toggle('tb-hidden', value !== 'generate');
        ctx.q('#qr-scan').classList.toggle('tb-hidden', value !== 'scan');
        if (value !== 'scan') stopCamera();
        setSegActive('qr-mode', value);
      }

      function allowOneDEnabled() {
        const el = ctx.q('#qr-allow-1d');
        return !el || el.checked;
      }

      async function rescanCurrent() {
        if (!currentScan || !currentScan.dataUrl) {
          ctx.notify('还没有可重新识别的图片', true);
          return;
        }
        const dataUrl = currentScan.dataUrl;
        const label = currentScan.label || '当前图片';
        stopCamera();
        await scanDataUrl(dataUrl, label);
      }

      function getBarcodeApi() {
        if (!barcodeApiPromise) {
          barcodeApiPromise = (async () => {
            const BarcodeDetectorClass = window.BarcodeDetector;
            if (typeof BarcodeDetectorClass !== 'function') return { supported: false, formats: [] };
            try {
              const formats = typeof BarcodeDetectorClass.getSupportedFormats === 'function'
                ? await BarcodeDetectorClass.getSupportedFormats()
                : [];
              return { supported: true, formats: Array.isArray(formats) ? formats : [] };
            } catch (error) {
              return { supported: false, formats: [] };
            }
          })();
        }
        return barcodeApiPromise;
      }

      async function scanSource(source, naturalWidth, naturalHeight, factors, allowOneD = true) {
        const api = await getBarcodeApi();
        const oneDFormats = allowOneD ? api.formats.filter((format) => QR_ONE_D_FORMATS.includes(format)) : [];
        const oneDEl = ctx.q('#qr-one-d');
        if (oneDEl) {
          if (!allowOneD) oneDEl.textContent = '一维码识别已关闭，只识别二维码。';
          else if (window.ZXing) {
            const extra = oneDFormats.length ? `；BarcodeDetector 也支持 ${oneDFormats.join('、')}` : '';
            oneDEl.textContent = `1D 条码：本地 ZXing 引擎可用（EAN/UPC/Code 128/Code 39/Code 93/ITF/Codabar）${extra}。`;
          } else if (!api.supported) oneDEl.textContent = '1D 条码：当前环境不支持（BarcodeDetector 与 ZXing 都不可用），只能识别二维码。';
          else if (!oneDFormats.length) oneDEl.textContent = '1D 条码：当前环境没有可用的 1D 格式支持，只能识别二维码。';
          else oneDEl.textContent = `1D 条码：支持 ${oneDFormats.join('、')}。`;
        }
        const baseScale = Math.min(1, 1600 / Math.max(naturalWidth, naturalHeight));
        const scales = factors || [1, 0.75, 0.5, 1.2];
        const merged = new Map();
        for (const factor of scales) {
          const scale = baseScale * factor;
          const sw = Math.max(1, Math.round(naturalWidth * scale));
          const sh = Math.max(1, Math.round(naturalHeight * scale));
          const canvas = document.createElement('canvas');
          canvas.width = sw;
          canvas.height = sh;
          const c2 = canvas.getContext('2d', { willReadFrequently: true });
          if (!c2) continue;
          c2.fillStyle = '#ffffff';
          c2.fillRect(0, 0, sw, sh);
          c2.drawImage(source, 0, 0, sw, sh);
          const found = [];
          if (api.supported && api.formats.length) {
            try {
              const detectorFormats = allowOneD ? api.formats : api.formats.filter((format) => format === 'qr_code');
              if (detectorFormats.length) {
                const detector = new window.BarcodeDetector({ formats: detectorFormats });
                const items = await detector.detect(canvas);
                for (const item of items || []) {
                  const box = item.boundingBox;
                  found.push({
                    format: item.format,
                    payload: String(item.rawValue ?? ''),
                    box: box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null
                  });
                }
              }
            } catch (error) { /* 该格式组合不支持时忽略，仍跑 jsQR */ }
          }
          if (typeof window.jsQR === 'function') {
            const mask = document.createElement('canvas');
            mask.width = sw;
            mask.height = sh;
            const mctx = mask.getContext('2d', { willReadFrequently: true });
            mctx.drawImage(canvas, 0, 0);
            for (let round = 0; round < 8; round++) {
              const image = mctx.getImageData(0, 0, sw, sh);
              let code = null;
              try { code = window.jsQR(image.data, sw, sh, { inversionAttempts: 'attemptBoth' }); } catch (error) { code = null; }
              if (!code || !code.location) break;
              const loc = code.location;
              const xs = [loc.topLeftCorner.x, loc.topRightCorner.x, loc.bottomRightCorner.x, loc.bottomLeftCorner.x];
              const ys = [loc.topLeftCorner.y, loc.topRightCorner.y, loc.bottomRightCorner.y, loc.bottomLeftCorner.y];
              const minX = Math.min(...xs);
              const minY = Math.min(...ys);
              const maxX = Math.max(...xs);
              const maxY = Math.max(...ys);
              found.push({
                format: 'qr_code',
                payload: String(code.data ?? ''),
                box: { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) }
              });
              const pad = 6;
              mctx.fillStyle = '#ffffff';
              mctx.beginPath();
              mctx.moveTo(loc.topLeftCorner.x - pad, loc.topLeftCorner.y - pad);
              mctx.lineTo(loc.topRightCorner.x + pad, loc.topRightCorner.y - pad);
              mctx.lineTo(loc.bottomRightCorner.x + pad, loc.bottomRightCorner.y + pad);
              mctx.lineTo(loc.bottomLeftCorner.x - pad, loc.bottomLeftCorner.y + pad);
              mctx.closePath();
              mctx.fill();
              if (!code.data) break;
            }
          }
          for (const hit of decodeWithZxing(canvas, scale, allowOneD)) found.push(hit);
          for (const hit of found) {
            const key = `${hit.format}|${hit.payload}`;
            const box = hit.box ? { x: hit.box.x / scale, y: hit.box.y / scale, w: hit.box.w / scale, h: hit.box.h / scale } : null;
            const existing = merged.get(key);
            if (existing) {
              existing.hits += 1;
              if (!existing.box && box) existing.box = box;
            } else {
              merged.set(key, { format: hit.format, payload: hit.payload, box, hits: 1 });
            }
          }
        }
        return [...merged.values()].map((item) => ({
          ...item,
          confidence: Math.min(0.99, 0.45 + 0.18 * item.hits)
        }));
      }

      function renderResultCards() {
        const box = ctx.q('#qr-scan-results');
        if (!scanResults.length) {
          box.innerHTML = '<div class="tb-empty">没有识别到二维码或条码。试试更换更清晰、码占画面更大的图片，或换一张图片。</div>';
          return;
        }
        box.innerHTML = scanResults.map((item, index) => {
          const payload = String(item.payload ?? '');
          const long = payload.length > 180;
          const isExpanded = expanded.has(index);
          const shown = long && !isExpanded ? `${payload.slice(0, 180)}…` : payload;
          const isUrl = /^https?:\/\//i.test(payload);
          const kind = qrPayloadKind(payload);
          const when = qrFormatTime(item.timestamp);
          const formatLabel = QR_FORMAT_LABELS[item.format] || (item.format === 'text' ? '纯文本' : item.format) || '未知类型';
          return `<div class="tb-scan-card" data-index="${index}">
            <div class="tb-scan-head">
              <span class="tb-scan-index">${index + 1}</span>
              <span class="tb-badge info">${esc(formatLabel)}</span>
              <span class="tb-badge ${kind.id === 'url' ? 'warn' : 'info'}">${esc(kind.label)}</span>
              ${item.confidence === null || item.confidence === undefined ? '' : `<span class="tb-badge ${item.confidence >= 0.8 ? 'good' : item.confidence >= 0.55 ? 'warn' : 'muted'}">参考置信度 ${Math.round((item.confidence || 0) * 100)}%</span>`}
              <span class="tb-muted tb-small">${esc(item.source || '')}${when ? ` · ${esc(when)}` : ''}${item.hits ? ` · ${item.hits} 次采样命中` : ''} · ${[...payload].length} 字符</span>
            </div>
            <div class="tb-scan-payload">${esc(shown)}</div>
            <div class="tb-scan-actions">
              <button type="button" class="tb-chip small" data-scan-copy="${index}">复制内容</button>
              ${isUrl ? `<button type="button" class="tb-chip small" data-scan-open="${index}">打开链接</button>` : ''}
              ${long ? `<button type="button" class="tb-chip small" data-scan-expand="${index}">${isExpanded ? '收起' : '展开全部'}</button>` : ''}
            </div>
          </div>`;
        }).join('');
      }

      function renderResults(results, info = {}) {
        const stamp = info.timestamp || Date.now();
        const source = info.source || '';
        scanResults = results.map((item) => ({
          ...item,
          source: item.source || source,
          timestamp: item.timestamp || stamp
        }));
        expanded = new Set();
        const overlay = info.drawBoxes ? (currentScan && currentScan.canvas) : null;
        if (overlay) {
          const c2 = overlay.getContext('2d');
          c2.clearRect(0, 0, overlay.width, overlay.height);
          const line = Math.max(2, Math.round(Math.max(overlay.width, overlay.height) / 320));
          c2.lineWidth = line;
          c2.strokeStyle = '#0a84ff';
          c2.fillStyle = 'rgba(231,160,78,0.16)';
          for (const item of results) {
            if (!item.box) continue;
            c2.fillRect(item.box.x, item.box.y, item.box.w, item.box.h);
            c2.strokeRect(item.box.x, item.box.y, item.box.w, item.box.h);
          }
        }
        renderResultCards();
      }

      function stopCamera() {
        if (cameraTimer) { clearInterval(cameraTimer); cameraTimer = null; }
        if (cameraStream) {
          try { for (const track of cameraStream.getTracks()) track.stop(); } catch (error) { /* ignore */ }
          cameraStream = null;
        }
        camBusy = false;
        camLastKey = '';
        const wrap = ctx.q('#qr-cam-wrap');
        if (wrap) wrap.classList.add('tb-hidden');
        const video = ctx.q('#qr-cam-video');
        if (video) {
          try { video.pause(); } catch (error) { /* ignore */ }
          try { video.srcObject = null; } catch (error) { /* ignore */ }
        }
      }

      async function startCamera() {
        stopCamera();
        const wrap = ctx.q('#qr-cam-wrap');
        const video = ctx.q('#qr-cam-video');
        const note = ctx.q('#qr-cam-note');
        const settingsBtn = ctx.q('#qr-cam-settings');
        if (settingsBtn) settingsBtn.classList.add('tb-hidden');
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
          wrap.classList.remove('tb-hidden');
          note.textContent = '当前环境无法使用摄像头（navigator.mediaDevices.getUserMedia 不可用，可能是运行环境或权限策略限制）。请改用“选择图片”或“从剪贴板读图”。';
          return;
        }
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
          cameraStream = stream;
          wrap.classList.remove('tb-hidden');
          video.srcObject = stream;
          try { await video.play(); } catch (error) { /* 自动播放被拦截时仍会显示预览 */ }
          note.textContent = '摄像头已开启，正在自动扫描画面中的二维码…';
          const canvas = document.createElement('canvas');
          cameraTimer = setInterval(async () => {
            if (camBusy || !cameraStream || !video.videoWidth || !video.videoHeight) return;
            camBusy = true;
            try {
              const w = video.videoWidth;
              const h = video.videoHeight;
              const scale = Math.min(1, 900 / Math.max(w, h));
              canvas.width = Math.max(1, Math.round(w * scale));
              canvas.height = Math.max(1, Math.round(h * scale));
              const c2 = canvas.getContext('2d', { willReadFrequently: true });
              c2.drawImage(video, 0, 0, canvas.width, canvas.height);
              const results = await scanSource(canvas, canvas.width, canvas.height, [1, 0.75], allowOneDEnabled());
              if (!cameraStream) return;
              if (results.length) {
                const key = results.map((item) => `${item.format}|${item.payload}`).join('\n');
                if (key !== camLastKey) {
                  camLastKey = key;
                  currentScan = null;
                  renderResults(results, { drawBoxes: false, source: '摄像头', timestamp: Date.now() });
                  ctx.q('#qr-scan-status').innerHTML = `<span class="tb-badge good">摄像头识别到 ${results.length} 个结果</span>`;
                }
              }
            } catch (error) { /* 跳过这一帧 */ } finally {
              camBusy = false;
            }
          }, 400);
        } catch (error) {
          const denied = error?.name === 'NotAllowedError' || /permission|denied|权限/i.test(String(error?.message || ''));
          note.textContent = `无法打开摄像头：${error?.message || String(error) || '未知错误'}。${denied ? '摄像头权限被拒绝，可点下方按钮去系统设置里放行，或改用“选择图片”“从剪贴板读图”。' : '可能是没有摄像头或权限被拒绝，请改用“选择图片”或“从剪贴板读图”。'}`;
          wrap.classList.remove('tb-hidden');
          if (settingsBtn) settingsBtn.classList.toggle('tb-hidden', !denied);
        }
      }

      async function scanDataUrl(dataUrl, label) {
        const stage = ctx.q('#qr-scan-stage');
        const status = ctx.q('#qr-scan-status');
        const seqNow = ++scanSeq;
        let image;
        let shownDataUrl = dataUrl;
        let converted = false;
        try {
          const loaded = await qrLoadImagePrepared(dataUrl, (action, payload) => ctx.call(action, payload));
          image = loaded.image;
          shownDataUrl = loaded.dataUrl;
          converted = loaded.converted;
        } catch (error) {
          ctx.q('#qr-scan-results').innerHTML = `<div class="tb-empty">${esc(error?.message || String(error))}</div>`;
          return;
        }
        if (seqNow !== scanSeq) return;
        ctx.q('#qr-scan-results').innerHTML = '<div class="tb-empty">正在识别…</div>';
        status.innerHTML = '<span class="tb-badge muted">识别中…</span>';
        stage.classList.remove('tb-hidden');
        stage.innerHTML = '';
        const imageEl = document.createElement('img');
        imageEl.alt = label || '待识别图片';
        imageEl.src = shownDataUrl;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, image.naturalWidth);
        canvas.height = Math.max(1, image.naturalHeight);
        stage.append(imageEl, canvas);
        currentScan = { canvas, label: label || '', width: image.naturalWidth, height: image.naturalHeight, dataUrl: shownDataUrl };
        try {
          const results = await scanSource(image, image.naturalWidth, image.naturalHeight, null, allowOneDEnabled());
          if (seqNow !== scanSeq) return;
          renderResults(results, { drawBoxes: true, source: label || '图片', timestamp: Date.now() });
          const suffix = converted ? ' · 已转换为 PNG' : '';
          status.innerHTML = results.length
            ? `<span class="tb-badge good">识别到 ${results.length} 个结果</span><span class="tb-status-text">${esc(label || '图片')} · ${image.naturalWidth}×${image.naturalHeight}${suffix}</span>`
            : `<span class="tb-badge warn">未识别到结果</span><span class="tb-status-text">${esc(label || '图片')} · ${image.naturalWidth}×${image.naturalHeight}${suffix}</span>`;
        } catch (error) {
          if (seqNow !== scanSeq) return;
          ctx.q('#qr-scan-results').innerHTML = `<div class="tb-empty">${esc(error?.message || String(error))}</div>`;
          status.innerHTML = '<span class="tb-badge bad">识别失败</span>';
        }
      }

      ctx.listen(ctx.q('#qr-tpl'), 'click', (event) => {
        const chip = event.target.closest('[data-tpl]');
        if (!chip) return;
        tpl = chip.dataset.tpl;
        renderFields();
        fieldsChanged();
      });

      const fieldsWrap = ctx.q('#qr-fields');
      const onFieldEvent = (event) => {
        const target = event.target;
        const key = target.dataset.field;
        if (!key) return;
        fields[key] = target.type === 'checkbox' ? target.checked : target.value;
        fieldsChanged();
      };
      ctx.listen(fieldsWrap, 'input', onFieldEvent);
      ctx.listen(fieldsWrap, 'change', onFieldEvent);

      ctx.listen(ctx.q('#qr-text'), 'input', () => {
        text = ctx.q('#qr-text').value;
        if (tpl === 'text') {
          fields.text = text;
          const field = ctx.q('#qr-fields [data-field="text"]');
          if (field) field.value = text;
        }
        updateCounts();
        scheduleGenerate();
      });

      ctx.listen(ctx.q('#qr-margin'), 'input', () => {
        margin = Math.max(0, Math.min(16, Math.round(Number(ctx.q('#qr-margin').value) || 0)));
        updateMarginWarning();
        scheduleGenerate();
      });
      ctx.listen(ctx.q('#qr-level'), 'change', () => { level = ctx.q('#qr-level').value; scheduleGenerate(); });
      ctx.listen(ctx.q('#qr-fg'), 'input', () => { foreground = ctx.q('#qr-fg').value; scheduleGenerate(); });
      ctx.listen(ctx.q('#qr-bg'), 'input', () => { background = ctx.q('#qr-bg').value; scheduleGenerate(); });
      ctx.listen(ctx.q('#qr-transparent'), 'change', () => {
        transparent = ctx.q('#qr-transparent').checked;
        ctx.q('#qr-bg').disabled = transparent;
        scheduleGenerate();
      });
      ctx.listen(ctx.q('#qr-size'), 'change', () => applySize(ctx.q('#qr-size').value));

      ctx.listen(ctx.q('#qr-scan-input'), 'change', async (event) => {
        const file = event.target.files && event.target.files[0];
        event.target.value = '';
        if (!file) return;
        stopCamera();
        if (!/^image\//.test(file.type) && !/\.(heic|heif|tiff?|webp|avif|bmp|gif)$/i.test(file.name || '')) { ctx.notify('请选择图片文件', true); return; }
        try {
          const dataUrl = await qrReadFileAsDataUrl(file);
          await scanDataUrl(dataUrl, file.name);
        } catch (error) {
          ctx.notify(error?.message || String(error), true);
        }
      });

      ToolUI.bindSeg(root, 'qr-mode', (value) => showMode(value));

      ctx.listen(root, 'click', async (event) => {
        const sizeChip = event.target.closest('#qr-sizes [data-size]');
        if (sizeChip) { applySize(Number(sizeChip.dataset.size)); return; }
        const copyBtn = event.target.closest('[data-scan-copy]');
        if (copyBtn) {
          const item = scanResults[Number(copyBtn.dataset.scanCopy)];
          if (item) ctx.copyText(String(item.payload), '内容已复制');
          return;
        }
        const openBtn = event.target.closest('[data-scan-open]');
        if (openBtn) {
          const item = scanResults[Number(openBtn.dataset.scanOpen)];
          if (item) {
            try {
              await ctx.call('qrcode.openExternal', { url: item.payload });
              ctx.notify('已在浏览器中打开链接');
            } catch (error) {
              ctx.notify(error?.message || String(error), true);
            }
          }
          return;
        }
        const expandBtn = event.target.closest('[data-scan-expand]');
        if (expandBtn) {
          const index = Number(expandBtn.dataset.scanExpand);
          if (expanded.has(index)) expanded.delete(index); else expanded.add(index);
          renderResultCards();
          return;
        }
        const button = event.target.closest('button');
        if (!button || !button.id) return;
        const id = button.id;

        if (id === 'qr-paste') {
          try {
            const clip = await ctx.call('qrcode.readClipboard');
            if (clip.kind === 'text') {
              text = clip.text || '';
              if (tpl === 'text') {
                fields.text = text;
                const field = ctx.q('#qr-fields [data-field="text"]');
                if (field) field.value = text;
              }
              ctx.q('#qr-text').value = text;
              updateCounts();
              scheduleGenerate();
              ctx.notify('已粘贴剪贴板文本');
            } else if (clip.kind === 'image') {
              stopCamera();
              showMode('scan');
              await scanDataUrl(clip.dataUrl, '来自剪贴板的图片');
            } else {
              ctx.notify('剪贴板里没有文本或图片', true);
            }
          } catch (error) {
            ctx.notify(error?.message || String(error), true);
          }
          return;
        }
        if (id === 'qr-clear') { clearGenerate(); return; }
        if (id === 'qr-copy-image') {
          if (!result) { ctx.notify('还没有生成的二维码', true); return; }
          try {
            await ctx.call('qrcode.copyImage', { dataUrl: result.dataUrl });
            ctx.notify('二维码图像已复制到剪贴板');
          } catch (error) {
            ctx.notify(error?.message || String(error), true);
          }
          return;
        }
        if (id === 'qr-save-png') {
          if (!result) { ctx.notify('还没有生成的二维码', true); return; }
          try {
            const saved = await ctx.call('qrcode.saveFile', { format: 'png', dataUrl: result.dataUrl });
            if (saved && saved.saved) ctx.notify(`PNG 已保存到 ${saved.path}`);
          } catch (error) {
            ctx.notify(error?.message || String(error), true);
          }
          return;
        }
        if (id === 'qr-save-svg') {
          if (!result) { ctx.notify('还没有生成的二维码', true); return; }
          try {
            const saved = await ctx.call('qrcode.saveFile', { format: 'svg', svg: result.svg });
            if (saved && saved.saved) ctx.notify(`SVG 已保存到 ${saved.path}`);
          } catch (error) {
            ctx.notify(error?.message || String(error), true);
          }
          return;
        }
        if (id === 'qr-copy-content') {
          if (!text.trim()) { ctx.notify('内容为空', true); return; }
          ctx.copyText(text, '内容已复制');
          return;
        }
        if (id === 'qr-scan-file') { ctx.q('#qr-scan-input').click(); return; }
        if (id === 'qr-scan-paste') {
          try {
            const clip = await ctx.call('qrcode.readClipboard');
            if (clip.kind === 'image') {
              stopCamera();
              await scanDataUrl(clip.dataUrl, '来自剪贴板的图片');
            } else if (clip.kind === 'text') {
              stopCamera();
              const stage = ctx.q('#qr-scan-stage');
              if (stage) { stage.classList.add('tb-hidden'); stage.innerHTML = ''; }
              currentScan = null;
              renderResults([{ format: 'text', payload: String(clip.text || ''), box: null, hits: null, confidence: null }], {
                drawBoxes: false, source: '剪贴板文本', timestamp: Date.now()
              });
              ctx.q('#qr-scan-status').innerHTML = '<span class="tb-badge good">识别到 1 个结果</span><span class="tb-status-text">来自剪贴板的纯文本</span>';
            } else {
              ctx.notify('剪贴板里没有图片', true);
            }
          } catch (error) {
            ctx.notify(error?.message || String(error), true);
          }
          return;
        }
        if (id === 'qr-scan-cam') { await startCamera(); return; }
        if (id === 'qr-scan-stop') {
          stopCamera();
          const note = ctx.q('#qr-cam-note');
          if (note) note.textContent = '摄像头已关闭。';
          return;
        }
        if (id === 'qr-scan-rescan') { await rescanCurrent(); return; }
        if (id === 'qr-cam-settings') {
          try {
            await ctx.call('qrcode.openExternal', { url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera' });
          } catch (error) { ctx.notify(error?.message || String(error), true); }
          return;
        }
        if (id === 'qr-scan-clear') {
          stopCamera();
          scanSeq++;
          currentScan = null;
          scanResults = [];
          expanded = new Set();
          const stage = ctx.q('#qr-scan-stage');
          stage.classList.add('tb-hidden');
          stage.innerHTML = '';
          ctx.q('#qr-scan-status').innerHTML = '';
          ctx.q('#qr-scan-results').innerHTML = '';
          const note = ctx.q('#qr-cam-note');
          if (note) note.textContent = '';
        }
      });

      const qrScanPanel = ctx.q('#qr-scan');
      ctx.listen(qrScanPanel, 'dragover', (event) => { event.preventDefault(); });
      ctx.listen(qrScanPanel, 'drop', async (event) => {
        event.preventDefault();
        const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (!file) return;
        if (!/^image\//.test(file.type) && !/\.(heic|heif|tiff?|webp|avif|bmp|gif)$/i.test(file.name || '')) { ctx.notify('请拖入图片文件', true); return; }
        stopCamera();
        try {
          await scanDataUrl(await qrReadFileAsDataUrl(file), file.name || '拖入的图片');
        } catch (error) {
          ctx.notify(error?.message || String(error), true);
        }
      });
      ctx.listen(ctx.q('#qr-allow-1d'), 'change', () => {
        if (currentScan && currentScan.dataUrl) { rescanCurrent().catch(() => {}); return; }
        const el = ctx.q('#qr-one-d');
        if (el && !allowOneDEnabled()) el.textContent = '一维码识别已关闭，只识别二维码。';
      });

      renderFields();
      for (const chip of ctx.qa('#qr-sizes [data-size]')) chip.classList.toggle('active', Number(chip.dataset.size) === size);
      updateCounts();
      updateMarginWarning();
      showMode('generate');
      generate().catch(() => {});
    }
  });
})();
