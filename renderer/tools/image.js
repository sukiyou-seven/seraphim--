/* 图片工具：格式转换、缩放、裁剪、压缩、水印与 Base64。全部在本机处理。 */
(function () {
  const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|heif|avif|ico)$/i;
  const LOSSY = ['jpeg', 'webp', 'heic', 'avif'];
  const CANVAS_FORMATS = ['png', 'jpeg', 'webp'];
  const FORMAT_LABELS = {
    png: 'PNG', jpeg: 'JPEG', webp: 'WebP', heic: 'HEIC', avif: 'AVIF',
    tiff: 'TIFF', bmp: 'BMP', gif: 'GIF', ico: 'ICO'
  };

  if (!document.querySelector('link[data-tool-image-picker]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'tools/tool-image-picker.css';
    link.setAttribute('data-tool-image-picker', '1');
    document.head.appendChild(link);
  }

  function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }

  function formatBytes(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n < 1024) return `${Math.round(n)} 字节`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(2)} MB`;
  }

  function dataUrlBytes(dataUrl) {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) throw new Error('图片数据格式不正确');
    const header = dataUrl.slice(0, comma);
    const body = dataUrl.slice(comma + 1);
    if (/;base64$/i.test(header)) {
      const binary = atob(body);
      return binary.length;
    }
    return new TextEncoder().encode(decodeURIComponent(body)).length;
  }

  function loadImageEl(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('无法在画布中加载这张图片'));
      img.src = src;
    });
  }

  function mimeForFormat(format) {
    return format === 'jpeg' ? 'image/jpeg' : `image/${format}`;
  }

  function normalizeClientFormat(value) {
    const text = String(value || '').toLowerCase().replace(/^image\//, '');
    if (text === 'jpg') return 'jpeg';
    if (text === 'tif') return 'tiff';
    return text;
  }

  window.Toolbox.registerTool({
    id: 'image',
    group: '图像',
    title: '图片工具',
    subtitle: '格式转换、缩放、裁剪、压缩、水印、Base64，全部在本机处理。',
    mount(root, ctx) {
      const esc = ctx.esc || ((value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])));
      const q = (selector) => root.querySelector(selector);
      const qa = (selector) => Array.from(root.querySelectorAll(selector));

      let mode = 'convert';
      let source = null;
      let result = null;
      let capabilities = { swift: false };
      let busy = false;
      let sourceSeq = 0;

      let sourceImageCache = { url: null, el: null, promise: null };
      let sourceImagePending = null;

      let crop = null;
      let cropRatio = 'free';
      let cropDragging = null;
      let cropImage = null;

      let watermark = {
        style: 'text', text: 'SeraphimTools', fontSize: 48, color: '#ffffff', shadow: true,
        imageSrc: '', imageScale: 22, imageName: '',
        opacity: 65, rotation: -30, anchor: 'bottomRight', tiled: false, spacing: 60,
        format: 'png', quality: 85
      };
      let wmImageEl = null;
      let wmImageKey = '';
      let wmTimer = 0;
      let wmFontTouched = false;
      let autoRunTimer = 0;
      let autoRunBusy = false;

      let b64Kind = 'encode';
      let b64EncodedText = '';
      let b64Format = '';
      let b64Quality = 85;
      let compressFollowSource = true;

      root.innerHTML = `
        <div class="tb-page">
          <div class="tb-card">
            <div class="tb-card-head">
              <h2>选择图片</h2>
              <div class="tb-inline">
                <input id="img-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/tiff,image/heic,image/heif,image/avif,image/x-icon,.ico">
                <button id="img-paste" class="secondary">粘贴剪贴板</button>
                <button id="img-clear" class="secondary">清空</button>
              </div>
            </div>
            <div id="img-drop" class="tb-drop">拖放图片到这里，或点击「选择文件」/「粘贴剪贴板」。支持 PNG、JPEG、WebP、GIF、BMP、TIFF、HEIC、AVIF。</div>
            <div id="img-info" class="tb-muted tb-small tb-gap-top">尚未选择图片。</div>
          </div>
          ${window.ToolUI.seg('img-mode', [
            ['convert', '格式转换'], ['resize', '缩放'], ['crop', '裁剪'],
            ['compress', '压缩'], ['watermark', '水印'], ['base64', 'Base64']
          ], 'convert')}
          <div class="tb-split wide-right">
            <div class="tb-stack">
              <div class="tb-card">
                <h2>处理选项</h2>
                <div id="img-controls"></div>
              </div>
              <div class="tb-card">
                <div class="tb-card-head">
                  <h2>结果</h2>
                  <div class="tb-inline">
                    <button id="img-use-result" class="secondary" disabled>以结果继续</button>
                    <button id="img-copy-image" class="secondary" disabled>复制图像</button>
                    <button id="img-save" disabled>保存</button>
                  </div>
                </div>
                <div id="img-result-info" class="tb-muted tb-small">处理后的结果会显示在这里。</div>
                <div class="tb-image-preview tb-gap-top"><img id="img-result-img" class="tb-hidden" alt="处理结果"></div>
              </div>
            </div>
            <div class="tb-card" id="img-preview-card"></div>
          </div>
        </div>`;

      const fileInput = q('#img-file');
      const dropZone = q('#img-drop');
      const infoEl = q('#img-info');
      const controlsEl = q('#img-controls');
      const previewCard = q('#img-preview-card');
      const resultInfoEl = q('#img-result-info');
      const resultImg = q('#img-result-img');
      const useResultBtn = q('#img-use-result');
      const copyImageBtn = q('#img-copy-image');
      const saveBtn = q('#img-save');

      /* ---------------- 通用 ---------------- */

      function formatOptions(selected, formats) {
        const all = ['png', 'jpeg', 'webp', 'heic', 'avif', 'tiff', 'bmp', 'gif'];
        let base = (formats || all).slice();
        if (selected && FORMAT_LABELS[selected] && !base.includes(selected)) base = [selected, ...base];
        return base.map((value) => {
          const supported = value === 'ico' || CANVAS_FORMATS.includes(value) || (capabilities.swift && ['heic', 'avif', 'tiff', 'bmp', 'gif'].includes(value));
          return `<option value="${value}" ${value === selected ? 'selected' : ''} ${supported ? '' : 'disabled'}>${esc(FORMAT_LABELS[value] || value.toUpperCase())}${LOSSY.includes(value) ? '（有损）' : '（无损）'}${supported ? '' : '（需 macOS swiftc，不支持）'}</option>`;
        }).join('');
      }

      function sourceFormatName() {
        if (!source) return '';
        const value = normalizeClientFormat(source.info.format);
        return FORMAT_LABELS[value] ? value : '';
      }

      function canEncodeSourceFormat(value) {
        if (!value) return false;
        if (CANVAS_FORMATS.includes(value)) return true;
        return !!(capabilities.swift && ['heic', 'avif', 'tiff', 'bmp', 'gif'].includes(value));
      }

      function downloadTextFile(filename, text) {
        const blob = new Blob([String(text)], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      function base64PreviewText(text) {
        const value = String(text || '');
        if (value.length <= 60000) return value;
        return `${value.slice(0, 60000)}\n…（只显示前 60000 字符，完整内容共 ${value.length} 字符；复制与保存 TXT 会使用完整内容）`;
      }

      function selectedFormat(selector, fallback) {
        const el = q(selector);
        const value = normalizeClientFormat(el ? el.value : fallback || 'png');
        return value || fallback || 'png';
      }

      function readBackground(prefix) {
        const onEl = q(`#${prefix}-bg-on`);
        const colorEl = q(`#${prefix}-bg-color`);
        return { enabled: !!(onEl && onEl.checked), color: colorEl ? colorEl.value : '#ffffff' };
      }

      function readNumber(selector, fallback) {
        const el = q(selector);
        if (!el) return fallback;
        const n = Number(el.value);
        return Number.isFinite(n) ? n : fallback;
      }

      function needsSource() {
        if (!source) throw new Error('请先选择一张图片');
      }

      function showError(error) {
        ctx.notify((error && error.message) || String(error), true);
      }

      async function withBusy(button, task) {
        if (busy) return;
        busy = true;
        updateButtons();
        const label = button ? button.textContent : '';
        if (button) { button.disabled = true; button.textContent = '处理中…'; }
        try {
          await task();
        } catch (error) {
          showError(error);
        } finally {
          busy = false;
          if (button && button.isConnected) { button.disabled = false; button.textContent = label; }
          updateButtons();
        }
      }

      function updateButtons() {
        useResultBtn.disabled = busy || !result;
        copyImageBtn.disabled = busy || !result;
        saveBtn.disabled = busy || !result;
      }

      function updateInfo() {
        if (!source) {
          infoEl.textContent = '尚未选择图片。';
          return;
        }
        const format = FORMAT_LABELS[normalizeClientFormat(source.info.format)] || String(source.info.format || '').toUpperCase();
        infoEl.textContent = `${source.name} · ${source.info.width} × ${source.info.height} · ${formatBytes(source.bytes)} · ${format}`;
      }

      /* ---------------- 画布辅助 ---------------- */

      function resetImageCaches() {
        sourceImageCache = { url: null, el: null, promise: null };
        cropImage = null;
      }

      function getSourceImage() {
        const url = source.dataUrl;
        if (sourceImageCache.url === url && sourceImageCache.el) return Promise.resolve(sourceImageCache.el);
        if (sourceImageCache.url === url && sourceImageCache.promise) return sourceImageCache.promise;
        const promise = loadImageEl(url).then((img) => {
          if (source && source.dataUrl === url) sourceImageCache = { url, el: img, promise: null };
          return img;
        });
        sourceImageCache = { url, el: null, promise };
        return promise;
      }

      async function flattenToDataUrl(dataUrl, color) {
        const img = await loadImageEl(dataUrl);
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const c = canvas.getContext('2d');
        c.fillStyle = color || '#ffffff';
        c.fillRect(0, 0, canvas.width, canvas.height);
        c.drawImage(img, 0, 0);
        return canvas.toDataURL('image/png');
      }

      async function prepareForFormat(format, background) {
        needsSource();
        const needsOpaque = format === 'jpeg' || format === 'bmp';
        if (!background.enabled && !needsOpaque) return source.dataUrl;
        try {
          return await flattenToDataUrl(source.dataUrl, background.enabled ? background.color : '#ffffff');
        } catch (error) {
          throw new Error(`透明区域填充失败：${error.message}`);
        }
      }

      async function canvasExport(dataUrl, format, quality, targetWidth, targetHeight, sharp) {
        const img = await loadImageEl(dataUrl);
        const width = Math.max(1, Math.round(targetWidth || img.naturalWidth));
        const height = Math.max(1, Math.round(targetHeight || img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const c = canvas.getContext('2d');
        c.imageSmoothingEnabled = !sharp;
        if (!sharp) c.imageSmoothingQuality = 'high';
        c.drawImage(img, 0, 0, width, height);
        const mime = mimeForFormat(format);
        const out = canvas.toDataURL(mime, clamp(quality, 1, 100) / 100);
        if (!out.startsWith(`data:${mime}`)) throw new Error(`当前环境无法用画布导出 ${format.toUpperCase()}`);
        return { dataUrl: out, width, height, format, size: dataUrlBytes(out), bytes: dataUrlBytes(out) };
      }

      async function canvasCompressWebp(dataUrl, options) {
        const img = await loadImageEl(dataUrl);
        let width = img.naturalWidth;
        let height = img.naturalHeight;
        const maxDimension = Math.max(0, Math.round(Number(options.maxDimension) || 0));
        if (maxDimension > 0 && Math.max(width, height) > maxDimension) {
          const factor = maxDimension / Math.max(width, height);
          width = Math.max(1, Math.round(width * factor));
          height = Math.max(1, Math.round(height * factor));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const c = canvas.getContext('2d');
        c.imageSmoothingQuality = 'high';
        c.drawImage(img, 0, 0, width, height);
        const encode = (quality) => {
          const out = canvas.toDataURL('image/webp', clamp(quality, 1, 100) / 100);
          if (!out.startsWith('data:image/webp')) throw new Error('当前环境无法用画布导出 WebP');
          return { out, bytes: dataUrlBytes(out) };
        };
        if (options.mode !== 'target' || !(options.targetBytes > 0)) {
          const quality = clamp(Number(options.quality) || 80, 1, 100);
          const encoded = encode(quality);
          return {
            dataUrl: encoded.out, width, height, format: 'webp', size: encoded.bytes, bytes: encoded.bytes,
            qualityUsed: quality, mode: 'quality', reachedTarget: true
          };
        }
        let low = 1;
        let high = 100;
        let best = null;
        let smallest = null;
        for (let i = 0; i < 7 && low <= high; i += 1) {
          const mid = Math.floor((low + high) / 2);
          const encoded = encode(mid);
          if (!smallest || encoded.bytes < smallest.bytes) smallest = { ...encoded, quality: mid };
          if (encoded.bytes <= options.targetBytes) { best = { ...encoded, quality: mid }; low = mid + 1; } else high = mid - 1;
        }
        const chosen = best || smallest;
        return {
          dataUrl: chosen.out, width, height, format: 'webp', size: chosen.bytes, bytes: chosen.bytes,
          qualityUsed: chosen.quality, mode: 'target', targetBytes: options.targetBytes, reachedTarget: Boolean(best)
        };
      }

      function suggestedName(res) {
        const base = String((source && source.name) || 'image').replace(/\.[^.]+$/, '') || 'image';
        const suffix = res.suffix || 'processed';
        const format = normalizeClientFormat(res.format || 'png');
        const ext = format === 'jpeg' ? 'jpg' : format;
        return `${base}-${suffix}.${ext}`;
      }

      function applyResult(raw, suffix) {
        const res = raw || {};
        const bytes = Number(res.size !== undefined ? res.size : (res.bytes !== undefined ? res.bytes : dataUrlBytes(res.dataUrl)));
        const format = normalizeClientFormat(res.format || (source && source.info.format) || 'png');
        result = {
          dataUrl: res.dataUrl,
          width: res.width || 0,
          height: res.height || 0,
          bytes,
          format,
          qualityUsed: res.qualityUsed,
          reachedTarget: res.reachedTarget,
          targetBytes: res.targetBytes,
          mode: res.mode,
          suffix
        };
        result.filename = suggestedName({ ...result, suffix });
        resultImg.src = result.dataUrl;
        resultImg.classList.remove('tb-hidden');

        const parts = [`${result.width} × ${result.height}`, FORMAT_LABELS[format] || format.toUpperCase(), formatBytes(bytes)];
        if (source && source.bytes) {
          const delta = bytes - source.bytes;
          const percent = source.bytes ? Math.round((delta / source.bytes) * 100) : 0;
          const sign = delta > 0 ? '+' : '';
          let text = `原 ${formatBytes(source.bytes)} → ${formatBytes(bytes)}（${sign}${percent}%）`;
          if (LOSSY.includes(format) && result.qualityUsed !== undefined && result.qualityUsed !== null) {
            const numeric = Number(result.qualityUsed);
            const percentQuality = numeric <= 1 ? Math.round(numeric * 100) : Math.round(numeric);
            text += ` · 质量 ${percentQuality}`;
          }
          if (result.mode === 'target') {
            text += result.reachedTarget === false ? ' · 未达到目标体积（已取最小结果）' : ' · 已达到目标体积';
          }
          parts.push(text);
        }
        if (mode === 'resize' && source) {
          const percent = source.info.width ? (result.width / source.info.width * 100) : 100;
          parts.push(`原 ${source.info.width}×${source.info.height} → 新 ${result.width}×${result.height}（${percent.toFixed(1)}%）`);
        }
        parts.push(`建议文件名：${result.filename}`);
        resultInfoEl.textContent = parts.join(' · ');
        updateButtons();
      }

      async function setSource(dataUrl, name) {
        const token = ++sourceSeq;
        const normalized = await ctx.call('image.normalize', { dataUrl });
        if (token !== sourceSeq) return;
        source = {
          dataUrl: normalized.dataUrl,
          name: name || 'image',
          bytes: Number(normalized.bytes) || dataUrlBytes(normalized.dataUrl),
          info: {
            width: normalized.width,
            height: normalized.height,
            format: normalizeClientFormat(normalized.format) || 'png',
            mime: normalized.mime || '',
            aspect: normalized.width && normalized.height ? normalized.width / normalized.height : 1
          }
        };
        if (normalized.converted) {
          ctx.notify(`已把 ${String(normalized.format || '').toUpperCase()} 转为 PNG 以便在画布中编辑`);
        }
        if (!wmFontTouched) watermark.fontSize = Math.max(28, Math.round((normalized.width || 504) / 18));
        result = null;
        crop = null;
        cropDragging = null;
        resetImageCaches();
        resultImg.classList.add('tb-hidden');
        resultImg.removeAttribute('src');
        resultInfoEl.textContent = '处理后的结果会显示在这里。';
        updateButtons();
        updateInfo();
        renderAll();
      }

      function readFile(file) {
        if (!file) return;
        if (!/^image\//i.test(file.type || '') && !IMAGE_EXT_RE.test(file.name || '')) {
          ctx.notify('请选择一张位图图片（PNG / JPEG / WebP / GIF / BMP / TIFF / HEIC / AVIF）', true);
          return;
        }
        if (!file.type && !IMAGE_EXT_RE.test(file.name || '')) {
          ctx.notify('无法识别这个文件类型', true);
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          setSource(String(reader.result), file.name || 'image').catch(showError);
        };
        reader.onerror = () => ctx.notify('读取图片文件失败', true);
        reader.readAsDataURL(file);
      }

      /* ---------------- 头部交互 ---------------- */

      ctx.listen(fileInput, 'change', () => {
        const file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        readFile(file);
      });

      ctx.listen(q('#img-paste'), 'click', async () => {
        try {
          const pasted = await ctx.call('image.paste');
          await setSource(pasted.dataUrl, '剪贴板图片');
        } catch (error) { showError(error); }
      });

      ctx.listen(q('#img-clear'), 'click', () => {
        sourceSeq += 1;
        source = null;
        result = null;
        crop = null;
        cropDragging = null;
        wmTimer = safeClearTimeout(wmTimer);
        resetImageCaches();
        resultImg.classList.add('tb-hidden');
        resultImg.removeAttribute('src');
        resultInfoEl.textContent = '处理后的结果会显示在这里。';
        updateButtons();
        updateInfo();
        renderAll();
      });

      ctx.listen(dropZone, 'click', () => fileInput.click());
      ctx.listen(dropZone, 'dragover', (event) => { event.preventDefault(); dropZone.classList.add('over'); });
      ctx.listen(dropZone, 'dragleave', () => { dropZone.classList.remove('over'); });
      ctx.listen(dropZone, 'drop', (event) => {
        event.preventDefault();
        event.stopPropagation();
        dropZone.classList.remove('over');
        const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        readFile(file);
      });
      ctx.listen(root, 'dragover', (event) => { event.preventDefault(); });
      ctx.listen(root, 'drop', (event) => { event.preventDefault(); });

      ctx.listen(useResultBtn, 'click', () => {
        if (!result || !result.dataUrl) return;
        setSource(result.dataUrl, result.filename || 'image').catch(showError);
      });
      ctx.listen(copyImageBtn, 'click', async () => {
        if (!result) return;
        try {
          await ctx.call('image.copy', { dataUrl: result.dataUrl });
          ctx.notify('已复制图像到剪贴板');
        } catch (error) { showError(error); }
      });
      ctx.listen(saveBtn, 'click', () => {
        if (!result) return;
        try {
          const anchor = document.createElement('a');
          anchor.href = result.dataUrl;
          anchor.download = result.filename || 'image-processed.png';
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
        } catch (error) { showError(error); }
      });

      window.ToolUI.bindSeg(root, 'img-mode', (value) => {
        mode = value;
        cropDragging = null;
        renderAll();
      });

      function renderAll() {
        renderControls();
        renderPreviewCard();
        updateButtons();
      }

      function renderControls() {
        if (mode === 'convert') renderConvertControls();
        else if (mode === 'resize') renderResizeControls();
        else if (mode === 'crop') renderCropControls();
        else if (mode === 'compress') renderCompressControls();
        else if (mode === 'watermark') renderWatermarkControls();
        else if (mode === 'base64') renderBase64Controls();
        bindRun();
        if (mode === 'convert' || mode === 'resize' || mode === 'crop' || mode === 'compress') scheduleAutoRun();
      }

      function bindRun() {
        const button = controlsEl.querySelector('[data-tool-action="img-run"]');
        if (!button) return;
        button.addEventListener('click', () => {
          if (autoRunTimer) { clearTimeout(autoRunTimer); autoRunTimer = 0; }
          withBusy(button, async () => {
            if (mode === 'convert') await runConvert();
            else if (mode === 'resize') await runResize();
            else if (mode === 'crop') await runCrop();
            else if (mode === 'compress') await runCompress();
            else if (mode === 'watermark') await runWatermark();
          });
        });
      }

      async function autoRunCurrent() {
        if (!source || busy || autoRunBusy) return;
        if (!['convert', 'resize', 'crop', 'compress'].includes(mode)) return;
        autoRunBusy = true;
        try {
          if (mode === 'convert') await runConvert();
          else if (mode === 'resize') await runResize();
          else if (mode === 'crop') await runCrop();
          else if (mode === 'compress') await runCompress();
        } catch (error) {
          showError(error);
        } finally {
          autoRunBusy = false;
        }
      }
      function scheduleAutoRun() {
        if (!source) return;
        if (!['convert', 'resize', 'crop', 'compress'].includes(mode)) return;
        if (autoRunTimer) clearTimeout(autoRunTimer);
        autoRunTimer = setTimeout(() => { autoRunTimer = 0; autoRunCurrent(); }, 420);
      }

      /* ---------------- 格式转换 ---------------- */

      function renderConvertControls() {
        controlsEl.innerHTML = `
          <div class="tb-stack">
            <div class="tb-field-row">
              <div class="tb-field"><label>输出格式</label><select id="img-format">${formatOptions('jpeg', ['png', 'jpeg', 'webp', 'ico', 'heic', 'avif', 'tiff', 'bmp', 'gif'])}</select></div>
              <div class="tb-field"><label>质量（5–100）</label><input id="img-quality" type="number" min="5" max="100" value="85"></div>
              <div class="tb-field"><label>质量预设</label><select id="img-quality-preset">
                <option value="">自定义</option><option value="95">高 95</option><option value="85">标准 85</option>
                <option value="65">较小 65</option><option value="40">极限 40</option>
              </select></div>
            </div>
            <div class="tb-check-row">
              <label class="tb-check"><input id="img-bg-on" type="checkbox"> 透明区域填充背景色</label>
              <input id="img-bg-color" type="color" value="#ffffff">
            </div>
            <div class="tb-note">输出 PNG / JPEG / WebP / ICO 随时可用（ICO 会生成 16 / 32 / 48 / 256 多尺寸图标）；HEIC / AVIF / TIFF / BMP / GIF 需要 macOS 与 swiftc（当前${capabilities.swift ? '支持' : '不支持，相关格式已置灰'}）。JPEG 会自动把透明区域铺成背景色，WebP 导出失败时改用画布编码。</div>
            ${window.ToolUI.actions([['img-run', '转换']])}
          </div>`;
        const formatEl = q('#img-format');
        const qualityEl = q('#img-quality');
        const presetEl = q('#img-quality-preset');
        const syncQuality = () => {
          const lossy = LOSSY.includes(formatEl.value);
          qualityEl.disabled = !lossy;
          presetEl.disabled = !lossy;
        };
        ctx.listen(formatEl, 'change', syncQuality);
        ctx.listen(presetEl, 'change', () => {
          if (presetEl.value) qualityEl.value = presetEl.value;
        });
        syncQuality();
      }

      async function runConvert() {
        needsSource();
        const format = selectedFormat('#img-format', 'jpeg');
        const quality = clamp(readNumber('#img-quality', 85), 5, 100);
        const background = readBackground('img');
        const dataUrl = await prepareForFormat(format, background);
        try {
          const response = await ctx.call('image.convert', { dataUrl, format, quality });
          applyResult(response.result, 'converted');
        } catch (error) {
          if (format === 'webp') {
            try {
              const local = await canvasExport(dataUrl, 'webp', quality);
              applyResult(local, 'converted');
              ctx.notify('主进程无法编码 WebP，已改用画布导出');
            } catch { throw error; }
          } else if (format === 'heic' || format === 'avif' || format === 'tiff' || format === 'bmp' || format === 'gif') {
            throw new Error(`${error.message}（该格式需要 macOS 与 swiftc 支持，可改用 PNG / JPEG / WebP）`);
          } else {
            throw error;
          }
        }
      }

      /* ---------------- 缩放 ---------------- */

      function calcResizeTarget(info, options) {
        const width = Math.max(1, Math.round(info.width));
        const height = Math.max(1, Math.round(info.height));
        let targetWidth = width;
        let targetHeight = height;
        const modeValue = options.mode || 'width';
        if (modeValue === 'width') {
          targetWidth = Math.max(1, Math.round(Number(options.value) || width));
          targetHeight = Math.max(1, Math.round(targetWidth * height / width));
        } else if (modeValue === 'height') {
          targetHeight = Math.max(1, Math.round(Number(options.value) || height));
          targetWidth = Math.max(1, Math.round(targetHeight * width / height));
        } else if (modeValue === 'percent') {
          const factor = Math.max(1, Number(options.value) || 100) / 100;
          targetWidth = Math.max(1, Math.round(width * factor));
          targetHeight = Math.max(1, Math.round(height * factor));
        } else if (modeValue === 'exact') {
          targetWidth = Math.max(1, Math.round(Number(options.width) || width));
          targetHeight = Math.max(1, Math.round(Number(options.height) || height));
        } else if (modeValue === 'longEdge') {
          const edge = Math.max(1, Math.round(Number(options.value) || Math.max(width, height)));
          const factor = edge / Math.max(width, height);
          targetWidth = Math.max(1, Math.round(width * factor));
          targetHeight = Math.max(1, Math.round(height * factor));
        }
        if (options.noUpscale && (targetWidth > width || targetHeight > height)) {
          return { width, height };
        }
        return { width: targetWidth, height: targetHeight };
      }

      function renderResizeControls() {
        const width = source ? source.info.width : 800;
        const height = source ? source.info.height : 600;
        const defaultFormat = sourceFormatName() || 'png';
        controlsEl.innerHTML = `
          <div class="tb-stack">
            <div class="tb-field-row">
              <div class="tb-field"><label>方式</label><select id="img-rmode">
                <option value="width">按宽度</option><option value="height">按高度</option>
                <option value="percent">按百分比</option><option value="exact">精确宽高</option>
                <option value="longEdge">按长边</option>
              </select></div>
              <div class="tb-field" id="img-rvalue-field"><label>数值（像素 / 百分比）</label><input id="img-rvalue" type="number" min="1" value="800"></div>
              <div class="tb-field"><label>长边预设</label><select id="img-rlongpreset">
                <option value="">不使用</option><option value="3840">3840</option><option value="2560">2560</option>
                <option value="1920">1920</option><option value="1280">1280</option><option value="800">800</option><option value="512">512</option>
              </select></div>
            </div>
            <div class="tb-inline">
              <span class="tb-muted tb-small">百分比预设</span>
              <div class="tb-chips" id="img-rpercent-chips">${[25, 50, 75, 100, 150, 200].map((value) => `<button type="button" class="tb-chip" data-rpercent="${value}">${value}%</button>`).join('')}</div>
            </div>
            <div class="tb-field-row" id="img-rexact-fields">
              <div class="tb-field"><label>宽</label><input id="img-rw" type="number" min="1" value="${width}"></div>
              <div class="tb-field"><label>高</label><input id="img-rh" type="number" min="1" value="${height}"></div>
            </div>
            <div class="tb-field-row">
              <div class="tb-field"><label>缩放算法</label><select id="img-ralgo">
                <option value="high">高质量（最佳插值）</option><option value="smooth">平滑</option><option value="pixel">锐利像素（最近邻）</option>
              </select></div>
              <div class="tb-field"><label>输出格式（默认跟随原图）</label><select id="img-format">${formatOptions(defaultFormat)}</select></div>
              <div class="tb-field"><label>质量（1–100）</label><input id="img-quality" type="number" min="1" max="100" value="85"></div>
            </div>
            <div class="tb-check-row">
              <label class="tb-check"><input id="img-rmax" type="checkbox"> 不放大（目标超过原图时保持原尺寸）</label>
              <label class="tb-check"><input id="img-rlock" type="checkbox" checked> 锁定宽高比（精确宽高时联动）</label>
              <label class="tb-check"><input id="img-bg-on" type="checkbox"> 透明区域填充背景色</label>
              <input id="img-bg-color" type="color" value="#ffffff">
            </div>
            <div class="tb-note">锐利像素算法适合像素画与图标，会按最近邻缩放并输出所选格式；其余算法按高质量插值。${source ? '' : '先选择一张图片，以原图尺寸作为参考。'}</div>
            ${window.ToolUI.actions([['img-run', '缩放']])}
          </div>`;
        const modeEl = q('#img-rmode');
        const valueField = q('#img-rvalue-field');
        const exactFields = q('#img-rexact-fields');
        const qualityEl = q('#img-quality');
        const formatEl = q('#img-format');
        const syncMode = () => {
          const isExact = modeEl.value === 'exact';
          exactFields.classList.toggle('tb-hidden', !isExact);
          valueField.classList.toggle('tb-hidden', isExact);
        };
        const syncQuality = () => { qualityEl.disabled = !LOSSY.includes(formatEl.value); };
        ctx.listen(modeEl, 'change', syncMode);
        ctx.listen(formatEl, 'change', syncQuality);
        ctx.listen(q('#img-rlongpreset'), 'change', (event) => {
          if (!event.target.value) return;
          modeEl.value = 'longEdge';
          q('#img-rvalue').value = event.target.value;
          syncMode();
          scheduleAutoRun();
        });
        ctx.listen(q('#img-rpercent-chips'), 'click', (event) => {
          const chip = event.target.closest('[data-rpercent]');
          if (!chip) return;
          modeEl.value = 'percent';
          q('#img-rvalue').value = chip.dataset.rpercent;
          syncMode();
          scheduleAutoRun();
        });
        const rw = q('#img-rw');
        const rh = q('#img-rh');
        const rlock = q('#img-rlock');
        const lockRatio = () => {
          if (!rlock || !rlock.checked || !source) return;
          const ratio = source.info.width && source.info.height ? source.info.height / source.info.width : 1;
          if (document.activeElement === rw) rh.value = Math.max(1, Math.round((Number(rw.value) || 1) * ratio));
          else if (document.activeElement === rh) rw.value = Math.max(1, Math.round((Number(rh.value) || 1) / ratio));
        };
        ctx.listen(rw, 'input', lockRatio);
        ctx.listen(rh, 'input', lockRatio);
        syncMode();
        syncQuality();
      }

      async function runResize() {
        needsSource();
        const options = {
          mode: q('#img-rmode').value,
          value: readNumber('#img-rvalue', 800),
          width: readNumber('#img-rw', source.info.width),
          height: readNumber('#img-rh', source.info.height),
          noUpscale: q('#img-rmax').checked
        };
        const algorithm = q('#img-ralgo').value;
        const format = selectedFormat('#img-format', sourceFormatName() || 'png');
        const quality = clamp(readNumber('#img-quality', 85), 1, 100);
        const background = readBackground('img');
        const target = calcResizeTarget(source.info, options);
        if (algorithm === 'pixel') {
          const localFormat = CANVAS_FORMATS.includes(format) ? format : 'png';
          const dataUrl = await prepareForFormat(localFormat, background);
          const local = await canvasExport(dataUrl, localFormat, quality, target.width, target.height, true);
          if (localFormat === format) {
            applyResult({ ...local, qualityUsed: LOSSY.includes(format) ? quality : undefined }, 'resized');
            return;
          }
          const converted = await ctx.call('image.convert', { dataUrl: local.dataUrl, format, quality });
          applyResult({ ...converted.result, qualityUsed: LOSSY.includes(format) ? quality : undefined }, 'resized');
          return;
        }
        const dataUrl = await prepareForFormat(format, background);
        try {
          const response = await ctx.call('image.resize', {
            dataUrl, mode: options.mode, value: options.value, width: options.width, height: options.height,
            noUpscale: options.noUpscale, algorithm, format, quality
          });
          applyResult(response.result, 'resized');
        } catch (error) {
          if (format === 'webp') {
            try {
              const local = await canvasExport(dataUrl, 'webp', quality, target.width, target.height, false);
              applyResult({ ...local, qualityUsed: quality }, 'resized');
              ctx.notify('主进程无法编码 WebP，已改用画布缩放导出');
            } catch { throw error; }
          } else {
            throw error;
          }
        }
      }

      /* ---------------- 裁剪 ---------------- */

      const CROP_RATIOS = [
        ['free', '自由'], ['original', '原图比例'], ['1:1', '1:1'], ['4:3', '4:3'],
        ['3:2', '3:2'], ['16:9', '16:9'], ['9:16', '9:16'], ['3:4', '3:4'], ['2:3', '2:3']
      ];

      function ratioValue(name) {
        if (name === 'free') return null;
        if (!source) return null;
        if (name === 'original') return source.info.width / source.info.height;
        const parts = String(name).split(':').map(Number);
        if (parts.length !== 2 || !(parts[0] > 0) || !(parts[1] > 0)) return null;
        return parts[0] / parts[1];
      }

      function fitRatioRect(ratio) {
        const W = source.info.width;
        const H = source.info.height;
        if (!ratio) return { x: 0, y: 0, w: W, h: H };
        let w = W;
        let h = W / ratio;
        if (h > H) { h = H; w = H * ratio; }
        w = Math.max(1, Math.round(w));
        h = Math.max(1, Math.round(h));
        return { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h };
      }

      function ensureCrop(force) {
        if (!source) { crop = null; return null; }
        if (!crop || force) crop = fitRatioRect(ratioValue(cropRatio));
        return crop;
      }

      function syncCropInputs() {
        if (!crop) return;
        const set = (selector, value) => { const el = q(selector); if (el) el.value = String(value); };
        set('#img-x', crop.x); set('#img-y', crop.y); set('#img-w', crop.w); set('#img-h', crop.h);
      }

      function renderCropControls() {
        if (!source) {
          controlsEl.innerHTML = `<div class="tb-stack"><div class="tb-note">先选择一张图片，然后在右侧画布上拖动框选、拖动边角调整，或直接输入裁剪坐标。</div></div>`;
          return;
        }
        ensureCrop();
        controlsEl.innerHTML = `
          <div class="tb-stack">
            <div class="tb-note">在右侧画布拖动框选或拖动边角调整，也可以直接输入坐标；比例会锁定宽高比。</div>
            <div class="tb-field-row">
              <div class="tb-field"><label>比例</label><select id="img-cratio">
                ${CROP_RATIOS.map(([value, label]) => `<option value="${value}" ${value === cropRatio ? 'selected' : ''}>${label}</option>`).join('')}
              </select></div>
              <div class="tb-field"><label>输出格式</label><select id="img-format">${formatOptions('png')}</select></div>
              <div class="tb-field"><label>质量（1–100）</label><input id="img-quality" type="number" min="1" max="100" value="85"></div>
            </div>
            <div class="tb-field-row">
              <div class="tb-field"><label>X</label><input id="img-x" type="number" min="0" value="${crop.x}"></div>
              <div class="tb-field"><label>Y</label><input id="img-y" type="number" min="0" value="${crop.y}"></div>
              <div class="tb-field"><label>宽</label><input id="img-w" type="number" min="1" value="${crop.w}"></div>
              <div class="tb-field"><label>高</label><input id="img-h" type="number" min="1" value="${crop.h}"></div>
            </div>
            <div class="tb-inline">
              <button id="img-crop-reset" class="secondary" type="button">重新框选</button>
              <button id="img-crop-center" class="secondary" type="button">居中</button>
            </div>
            <div class="tb-note">输出格式支持 PNG / JPEG / WebP${capabilities.swift ? ' 与系统编码格式' : ''}；当前裁剪 ${crop.w} × ${crop.h} 像素。</div>
            ${window.ToolUI.actions([['img-run', '裁剪']])}
          </div>`;
        const formatEl = q('#img-format');
        const qualityEl = q('#img-quality');
        const syncQuality = () => { qualityEl.disabled = !LOSSY.includes(formatEl.value); };
        ctx.listen(formatEl, 'change', syncQuality);
        syncQuality();
        ctx.listen(q('#img-cratio'), 'change', (event) => {
          cropRatio = event.target.value;
          if (!source) return;
          if (cropRatio === 'free') { ensureCrop(false); }
          else { crop = fitRatioRect(ratioValue(cropRatio)); }
          syncCropInputs();
          drawCropCanvas();
        });
        ['x', 'y', 'w', 'h'].forEach((key) => {
          const el = q(`#img-${key}`);
          ctx.listen(el, 'change', applyCropInputs);
        });
        ctx.listen(q('#img-crop-reset'), 'click', () => {
          if (!source) return;
          crop = fitRatioRect(ratioValue(cropRatio));
          syncCropInputs();
          drawCropCanvas();
        });
        ctx.listen(q('#img-crop-center'), 'click', () => {
          if (!source || !crop) return;
          const W = source.info.width;
          const H = source.info.height;
          const ratio = ratioValue(cropRatio);
          if (ratio) {
            crop = fitRatioRect(ratio);
          } else {
            const w = clamp(Math.round(crop.w), 1, W);
            const h = clamp(Math.round(crop.h), 1, H);
            crop = { w, h, x: Math.round((W - w) / 2), y: Math.round((H - h) / 2) };
          }
          syncCropInputs();
          drawCropCanvas();
        });
      }

      function applyCropInputs() {
        if (!source || !crop) return;
        const W = source.info.width;
        const H = source.info.height;
        let x = Math.round(readNumber('#img-x', crop.x));
        let y = Math.round(readNumber('#img-y', crop.y));
        let w = Math.round(readNumber('#img-w', crop.w));
        let h = Math.round(readNumber('#img-h', crop.h));
        if (!(w > 0) || !(h > 0)) {
          ctx.notify('裁剪宽高必须大于 0', true);
          syncCropInputs();
          return;
        }
        const ratio = ratioValue(cropRatio);
        if (ratio) {
          w = Math.min(w, W);
          h = Math.round(w / ratio);
          if (h > H) { h = H; w = Math.round(h * ratio); }
        }
        w = clamp(w, 1, W);
        h = clamp(h, 1, H);
        x = clamp(x, 0, W - w);
        y = clamp(y, 0, H - h);
        crop = { x, y, w, h };
        syncCropInputs();
        drawCropCanvas();
      }

      function cropDisplayToImage(canvas, event) {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / Math.max(1, rect.width);
        const scaleY = canvas.height / Math.max(1, rect.height);
        const display = { x: (event.clientX - rect.left) * scaleX, y: (event.clientY - rect.top) * scaleY };
        const scale = canvas.width / source.info.width;
        return { x: display.x / scale, y: display.y / scale, scale };
      }

      function hitTestCrop(pt, canvas) {
        if (!crop) return 'new';
        const scale = canvas.width / source.info.width;
        const r = { x: crop.x * scale, y: crop.y * scale, w: crop.w * scale, h: crop.h * scale };
        const tol = 11;
        const nearLeft = Math.abs(pt.x - r.x) <= tol;
        const nearRight = Math.abs(pt.x - (r.x + r.w)) <= tol;
        const nearTop = Math.abs(pt.y - r.y) <= tol;
        const nearBottom = Math.abs(pt.y - (r.y + r.h)) <= tol;
        const withinX = pt.x >= r.x - tol && pt.x <= r.x + r.w + tol;
        const withinY = pt.y >= r.y - tol && pt.y <= r.y + r.h + tol;
        if (!withinX || !withinY) return 'new';
        if (nearLeft && nearTop) return 'nw';
        if (nearRight && nearTop) return 'ne';
        if (nearLeft && nearBottom) return 'sw';
        if (nearRight && nearBottom) return 'se';
        if (pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h) return 'move';
        if (nearLeft) return 'w';
        if (nearRight) return 'e';
        if (nearTop) return 'n';
        if (nearBottom) return 's';
        return 'new';
      }

      function onCropMouseDown(event) {
        if (mode !== 'crop' || !source || !crop) return;
        const canvas = q('#img-crop-canvas');
        if (!canvas) return;
        const pt = cropDisplayToImage(canvas, event);
        const type = hitTestCrop(pt, canvas);
        if (type === 'new') {
          cropDragging = { type, start: pt, rect: null };
          crop = { x: clamp(Math.round(pt.x), 0, source.info.width - 1), y: clamp(Math.round(pt.y), 0, source.info.height - 1), w: 1, h: 1 };
        } else {
          cropDragging = { type, start: pt, rect: { ...crop } };
        }
        event.preventDefault();
      }

      function onCropMouseMove(event) {
        if (!cropDragging || mode !== 'crop' || !source || !crop) return;
        const canvas = q('#img-crop-canvas');
        if (!canvas) return;
        const pt = cropDisplayToImage(canvas, event);
        const W = source.info.width;
        const H = source.info.height;
        const ratio = ratioValue(cropRatio);
        const MIN = 8;
        const type = cropDragging.type;

        if (type === 'new') {
          const start = cropDragging.start;
          let x1 = clamp(start.x, 0, W);
          let y1 = clamp(start.y, 0, H);
          let x2 = clamp(pt.x, 0, W);
          let y2 = clamp(pt.y, 0, H);
          const dirX = x2 >= x1 ? 1 : -1;
          const dirY = y2 >= y1 ? 1 : -1;
          let w = Math.max(MIN, Math.abs(x2 - x1));
          let h = Math.max(MIN, Math.abs(y2 - y1));
          if (ratio) {
            if (w / ratio >= h) h = w / ratio;
            else w = h * ratio;
            const maxW = dirX > 0 ? W - x1 : x1;
            const maxH = dirY > 0 ? H - y1 : y1;
            if (w > maxW) { w = maxW; h = w / ratio; }
            if (h > maxH) { h = maxH; w = h * ratio; }
          }
          w = Math.max(1, Math.round(w));
          h = Math.max(1, Math.round(h));
          const px = dirX > 0 ? x1 : x1 - w;
          const py = dirY > 0 ? y1 : y1 - h;
          crop = { x: clamp(Math.round(px), 0, W - w), y: clamp(Math.round(py), 0, H - h), w, h };
          cropDragging.rect = { ...crop };
        } else if (type === 'move') {
          const startRect = cropDragging.rect;
          const deltaX = pt.x - cropDragging.start.x;
          const deltaY = pt.y - cropDragging.start.y;
          crop = {
            x: clamp(Math.round(startRect.x + deltaX), 0, W - startRect.w),
            y: clamp(Math.round(startRect.y + deltaY), 0, H - startRect.h),
            w: startRect.w, h: startRect.h
          };
        } else if (ratio) {
          const startRect = cropDragging.rect;
          const config = {
            se: ['left', 'top', 1, 1], nw: ['right', 'bottom', -1, -1],
            ne: ['left', 'bottom', 1, -1], sw: ['right', 'top', -1, 1],
            e: ['left', 'top', 1, 1], w: ['right', 'bottom', -1, -1],
            s: ['left', 'top', 1, 1], n: ['right', 'bottom', -1, -1]
          }[type];
          if (!config) return;
          const [anchorXSide, anchorYSide, dirX, dirY] = config;
          const anchorX = anchorXSide === 'left' ? startRect.x : startRect.x + startRect.w;
          const anchorY = anchorYSide === 'top' ? startRect.y : startRect.y + startRect.h;
          const rawW = Math.abs(pt.x - anchorX);
          const rawH = Math.abs(pt.y - anchorY);
          let w;
          let h;
          if (type === 'n' || type === 's') { h = Math.max(MIN, rawH); w = h * ratio; }
          else if (type === 'e' || type === 'w') { w = Math.max(MIN, rawW); h = w / ratio; }
          else if (rawW / ratio >= rawH) { w = Math.max(MIN, rawW); h = w / ratio; }
          else { h = Math.max(MIN, rawH); w = h * ratio; }
          const maxW = dirX > 0 ? W - anchorX : anchorX;
          const maxH = dirY > 0 ? H - anchorY : anchorY;
          if (w > maxW) { w = maxW; h = w / ratio; }
          if (h > maxH) { h = maxH; w = h * ratio; }
          w = Math.max(1, Math.min(W, w));
          h = Math.max(1, Math.min(H, h));
          const x = clamp(Math.round(dirX > 0 ? anchorX : anchorX - w), 0, W - Math.max(1, Math.round(w)));
          const y = clamp(Math.round(dirY > 0 ? anchorY : anchorY - h), 0, H - Math.max(1, Math.round(h)));
          crop = { x, y, w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
        } else {
          const startRect = cropDragging.rect;
          const deltaX = pt.x - cropDragging.start.x;
          const deltaY = pt.y - cropDragging.start.y;
          let left = startRect.x;
          let top = startRect.y;
          let right = startRect.x + startRect.w;
          let bottom = startRect.y + startRect.h;
          if (type.includes('w')) left = clamp(startRect.x + deltaX, 0, right - MIN);
          if (type.includes('e')) right = clamp(startRect.x + startRect.w + deltaX, left + MIN, W);
          if (type.includes('n')) top = clamp(startRect.y + deltaY, 0, bottom - MIN);
          if (type.includes('s')) bottom = clamp(startRect.y + startRect.h + deltaY, top + MIN, H);
          crop = {
            x: Math.round(left), y: Math.round(top),
            w: Math.max(1, Math.round(right - left)), h: Math.max(1, Math.round(bottom - top))
          };
        }
        syncCropInputs();
        drawCropCanvas();
      }

      function onCropMouseUp() {
        if (!cropDragging) return;
        cropDragging = null;
        if (mode === 'crop' && source && crop) {
          cropDragging = null;
          syncCropInputs();
          drawCropCanvas();
          scheduleAutoRun();
        }
      }

      ctx.listen(root, 'mousedown', (event) => {
        if (mode !== 'crop') return;
        const canvas = q('#img-crop-canvas');
        if (canvas && event.target === canvas) onCropMouseDown(event);
      });
      ctx.listen(window, 'mousemove', onCropMouseMove);
      ctx.listen(window, 'mouseup', onCropMouseUp);

      async function drawCropCanvas() {
        if (mode !== 'crop' || !source) return;
        const canvas = q('#img-crop-canvas');
        if (!canvas) return;
        if (!cropImage) {
          try {
            cropImage = await getSourceImage();
          } catch (error) {
            showError(error);
            return;
          }
          if (mode !== 'crop') return;
        }
        ensureCrop();
        if (!crop) return;
        const W = source.info.width;
        const H = source.info.height;
        const scale = Math.min(1, 760 / Math.max(W, H));
        const cw = Math.max(1, Math.round(W * scale));
        const ch = Math.max(1, Math.round(H * scale));
        if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
        const c = canvas.getContext('2d');
        c.clearRect(0, 0, cw, ch);
        c.drawImage(cropImage, 0, 0, cw, ch);
        const drawScale = cw / W;
        const r = { x: crop.x * drawScale, y: crop.y * drawScale, w: crop.w * drawScale, h: crop.h * drawScale };

        c.save();
        c.fillStyle = 'rgba(10,7,4,0.62)';
        c.beginPath();
        c.rect(0, 0, cw, ch);
        c.rect(r.x, r.y, r.w, r.h);
        c.fill('evenodd');
        c.restore();

        c.strokeStyle = '#0a84ff';
        c.lineWidth = 2;
        c.strokeRect(r.x + 1, r.y + 1, Math.max(0, r.w - 2), Math.max(0, r.h - 2));

        c.strokeStyle = 'rgba(255,255,255,0.42)';
        c.lineWidth = 1;
        for (let i = 1; i < 3; i += 1) {
          const gx = r.x + r.w * i / 3;
          const gy = r.y + r.h * i / 3;
          c.beginPath(); c.moveTo(gx, r.y); c.lineTo(gx, r.y + r.h); c.stroke();
          c.beginPath(); c.moveTo(r.x, gy); c.lineTo(r.x + r.w, gy); c.stroke();
        }

        c.fillStyle = '#0a84ff';
        c.strokeStyle = '#141416';
        c.lineWidth = 1;
        const hs = 7;
        const points = [
          [r.x, r.y], [r.x + r.w / 2, r.y], [r.x + r.w, r.y],
          [r.x + r.w, r.y + r.h / 2], [r.x + r.w, r.y + r.h],
          [r.x + r.w / 2, r.y + r.h], [r.x, r.y + r.h], [r.x, r.y + r.h / 2]
        ];
        for (const [hx, hy] of points) {
          c.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
          c.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
        }

        const meta = q('#img-crop-meta');
        if (meta) meta.textContent = `裁剪区域：X ${crop.x} · Y ${crop.y} · ${crop.w} × ${crop.h}（原图 ${W} × ${H}，占 ${(crop.w * crop.h / (W * H) * 100).toFixed(1)}%）`;
      }

      async function runCrop() {
        needsSource();
        ensureCrop();
        if (!crop) throw new Error('请先框选裁剪区域');
        const format = selectedFormat('#img-format', 'png');
        const quality = clamp(readNumber('#img-quality', 85), 1, 100);
        const background = { enabled: false, color: '#ffffff' };
        const dataUrl = await prepareForFormat(format, background);
        const response = await ctx.call('image.crop', {
          dataUrl, x: crop.x, y: crop.y, width: crop.w, height: crop.h, format, quality
        });
        applyResult(response.result, 'cropped');
      }

      /* ---------------- 压缩 ---------------- */

      function compressOutputFormat() {
        const followEl = q('#img-c-follow');
        const formatEl = q('#img-c-format');
        const follow = followEl ? followEl.checked : compressFollowSource;
        const selected = formatEl ? normalizeClientFormat(formatEl.value) : 'jpeg';
        const detected = sourceFormatName();
        if (follow && detected && canEncodeSourceFormat(detected)) return detected;
        return selected || detected || 'jpeg';
      }

      function syncCompressFields() {
        const modeEl = q('#img-c-mode');
        const followEl = q('#img-c-follow');
        const formatEl = q('#img-c-format');
        if (!modeEl || !formatEl) return;
        const follow = followEl ? followEl.checked : compressFollowSource;
        formatEl.disabled = follow;
        const target = modeEl.value === 'target';
        const qualityField = q('#img-c-quality-field');
        const presetField = q('#img-c-preset-field');
        const targetField = q('#img-c-target-field');
        const targetPresetField = q('#img-c-targetpreset-field');
        if (targetField) targetField.classList.toggle('tb-hidden', !target);
        if (targetPresetField) targetPresetField.classList.toggle('tb-hidden', !target);
        if (qualityField) qualityField.classList.toggle('tb-hidden', target);
        if (presetField) presetField.classList.toggle('tb-hidden', target);
        const lossy = LOSSY.includes(compressOutputFormat());
        const qualityEl = q('#img-c-quality');
        const presetEl = q('#img-c-preset');
        if (qualityEl) qualityEl.disabled = !lossy || target;
        if (presetEl) presetEl.disabled = !lossy || target;
      }

      function renderCompressControls() {
        const sourceFormat = sourceFormatName();
        controlsEl.innerHTML = `
          <div class="tb-stack">
            <div class="tb-field-row">
              <div class="tb-field"><label>输出格式${sourceFormat ? `（原图 ${FORMAT_LABELS[sourceFormat]}）` : ''}</label><select id="img-c-format">${formatOptions(sourceFormat || 'jpeg')}</select></div>
              <label class="tb-check"><input id="img-c-follow" type="checkbox" ${compressFollowSource ? 'checked' : ''}> 跟随原图格式</label>
              <div class="tb-field"><label>压缩方式</label><select id="img-c-mode">
                <option value="quality">按质量</option><option value="target">按目标大小</option>
              </select></div>
              <div class="tb-field" id="img-c-quality-field"><label>质量（1–100）</label><input id="img-c-quality" type="number" min="1" max="100" value="80"></div>
              <div class="tb-field" id="img-c-preset-field"><label>质量预设</label><select id="img-c-preset">
                <option value="">自定义</option><option value="85">高 85</option><option value="65">标准 65</option>
                <option value="45">较小 45</option><option value="25">极限 25</option>
              </select></div>
              <div class="tb-field tb-hidden" id="img-c-target-field"><label>目标大小（KB）</label><input id="img-c-target" type="number" min="1" value="300"></div>
              <div class="tb-field tb-hidden" id="img-c-targetpreset-field"><label>目标大小预设</label><select id="img-c-targetpreset">
                <option value="">自定义</option><option value="50">50 KB</option><option value="100">100 KB</option>
                <option value="300" selected>300 KB</option><option value="500">500 KB</option>
                <option value="1024">1 MB</option><option value="2048">2 MB</option>
              </select></div>
            </div>
            <div class="tb-field-row">
              <div class="tb-field"><label>限制长边（像素，0 = 不限制）</label><input id="img-c-max" type="number" min="0" value="0"></div>
              <div class="tb-field"><label>长边预设</label><select id="img-c-maxpreset">
                <option value="">不限制</option><option value="3840">3840</option><option value="2560">2560</option>
                <option value="1920">1920</option><option value="1280">1280</option><option value="800">800</option>
              </select></div>
            </div>
            <div class="tb-check-row">
              <label class="tb-check"><input id="img-bg-on" type="checkbox"> 透明区域填充背景色</label>
              <input id="img-bg-color" type="color" value="#ffffff">
            </div>
            <div class="tb-note">按目标大小：有损格式二分质量，无损格式二分尺寸；达不到目标时会尽量接近并在结果中提示。限制长边会先缩小图片再压缩。</div>
            ${window.ToolUI.actions([['img-run', '压缩']])}
          </div>`;
        const modeEl = q('#img-c-mode');
        const formatEl = q('#img-c-format');
        ctx.listen(modeEl, 'change', syncCompressFields);
        ctx.listen(formatEl, 'change', syncCompressFields);
        ctx.listen(q('#img-c-follow'), 'change', (event) => {
          compressFollowSource = !!event.target.checked;
          syncCompressFields();
        });
        ctx.listen(q('#img-c-preset'), 'change', (event) => {
          if (event.target.value) q('#img-c-quality').value = event.target.value;
        });
        ctx.listen(q('#img-c-targetpreset'), 'change', (event) => {
          if (event.target.value) q('#img-c-target').value = event.target.value;
        });
        ctx.listen(q('#img-c-maxpreset'), 'change', (event) => {
          if (event.target.value) q('#img-c-max').value = event.target.value;
        });
        syncCompressFields();
      }

      async function runCompress() {
        needsSource();
        const format = compressOutputFormat();
        const modeValue = q('#img-c-mode').value === 'target' ? 'target' : 'quality';
        const quality = clamp(readNumber('#img-c-quality', 80), 1, 100);
        const targetBytes = Math.max(1, Math.round(clamp(readNumber('#img-c-target', 300), 1, 1e9) * 1024));
        const maxDimension = Math.max(0, Math.round(readNumber('#img-c-max', 0)));
        const background = readBackground('img');
        const dataUrl = await prepareForFormat(format, background);
        try {
          const response = await ctx.call('image.compress', {
            dataUrl, format, mode: modeValue, quality, targetBytes, maxDimension
          });
          applyResult(response.result, 'compressed');
          if (response.result && response.result.mode === 'target' && response.result.reachedTarget === false) {
            ctx.notify('目标体积较小，已取能达到的最小结果；可进一步限制长边后重试');
          }
        } catch (error) {
          if (format === 'webp') {
            try {
              const local = await canvasCompressWebp(dataUrl, { mode: modeValue, quality, targetBytes, maxDimension });
              applyResult(local, 'compressed');
              ctx.notify('主进程无法压缩 WebP，已改用画布完成');
              if (modeValue === 'target' && local.reachedTarget === false) ctx.notify('目标体积较小，已取能达到的最小结果');
            } catch { throw error; }
          } else {
            throw error;
          }
        }
      }

      /* ---------------- 水印 ---------------- */

      const ANCHORS = [
        ['topLeft', '左上'], ['topCenter', '上中'], ['topRight', '右上'],
        ['middleLeft', '左中'], ['center', '居中'], ['middleRight', '右中'],
        ['bottomLeft', '左下'], ['bottomCenter', '下中'], ['bottomRight', '右下']
      ];

      function watermarkOutputFormat() {
        const detected = sourceFormatName();
        return detected || 'png';
      }

      function saveWatermarkFromControls() {
        const read = (selector) => q(selector);
        const styleEl = read('#img-wm-style');
        if (!styleEl) return;
        watermark.style = styleEl.value === 'image' ? 'image' : 'text';
        watermark.text = read('#img-wm-text') ? read('#img-wm-text').value : watermark.text;
        watermark.fontSize = clamp(readNumber('#img-wm-font', watermark.fontSize), 8, 1000);
        watermark.color = read('#img-wm-color') ? read('#img-wm-color').value : watermark.color;
        watermark.shadow = !!(read('#img-wm-shadow') && read('#img-wm-shadow').checked);
        watermark.imageScale = clamp(readNumber('#img-wm-scale', watermark.imageScale), 1, 200);
        watermark.opacity = clamp(readNumber('#img-wm-opacity', watermark.opacity), 1, 100);
        watermark.rotation = clamp(readNumber('#img-wm-rotation', watermark.rotation), -180, 180);
        watermark.anchor = read('#img-wm-anchor') ? read('#img-wm-anchor').value : watermark.anchor;
        watermark.tiled = !!(read('#img-wm-tiled') && read('#img-wm-tiled').checked);
        watermark.spacing = Math.max(0, readNumber('#img-wm-spacing', watermark.spacing));
        if (source) watermark.format = watermarkOutputFormat();
        watermark.quality = clamp(readNumber('#img-wm-quality', watermark.quality), 1, 100);
      }

      function ensureWmImage() {
        if (!watermark.imageSrc) return Promise.reject(new Error('请先选择水印图片'));
        if (wmImageEl && wmImageKey === watermark.imageSrc) return Promise.resolve(wmImageEl);
        return loadImageEl(watermark.imageSrc).then((img) => {
          wmImageEl = img;
          wmImageKey = watermark.imageSrc;
          return img;
        });
      }

      function scheduleWmPreview(delay) {
        if (mode !== 'watermark') return;
        wmTimer = safeClearTimeout(wmTimer);
        wmTimer = setTimeout(() => {
          wmTimer = 0;
          renderWmPreview().catch(() => {});
        }, delay === undefined ? 110 : delay);
      }

      function renderWatermarkControls() {
        const fps = [
          ['bottomLeft', '左下'], ['bottomCenter', '下中'], ['bottomRight', '右下'],
          ['middleLeft', '左中'], ['center', '居中'], ['middleRight', '右中'],
          ['topLeft', '左上'], ['topCenter', '上中'], ['topRight', '右上']
        ];
        controlsEl.innerHTML = `
          <div class="tb-stack">
            <div class="tb-field-row">
              <div class="tb-field"><label>水印类型</label><select id="img-wm-style">
                <option value="text" ${watermark.style === 'text' ? 'selected' : ''}>文字水印</option>
                <option value="image" ${watermark.style === 'image' ? 'selected' : ''}>图片水印</option>
              </select></div>
              <div class="tb-field"><label>不透明度（1–100）</label><input id="img-wm-opacity" type="number" min="1" max="100" value="${watermark.opacity}"></div>
              <div class="tb-field"><label>旋转角度（-180–180）</label><input id="img-wm-rotation" type="number" min="-180" max="180" value="${watermark.rotation}"></div>
            </div>
            <div id="img-wm-text-fields" class="tb-stack ${watermark.style === 'text' ? '' : 'tb-hidden'}">
              <div class="tb-field-row">
                <div class="tb-field"><label>水印文字</label><input id="img-wm-text" type="text" value="${esc(watermark.text)}"></div>
                <div class="tb-field"><label>字号（按原图像素）</label><input id="img-wm-font" type="number" min="8" max="1000" value="${watermark.fontSize}"></div>
                <div class="tb-field"><label>文字颜色</label><input id="img-wm-color" type="color" value="${watermark.color}"></div>
              </div>
              <label class="tb-check"><input id="img-wm-shadow" type="checkbox" ${watermark.shadow ? 'checked' : ''}> 文字阴影（提高在亮背景上的可读性）</label>
            </div>
            <div id="img-wm-image-fields" class="tb-stack ${watermark.style === 'image' ? '' : 'tb-hidden'}">
              <div class="tb-field-row">
                <div class="tb-field"><label>水印图片（PNG / JPEG / WebP）</label><input id="img-wm-image" type="file" accept="image/png,image/jpeg,image/webp"></div>
                <div class="tb-field"><label>宽度占比（底图宽度的 %）</label><input id="img-wm-scale" type="number" min="1" max="200" value="${watermark.imageScale}"></div>
              </div>
              <div id="img-wm-image-info" class="tb-muted tb-small">${watermark.imageSrc ? `<img src="${watermark.imageSrc}" alt="水印图片" style="width:56px;height:56px;object-fit:contain;border:1px solid #3a3a3c;border-radius:6px;background:repeating-conic-gradient(#2c2c2e 0 25%, #242426 0 50%) 0 0 / 12px 12px;vertical-align:middle;margin-right:8px">已选择：${esc(watermark.imageName || '水印图片')}` : '尚未选择水印图片，可选透明的 PNG Logo。'}</div>
            </div>
            <div class="tb-field-row">
              <div class="tb-field"><label>位置</label><select id="img-wm-anchor">
                ${fps.map(([value, label]) => `<option value="${value}" ${value === watermark.anchor ? 'selected' : ''}>${label}</option>`).join('')}
              </select></div>
              <div class="tb-field"><label>平铺间距（像素）</label><input id="img-wm-spacing" type="number" min="0" max="2000" value="${watermark.spacing}"></div>
              <label class="tb-check"><input id="img-wm-tiled" type="checkbox" ${watermark.tiled ? 'checked' : ''}> 平铺水印</label>
            </div>
            <div class="tb-field-row">
              <div class="tb-field"><label>输出格式</label><div id="img-wm-format-info" class="tb-muted tb-small">跟随原图：${esc(FORMAT_LABELS[watermarkOutputFormat()] || 'PNG')}</div></div>
              <div class="tb-field"><label>质量（1–100，有损格式）</label><input id="img-wm-quality" type="number" min="1" max="100" value="${watermark.quality}" ${LOSSY.includes(watermarkOutputFormat()) ? '' : 'disabled'}></div>
            </div>
            <div class="tb-note">右侧为按比例缩小的实时预览；点击「生成水印」按原图分辨率导出，输出格式自动跟随原图（${esc(FORMAT_LABELS[watermarkOutputFormat()] || 'PNG')}）。坐标系与 Swift 原版一致：九宫格定位、可旋转、可平铺。</div>
            ${window.ToolUI.actions([['img-run', '生成水印']])}
          </div>`;
        const styleEl = q('#img-wm-style');
        const textFields = q('#img-wm-text-fields');
        const imageFields = q('#img-wm-image-fields');
        styleEl.addEventListener('change', () => {
          watermark.style = styleEl.value;
          textFields.classList.toggle('tb-hidden', watermark.style !== 'text');
          imageFields.classList.toggle('tb-hidden', watermark.style !== 'image');
          scheduleWmPreview();
        });
        const bindLive = (selector, eventName) => {
          const el = q(selector);
          if (!el) return;
          el.addEventListener(eventName, () => { saveWatermarkFromControls(); scheduleWmPreview(); });
        };
        ['#img-wm-text', '#img-wm-color', '#img-wm-shadow', '#img-wm-scale',
          '#img-wm-opacity', '#img-wm-rotation', '#img-wm-anchor', '#img-wm-spacing', '#img-wm-tiled']
          .forEach((selector) => bindLive(selector, 'input'));
        bindLive('#img-wm-opacity', 'change');
        bindLive('#img-wm-rotation', 'change');
        bindLive('#img-wm-scale', 'change');
        bindLive('#img-wm-spacing', 'change');
        const wmFontEl = q('#img-wm-font');
        if (wmFontEl) {
          const onFont = () => { wmFontTouched = true; saveWatermarkFromControls(); scheduleWmPreview(); };
          wmFontEl.addEventListener('input', onFont);
          wmFontEl.addEventListener('change', onFont);
        }
        q('#img-wm-quality').addEventListener('change', () => { saveWatermarkFromControls(); });
        q('#img-wm-image').addEventListener('change', (event) => {
          const file = event.target.files && event.target.files[0];
          event.target.value = '';
          if (!file) return;
          if (!/^image\/(png|jpeg|webp)$/i.test(file.type || '') && !/\.(png|jpe?g|webp)$/i.test(file.name || '')) {
            ctx.notify('水印图片仅支持 PNG / JPEG / WebP', true);
            return;
          }
          const reader = new FileReader();
          reader.onload = () => {
            watermark.imageSrc = String(reader.result);
            watermark.imageName = file.name || '水印图片';
            wmImageEl = null;
            wmImageKey = '';
            const info = q('#img-wm-image-info');
            if (info) info.innerHTML = `<img src="${watermark.imageSrc}" alt="水印图片" style="width:56px;height:56px;object-fit:contain;border:1px solid #3a3a3c;border-radius:6px;background:repeating-conic-gradient(#2c2c2e 0 25%, #242426 0 50%) 0 0 / 12px 12px;vertical-align:middle;margin-right:8px">已选择：${esc(watermark.imageName)}`;
            scheduleWmPreview();
          };
          reader.onerror = () => ctx.notify('读取水印图片失败', true);
          reader.readAsDataURL(file);
        });
      }

      function makeTextStamp(options, scale) {
        const fontPx = Math.max(6, (Number(options.fontSize) || 48) * scale);
        const pad = Math.ceil(fontPx * 0.4) + (options.shadow ? Math.ceil(fontPx * 0.25) : 4);
        const font = `600 ${fontPx}px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`;
        const measure = document.createElement('canvas').getContext('2d');
        measure.font = font;
        const text = String(options.text == null ? '' : options.text);
        const metrics = measure.measureText(text);
        const stampW = Math.max(1, Math.ceil(metrics.width) + pad * 2);
        const stampH = Math.max(1, Math.ceil(fontPx * 1.3) + pad * 2);
        const canvas = document.createElement('canvas');
        canvas.width = stampW;
        canvas.height = stampH;
        const c = canvas.getContext('2d');
        c.font = font;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        if (options.shadow) {
          c.shadowColor = 'rgba(0,0,0,0.55)';
          c.shadowBlur = Math.max(1, fontPx * 0.14);
          c.shadowOffsetX = 0;
          c.shadowOffsetY = Math.max(1, fontPx * 0.06);
        }
        c.fillStyle = options.color || '#ffffff';
        c.fillText(text, stampW / 2, stampH / 2);
        return canvas;
      }

      function makeImageStamp(img, options, baseWidth) {
        const targetW = Math.max(1, Math.round(baseWidth * clamp(Number(options.imageScale) || 22, 1, 200) / 100));
        const ratio = img.naturalWidth > 0 ? img.naturalHeight / img.naturalWidth : 1;
        const targetH = Math.max(1, Math.round(targetW * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const c = canvas.getContext('2d');
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        c.drawImage(img, 0, 0, targetW, targetH);
        return canvas;
      }

      function drawStamp(ctx2, stamp, cx, cy, options) {
        const angle = (Number(options.rotation) || 0) * Math.PI / 180;
        ctx2.save();
        ctx2.globalAlpha = clamp((Number(options.opacity) || 0) / 100, 0.01, 1);
        ctx2.translate(cx, cy);
        ctx2.rotate(angle);
        ctx2.drawImage(stamp, -stamp.width / 2, -stamp.height / 2);
        ctx2.restore();
      }

      function drawWatermark(canvasCtx, W, H, options, scale, stampImage) {
        let stamp;
        if (options.style === 'image') {
          if (!stampImage) return false;
          stamp = makeImageStamp(stampImage, options, W);
        } else {
          stamp = makeTextStamp(options, scale);
        }
        const spacing = Math.max(0, (Number(options.spacing) || 0)) * scale;
        if (options.tiled) {
          const angle = (Number(options.rotation) || 0) * Math.PI / 180;
          const cos = Math.abs(Math.cos(angle));
          const sin = Math.abs(Math.sin(angle));
          const boxW = stamp.width * cos + stamp.height * sin + spacing;
          const boxH = stamp.width * sin + stamp.height * cos + spacing;
          const diagonal = Math.hypot(W, H);
          const countX = Math.min(90, Math.ceil(diagonal / Math.max(1, boxW)) + 2);
          const countY = Math.min(90, Math.ceil(diagonal / Math.max(1, boxH)) + 2);
          for (let iy = -countY; iy <= countY; iy += 1) {
            for (let ix = -countX; ix <= countX; ix += 1) {
              drawStamp(canvasCtx, stamp, W / 2 + ix * boxW, H / 2 + iy * boxH, options);
            }
          }
          return true;
        }
        const margin = Math.min(W, H) * 0.03;
        const anchor = String(options.anchor || 'bottomRight');
        const ux = anchor.includes('Left') ? 0 : (anchor.includes('Right') ? 1 : 0.5);
        const uy = anchor.startsWith('top') ? 0 : (anchor.startsWith('bottom') ? 1 : 0.5);
        const availableW = Math.max(0, W - margin * 2 - stamp.width);
        const availableH = Math.max(0, H - margin * 2 - stamp.height);
        const cx = margin + availableW * ux + stamp.width / 2;
        const cy = margin + availableH * uy + stamp.height / 2;
        drawStamp(canvasCtx, stamp, cx, cy, options);
        return true;
      }

      async function renderWmPreview() {
        if (mode !== 'watermark' || !source) return;
        const canvas = q('#img-wm-preview');
        if (!canvas) return;
        let img;
        let stampImage = null;
        try {
          img = await getSourceImage();
          if (watermark.style === 'image' && watermark.imageSrc) stampImage = await ensureWmImage();
        } catch {
          return;
        }
        if (mode !== 'watermark' || !source || q('#img-wm-preview') !== canvas) return;
        const W = source.info.width;
        const H = source.info.height;
        const scale = Math.min(1, 920 / Math.max(W, H));
        const cw = Math.max(1, Math.round(W * scale));
        const ch = Math.max(1, Math.round(H * scale));
        canvas.width = cw;
        canvas.height = ch;
        const c = canvas.getContext('2d');
        c.clearRect(0, 0, cw, ch);
        c.drawImage(img, 0, 0, cw, ch);
        if (watermark.style === 'image' && !stampImage) return;
        drawWatermark(c, cw, ch, watermark, scale, stampImage);
      }

      async function runWatermark() {
        needsSource();
        saveWatermarkFromControls();
        let img;
        let stampImage = null;
        try {
          img = await getSourceImage();
          if (watermark.style === 'image') {
            if (!watermark.imageSrc) throw new Error('请先选择水印图片');
            stampImage = await ensureWmImage();
          }
        } catch (error) {
          throw new Error(`水印素材准备失败：${error.message}`);
        }
        const W = source.info.width;
        const H = source.info.height;
        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const c = canvas.getContext('2d');
        c.drawImage(img, 0, 0, W, H);
        drawWatermark(c, W, H, watermark, 1, stampImage);

        const outputFormat = watermarkOutputFormat();
        watermark.format = outputFormat;
        let dataUrl;
        let size;
        if (CANVAS_FORMATS.includes(outputFormat)) {
          let outputCanvas = canvas;
          if (outputFormat === 'jpeg') {
            outputCanvas = document.createElement('canvas');
            outputCanvas.width = W;
            outputCanvas.height = H;
            const oc = outputCanvas.getContext('2d');
            oc.fillStyle = '#ffffff';
            oc.fillRect(0, 0, W, H);
            oc.drawImage(canvas, 0, 0);
          }
          const mime = mimeForFormat(outputFormat);
          dataUrl = outputCanvas.toDataURL(mime, clamp(watermark.quality, 1, 100) / 100);
          if (!dataUrl.startsWith(`data:${mime}`)) {
            throw new Error(`当前环境无法导出 ${String(outputFormat).toUpperCase()}`);
          }
          size = dataUrlBytes(dataUrl);
        } else {
          const intermediate = canvas.toDataURL('image/png');
          const response = await ctx.call('image.convert', {
            dataUrl: intermediate, format: outputFormat, quality: watermark.quality
          });
          dataUrl = response.result.dataUrl;
          size = Number(response.result.size !== undefined ? response.result.size : dataUrlBytes(dataUrl));
        }
        applyResult({
          dataUrl,
          width: W,
          height: H,
          format: outputFormat,
          size,
          qualityUsed: LOSSY.includes(outputFormat) ? watermark.quality : undefined
        }, 'watermark');
      }

      /* ---------------- Base64 ---------------- */

      function renderBase64Controls() {
        controlsEl.innerHTML = `
          <div class="tb-stack">
            <div class="tb-field-row">
              <div class="tb-field"><label>方式</label><select id="img-b64-kind">
                <option value="encode" ${b64Kind === 'encode' ? 'selected' : ''}>图片 → Base64</option>
                <option value="decode" ${b64Kind === 'decode' ? 'selected' : ''}>Base64 → 图片</option>
              </select></div>
            </div>
            <div id="img-b64-body"></div>
          </div>`;
        q('#img-b64-kind').addEventListener('change', (event) => {
          b64Kind = event.target.value;
          renderBase64Controls();
        });
        const body = q('#img-b64-body');
        if (b64Kind === 'encode') {
          const sourceFormat = sourceFormatName() || 'png';
          const initialFormat = normalizeClientFormat(b64Format) || sourceFormat;
          body.innerHTML = `
            <div class="tb-stack">
              <div class="tb-field-row">
                <div class="tb-field"><label>输出格式</label><select id="img-b64-format">${formatOptions(initialFormat)}</select></div>
                <div class="tb-field"><label>质量（有损格式，1–100）</label><input id="img-b64-quality" type="number" min="1" max="100" value="${b64Quality}" ${LOSSY.includes(initialFormat) ? '' : 'disabled'}></div>
              </div>
              <div class="tb-check-row">
                <label class="tb-check"><input id="img-b64-dataurl" type="checkbox" checked> 包含 Data URL 前缀（data:image/...;base64,）</label>
                <label class="tb-check"><input id="img-b64-wrap" type="checkbox"> 每 76 字符换行（不带前缀时生效）</label>
              </div>
              ${window.ToolUI.actions([['img-b64-encode', '编码']])}
              <div class="tb-field"><label>Base64 结果</label><textarea id="img-b64-output" class="tb-textarea" readonly placeholder="选择图片后点击「编码」"></textarea></div>
              <div class="tb-inline">
                <button id="img-b64-copy" class="secondary" type="button" disabled>拷贝 Base64</button>
                <button id="img-b64-save-txt" class="secondary" type="button" disabled>保存 TXT</button>
                <span id="img-b64-stats" class="tb-muted tb-small"></span>
              </div>
            </div>`;
          const formatEl = q('#img-b64-format');
          const qualityEl = q('#img-b64-quality');
          const syncQuality = () => {
            const format = normalizeClientFormat(formatEl.value) || 'png';
            qualityEl.disabled = !LOSSY.includes(format);
          };
          formatEl.addEventListener('change', () => {
            b64Format = normalizeClientFormat(formatEl.value) || 'png';
            syncQuality();
          });
          qualityEl.addEventListener('change', () => {
            b64Quality = clamp(readNumber('#img-b64-quality', b64Quality), 1, 100);
          });
          syncQuality();
          if (b64EncodedText) {
            q('#img-b64-output').value = base64PreviewText(b64EncodedText);
            q('#img-b64-copy').disabled = false;
            q('#img-b64-save-txt').disabled = false;
          }
          q('#img-b64-encode').addEventListener('click', async () => {
            if (!source) { ctx.notify('请先选择一张图片', true); return; }
            try {
              const format = normalizeClientFormat(formatEl.value) || 'png';
              b64Format = format;
              b64Quality = clamp(readNumber('#img-b64-quality', b64Quality), 1, 100);
              const res = await ctx.call('image.base64.encode', {
                dataUrl: source.dataUrl,
                format,
                quality: LOSSY.includes(format) ? b64Quality : undefined,
                asDataUrl: q('#img-b64-dataurl').checked,
                lineWrap: q('#img-b64-wrap').checked
              });
              q('#img-b64-output').value = base64PreviewText(res.text);
              b64EncodedText = res.text;
              q('#img-b64-copy').disabled = false;
              q('#img-b64-save-txt').disabled = false;
              const expansion = res.bytes > 0 ? res.text.length / res.bytes : 0;
              q('#img-b64-stats').textContent = `${esc(FORMAT_LABELS[normalizeClientFormat(res.format)] || String(res.format || format).toUpperCase())} · ${formatBytes(res.bytes)} → ${res.text.length} 字符${expansion ? `（体积 ×${expansion.toFixed(2)}）` : ''}`;
              ctx.notify('Base64 编码完成');
            } catch (error) { showError(error); }
          });
          q('#img-b64-copy').addEventListener('click', async () => {
            const text = b64EncodedText || q('#img-b64-output').value;
            if (!text) { ctx.notify('还没有可拷贝的 Base64 内容', true); return; }
            try { await ctx.copyText(text, '已复制 Base64'); } catch (error) { showError(error); }
          });
          q('#img-b64-save-txt').addEventListener('click', () => {
            const text = b64EncodedText || q('#img-b64-output').value;
            if (!text) { ctx.notify('还没有可保存的 Base64 内容', true); return; }
            try {
              downloadTextFile(`image.${normalizeClientFormat(b64Format) || 'png'}.base64.txt`, text);
              ctx.notify('已保存 TXT 文件');
            } catch (error) { showError(error); }
          });
        } else {
          body.innerHTML = `
            <div class="tb-stack">
              <div class="tb-field"><label>粘贴 Base64 或 Data URL</label>
                <textarea id="img-b64-input" class="tb-textarea" placeholder="支持 data:image/...;base64,... 或纯 Base64，可含换行、引号与 URL-safe 字符"></textarea>
              </div>
              ${window.ToolUI.actions([['img-b64-decode', '解码'], ['img-b64-paste', '从剪贴板粘贴', 'secondary'], ['img-b64-clear', '清空', 'secondary']])}
              <div id="img-b64-preview" class="tb-stack"></div>
            </div>`;
          q('#img-b64-paste').addEventListener('click', async () => {
            try {
              const res = await ctx.call('image.pasteText');
              q('#img-b64-input').value = res.text;
              ctx.notify('已从剪贴板粘贴 Base64 文本');
            } catch (error) { showError(error); }
          });
          q('#img-b64-clear').addEventListener('click', () => {
            q('#img-b64-input').value = '';
            q('#img-b64-preview').innerHTML = '';
          });
          q('#img-b64-decode').addEventListener('click', async () => {
            const text = q('#img-b64-input').value;
            if (!text || !text.trim()) { ctx.notify('请先粘贴 Base64 内容', true); return; }
            try {
              const res = await ctx.call('image.base64.decode', { text, allowRaw: true });
              const preview = q('#img-b64-preview');
              if (res.raw) {
                preview.innerHTML = `
                  <div class="tb-note">已解码为 ${formatBytes(res.bytes)} 原始数据${res.format ? `（识别格式：${esc(FORMAT_LABELS[normalizeClientFormat(res.format)] || String(res.format).toUpperCase())}，但当前环境无法显示图片）` : '（未识别为图片格式）'}</div>
                  <div class="tb-inline">
                    <button id="img-b64-save-raw" class="secondary" type="button">保存原始数据</button>
                  </div>`;
                q('#img-b64-save-raw').addEventListener('click', () => {
                  const anchor = document.createElement('a');
                  anchor.href = res.dataUrl;
                  anchor.download = `decoded.${res.format || 'bin'}`;
                  document.body.appendChild(anchor);
                  anchor.click();
                  anchor.remove();
                });
                ctx.notify(`已解码为 ${formatBytes(res.bytes)} 原始数据`);
                return;
              }
              const ext = normalizeClientFormat(res.format) === 'jpeg' ? 'jpg' : (normalizeClientFormat(res.format) || 'png');
              preview.innerHTML = `
                <div class="tb-image-preview"><img id="img-b64-img" alt="解码结果"></div>
                <div class="tb-muted tb-small">${res.width} × ${res.height} · ${esc(FORMAT_LABELS[normalizeClientFormat(res.format)] || String(res.format || '').toUpperCase())} · ${formatBytes(res.bytes)}</div>
                <div class="tb-inline">
                  <button id="img-b64-use" class="secondary" type="button">设为当前图片</button>
                  <button id="img-b64-save" class="secondary" type="button">保存图片</button>
                  <button id="img-b64-copy-img" class="secondary" type="button">复制图片</button>
                </div>`;
              q('#img-b64-img').src = res.dataUrl;
              q('#img-b64-use').addEventListener('click', () => {
                setSource(res.dataUrl, `decoded.${ext}`).catch(showError);
              });
              q('#img-b64-save').addEventListener('click', () => {
                const anchor = document.createElement('a');
                anchor.href = res.dataUrl;
                anchor.download = `decoded.${ext}`;
                document.body.appendChild(anchor);
                anchor.click();
                anchor.remove();
              });
              q('#img-b64-copy-img').addEventListener('click', async () => {
                try {
                  await ctx.call('image.copy', { dataUrl: res.dataUrl });
                  ctx.notify('已复制图片到剪贴板');
                } catch (error) { showError(error); }
              });
              ctx.notify(`解码成功：${res.width} × ${res.height}`);
            } catch (error) {
              const preview = q('#img-b64-preview');
              preview.innerHTML = `<div class="tb-error">${esc((error && error.message) || String(error))}</div>`;
            }
          });
        }
      }

      /* ---------------- 预览区 ---------------- */

      function renderPreviewCard() {
        if (!source) {
          previewCard.innerHTML = `<h2>预览</h2><div class="tb-empty">还没有图片。选择、粘贴或拖入一张图片开始处理。</div>`;
          return;
        }
        if (mode === 'crop') {
          ensureCrop();
          previewCard.innerHTML = `
            <h2>裁剪区域</h2>
            <div class="img-crop-wrap"><canvas id="img-crop-canvas" class="img-crop-canvas"></canvas></div>
            <div id="img-crop-meta" class="tb-note tb-gap-top"></div>`;
          drawCropCanvas();
          return;
        }
        if (mode === 'watermark') {
          previewCard.innerHTML = `
            <h2>水印预览</h2>
            <div class="tb-image-preview"><canvas id="img-wm-preview" class="img-wm-canvas"></canvas></div>
            <div class="tb-note tb-gap-top">预览按比例缩小以加快刷新；点击「生成水印」按原图分辨率导出。</div>`;
          scheduleWmPreview(0);
          return;
        }
        const format = FORMAT_LABELS[normalizeClientFormat(source.info.format)] || String(source.info.format || '').toUpperCase();
        previewCard.innerHTML = `
          <h2>${mode === 'base64' && b64Kind === 'decode' ? '当前图片' : '原图预览'}</h2>
          <div class="tb-image-preview"><img id="img-original" alt="原图"></div>
          <div class="tb-note tb-gap-top">${esc(source.name)} · ${source.info.width} × ${source.info.height} · ${esc(format)} · ${formatBytes(source.bytes)}</div>`;
        q('#img-original').src = source.dataUrl;
      }

      function safeClearTimeout(timer) {
        if (timer) { clearTimeout(timer); }
        return 0;
      }

      ctx.onCleanup(() => {
        wmTimer = safeClearTimeout(wmTimer);
      });

      /* ---------------- 初始化 ---------------- */

      ctx.listen(controlsEl, 'input', (event) => {
        if (mode === 'base64' || mode === 'watermark') return;
        if (event.target.closest && event.target.closest('[data-tool-action="img-run"]')) return;
        scheduleAutoRun();
      });
      ctx.listen(controlsEl, 'change', (event) => {
        if (mode === 'base64' || mode === 'watermark') return;
        if (event.target.closest && event.target.closest('[data-tool-action="img-run"]')) return;
        scheduleAutoRun();
      });
      ctx.onCleanup(() => { if (autoRunTimer) { clearTimeout(autoRunTimer); autoRunTimer = 0; } });

      updateInfo();
      updateButtons();
      renderAll();

      ctx.call('image.capabilities').then((caps) => {
        capabilities = { swift: !!(caps && caps.swift) };
        if (mode === 'convert') renderControls();
      }).catch(() => {});
    }
  });
})();
