(function () {
  const humanBytes = (bytes) => {
    if (!Number.isFinite(bytes)) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  };
  const timeText = (value) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN', { hour12: false });
  };

  Toolbox.registerTool({
    id: 'clipboard',
    group: '剪贴板',
    title: '剪贴板历史',
    subtitle: '只记录文本：复制过的文字会保存在本地，可随时点回剪贴板。',
    mount(root, ctx) {
      const { esc } = ctx;
      root.innerHTML = `
        <div class="tb-page">
          <div class="tb-card">
            <div class="tb-card-head">
              <h2>剪贴板历史</h2>
              <div class="tb-inline">
                <label class="tb-switch">
                  <input type="checkbox" id="cl-recording">
                  <span class="track"></span>
                  <span id="cl-recording-label">正在记录</span>
                </label>
                <button id="cl-clear" class="secondary">清空</button>
              </div>
            </div>
            <div class="tb-inline tb-small tb-muted">
              <span id="cl-count"></span>
              <span id="cl-size"></span>
            </div>
            <div class="tb-note" style="margin-top:8px">
              只记文本，图片和文件不会进入历史；单条超过 256 KB 会被截断，最多保留 500 条。
              关闭记录后已有历史照常保留。
            </div>
            <div id="cl-error" class="tb-note tb-error"></div>
          </div>
          <div class="tb-card">
            <div class="tb-card-head">
              <h2>记录</h2>
              <span class="tb-muted tb-small">最新在前，点击任意一条复制回剪贴板</span>
            </div>
            <div id="cl-list"></div>
          </div>
        </div>`;

      let data = { entries: [], recording: true };
      const list = ctx.q('#cl-list');
      const recording = ctx.q('#cl-recording');
      const recordingLabel = ctx.q('#cl-recording-label');
      const count = ctx.q('#cl-count');
      const size = ctx.q('#cl-size');
      const error = ctx.q('#cl-error');
      const clear = ctx.q('#cl-clear');

      function renderList() {
        if (!data.entries.length) {
          list.innerHTML = '<div class="tb-empty">还没有记录。复制一段文字试试，本页面没打开时也会记。</div>';
          return;
        }
        list.innerHTML = `<div class="tb-list">${data.entries.map((entry, index) => `
          <div class="tb-item" data-id="${esc(entry.id)}" style="align-items:flex-start; cursor:pointer">
            <span class="tb-muted tb-small" style="min-width:34px; text-align:right">#${index + 1}</span>
            <div class="grow">
              <div class="tb-inline tb-small tb-muted">
                <span>${esc(timeText(entry.createdAt))}</span>
                <span>${esc(humanBytes(new Blob([entry.text]).size))}</span>
                ${entry.truncated ? '<span class="tb-tag warn">已截断</span>' : ''}
              </div>
              <div class="tb-mono tb-break" style="white-space:pre-wrap; max-height:92px; overflow:hidden; margin-top:4px">${esc(entry.text.slice(0, 4000))}${entry.text.length > 4000 ? '…' : ''}</div>
            </div>
            <div class="tb-actions">
              <button type="button" data-copy="${esc(entry.id)}">复制</button>
              <button type="button" data-remove="${esc(entry.id)}" class="secondary">删除</button>
            </div>
          </div>`).join('')}</div>`;
      }

      function render() {
        recording.checked = Boolean(data.recording);
        recordingLabel.textContent = data.recording ? '正在记录' : '已暂停记录';
        count.textContent = `${data.entries.length} / ${data.maxEntries || 500} 条`;
        size.textContent = `固化文件 ${humanBytes(data.fileBytes || 0)} / 上限 ${humanBytes(data.maxFileBytes || 2 * 1024 * 1024)}`;
        clear.disabled = !data.entries.length;
        error.textContent = data.error || '';
        renderList();
      }

      ctx.listen(recording, 'change', async () => {
        try {
          data = await ctx.call('clipboard.setRecording', { recording: recording.checked });
          render();
        } catch (failure) { ctx.notify(failure.message || String(failure), true); }
      });
      ctx.listen(clear, 'click', async () => {
        if (!data.entries.length) return;
        if (!window.confirm('清空全部剪贴板历史？此操作不可撤销。')) return;
        try {
          data = await ctx.call('clipboard.clear');
          render();
          ctx.notify('剪贴板历史已清空');
        } catch (failure) { ctx.notify(failure.message || String(failure), true); }
      });
      ctx.listen(list, 'click', async (event) => {
        const copyButton = event.target.closest('[data-copy]');
        const removeButton = event.target.closest('[data-remove]');
        const row = event.target.closest('.tb-item');
        try {
          if (removeButton) {
            event.stopPropagation();
            data = await ctx.call('clipboard.remove', { id: removeButton.dataset.remove });
            render();
            return;
          }
          if (copyButton || row) {
            const id = copyButton ? copyButton.dataset.copy : row.dataset.id;
            const result = await ctx.call('clipboard.copy', { id });
            data = result.state || data;
            render();
            ctx.notify('已复制回剪贴板');
          }
        } catch (failure) { ctx.notify(failure.message || String(failure), true); }
      });
      ctx.onEvent((name, payload) => {
        if (name !== 'clipboard') return;
        data = payload;
        render();
      });
      ctx.call('clipboard.state').then((state) => { data = state; render(); })
        .catch((failure) => { list.innerHTML = `<div class="tb-empty">读取失败：${esc(failure.message || failure)}</div>`; });
    }
  });
})();
