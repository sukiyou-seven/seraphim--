// 工具箱页面共用的小工具：分段切换、输出渲染与事件绑定。
(function () {
  function seg(id, items, active) {
    return `<div class="tb-seg" id="${id}">${items.map(([value, label]) => `<button type="button" data-value="${value}" class="${value === active ? 'active' : ''}">${label}</button>`).join('')}</div>`;
  }
  function bindSeg(root, id, handler) {
    const container = root.querySelector(`#${id}`);
    if (!container) return;
    container.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-value]');
      if (!button) return;
      for (const item of container.querySelectorAll('button')) item.classList.remove('active');
      button.classList.add('active');
      handler(button.dataset.value);
    });
  }
  function value(root, selector) {
    const element = root.querySelector(selector);
    return element ? element.value : '';
  }
  function checked(root, selector) {
    const element = root.querySelector(selector);
    return !!(element && element.checked);
  }
  function actions(list) {
    return `<div class="tb-actions">${list.map(([id, label, kind]) => `<button type="button" id="${id}" class="${kind === 'secondary' ? 'secondary' : ''}">${label}</button>`).join('')}</div>`;
  }
  function showError(ctx, element, error) {
    if (element) element.textContent = error?.message || String(error || '');
    ctx.notify(error?.message || String(error || ''), true);
  }
  function parseJson(text) {
    try { return JSON.parse(text); } catch { return null; }
  }
  window.ToolUI = { seg, bindSeg, value, checked, actions, showError, parseJson };
})();
