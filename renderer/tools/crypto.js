(function () {
  const HASHES = [
    ['md5', 'MD5（不安全）'], ['sha1', 'SHA-1（不安全）'], ['sha256', 'SHA-256'], ['sha384', 'SHA-384'],
    ['sha512', 'SHA-512'], ['crc32', 'CRC32（校验码）']
  ];
  const JWT_ALGS = ['HS256', 'HS384', 'HS512', 'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'none'];

  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function filePayload(file) {
    if (file && file.path) return { path: file.path };
    const buffer = await file.arrayBuffer();
    return { base64: bytesToBase64(new Uint8Array(buffer)) };
  }

  function formatTime(seconds) {
    const date = new Date(Number(seconds) * 1000);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  Toolbox.registerTool({
    id: 'crypto', group: '安全与密钥', title: '加密工具箱',
    subtitle: '哈希、随机密码、对称加密、古典密码、CRC 校验与 JWT。',
    mount(root, ctx) {
      const { esc } = ctx;
      root.innerHTML = `
        <div class="tb-page">
          <div class="tb-card">
            ${ToolUI.seg('cr-mode', [['hash', '哈希'], ['random', '随机'], ['symmetric', '对称加密'], ['classic', '古典密码'], ['checksum', 'CRC 校验'], ['jwt', 'JWT']], 'hash')}
            <div id="cr-body"></div>
          </div>
        </div>`;
      const body = ctx.q('#cr-body');
      let mode = 'hash';
      let cleanups = [];
      const addCleanup = (fn) => { if (typeof fn === 'function') cleanups.push(fn); };
      function clearView() {
        for (const fn of cleanups.splice(0)) { try { fn(); } catch { /* 忽略清理错误 */ } }
      }
      ctx.onCleanup(clearView);

      function hashView() {
        body.innerHTML = `
          <div class="tb-split">
            <div class="tb-stack">
              <div class="tb-field"><label>输入文本（实时计算）</label>
                <div class="tb-chips">
                  <button type="button" id="cr-h-paste" class="tb-chip">粘贴</button>
                  <button type="button" id="cr-h-clear" class="tb-chip">清空</button>
                </div>
                <textarea id="cr-h-input" class="tb-textarea" placeholder="输入要计算哈希的内容"></textarea>
              </div>
              <div class="tb-field-row">
                <div class="tb-field"><label>哈希算法</label><select id="cr-h-alg">${HASHES.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></div>
                <div class="tb-field"><label>HMAC 密钥（可选）</label><input id="cr-h-key" placeholder="留空则计算普通摘要"></div>
              </div>
              <div class="tb-field-row">
                <div class="tb-field"><label>密钥格式</label><select id="cr-h-keyfmt"><option value="text">文本</option><option value="base64">Base64</option><option value="hex">Hex</option></select></div>
                <div class="tb-check-row" style="align-items:center">
                  <label class="tb-check"><input type="checkbox" id="cr-h-hmac">启用 HMAC</label>
                  <label class="tb-check"><input type="checkbox" id="cr-h-hex">输入按 Hex 解析</label>
                </div>
              </div>
              <hr class="tb-divider">
              <div class="tb-subhead"><h3>文件哈希</h3>
                <div class="tb-chips">
                  <button type="button" id="cr-h-pick" class="tb-chip">选择文件</button>
                  <button type="button" id="cr-h-clearfile" class="tb-chip">清除文件</button>
                </div>
              </div>
              <div id="cr-h-drop" class="tb-file-drop">把文件拖到这里，或点上面的“选择文件”<div class="tb-file-name" id="cr-h-fname"></div></div>
              <input id="cr-h-file" type="file" style="display:none">
              <div class="tb-note">文件优先于上面的文本输入；改动算法或 HMAC 设置会重新计算。</div>
            </div>
            <div class="tb-stack">
              <div id="cr-h-warn" class="tb-warning-box"></div>
              <div id="cr-h-out" class="tb-output tall mono-warm">等待输入</div>
              <div class="tb-actions">
                <button type="button" id="cr-h-copyhex" class="secondary">复制 Hex</button>
                <button type="button" id="cr-h-copyb64" class="secondary">复制 Base64</button>
              </div>
            </div>
          </div>`;
        let timer = null;
        let fileState = null;
        let lastHex = '';
        let lastB64 = '';
        const input = ctx.q('#cr-h-input');
        const alg = ctx.q('#cr-h-alg');
        const key = ctx.q('#cr-h-key');
        const keyfmt = ctx.q('#cr-h-keyfmt');
        const hmac = ctx.q('#cr-h-hmac');
        const hex = ctx.q('#cr-h-hex');
        const out = ctx.q('#cr-h-out');
        const warn = ctx.q('#cr-h-warn');
        const drop = ctx.q('#cr-h-drop');
        const fname = ctx.q('#cr-h-fname');
        const fileInput = ctx.q('#cr-h-file');

        async function run() {
          if (!out.isConnected) return;
          const payload = { algorithm: alg.value, hmac: hmac.checked, key: key.value, keyFormat: keyfmt.value };
          try {
            let result;
            if (fileState) {
              result = await ctx.call('crypto.hashFile', { ...payload, ...(await fileState.payload()) });
            } else {
              result = await ctx.call('crypto.digest', { ...payload, text: input.value, hex: hex.checked });
            }
            lastHex = result.hex || '';
            lastB64 = result.base64 || '';
            warn.textContent = result.warning || '';
            out.textContent = `Hex：\n${result.hex}\n\nBase64：\n${result.base64}\n\n字节数：${result.bytes}${fileState ? `\n文件：${fileState.name}` : ''}`
              + (hmac.checked ? `\n算法：HMAC-${alg.value.toUpperCase()}` : '');
          } catch (error) {
            lastHex = ''; lastB64 = '';
            warn.textContent = '';
            out.textContent = `错误：${error.message}`;
          }
        }
        function schedule() {
          clearTimeout(timer);
          timer = setTimeout(run, 180);
        }
        addCleanup(() => clearTimeout(timer));

        async function setFile(file) {
          if (!file) {
            fileState = null;
            fname.textContent = '';
            schedule();
            return;
          }
          try {
            const payload = await filePayload(file);
            fileState = { name: file.name || '未命名文件', path: file.path || '', payload: async () => payload };
            fname.textContent = `已选：${fileState.name}`;
            run();
          } catch (error) { ctx.notify(`文件读不出来：${error.message}`, true); }
        }

        input.addEventListener('input', schedule);
        alg.addEventListener('change', schedule);
        key.addEventListener('input', schedule);
        keyfmt.addEventListener('change', schedule);
        hmac.addEventListener('change', schedule);
        hex.addEventListener('change', schedule);
        ctx.q('#cr-h-pick').addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', () => { if (fileInput.files && fileInput.files[0]) setFile(fileInput.files[0]); });
        ctx.q('#cr-h-clearfile').addEventListener('click', () => setFile(null));
        drop.addEventListener('dragover', (event) => { event.preventDefault(); drop.classList.add('over'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('over'));
        drop.addEventListener('drop', (event) => {
          event.preventDefault();
          drop.classList.remove('over');
          const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
          if (file) setFile(file);
        });
        ctx.q('#cr-h-paste').addEventListener('click', async () => {
          try {
            const result = await ctx.call('crypto.readClipboard');
            input.value = result.text || '';
            fileState = null;
            fname.textContent = '';
            schedule();
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#cr-h-clear').addEventListener('click', () => {
          input.value = '';
          fileState = null;
          fname.textContent = '';
          fileInput.value = '';
          schedule();
        });
        ctx.q('#cr-h-copyhex').addEventListener('click', () => ctx.copyText(lastHex, '已复制 Hex'));
        ctx.q('#cr-h-copyb64').addEventListener('click', () => ctx.copyText(lastB64, '已复制 Base64'));
        run();
      }

      function randomView() {
        body.innerHTML = `
          <div class="tb-split">
            <div class="tb-stack">
              ${ToolUI.seg('cr-r-kind', [['password', '随机密码'], ['bytes', '随机字节'], ['uuid', 'UUID v4']], 'password')}
              <div id="cr-r-form"></div>
            </div>
            <div class="tb-stack">
              <div id="cr-r-strength" class="tb-status-line"></div>
              <div id="cr-r-out" class="tb-output tall mono-warm">等待生成</div>
              <div class="tb-actions">
                <button type="button" id="cr-r-regen" class="secondary tb-hidden">重新生成</button>
                <button type="button" id="cr-r-copy" class="secondary">复制结果</button>
                <button type="button" id="cr-r-copy-b" class="secondary tb-hidden">复制 Base64</button>
              </div>
            </div>
          </div>`;
        const form = ctx.q('#cr-r-form');
        const out = ctx.q('#cr-r-out');
        const strength = ctx.q('#cr-r-strength');
        let kind = 'password';
        let last = '';
        let lastHex = '';
        let lastBase64 = '';
        let uuidValues = [];
        let passwordRun = null;

        function syncRandomButtons() {
          const copy = ctx.q('#cr-r-copy');
          const copyB = ctx.q('#cr-r-copy-b');
          const regen = ctx.q('#cr-r-regen');
          if (copy) copy.textContent = kind === 'password' ? '复制结果' : kind === 'bytes' ? '复制 Hex' : '复制全部';
          if (copyB) copyB.classList.toggle('tb-hidden', kind !== 'bytes');
          if (regen) regen.classList.toggle('tb-hidden', kind !== 'password');
        }

        function passwordForm() {
          form.innerHTML = `
            <div class="tb-field"><label>长度</label>
              <div class="tb-range-row">
                <input type="range" id="cr-r-len" min="4" max="128" step="1" value="24">
                <span class="tb-range-val" id="cr-r-lenval">24</span>
              </div>
            </div>
            <div class="tb-field"><label>字符类</label>
              <div class="tb-check-row">
                <label class="tb-check"><input type="checkbox" id="cr-r-upper" checked>大写 A–Z</label>
                <label class="tb-check"><input type="checkbox" id="cr-r-lower" checked>小写 a–z</label>
                <label class="tb-check"><input type="checkbox" id="cr-r-digit" checked>数字 0–9</label>
                <label class="tb-check"><input type="checkbox" id="cr-r-symbol" checked>符号</label>
              </div>
            </div>
            <div class="tb-check-row">
              <label class="tb-check"><input type="checkbox" id="cr-r-ambig">排除易混淆字符（0 O 1 l I |）</label>
            </div>
            <div class="tb-field"><label>自定义字符集（可选，填了就不看上面的勾选）</label><input id="cr-r-alphabet" placeholder="例如 ABCDEFGHJKLMNPQRSTUVWXYZ23456789"></div>
            ${ToolUI.actions([['cr-r-run', '生成密码']])}`;
          const len = ctx.q('#cr-r-len');
          const lenval = ctx.q('#cr-r-lenval');
          len.addEventListener('input', () => { lenval.textContent = len.value; schedule(); });
          for (const id of ['#cr-r-upper', '#cr-r-lower', '#cr-r-digit', '#cr-r-symbol', '#cr-r-ambig']) {
            ctx.q(id).addEventListener('change', schedule);
          }
          ctx.q('#cr-r-alphabet').addEventListener('input', schedule);
          ctx.q('#cr-r-run').addEventListener('click', run);
          passwordRun = run;
          function schedule() { clearTimeout(timer); timer = setTimeout(run, 120); }
          async function run() {
            if (!out.isConnected) return;
            try {
              const result = await ctx.call('crypto.random', {
                kind: 'password',
                length: Number(len.value),
                classes: {
                  upper: ctx.q('#cr-r-upper').checked, lower: ctx.q('#cr-r-lower').checked,
                  digit: ctx.q('#cr-r-digit').checked, symbol: ctx.q('#cr-r-symbol').checked
                },
                excludeAmbiguous: ctx.q('#cr-r-ambig').checked,
                alphabet: ctx.q('#cr-r-alphabet').value || undefined
              });
              last = result.value;
              out.textContent = result.value;
              const level = result.strength ? result.strength.level : 'info';
              strength.innerHTML = `<span class="tb-badge ${esc(level === 'ok' ? 'warn' : level)}">${esc(result.strength ? result.strength.label : '')}</span>`
                + `<span class="tb-muted-warm">熵约 ${esc(String(result.entropy))} bit，字符集 ${esc(String(result.alphabetSize))} 个字符，共 ${esc(String(result.length))} 位</span>`;
            } catch (error) {
              last = '';
              out.textContent = `错误：${error.message}`;
              strength.textContent = '';
            }
          }
        }

        function bytesForm() {
          form.innerHTML = `
            <div class="tb-field"><label>字节数</label><input id="cr-r-count" type="number" min="1" max="1024" value="32"></div>
            ${ToolUI.actions([['cr-r-run', '生成字节']])}`;
          ctx.q('#cr-r-run').addEventListener('click', async () => {
            try {
              const result = await ctx.call('crypto.random', { kind: 'bytes', length: Number(ctx.q('#cr-r-count').value) });
              lastHex = result.hex || '';
              lastBase64 = result.base64 || '';
              last = lastHex;
              out.textContent = `Hex：\n${result.hex}\n\nBase64：\n${result.base64}\n\n字节数：${result.bytes}`;
              strength.textContent = '每字节 8 bit，共约 ' + (result.bytes * 8) + ' bit 随机性';
            } catch (error) { last = ''; lastHex = ''; lastBase64 = ''; out.textContent = `错误：${error.message}`; strength.textContent = ''; }
          });
        }

        function uuidForm() {
          form.innerHTML = `
            <div class="tb-field-row">
              <div class="tb-field"><label>数量</label><input id="cr-r-count" type="number" min="1" max="100" value="1"></div>
            </div>
            ${ToolUI.actions([['cr-r-run', '生成 UUID']])}`;
          ctx.q('#cr-r-run').addEventListener('click', async () => {
            try {
              const result = await ctx.call('crypto.random', { kind: 'uuid', count: Number(ctx.q('#cr-r-count').value) });
              uuidValues = result.values || [result.value];
              last = uuidValues.join('\n');
              lastBase64 = '';
              out.innerHTML = uuidValues.map((item, index) => `<div class="tb-inline" style="margin-bottom:4px"><span class="tb-mono-wrap" style="flex:1">${esc(item)}</span><button type="button" class="tb-chip small" data-copy-uuid="${index}">复制</button></div>`).join('');
              strength.innerHTML = `<span class="tb-muted-warm">共 ${esc(String(result.count))} 个 v4 UUID（版本 4，随机生成）</span>`;
            } catch (error) { last = ''; uuidValues = []; out.textContent = `错误：${error.message}`; strength.textContent = ''; }
          });
        }

        function renderForm() {
          clearTimeout(timer);
          passwordRun = null;
          uuidValues = [];
          lastHex = '';
          lastBase64 = '';
          if (kind === 'password') passwordForm();
          else if (kind === 'bytes') bytesForm();
          else uuidForm();
          syncRandomButtons();
          out.textContent = '等待生成';
          strength.textContent = '';
          last = '';
        }
        let timer = null;
        addCleanup(() => clearTimeout(timer));
        ToolUI.bindSeg(root, 'cr-r-kind', (value) => { kind = value; renderForm(); });
        ctx.q('#cr-r-copy').addEventListener('click', () => {
          const value = kind === 'bytes' ? lastHex : last;
          if (!value) { ctx.notify('还没有可复制的内容', true); return; }
          ctx.copyText(value, kind === 'bytes' ? '已复制 Hex' : kind === 'uuid' ? '已复制全部 UUID' : '已复制');
        });
        ctx.q('#cr-r-copy-b').addEventListener('click', () => {
          if (!lastBase64) { ctx.notify('还没有可复制的 Base64', true); return; }
          ctx.copyText(lastBase64, '已复制 Base64');
        });
        ctx.q('#cr-r-regen').addEventListener('click', () => {
          if (typeof passwordRun === 'function') passwordRun();
        });
        out.addEventListener('click', (event) => {
          const button = event.target.closest('[data-copy-uuid]');
          if (!button) return;
          const value = uuidValues[Number(button.dataset.copyUuid)];
          if (value) ctx.copyText(value, '已复制');
        });
        renderForm();
      }

      function symmetricView() {
        body.innerHTML = `
          <div class="tb-split">
            <div class="tb-stack">
              ${ToolUI.seg('cr-s-dir', [['encrypt', '加密'], ['decrypt', '解密']], 'encrypt')}
              <div class="tb-field-row">
                <div class="tb-field"><label>算法</label><select id="cr-s-alg"><option value="aesGCM">AES-256-GCM</option><option value="aesCBC">AES-256-CBC</option><option value="chacha">ChaCha20-Poly1305</option></select></div>
                <div class="tb-field"><label>密钥来源</label><select id="cr-s-source"><option value="passphrase">口令（PBKDF2 派生）</option><option value="rawKey">原始密钥（32 字节 Hex / Base64）</option></select></div>
              </div>
              <div class="tb-field"><label>密钥 / 口令</label>
                <div class="tb-field-row" style="align-items:center">
                  <input id="cr-s-key" type="password" placeholder="输入口令或原始密钥" style="flex:1">
                  <button type="button" id="cr-s-show" class="tb-chip">显示</button>
                  <button type="button" id="cr-s-rand" class="tb-chip">随机密钥</button>
                </div>
              </div>
              <div class="tb-field"><label>文本（解密时粘贴 STM1 密文）</label>
                <div class="tb-chips">
                  <button type="button" id="cr-s-paste" class="tb-chip">粘贴</button>
                  <button type="button" id="cr-s-clear" class="tb-chip">清空</button>
                </div>
                <textarea id="cr-s-input" class="tb-textarea" placeholder="要加密的明文，或需要解密的 STM1. 密文"></textarea>
              </div>
              ${ToolUI.actions([['cr-s-run', '执行'], ['cr-s-swap', '把结果回填到输入', 'secondary']])}
              <div class="tb-note">密文格式为 STM1.算法.盐.数据，与 Swift 版互相兼容；输出可直接拿来回填解密。</div>
            </div>
            <div class="tb-stack">
              <div class="tb-card-head" style="margin:0"><h2>结果</h2></div>
              <div id="cr-s-out" class="tb-output tall mono-warm">STM1 密文会显示在这里</div>
              <div class="tb-actions"><button type="button" id="cr-s-copy" class="secondary">复制结果</button></div>
            </div>
          </div>`;
        let direction = 'encrypt';
        let last = '';
        const out = ctx.q('#cr-s-out');
        const input = ctx.q('#cr-s-input');
        ctx.q('#cr-s-paste').addEventListener('click', async () => {
          try {
            const result = await ctx.call('crypto.readClipboard');
            input.value = result.text || '';
            ctx.notify('已从剪贴板粘贴');
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#cr-s-clear').addEventListener('click', () => {
          input.value = '';
          out.textContent = 'STM1 密文会显示在这里';
          last = '';
        });
        ToolUI.bindSeg(root, 'cr-s-dir', (value) => { direction = value; });
        ctx.q('#cr-s-show').addEventListener('click', () => {
          const key = ctx.q('#cr-s-key');
          key.type = key.type === 'password' ? 'text' : 'password';
          ctx.q('#cr-s-show').textContent = key.type === 'password' ? '显示' : '隐藏';
        });
        ctx.q('#cr-s-rand').addEventListener('click', async () => {
          try {
            const source = ctx.q('#cr-s-source').value;
            const result = source === 'rawKey'
              ? await ctx.call('crypto.random', { kind: 'bytes', length: 32 })
              : await ctx.call('crypto.random', { kind: 'password', length: 28 });
            ctx.q('#cr-s-key').value = source === 'rawKey' ? result.hex : result.value;
            ctx.notify('已生成随机密钥');
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#cr-s-run').addEventListener('click', async () => {
          try {
            const result = await ctx.call(direction === 'encrypt' ? 'crypto.encrypt' : 'crypto.decrypt', {
              text: input.value,
              secret: ctx.q('#cr-s-key').value,
              source: ctx.q('#cr-s-source').value,
              algorithm: ctx.q('#cr-s-alg').value
            });
            last = result.value;
            out.textContent = result.value;
          } catch (error) { last = ''; out.textContent = `错误：${error.message}`; }
        });
        ctx.q('#cr-s-swap').addEventListener('click', () => {
          if (!last) { ctx.notify('还没有可用结果', true); return; }
          input.value = last;
          out.textContent = '已回填到左侧输入框，点“执行”即可。';
          last = '';
        });
        ctx.q('#cr-s-copy').addEventListener('click', () => ctx.copyText(last));
      }

      function classicView() {
        body.innerHTML = `
          <div class="tb-split">
            <div class="tb-stack">
              <div class="tb-field-row">
                <div class="tb-field"><label>密码类型</label><select id="cr-c-cipher">
                  <option value="caesar">凯撒</option><option value="rot13">ROT13</option><option value="vigenere">维吉尼亚</option><option value="xor">异或</option><option value="morse">摩尔斯</option>
                </select></div>
                <div class="tb-field"><label>方向</label><select id="cr-c-dir"><option value="encode">加密</option><option value="decode">解密</option></select></div>
              </div>
              <div class="tb-field-row">
                <div class="tb-field"><label>移位（凯撒，1–25）</label><input id="cr-c-shift" type="number" min="1" max="25" value="3"></div>
                <div class="tb-field"><label>密钥（维吉尼亚 / 异或）</label><input id="cr-c-key"></div>
                <div class="tb-field"><label>异或输出格式</label><select id="cr-c-format"><option value="hex">Hex</option><option value="base64">Base64</option><option value="text">文本</option></select></div>
              </div>
              <div class="tb-field"><label>文本（实时转换）</label>
                <div class="tb-chips">
                  <button type="button" id="cr-c-paste" class="tb-chip">粘贴</button>
                  <button type="button" id="cr-c-clear" class="tb-chip">清空</button>
                  <button type="button" id="cr-c-swap" class="tb-chip">交换</button>
                </div>
                <textarea id="cr-c-input" class="tb-textarea" placeholder="输入内容"></textarea>
              </div>
              <div class="tb-note">凯撒和 ROT13 只动英文字母，其他字符原样保留。异或解密会自动识别 Hex / Base64。</div>
            </div>
            <div class="tb-stack">
              <div class="tb-card-head" style="margin:0"><h2>结果</h2><button type="button" id="cr-c-copy" class="secondary">复制</button></div>
              <div id="cr-c-out" class="tb-output tall mono-warm">等待输入</div>
              <div id="cr-c-shifts-wrap" class="tb-field" style="display:none">
                <label>凯撒全部 25 种位移（点击回填）</label>
                <div id="cr-c-shifts" class="tb-chips"></div>
              </div>
            </div>
          </div>`;
        let timer = null;
        addCleanup(() => clearTimeout(timer));
        let last = '';
        const out = ctx.q('#cr-c-out');
        const input = ctx.q('#cr-c-input');
        const cipher = ctx.q('#cr-c-cipher');
        const dir = ctx.q('#cr-c-dir');
        const shift = ctx.q('#cr-c-shift');
        const key = ctx.q('#cr-c-key');
        const format = ctx.q('#cr-c-format');
        const shiftsWrap = ctx.q('#cr-c-shifts-wrap');
        const shiftsBox = ctx.q('#cr-c-shifts');

        ctx.q('#cr-c-paste').addEventListener('click', async () => {
          try {
            const result = await ctx.call('crypto.readClipboard');
            input.value = result.text || '';
            run();
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#cr-c-clear').addEventListener('click', () => {
          input.value = '';
          last = '';
          out.textContent = '等待输入';
          shiftsWrap.style.display = 'none';
          shiftsBox.innerHTML = '';
        });
        ctx.q('#cr-c-swap').addEventListener('click', () => {
          if (!last) { ctx.notify('还没有可交换的结果', true); return; }
          const previous = input.value;
          input.value = last;
          dir.value = dir.value === 'encode' ? 'decode' : 'encode';
          last = previous;
          run();
        });

        async function run() {
          if (!out.isConnected) return;
          try {
            const result = await ctx.call('crypto.classic', {
              cipher: cipher.value, direction: dir.value, text: input.value,
              shift: Number(shift.value), key: key.value, format: format.value
            });
            last = result.value;
            out.textContent = result.value;
          } catch (error) { last = ''; out.textContent = `错误：${error.message}`; }
          if (cipher.value === 'caesar' && input.value) {
            try {
              const all = await ctx.call('crypto.classic.caesarAll', { text: input.value });
              shiftsWrap.style.display = '';
              shiftsBox.innerHTML = all.values.map((item) => `<button type="button" class="tb-chip small" data-shift="${item.shift}">+${item.shift}：${esc(item.text.slice(0, 18))}${item.text.length > 18 ? '…' : ''}</button>`).join('');
            } catch { shiftsWrap.style.display = 'none'; }
          } else {
            shiftsWrap.style.display = 'none';
            shiftsBox.innerHTML = '';
          }
        }
        function schedule() { clearTimeout(timer); timer = setTimeout(run, 180); }
        for (const el of [cipher, dir, shift, key, format]) el.addEventListener('change', schedule);
        for (const el of [input, shift, key]) el.addEventListener('input', schedule);
        shiftsBox.addEventListener('click', (event) => {
          const button = event.target.closest('[data-shift]');
          if (!button) return;
          shift.value = button.dataset.shift;
          dir.value = 'decode';
          run();
        });
        ctx.q('#cr-c-copy').addEventListener('click', () => ctx.copyText(last));
        run();
      }

      async function checksumView() {
        body.innerHTML = `
          <div class="tb-split">
            <div class="tb-stack">
              <div class="tb-field"><label>CRC 预设</label><select id="cr-k-preset"><option>加载中…</option></select></div>
              <div class="tb-inline"><button type="button" id="cr-k-clone" class="tb-chip">从当前预设改一份</button></div>
              <div id="cr-k-note" class="tb-note"></div>
              <div id="cr-k-detail" class="tb-note"></div>
              <div id="cr-k-custom" style="display:none">
                <div class="tb-field"><label>名称（可选）</label><input id="cr-k-name" placeholder="给这套参数起个名字（可留空）"></div>
                <div class="tb-field-row">
                  <div class="tb-field"><label>位宽（1–64）</label><input id="cr-k-width" type="number" value="32" min="1" max="64"></div>
                  <div class="tb-field"><label>多项式</label><input id="cr-k-poly" value="0x04c11db7"></div>
                </div>
                <div class="tb-field-row">
                  <div class="tb-field"><label>初值</label><input id="cr-k-initial" value="0xffffffff"></div>
                  <div class="tb-field"><label>异或输出</label><input id="cr-k-xorout" value="0xffffffff"></div>
                </div>
                <div class="tb-check-row">
                  <label class="tb-check"><input type="checkbox" id="cr-k-refin">refin（输入反射）</label>
                  <label class="tb-check"><input type="checkbox" id="cr-k-refout" checked>refout（输出反射）</label>
                </div>
              </div>
              <div class="tb-field"><label>输入形式</label>
                <div>${ToolUI.seg('cr-k-kind', [['text', '文本'], ['hex', 'Hex'], ['base64', 'Base64']], 'text')}</div>
              </div>
              <div class="tb-field"><label>数据（实时计算）</label>
                <div class="tb-chips">
                  <button type="button" id="cr-k-paste" class="tb-chip">粘贴</button>
                  <button type="button" id="cr-k-test" class="tb-chip">填入测试串 123456789</button>
                  <button type="button" id="cr-k-clear" class="tb-chip">清空</button>
                </div>
                <textarea id="cr-k-input" class="tb-textarea" placeholder="123456789"></textarea>
              </div>
              <hr class="tb-divider">
              <div class="tb-subhead"><h3>文件 CRC</h3>
                <div class="tb-chips">
                  <button type="button" id="cr-k-pick" class="tb-chip">选择文件</button>
                  <button type="button" id="cr-k-clearfile" class="tb-chip">清除文件</button>
                </div>
              </div>
              <div id="cr-k-drop" class="tb-file-drop">把文件拖到这里计算 CRC（优先于上面的文本）<div class="tb-file-name" id="cr-k-fname"></div></div>
              <input id="cr-k-file" type="file" style="display:none">
            </div>
            <div class="tb-stack">
              <div class="tb-field"><label>预期值（可选，Hex 或十进制）</label>
                <div class="tb-inline">
                  <input id="cr-k-expected" class="tb-grow" placeholder="粘贴对照值，自动判断是否一致">
                  <button type="button" id="cr-k-pasteexpected" class="tb-chip">粘贴</button>
                </div>
              </div>
              <div id="cr-k-compare" class="tb-status-line"></div>
              <div id="cr-k-out" class="tb-output tall mono-warm">等待计算</div>
              <div class="tb-actions">
                <button type="button" id="cr-k-copyhex" class="secondary">复制 Hex</button>
                <button type="button" id="cr-k-copydec" class="secondary">复制十进制</button>
                <button type="button" id="cr-k-copybig" class="secondary">复制大端字节</button>
                <button type="button" id="cr-k-copylittle" class="secondary">复制小端字节</button>
              </div>
            </div>
          </div>`;
        let timer = null;
        let fileState = null;
        let presets = [];
        let lastHex = '';
        let lastDec = '';
        let lastBig = '';
        let lastLittle = '';
        addCleanup(() => clearTimeout(timer));
        const select = ctx.q('#cr-k-preset');
        const note = ctx.q('#cr-k-note');
        const custom = ctx.q('#cr-k-custom');
        const out = ctx.q('#cr-k-out');
        const compare = ctx.q('#cr-k-compare');
        const expected = ctx.q('#cr-k-expected');
        const input = ctx.q('#cr-k-input');
        const drop = ctx.q('#cr-k-drop');
        const fname = ctx.q('#cr-k-fname');
        const fileInput = ctx.q('#cr-k-file');
        let kind = 'text';

        function presetNote() {
          const preset = presets.find((item) => item.name === select.value);
          const detail = ctx.q('#cr-k-detail');
          const clone = ctx.q('#cr-k-clone');
          if (!preset) {
            note.textContent = '自定义参数：请按 Rocksoft 模型填好位宽、多项式、初值和异或输出，并勾选反射标志。';
            if (detail) detail.textContent = '';
            if (clone) clone.style.display = 'none';
            return;
          }
          note.textContent = `${preset.note || preset.alias || ''}　校验值 “123456789” → ${preset.check}`
            + (preset.alias ? `　别名：${preset.alias}` : '');
          if (detail) detail.textContent = `宽度 ${preset.width} 位 · 多项式 ${preset.poly} · 初值 ${preset.initial} · 输入反射 ${preset.refin ? '是' : '否'} · 输出反射 ${preset.refout ? '是' : '否'} · 结果异或 ${preset.xorout} · 标准校验值 ${preset.check}`;
          if (clone) clone.style.display = '';
        }
        function customPayload() {
          return {
            width: Number(ctx.q('#cr-k-width').value), poly: ctx.q('#cr-k-poly').value,
            initial: ctx.q('#cr-k-initial').value, xorout: ctx.q('#cr-k-xorout').value,
            refin: ctx.q('#cr-k-refin').checked, refout: ctx.q('#cr-k-refout').checked
          };
        }
        function basePayload() {
          const payload = { preset: select.value, expected: expected.value };
          if (select.value === 'custom') Object.assign(payload, customPayload());
          return payload;
        }
        async function run() {
          if (!out.isConnected) return;
          const payload = basePayload();
          try {
            let result;
            if (fileState) {
              result = await ctx.call('crypto.checksumFile', { ...payload, ...(await fileState.payload()) });
            } else {
              result = await ctx.call('crypto.checksum', { ...payload, text: input.value, inputKind: kind });
            }
            lastHex = result.hex;
            lastDec = result.decimal;
            lastBig = result.bytesBigEndian || '';
            lastLittle = result.bytesLittleEndian || '';
            const customName = select.value === 'custom' ? ctx.q('#cr-k-name').value.trim() : '';
            out.textContent = `Hex：\n${result.hex}\n\n十进制：\n${result.decimal}\n\n字节 · 大端（网络序）：\n${lastBig}\n\n字节 · 小端（Modbus 等）：\n${lastLittle}\n\n输入字节：${result.inputBytes}${fileState ? `\n文件：${fileState.name}` : ''}${result.preset ? `\n预设：${result.preset}` : ''}${customName ? `\n名称：${customName}` : ''}`;
            if (!result.expectedProvided) compare.innerHTML = '<span class="tb-muted-warm">填一个预期值即可自动比对</span>';
            else if (!result.expectedValid) compare.innerHTML = '<span class="tb-badge warn">读不出预期值</span><span class="tb-muted-warm">预期值要写成 Hex 或十进制整数</span>';
            else if (result.matches) compare.innerHTML = `<span class="tb-badge good">一致</span><span class="tb-muted-warm">与预期值 ${esc(result.expected)} 相同（按${result.expectedBase === 16 ? '十六进制' : '十进制'}比较）</span>`;
            else if (result.matchSwapped) compare.innerHTML = `<span class="tb-badge good">一致（小端写法）</span><span class="tb-muted-warm">你贴的是小端字节序的写法，也对得上</span>`;
            else compare.innerHTML = `<span class="tb-badge bad">不一致</span><span class="tb-muted-warm">计算值 − 预期值 = ${esc(String(result.diff))}（按${result.expectedBase === 16 ? '十六进制' : '十进制'}解释预期值）</span>`;
          } catch (error) {
            lastHex = ''; lastDec = ''; lastBig = ''; lastLittle = '';
            out.textContent = `错误：${error.message}`;
            compare.innerHTML = '';
          }
        }
        function schedule() { clearTimeout(timer); timer = setTimeout(run, 180); }
        try {
          const loaded = await ctx.call('crypto.crcPresets');
          presets = loaded.presets || [];
          const groups = new Map();
          for (const preset of presets) {
            const group = preset.name.split('/')[0];
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push(preset);
          }
          select.innerHTML = [...groups.entries()].map(([group, items]) => `<optgroup label="${esc(group)}">${items.map((item) => `<option value="${esc(item.name)}">${esc(item.name)}（${esc(item.alias || item.width + ' 位')}）</option>`).join('')}</optgroup>`).join('') + '<option value="custom">自定义参数…</option>';
          const preferred = presets.find((item) => item.name === 'CRC-32/ISO-HDLC') || presets[0];
          if (preferred) select.value = preferred.name;
        } catch (error) {
          select.innerHTML = '<option value="custom">自定义参数…</option>';
          ctx.notify(`CRC 预设加载失败：${error.message}`, true);
        }
        select.addEventListener('change', () => {
          custom.style.display = select.value === 'custom' ? '' : 'none';
          presetNote();
          run();
        });
        ctx.q('#cr-k-clone').addEventListener('click', () => {
          const preset = presets.find((item) => item.name === select.value);
          if (!preset) return;
          select.value = 'custom';
          custom.style.display = '';
          ctx.q('#cr-k-width').value = String(preset.width);
          ctx.q('#cr-k-poly').value = preset.poly;
          ctx.q('#cr-k-initial').value = preset.initial;
          ctx.q('#cr-k-xorout').value = preset.xorout;
          ctx.q('#cr-k-refin').checked = !!preset.refin;
          ctx.q('#cr-k-refout').checked = !!preset.refout;
          ctx.q('#cr-k-name').value = `${preset.name}（改）`;
          presetNote();
          run();
        });
        for (const id of ['#cr-k-width', '#cr-k-poly', '#cr-k-initial', '#cr-k-xorout']) ctx.q(id).addEventListener('input', schedule);
        for (const id of ['#cr-k-refin', '#cr-k-refout']) ctx.q(id).addEventListener('change', schedule);
        ToolUI.bindSeg(root, 'cr-k-kind', (value) => { kind = value; schedule(); });
        input.addEventListener('input', schedule);
        expected.addEventListener('input', schedule);
        ctx.q('#cr-k-pick').addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', async () => {
          const file = fileInput.files && fileInput.files[0];
          if (!file) return;
          try {
            const payload = await filePayload(file);
            fileState = { name: file.name || '未命名文件', payload: async () => payload };
            fname.textContent = `已选：${fileState.name}`;
            run();
          } catch (error) { ctx.notify(`文件读不出来：${error.message}`, true); }
        });
        ctx.q('#cr-k-clearfile').addEventListener('click', () => { fileState = null; fname.textContent = ''; schedule(); });
        drop.addEventListener('dragover', (event) => { event.preventDefault(); drop.classList.add('over'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('over'));
        drop.addEventListener('drop', async (event) => {
          event.preventDefault();
          drop.classList.remove('over');
          const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
          if (!file) return;
          try {
            const payload = await filePayload(file);
            fileState = { name: file.name || '未命名文件', payload: async () => payload };
            fname.textContent = `已选：${fileState.name}`;
            run();
          } catch (error) { ctx.notify(`文件读不出来：${error.message}`, true); }
        });
        function setKind(value) {
          kind = value;
          ctx.qa('#cr-k-kind button').forEach((button) => {
            button.classList.toggle('active', button.dataset.value === value);
          });
        }
        ctx.q('#cr-k-paste').addEventListener('click', async () => {
          try {
            const result = await ctx.call('crypto.readClipboard');
            input.value = result.text || '';
            fileState = null;
            fname.textContent = '';
            fileInput.value = '';
            run();
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#cr-k-pasteexpected').addEventListener('click', async () => {
          try {
            const result = await ctx.call('crypto.readClipboard');
            expected.value = result.text || '';
            run();
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#cr-k-test').addEventListener('click', () => {
          setKind('text');
          input.value = '123456789';
          fileState = null;
          fname.textContent = '';
          fileInput.value = '';
          run();
        });
        ctx.q('#cr-k-clear').addEventListener('click', () => {
          input.value = '';
          expected.value = '';
          fileState = null;
          fname.textContent = '';
          fileInput.value = '';
          lastHex = ''; lastDec = ''; lastBig = ''; lastLittle = '';
          out.textContent = '等待计算';
          compare.innerHTML = '';
          schedule();
        });
        ctx.q('#cr-k-copyhex').addEventListener('click', () => ctx.copyText(lastHex, '已复制 Hex'));
        ctx.q('#cr-k-copydec').addEventListener('click', () => ctx.copyText(lastDec, '已复制十进制'));
        ctx.q('#cr-k-copybig').addEventListener('click', () => ctx.copyText(lastBig, '已复制大端字节'));
        ctx.q('#cr-k-copylittle').addEventListener('click', () => ctx.copyText(lastLittle, '已复制小端字节'));
        presetNote();
        run();
      }

      function jwtView() {
        const payloadExample = JSON.stringify({ sub: '1234567890', name: 'Seraphim', admin: true, iat: Math.floor(Date.now() / 1000) }, null, 2);
        body.innerHTML = `
          <div class="tb-split">
            <div class="tb-stack">
              <div class="tb-subhead"><h3>解析</h3>
                <div class="tb-chips">
                  <button type="button" id="cr-j-example" class="tb-chip">示例 Token</button>
                  <button type="button" id="cr-j-paste" class="tb-chip">从剪贴板粘贴</button>
                  <button type="button" id="cr-j-clear" class="tb-chip">清空</button>
                </div>
              </div>
              <div class="tb-field"><label>Token（输入即解析，三行原文用 . 分隔）</label><textarea id="cr-j-token" class="tb-textarea short" placeholder="粘贴 JWT 进行解析 / 验签"></textarea></div>
              <div id="cr-j-status" class="tb-status-line"></div>
              <div id="cr-j-claims" class="tb-claim-list"></div>
              <details id="cr-j-raw-wrap"><summary>Header / Payload 原文</summary><pre id="cr-j-pretty" class="tb-hex-dump"></pre></details>
              <div class="tb-field"><label>签名 Hex</label><div id="cr-j-sig" class="tb-mono-wrap">—</div></div>
            </div>
            <div class="tb-stack">
              <div class="tb-subhead"><h3>验签</h3></div>
              <div class="tb-field"><label id="cr-j-vkey-label">验签密钥（HMAC：共享密钥；RS/PS/ES：公钥 PEM、证书或裸 base64 DER）</label>
                <div class="tb-inline"><button type="button" id="cr-j-vkey-file" class="tb-chip">从文件读入 PEM / 证书</button><input type="file" id="cr-j-vkey-file-input" accept=".pem,.crt,.cer,.key,.pub,.txt" style="display:none"></div>
                <textarea id="cr-j-vkey" class="tb-textarea short" placeholder="粘贴公钥 / 证书 / 共享密钥"></textarea>
              </div>
              <div class="tb-field-row">
                <div class="tb-field"><label>HMAC 密钥格式</label><select id="cr-j-keyfmt"><option value="text">文本</option><option value="base64">Base64</option><option value="hex">Hex</option></select></div>
                <div class="tb-field"><label>预期算法</label><select id="cr-j-expected"><option value="">不限定（按 token 的 alg）</option>${JWT_ALGS.map((alg) => `<option value="${alg}">${alg}</option>`).join('')}</select></div>
              </div>
              <div class="tb-check-row" style="align-items:center">
                <label class="tb-check"><input type="checkbox" id="cr-j-live" checked>实时验签（输入变化自动验证）</label>
                <button type="button" id="cr-j-verify" class="secondary">立即验签</button>
              </div>
              <div id="cr-j-verify-out" class="tb-status-line"></div>
              <hr class="tb-divider">
              <div class="tb-subhead"><h3>签发</h3>
                <div class="tb-chips"><button type="button" id="cr-j-genkey" class="tb-chip">生成密钥对</button></div>
              </div>
              <div class="tb-field"><label>Payload（JSON 对象）</label><textarea id="cr-j-payload" class="tb-textarea short">${esc(payloadExample)}</textarea></div>
              <div class="tb-field-row">
                <div class="tb-field"><label>签名算法</label><select id="cr-j-alg">${JWT_ALGS.map((alg) => `<option value="${alg}">${alg}</option>`).join('')}</select></div>
                <div class="tb-field"><label>kid（可选）</label><input id="cr-j-kid"></div>
                <div class="tb-field"><label>签发密钥格式（HMAC）</label><select id="cr-j-skeyfmt"><option value="text">文本</option><option value="base64">Base64</option><option value="hex">Hex</option></select></div>
              </div>
              <div class="tb-field"><label id="cr-j-skey-label">签发密钥（HMAC：共享密钥；RS/PS/ES：私钥 PEM）</label>
                <div class="tb-inline">
                  <button type="button" id="cr-j-skey-file" class="tb-chip">从文件读入 PEM 私钥</button>
                  <input type="file" id="cr-j-skey-file-input" accept=".pem,.key,.txt" style="display:none">
                  <button type="button" id="cr-j-skey-show" class="tb-chip">显示</button>
                </div>
                <textarea id="cr-j-skey" class="tb-textarea short" placeholder="HMAC 填共享密钥；非对称算法填私钥 PEM"></textarea>
              </div>
              <div class="tb-chips">
                <button type="button" id="cr-j-refresh" class="tb-chip">刷新 iat / exp</button>
                <button type="button" id="cr-j-sign" class="tb-chip active">签发 Token</button>
              </div>
              <div id="cr-j-signed"></div>
              <div class="tb-note">“刷新 iat / exp”会把 iat 设为现在、exp 设为 1 小时后，再点“签发 Token”。</div>
            </div>
          </div>`;
        let decodeTimer = null;
        let verifyTimer = null;
        addCleanup(() => { clearTimeout(decodeTimer); clearTimeout(verifyTimer); });
        const tokenEl = ctx.q('#cr-j-token');
        const status = ctx.q('#cr-j-status');
        const claimsBox = ctx.q('#cr-j-claims');
        const pretty = ctx.q('#cr-j-pretty');
        const sig = ctx.q('#cr-j-sig');
        const vkey = ctx.q('#cr-j-vkey');
        const keyfmt = ctx.q('#cr-j-keyfmt');
        const expected = ctx.q('#cr-j-expected');
        const live = ctx.q('#cr-j-live');
        const verifyOut = ctx.q('#cr-j-verify-out');
        const payloadEl = ctx.q('#cr-j-payload');
        const algEl = ctx.q('#cr-j-alg');
        const skey = ctx.q('#cr-j-skey');
        const skeyfmt = ctx.q('#cr-j-skeyfmt');
        const signedBox = ctx.q('#cr-j-signed');
        let signedResult = null;

        function renderSignedResult(result) {
          if (!signedBox) return;
          if (!result) { signedBox.innerHTML = ''; return; }
          signedBox.innerHTML = `<div class="tb-card" style="margin-top:10px">
            <div class="tb-card-head">
              <h3 style="margin:0;font-size:13px">生成的 token</h3>
              <div class="tb-chips">
                <button type="button" class="tb-chip small" data-signed-action="copy">复制完整 token</button>
                <button type="button" class="tb-chip small" data-signed-action="clear">清空结果</button>
              </div>
            </div>
            <div class="tb-note tb-mono-wrap">${esc(result.token)}</div>
            <div class="tb-note" style="margin-top:6px">Header：${esc(JSON.stringify(result.header || {}))}<br>Payload：${esc(JSON.stringify(result.payload || {}))}<br>签名：${esc(String(result.signatureBytes ?? 0))} 字节 · 算法 ${esc(result.algorithm || '')}</div>
          </div>`;
        }
        if (signedBox) {
          signedBox.addEventListener('click', (event) => {
            const button = event.target.closest('[data-signed-action]');
            if (!button) return;
            if (button.dataset.signedAction === 'copy') {
              if (signedResult) ctx.copyText(signedResult.token, '已复制完整 token');
            } else if (button.dataset.signedAction === 'clear') {
              signedResult = null;
              renderSignedResult(null);
            }
          });
        }

        function syncJwtAlgUi() {
          const isHmac = /^HS/.test(algEl.value);
          const gen = ctx.q('#cr-j-genkey');
          if (gen) gen.style.display = isHmac ? 'none' : '';
          const showBtn = ctx.q('#cr-j-skey-show');
          if (isHmac) {
            skey.style.setProperty('-webkit-text-security', 'disc');
            if (showBtn) { showBtn.style.display = ''; showBtn.textContent = '显示'; }
          } else {
            skey.style.removeProperty('-webkit-text-security');
            if (showBtn) showBtn.style.display = 'none';
          }
          const vkeyLabel = ctx.q('#cr-j-vkey-label');
          const skeyLabel = ctx.q('#cr-j-skey-label');
          if (vkeyLabel) vkeyLabel.textContent = isHmac ? '验签密钥（HMAC 共享密钥）' : '验签密钥（公钥 PEM / 证书 / 裸 base64 DER）';
          if (skeyLabel) skeyLabel.textContent = isHmac ? '签发密钥（HMAC 共享密钥）' : '签发密钥（私钥 PEM，PKCS#8 或 PKCS#1）';
        }

        function hookJwtFile(buttonId, inputId, target, onDone) {
          const button = ctx.q(buttonId);
          const input = ctx.q(inputId);
          if (!button || !input || !target) return;
          button.addEventListener('click', () => input.click());
          input.addEventListener('change', async () => {
            const file = input.files && input.files[0];
            input.value = '';
            if (!file) return;
            try {
              target.value = await file.text();
              if (typeof onDone === 'function') onDone();
            } catch (error) { ctx.notify(error?.message || String(error), true); }
          });
        }
        hookJwtFile('#cr-j-vkey-file', '#cr-j-vkey-file-input', vkey, () => {
          keyfmt.value = 'text';
          if (typeof ctx.notify === 'function') ctx.notify('已读入验签公钥 / 证书');
          verifyRun();
        });
        hookJwtFile('#cr-j-skey-file', '#cr-j-skey-file-input', skey, () => {
          skeyfmt.value = 'text';
          ctx.notify('已读入私钥文件');
        });

        function badge(level, text) {
          const cls = { ok: 'good', good: 'good', warn: 'warn', bad: 'bad', info: 'info' }[level] || 'muted';
          return `<span class="tb-badge ${cls}">${esc(text)}</span>`;
        }
        function renderClaims(result) {
          if (!result.claims || !result.claims.length) return '<div class="tb-muted-warm">payload 不是对象，没有可解读的 claims。</div>';
          return result.claims.map((claim) => {
            const extra = [];
            if (claim.statusText) extra.push(`<div class="tb-claim-extra ${esc(claim.status || '')}">${esc(claim.statusText)}</div>`);
            if (claim.timeText) extra.push(`<div class="tb-claim-extra">${esc(claim.timeText)}</div>`);
            return `<div class="tb-claim">
              <div class="tb-claim-key">${esc(claim.key)}</div>
              <div class="tb-claim-body">
                <div class="tb-claim-value">${esc(claim.valueText ?? '')}</div>
                <div class="tb-claim-meaning">${esc(claim.meaning || '')}</div>
                ${extra.join('')}
              </div>
            </div>`;
          }).join('');
        }
        async function decodeRun() {
          if (!status.isConnected) return;
          const token = tokenEl.value.trim();
          if (!token) {
            status.innerHTML = '<span class="tb-muted-warm">贴入 token 开始解析</span>';
            claimsBox.innerHTML = '';
            pretty.textContent = '';
            sig.textContent = '—';
            return;
          }
          try {
            const result = await ctx.call('crypto.jwt.decode', { token });
            status.innerHTML = `${badge(result.timeVerdict.status, result.timeVerdict.text)}${result.alg ? `<span class="tb-badge info">${esc(result.alg)}</span>` : ''}${result.algorithmNote ? `<span class="tb-muted-warm">${esc(result.algorithmNote)}</span>` : ''}`;
            claimsBox.innerHTML = renderClaims(result);
            pretty.textContent = `Header\n${result.headerPretty}\n\nPayload\n${result.payloadPretty}`;
            sig.textContent = result.signatureHex || '（无签名）';
            sig.title = result.signatureBytes ? `${result.signatureBytes} 字节` : '';
          } catch (error) {
            status.innerHTML = `<span class="tb-badge bad">解析失败</span><span>${esc(error.message)}</span>`;
            claimsBox.innerHTML = '';
            pretty.textContent = '';
            sig.textContent = '—';
          }
        }
        async function verifyRun() {
          if (!verifyOut.isConnected) return;
          const token = tokenEl.value.trim();
          if (!token) { verifyOut.innerHTML = ''; return; }
          try {
            const result = await ctx.call('crypto.jwt.verify', {
              token, key: vkey.value, keyFormat: keyfmt.value, expectedAlgorithm: expected.value || undefined
            });
            const label = { valid: '验签通过', invalid: '验签失败', badKey: '密钥有问题', unsupported: '算法不支持', noSignature: '没有签名', notAttempted: '尚未验证' }[result.status] || result.status;
            const cls = { valid: 'good', invalid: 'bad', badKey: 'bad', noSignature: 'bad', unsupported: 'warn', notAttempted: 'muted' }[result.status] || 'muted';
            verifyOut.innerHTML = `<span class="tb-badge ${cls}">${esc(label)}</span><span class="tb-status-text">${esc(result.text || '')}</span>`;
          } catch (error) {
            verifyOut.innerHTML = `<span class="tb-badge bad">验签出错</span><span class="tb-status-text">${esc(error.message)}</span>`;
          }
        }
        function scheduleDecode() { clearTimeout(decodeTimer); decodeTimer = setTimeout(decodeRun, 160); }
        function scheduleVerify() {
          if (!live.checked) return;
          clearTimeout(verifyTimer);
          verifyTimer = setTimeout(verifyRun, 220);
        }
        tokenEl.addEventListener('input', () => { scheduleDecode(); scheduleVerify(); });
        for (const el of [vkey, keyfmt, expected]) el.addEventListener('input', scheduleVerify);
        for (const el of [vkey, keyfmt, expected]) el.addEventListener('change', scheduleVerify);
        ctx.q('#cr-j-verify').addEventListener('click', verifyRun);
        ctx.q('#cr-j-example').addEventListener('click', async () => {
          try {
            const sample = await ctx.call('crypto.jwt.example');
            tokenEl.value = sample.token;
            vkey.value = sample.key;
            skey.value = sample.key;
            keyfmt.value = sample.keyFormat || 'text';
            if (sample.algorithm) algEl.value = sample.algorithm;
            payloadEl.value = JSON.stringify(sample.payload, null, 2);
            ctx.notify('已填入示例 Token 和演示密钥');
            decodeRun();
            verifyRun();
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#cr-j-paste').addEventListener('click', async () => {
          try {
            const result = await ctx.call('crypto.readClipboard');
            tokenEl.value = result.text || '';
            decodeRun();
            scheduleVerify();
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#cr-j-clear').addEventListener('click', () => {
          tokenEl.value = '';
          decodeRun();
          verifyOut.innerHTML = '';
        });
        ctx.q('#cr-j-refresh').addEventListener('click', () => {
          try {
            const object = JSON.parse(payloadEl.value || '{}');
            if (!object || typeof object !== 'object' || Array.isArray(object)) throw new Error('不是对象');
            const now = Math.floor(Date.now() / 1000);
            object.iat = now;
            object.exp = now + 3600;
            payloadEl.value = JSON.stringify(object, null, 2);
            ctx.notify(`已刷新 iat = ${now}（${formatTime(now)}），exp = ${now + 3600}（一小时后）`);
          } catch { ctx.notify('Payload 得是 JSON 对象，才能刷新 iat / exp', true); }
        });
        ctx.q('#cr-j-genkey').addEventListener('click', async () => {
          const algorithm = algEl.value;
          if (!/^(RS|PS|ES)/.test(algorithm)) { ctx.notify('HS 系列用共享密钥，不需要生成密钥对', true); return; }
          try {
            const pair = await ctx.call('crypto.jwt.generateKeyPair', { algorithm });
            skey.value = pair.privateKey;
            vkey.value = pair.publicKey;
            ctx.notify('已生成密钥对：私钥填在签发框，公钥填在验签框');
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#cr-j-sign').addEventListener('click', async () => {
          try {
            const result = await ctx.call('crypto.jwt.sign', {
              payload: payloadEl.value, algorithm: algEl.value, key: skey.value,
              keyFormat: skeyfmt.value, kid: ctx.q('#cr-j-kid').value || undefined
            });
            tokenEl.value = result.token;
            signedResult = result;
            renderSignedResult(result);
            ctx.notify('已签发 Token，并填入左侧解析框');
            decodeRun();
            verifyRun();
          } catch (error) { ctx.notify(error.message, true); }
        });
        ctx.q('#cr-j-skey-show').addEventListener('click', () => {
          const hidden = skey.style.getPropertyValue('-webkit-text-security') === 'disc';
          if (hidden) skey.style.removeProperty('-webkit-text-security');
          else skey.style.setProperty('-webkit-text-security', 'disc');
          ctx.q('#cr-j-skey-show').textContent = hidden ? '隐藏' : '显示';
        });
        algEl.addEventListener('change', syncJwtAlgUi);
        syncJwtAlgUi();
        status.innerHTML = '<span class="tb-muted-warm">贴入 token 开始解析</span>';
      }

      const views = { hash: hashView, random: randomView, symmetric: symmetricView, classic: classicView, checksum: checksumView, jwt: jwtView };
      function show(next) {
        clearView();
        mode = next;
        const view = views[next];
        if (view) {
          const maybe = view();
          if (maybe && typeof maybe.catch === 'function') {
            maybe.catch((error) => { ctx.notify(error.message, true); });
          }
        }
      }
      ToolUI.bindSeg(root, 'cr-mode', (value) => show(value));
      show(mode);
    }
  });
})();
