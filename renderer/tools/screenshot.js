(function () {
  Toolbox.registerTool({
    id: 'screenshot', group: '系统', title: '屏幕与窗口截图',
    subtitle: '选择屏幕或窗口截取画面，可裁剪后保存。',
    mount(root, ctx) {
      const { esc } = ctx;
      root.innerHTML = `
        <div class="tb-page">
          <div class="tb-card">
            <div class="tb-card-head"><h2>来源</h2><div class="tb-inline"><select id="ss-type"><option value="screen">屏幕</option><option value="window">窗口</option><option value="all">屏幕和窗口</option></select><button id="ss-refresh" class="secondary">刷新</button></div></div>
            <div id="ss-sources" class="tb-grid"></div>
            <div class="tb-note">macOS 首次使用需要在「系统设置 → 隐私与安全性 → 屏幕与系统录音」中允许本应用（或终端）；授权后点「刷新」。</div>
          </div>
          <div class="tb-split">
            <div class="tb-card">
              <div class="tb-card-head"><h2>截图结果</h2><div class="tb-inline"><button id="ss-copy" class="secondary" disabled>复制 Base64</button><button id="ss-save" disabled>保存 PNG</button></div></div>
              <div id="ss-result-info" class="tb-muted tb-small"></div>
              <div class="tb-image-preview"><img id="ss-result-img" class="tb-hidden" alt="截图结果"></div>
            </div>
            <div class="tb-card">
              <h2>裁剪（基于所选来源）</h2>
              <div id="ss-crop-fields" class="tb-stack tb-hidden">
                <div class="tb-field-row">
                  <div class="tb-field"><label>X</label><input id="ss-x" type="number" value="0" min="0"></div>
                  <div class="tb-field"><label>Y</label><input id="ss-y" type="number" value="0" min="0"></div>
                  <div class="tb-field"><label>宽</label><input id="ss-w" type="number" min="1"></div>
                  <div class="tb-field"><label>高</label><input id="ss-h" type="number" min="1"></div>
                </div>
                <button id="ss-crop">按区域截图</button>
              </div>
              <div class="tb-note">点击左侧缩略图先截取整张画面，再按需填写裁剪区域重新截取。窗口截图尺寸取决于系统返回的分辨率。</div>
            </div>
          </div>
        </div>`;
      let sourceId = null;
      let resultData = '';
      const img = ctx.q('#ss-result-img');
      function showResult(result) {
        resultData = result.dataUrl;
        img.src = resultData; img.classList.remove('tb-hidden');
        ctx.q('#ss-result-info').textContent = `${result.name} · ${result.size.width} × ${result.size.height}（原始 ${result.originalSize.width} × ${result.originalSize.height}）`;
        ctx.q('#ss-copy').disabled = !resultData;
        ctx.q('#ss-save').disabled = !resultData;
      }
      async function refresh() {
        const box = ctx.q('#ss-sources');
        box.innerHTML = '<div class="tb-empty">读取中…</div>';
        try {
          const type = ctx.q('#ss-type').value;
          const types = type === 'all' ? ['screen', 'window'] : [type];
          const { sources } = await ctx.call('screenshot.sources', { types });
          box.innerHTML = sources.length ? sources.map((s) => `
            <button type="button" class="tb-source" data-id="${esc(s.id)}" title="${esc(s.name)}">
              ${s.thumbnail ? `<img src="${s.thumbnail}" alt="">` : '<div class="tb-empty">无预览</div>'}
              <span>${esc(s.name)}</span>
            </button>`).join('') : '<div class="tb-empty">没有可用的来源（macOS 可能需要在系统设置里授予屏幕录制权限）</div>';
        } catch (error) { box.innerHTML = `<div class="tb-error">${esc(error.message)}</div>`; }
      }
      async function capture(crop) {
        if (!sourceId) return;
        try {
          const result = await ctx.call('screenshot.capture', { id: sourceId, crop });
          showResult(result);
          if (!crop) {
            ctx.q('#ss-crop-fields').classList.remove('tb-hidden');
            ctx.q('#ss-x').value = 0; ctx.q('#ss-y').value = 0;
            ctx.q('#ss-w').value = result.originalSize.width; ctx.q('#ss-h').value = result.originalSize.height;
          }
        } catch (error) { ctx.notify(error.message, true); }
      }
      ctx.q('#ss-sources').addEventListener('click', (event) => {
        const button = event.target.closest('.tb-source');
        if (!button) return;
        sourceId = button.dataset.id;
        capture(null);
      });
      ctx.q('#ss-crop').onclick = () => capture({ x: Number(ctx.q('#ss-x').value), y: Number(ctx.q('#ss-y').value), width: Number(ctx.q('#ss-w').value), height: Number(ctx.q('#ss-h').value) });
      ctx.q('#ss-refresh').onclick = refresh;
      ctx.q('#ss-type').onchange = refresh;
      ctx.q('#ss-copy').onclick = () => ctx.copyText(resultData);
      ctx.q('#ss-save').onclick = () => { if (!resultData) return; const a = document.createElement('a'); a.href = resultData; a.download = 'screenshot.png'; a.click(); };
      refresh();
    }
  });
})();
