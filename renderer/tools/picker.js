(function () {
  if (typeof document !== 'undefined' && !document.querySelector('link[data-tool-image-picker]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'tools/tool-image-picker.css';
    link.dataset.toolImagePicker = '1';
    document.head.appendChild(link);
  }

  function loadImageEl(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片加载失败'));
      img.src = src;
    });
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function colorWithAlpha(hex6, percent) {
    const a = Math.round(clamp(Number(percent) / 100, 0, 1) * 255);
    return `${hex6}${a.toString(16).padStart(2, '0')}`.toUpperCase();
  }

  Toolbox.registerTool({
    id: 'picker', group: '系统', title: '屏幕取色',
    subtitle: '系统吸管、截屏放大取色、多格式复制、历史与配色建议。',
    mount(root, ctx) {
      const { esc } = ctx;
      root.innerHTML = `
        <div class="tb-page pk-page">
          <div class="tb-card">
            <div class="tb-card-head">
              <h2>屏幕取色</h2>
              <div class="tb-inline">
                <button id="pk-sampler">系统吸管取色</button>
                <button id="pk-screen-btn" class="secondary">截屏放大取色</button>
                <button id="pk-clear-shot" class="secondary tb-hidden">清掉截图</button>
              </div>
            </div>
            <div id="pk-screen-empty" class="tb-note">「系统吸管取色」会调用 macOS 系统吸管，在屏幕任意位置点一下即可；「截屏放大取色」会截取主屏画面，悬停查看 15×15 像素放大镜并点击取色。macOS 截屏需要屏幕录制权限。</div>
            <div id="pk-screen-wrap" class="tb-hidden">
              <div id="pk-stage" class="pk-stage">
                <canvas id="pk-preview" class="pk-preview"></canvas>
                <div id="pk-magnifier" class="pk-magnifier tb-hidden"><canvas id="pk-mag-canvas" width="165" height="165"></canvas></div>
                <div id="pk-hover" class="pk-hover tb-hidden"></div>
              </div>
              <div class="tb-note">移动鼠标查看像素放大镜，单击画面取色（可连续取色）；取到颜色后会按「取到就复制」设置复制并记入历史。</div>
            </div>
          </div>
          <div id="pk-perm-card" class="tb-card pk-perm-card">
            <div class="tb-card-head">
              <h2>屏幕录制权限</h2>
              <span id="pk-perm-tag" class="pk-perm-tag">检查中…</span>
            </div>
            <div class="tb-inline pk-perm-actions">
              <button id="pk-perm-request" class="secondary">申请屏幕录制权限</button>
              <button id="pk-perm-settings" class="secondary">打开系统设置</button>
              <button id="pk-perm-refresh" class="secondary">刷新权限</button>
            </div>
            <div id="pk-perm-message" class="tb-note">检查屏幕录制权限…</div>
          </div>
          <div class="tb-split">
            <div class="tb-stack">
              <div class="tb-card">
                <div class="tb-card-head"><h2>当前颜色</h2><label class="tb-check pk-autocopy"><input id="pk-autocopy" type="checkbox"> 取到就复制</label></div>
                <div class="pk-current">
                  <div id="pk-swatch" class="pk-swatch"></div>
                  <div class="pk-current-meta">
                    <div id="pk-hex" class="pk-hex">#C9A227</div>
                    <div id="pk-nearest" class="tb-muted tb-small"></div>
                  </div>
                </div>
                <div class="pk-manual">
                  <label class="tb-field"><span>手动选色</span><input id="pk-color-input" type="color" value="#c9a227"></label>
                  <label class="tb-field"><span>透明度 <span id="pk-alpha-label">100%</span></span><input id="pk-alpha" type="range" min="0" max="100" value="100"></label>
                </div>
                <div class="tb-field">
                  <span>颜色字符串（HEX / RGB / HSL / 颜色名 / 中文名）</span>
                  <div class="tb-inline">
                    <input id="pk-text-input" placeholder="#C9A227 / rgb(255,0,0) / hsl(45,70%,50%) / 月白" autocomplete="off" spellcheck="false">
                    <button id="pk-text-apply" class="secondary" type="button">应用</button>
                  </div>
                </div>
                <div id="pk-formats" class="pk-formats"></div>
                <div class="tb-inline pk-current-actions">
                  <button id="pk-remember" class="secondary">记住这个颜色</button>
                </div>
              </div>
              <div class="tb-card">
                <div class="tb-card-head"><h2>取色历史</h2><div class="tb-inline"><button id="pk-copy-history" class="secondary">复制全部</button><button id="pk-clear-history" class="secondary">清空</button></div></div>
                <div id="pk-history" class="pk-history"></div>
                <div class="tb-note">点击色块可重新选中该颜色；历史最多保留 48 个颜色。</div>
              </div>
            </div>
            <div class="tb-card">
              <div class="tb-card-head"><h2>配色建议</h2><button id="pk-copy-palette" class="secondary">复制全部</button></div>
              <div id="pk-palette" class="pk-palette"></div>
              <div class="tb-note">点击色块复制对应 HEX；配色建议随当前颜色实时更新。</div>
            </div>
          </div>
        </div>`;

      const colorInput = ctx.q('#pk-color-input');
      const colorTextInput = ctx.q('#pk-text-input');
      const colorTextApply = ctx.q('#pk-text-apply');
      const alphaRange = ctx.q('#pk-alpha');
      const alphaLabel = ctx.q('#pk-alpha-label');
      const swatch = ctx.q('#pk-swatch');
      const hexEl = ctx.q('#pk-hex');
      const nearestEl = ctx.q('#pk-nearest');
      const formatsEl = ctx.q('#pk-formats');
      const paletteEl = ctx.q('#pk-palette');
      const historyEl = ctx.q('#pk-history');
      const autoCopyEl = ctx.q('#pk-autocopy');
      const samplerBtn = ctx.q('#pk-sampler');
      const screenBtn = ctx.q('#pk-screen-btn');
      const clearShotBtn = ctx.q('#pk-clear-shot');
      const screenWrap = ctx.q('#pk-screen-wrap');
      const screenEmpty = ctx.q('#pk-screen-empty');
      const stage = ctx.q('#pk-stage');
      const previewCanvas = ctx.q('#pk-preview');
      const mag = ctx.q('#pk-magnifier');
      const magCanvas = ctx.q('#pk-mag-canvas');
      const hover = ctx.q('#pk-hover');
      const permCard = ctx.q('#pk-perm-card');
      const permTag = ctx.q('#pk-perm-tag');
      const permMessage = ctx.q('#pk-perm-message');
      const permRequestBtn = ctx.q('#pk-perm-request');
      const permSettingsBtn = ctx.q('#pk-perm-settings');
      const permRefreshBtn = ctx.q('#pk-perm-refresh');

      const state = { color: '#C9A227', history: [], autoCopy: true };
      let current = null;
      let analyzeSeq = 0;
      let persistTimer = 0;
      let samplerBusy = false;
      let captureBusy = false;
      let shot = null;
      let permissionInfo = null;

      ctx.onCleanup(() => clearTimeout(persistTimer));

      function storedHex(analysis) {
        return analysis.alpha < 0.999 ? analysis.hexAlpha : analysis.hex;
      }

      function renderHistory() {
        if (!state.history.length) {
          historyEl.innerHTML = '<div class="tb-empty">还没有历史颜色，取色或点「记住这个颜色」后会出现在这里。</div>';
          return;
        }
        historyEl.innerHTML = state.history.map((hex, index) => `<button type="button" class="pk-history-chip" data-index="${index}" data-color="${esc(hex)}" title="${esc(hex)}"></button>`).join('');
        historyEl.querySelectorAll('.pk-history-chip').forEach((chip) => {
          chip.style.setProperty('--pk-color', chip.dataset.color);
        });
      }

      function updateFromAnalysis(analysis) {
        current = analysis;
        swatch.style.setProperty('--pk-color', analysis.rgba);
        hexEl.textContent = analysis.alpha < 0.999 ? `${analysis.hex} · ${Math.round(analysis.alpha * 100)}%` : analysis.hex;
        nearestEl.textContent = `接近色：${analysis.name}（${analysis.nameHex}）`;
        colorInput.value = analysis.hex.toLowerCase();
        alphaRange.value = String(Math.round(analysis.alpha * 100));
        alphaLabel.textContent = `${Math.round(analysis.alpha * 100)}%`;
        formatsEl.innerHTML = analysis.rows.map((row) => `
          <div class="pk-format">
            <span class="pk-format-label">${esc(row.label)}</span>
            <code class="pk-format-value">${esc(row.value)}</code>
            <button type="button" class="mini secondary" data-copy="${esc(row.key)}">复制</button>
          </div>`).join('');
        paletteEl.innerHTML = analysis.palette.map((item, index) => `
          <button type="button" class="pk-palette-item" data-hex="${esc(item.hex)}" title="点击设为当前色 · 双击复制 ${esc(item.hex)}">
            <span class="pk-palette-chip" data-index="${index}" data-color="${esc(item.hex)}"></span>
            <span class="pk-palette-meta"><span class="pk-palette-label">${esc(item.label)}</span><span class="pk-palette-hex">${esc(item.hex)}</span></span>
          </button>`).join('');
        if (colorTextInput && document.activeElement !== colorTextInput) colorTextInput.value = analysis.hex;
        paletteEl.querySelectorAll('.pk-palette-chip').forEach((chip) => {
          chip.style.setProperty('--pk-color', chip.dataset.color);
        });
      }

      function renderPermission(info) {
        permissionInfo = info;
        if (!info) return;
        if (info.platform && info.platform !== 'darwin') {
          permCard.classList.add('tb-hidden');
          return;
        }
        permCard.classList.remove('tb-hidden');
        const granted = Boolean(info.granted);
        permTag.textContent = granted ? '已授权' : (info.denied ? '已拒绝' : '未确认');
        permTag.className = `pk-perm-tag ${granted ? 'ok' : (info.denied ? 'bad' : 'warn')}`;
        permMessage.textContent = info.message || '';
        screenEmpty.textContent = granted
          ? '「系统吸管取色」会调用 macOS 系统吸管，在屏幕任意位置点一下即可；「截屏放大取色」会截取主屏画面，悬停查看 15×15 像素放大镜并点击取色。'
          : info.message || '「截屏放大取色」需要屏幕录制权限，请先申请授权或到系统设置中允许本应用。';
      }

      async function refreshPermission(action) {
        permTag.textContent = '检查中…';
        permTag.className = 'pk-perm-tag';
        try {
          const info = await ctx.call(action || 'picker.permission');
          renderPermission(info);
          return info;
        } catch (error) {
          permTag.textContent = '检查失败';
          permTag.className = 'pk-perm-tag bad';
          permMessage.textContent = error.message;
          return null;
        }
      }

      async function applyColor(color, options) {
        const opts = options || {};
        const token = ++analyzeSeq;
        let analysis;
        try {
          analysis = await ctx.call('picker.analyze', { color });
        } catch (error) {
          if (token === analyzeSeq) ctx.notify(error.message, true);
          return null;
        }
        if (token !== analyzeSeq) return null;
        updateFromAnalysis(analysis);
        if (opts.persist !== false) {
          clearTimeout(persistTimer);
          persistTimer = setTimeout(() => { ctx.call('picker.setColor', { color: storedHex(analysis) }).catch(() => {}); }, 250);
        }
        if (opts.remember) {
          try {
            const next = await ctx.call('picker.remember', { color: storedHex(analysis) });
            Object.assign(state, next);
            renderHistory();
          } catch (error) { ctx.notify(error.message, true); }
        }
        if (opts.copy) {
          const value = storedHex(analysis);
          ctx.copyText(value, `已复制 ${value}`);
        }
        return analysis;
      }

      async function pickColor(color) {
        return applyColor(color, { persist: true, remember: true, copy: Boolean(state.autoCopy) });
      }

      /* ---------- 手动选色 ---------- */
      colorInput.addEventListener('input', () => {
        applyColor(colorWithAlpha(colorInput.value, alphaRange.value), { persist: true });
      });
      alphaRange.addEventListener('input', () => {
        alphaLabel.textContent = `${alphaRange.value}%`;
        applyColor(colorWithAlpha(colorInput.value, alphaRange.value), { persist: true });
      });
      const applyColorText = () => {
        const value = String(colorTextInput.value || '').trim();
        if (!value) { ctx.notify('先填一个颜色值', true); return; }
        applyColor(value, { persist: true }).then((analysis) => {
          if (!analysis) ctx.notify('认不出这个颜色写法，试试 #C9A227、rgb(...)、hsl(...)、颜色名或中文名', true);
        });
      };
      colorTextApply.addEventListener('click', applyColorText);
      colorTextInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); applyColorText(); }
      });

      /* ---------- 多格式复制 ---------- */
      formatsEl.addEventListener('click', (event) => {
        const button = event.target.closest('[data-copy]');
        if (!button || !current) return;
        const row = current.rows.find((item) => item.key === button.dataset.copy);
        if (row) ctx.copyText(row.value, `已复制 ${row.label}`);
      });

      ctx.q('#pk-remember').onclick = () => {
        if (!current) return;
        applyColor(current.rgba, { persist: true, remember: true, copy: false });
      };

      /* ---------- 历史 ---------- */
      historyEl.addEventListener('click', (event) => {
        const chip = event.target.closest('.pk-history-chip');
        if (!chip) return;
        applyColor(chip.dataset.color, { persist: true, remember: false, copy: false });
      });
      ctx.q('#pk-clear-history').onclick = async () => {
        try {
          const next = await ctx.call('picker.clearHistory');
          Object.assign(state, next);
          renderHistory();
        } catch (error) { ctx.notify(error.message, true); }
      };
      ctx.q('#pk-copy-history').onclick = () => {
        if (!state.history.length) { ctx.notify('还没有历史颜色', true); return; }
        ctx.copyText(state.history.join('\n'), `已复制 ${state.history.length} 个颜色`);
      };
      autoCopyEl.addEventListener('change', async () => {
        state.autoCopy = autoCopyEl.checked;
        try {
          const next = await ctx.call('picker.setAutoCopy', { autoCopy: autoCopyEl.checked });
          Object.assign(state, next);
        } catch (error) { ctx.notify(error.message, true); }
      });

      /* ---------- 配色建议 ---------- */
      paletteEl.addEventListener('click', (event) => {
        const item = event.target.closest('.pk-palette-item');
        if (!item) return;
        applyColor(item.dataset.hex, { persist: true, remember: false, copy: false });
      });
      paletteEl.addEventListener('dblclick', (event) => {
        const item = event.target.closest('.pk-palette-item');
        if (item) ctx.copyText(item.dataset.hex, `已复制 ${item.dataset.hex}`);
      });
      ctx.q('#pk-copy-palette').onclick = () => {
        if (!current) return;
        ctx.copyText(current.palette.map((item) => item.hex).join('\n'), '已复制配色建议');
      };

      /* ---------- 屏幕录制权限 ---------- */
      permRequestBtn.addEventListener('click', async () => {
        const info = await refreshPermission('picker.requestPermission');
        if (info && !info.granted) ctx.notify(info.message, true);
      });
      permSettingsBtn.addEventListener('click', async () => {
        try {
          const result = await ctx.call('picker.openSettings');
          if (result && result.opened === false && result.message) ctx.notify(result.message);
        } catch (error) { ctx.notify(error.message, true); }
      });
      permRefreshBtn.addEventListener('click', () => { refreshPermission(); });

      /* ---------- 系统吸管 ---------- */
      samplerBtn.addEventListener('click', async () => {
        if (samplerBusy) return;
        samplerBusy = true;
        const label = samplerBtn.textContent;
        samplerBtn.disabled = true;
        samplerBtn.textContent = '请在屏幕上点选…';
        try {
          const result = await ctx.call('picker.sampler');
          if (result.cancelled) {
            ctx.notify('已取消取色');
          } else {
            await pickColor({ r: result.channels.r, g: result.channels.g, b: result.channels.b, a: result.channels.a });
          }
        } catch (error) {
          ctx.notify(error.message, true);
        } finally {
          samplerBusy = false;
          samplerBtn.disabled = false;
          samplerBtn.textContent = label;
        }
      });

      /* ---------- 截屏放大取色 ---------- */
      function hideOverlays() {
        mag.classList.add('tb-hidden');
        hover.classList.add('tb-hidden');
      }

      function drawMagnifier(px, py) {
        const size = 15;
        const cell = 11;
        const mctx = magCanvas.getContext('2d');
        mctx.fillStyle = '#2c2c2e';
        mctx.fillRect(0, 0, magCanvas.width, magCanvas.height);
        const rw = Math.min(size, shot.pixelWidth);
        const rh = Math.min(size, shot.pixelHeight);
        const startX = clamp(px - 7, 0, shot.pixelWidth - rw);
        const startY = clamp(py - 7, 0, shot.pixelHeight - rh);
        let data;
        try {
          data = shot.offCtx.getImageData(startX, startY, rw, rh).data;
        } catch { return; }
        const offsetX = Math.floor((size - rw) / 2);
        const offsetY = Math.floor((size - rh) / 2);
        for (let j = 0; j < rh; j += 1) {
          for (let i = 0; i < rw; i += 1) {
            const idx = (j * rw + i) * 4;
            const cx = offsetX + i;
            const cy = offsetY + j;
            mctx.fillStyle = `rgb(${data[idx]}, ${data[idx + 1]}, ${data[idx + 2]})`;
            mctx.fillRect(cx * cell, cy * cell, cell, cell);
          }
        }
        mctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
        mctx.lineWidth = 1;
        for (let k = 0; k <= size; k += 1) {
          mctx.beginPath();
          mctx.moveTo(k * cell + 0.5, 0);
          mctx.lineTo(k * cell + 0.5, size * cell);
          mctx.stroke();
          mctx.beginPath();
          mctx.moveTo(0, k * cell + 0.5);
          mctx.lineTo(size * cell, k * cell + 0.5);
          mctx.stroke();
        }
        const hx = offsetX + (px - startX);
        const hy = offsetY + (py - startY);
        mctx.strokeStyle = '#2c2c2e';
        mctx.lineWidth = 3;
        mctx.strokeRect(hx * cell + 1.5, hy * cell + 1.5, cell - 3, cell - 3);
        mctx.strokeStyle = '#ffffff';
        mctx.lineWidth = 1.5;
        mctx.strokeRect(hx * cell + 2, hy * cell + 2, cell - 4, cell - 4);
      }

      function positionOverlays(clientX, clientY) {
        const rect = stage.getBoundingClientRect();
        const mx = clientX - rect.left;
        const my = clientY - rect.top;
        const mw = magCanvas.width;
        const mh = magCanvas.height;
        const left = Math.round(Math.max(4, Math.min(rect.width - mw - 8, mx + 18)));
        let top = my + 18;
        if (top + mh + 36 > rect.height) top = my - mh - 18;
        top = Math.round(Math.max(4, top));
        mag.style.left = `${left}px`;
        mag.style.top = `${top}px`;
        hover.style.left = `${Math.round(Math.max(4, Math.min(rect.width - 240, mx + 18)))}px`;
        hover.style.top = `${Math.round(top + mh + 4)}px`;
      }

      function pixelAt(clientX, clientY) {
        if (!shot) return null;
        const rect = previewCanvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const fx = clamp((clientX - rect.left) / rect.width, 0, 0.999999);
        const fy = clamp((clientY - rect.top) / rect.height, 0, 0.999999);
        const px = Math.min(shot.pixelWidth - 1, Math.floor(fx * shot.pixelWidth));
        const py = Math.min(shot.pixelHeight - 1, Math.floor(fy * shot.pixelHeight));
        let data;
        try {
          data = shot.offCtx.getImageData(px, py, 1, 1).data;
        } catch { return null; }
        return { px, py, r: data[0], g: data[1], b: data[2] };
      }

      async function setShot(data) {
        const img = await loadImageEl(data.dataUrl);
        const off = document.createElement('canvas');
        off.width = data.pixelWidth;
        off.height = data.pixelHeight;
        const offCtx = off.getContext('2d', { willReadFrequently: true });
        offCtx.drawImage(img, 0, 0, data.pixelWidth, data.pixelHeight);
        const scale = Math.min(1, 1400 / Math.max(data.pixelWidth, data.pixelHeight));
        previewCanvas.width = Math.max(1, Math.round(data.pixelWidth * scale));
        previewCanvas.height = Math.max(1, Math.round(data.pixelHeight * scale));
        const pctx = previewCanvas.getContext('2d');
        pctx.imageSmoothingEnabled = false;
        pctx.drawImage(off, 0, 0, previewCanvas.width, previewCanvas.height);
        shot = Object.assign({}, data, { off, offCtx });
        screenWrap.classList.remove('tb-hidden');
        screenEmpty.classList.add('tb-hidden');
        clearShotBtn.classList.remove('tb-hidden');
        hideOverlays();
      }

      screenBtn.addEventListener('click', async () => {
        if (captureBusy) return;
        if (permissionInfo && permissionInfo.platform === 'darwin' && !permissionInfo.granted) {
          screenEmpty.classList.remove('tb-hidden');
          screenEmpty.textContent = permissionInfo.message || '「截屏放大取色」需要屏幕录制权限';
          const info = await refreshPermission('picker.requestPermission');
          if (info && !info.granted) {
            screenEmpty.textContent = info.message || '「截屏放大取色」需要屏幕录制权限，请在系统设置中允许本应用后重置页面或回到这里再点一次。';
            ctx.notify(screenEmpty.textContent, true);
          }
          return;
        }
        captureBusy = true;
        const label = screenBtn.textContent;
        screenBtn.disabled = true;
        screenBtn.textContent = '截屏中…';
        try {
          const data = await ctx.call('picker.screen');
          await setShot(data);
        } catch (error) {
          screenEmpty.classList.remove('tb-hidden');
          screenEmpty.textContent = error.message;
          refreshPermission();
          ctx.notify(error.message, true);
        } finally {
          captureBusy = false;
          screenBtn.disabled = false;
          screenBtn.textContent = label;
        }
      });

      clearShotBtn.addEventListener('click', () => {
        shot = null;
        screenWrap.classList.add('tb-hidden');
        screenEmpty.classList.remove('tb-hidden');
        clearShotBtn.classList.add('tb-hidden');
        hideOverlays();
        previewCanvas.width = 0;
        previewCanvas.height = 0;
      });

      previewCanvas.addEventListener('mousemove', (event) => {
        if (!shot) return;
        const pixel = pixelAt(event.clientX, event.clientY);
        if (!pixel) return;
        if (pixel.px >= 0 && pixel.px < shot.pixelWidth && pixel.py >= 0 && pixel.py < shot.pixelHeight) {
          drawMagnifier(pixel.px, pixel.py);
        }
        mag.classList.remove('tb-hidden');
        hover.classList.remove('tb-hidden');
        const hex = `#${[pixel.r, pixel.g, pixel.b].map((value) => value.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
        const screenX = Math.round(((pixel.px + 0.5) / shot.pixelWidth) * shot.displayWidth);
        const screenY = Math.round(((pixel.py + 0.5) / shot.pixelHeight) * shot.displayHeight);
        hover.textContent = `${hex} · 像素 ${pixel.px}, ${pixel.py} · 屏幕 ${screenX}, ${screenY}`;
        positionOverlays(event.clientX, event.clientY);
      });
      previewCanvas.addEventListener('mouseleave', hideOverlays);
      previewCanvas.addEventListener('click', async (event) => {
        if (!shot) return;
        const pixel = pixelAt(event.clientX, event.clientY);
        if (!pixel) return;
        await pickColor({ r: pixel.r, g: pixel.g, b: pixel.b, a: 1 });
      });

      /* ---------- 初始化 ---------- */
      (async function init() {
        try {
          const loaded = await ctx.call('picker.state');
          Object.assign(state, loaded);
        } catch (error) {
          ctx.notify(error.message, true);
        }
        autoCopyEl.checked = Boolean(state.autoCopy);
        renderHistory();
        await refreshPermission();
        await applyColor(state.color || '#C9A227', { persist: false });
      })();
    }
  });
})();
