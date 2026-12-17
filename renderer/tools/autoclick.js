(function () {
  const MODIFIERS = ['control', 'option', 'shift', 'command'];
  const MODIFIER_SYMBOLS = { control: '⌃', option: '⌥', shift: '⇧', command: '⌘' };
  const MAC_KEY_CODES = {
    KeyA: 0, KeyS: 1, KeyD: 2, KeyF: 3, KeyH: 4, KeyG: 5, KeyZ: 6, KeyX: 7, KeyC: 8, KeyV: 9, KeyB: 11,
    KeyQ: 12, KeyW: 13, KeyE: 14, KeyR: 15, KeyY: 16, KeyT: 17,
    Digit1: 18, Digit2: 19, Digit3: 20, Digit4: 21, Digit6: 22, Digit5: 23, Equal: 24, Digit9: 25,
    Digit7: 26, Minus: 27, Digit8: 28, Digit0: 29, BracketRight: 30, KeyO: 31, KeyU: 32, BracketLeft: 33,
    KeyI: 34, KeyP: 35, Enter: 36, KeyL: 37, KeyJ: 38, Quote: 39, KeyK: 40, Semicolon: 41, Backslash: 42,
    Comma: 43, Slash: 44, KeyN: 45, KeyM: 46, Period: 47, Tab: 48, Space: 49, Backquote: 50, Backspace: 51,
    Escape: 53, F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109,
    F11: 103, F12: 111, F13: 105, F14: 107, F15: 113, F16: 106, F17: 64, F18: 79, F19: 80, F20: 90,
    ArrowLeft: 123, ArrowRight: 124, ArrowDown: 125, ArrowUp: 126, Home: 115, End: 119, PageUp: 116,
    PageDown: 121, ForwardDelete: 117, Insert: 114, Help: 114,
    NumpadDecimal: 65, NumpadMultiply: 67, NumpadAdd: 69, NumpadClear: 71, NumpadDivide: 75, NumpadEnter: 76,
    NumpadSubtract: 78, NumpadEqual: 81, Numpad0: 82, Numpad1: 83, Numpad2: 84, Numpad3: 85, Numpad4: 86,
    Numpad5: 87, Numpad6: 88, Numpad7: 89, Numpad8: 91, Numpad9: 92,
    Delete: 117
  };
  const MODIFIER_CODES = new Set(['ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight', 'CapsLock']);
  const NO_MODIFIER_TOKENS = new Set(['Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PageUp', 'PageDown']);
  function labelForKey(code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^Numpad[0-9]$/.test(code)) return `小键盘 ${code.slice(6)}`;
    if (code === 'NumpadDecimal') return '小键盘 .';
    if (code === 'NumpadMultiply') return '小键盘 *';
    if (code === 'NumpadAdd') return '小键盘 +';
    if (code === 'NumpadSubtract') return '小键盘 -';
    if (code === 'NumpadDivide') return '小键盘 /';
    if (code === 'NumpadEnter') return '小键盘 Enter';
    if (code === 'NumpadEqual') return '小键盘 =';
    if (code === 'NumpadClear') return '小键盘 Clear';
    if (code === 'Insert' || code === 'Help') return 'Insert';
    if (code === 'Space') return '空格';
    if (code === 'ArrowUp') return '↑';
    if (code === 'ArrowDown') return '↓';
    if (code === 'ArrowLeft') return '←';
    if (code === 'ArrowRight') return '→';
    if (code === 'Enter') return '回车';
    if (code === 'Tab') return 'Tab';
    if (code === 'Backspace') return '退格';
    if (code === 'Escape') return 'Esc';
    if (code === 'Delete' || code === 'ForwardDelete') return '⌦';
    if (code === 'Minus') return '-';
    if (code === 'Equal') return '=';
    if (code === 'BracketLeft') return '[';
    if (code === 'BracketRight') return ']';
    if (code === 'Backslash') return '\\';
    if (code === 'Semicolon') return ';';
    if (code === 'Quote') return "'";
    if (code === 'Comma') return ',';
    if (code === 'Period') return '.';
    if (code === 'Slash') return '/';
    if (code === 'Backquote') return '`';
    return code;
  }
  function formatAccelerator(accelerator) {
    const symbols = { Command: '⌘', Cmd: '⌘', Control: '⌃', Ctrl: '⌃', Alt: '⌥', Option: '⌥', Shift: '⇧', Space: '␣', Up: '↑', Down: '↓', Left: '←', Right: '→' };
    return String(accelerator || '').split('+').filter(Boolean).map((token) => symbols[token.trim()] || token.trim()).join('');
  }
  function errorMessage(data) {
    if (typeof data === 'string') return data;
    if (data && typeof data === 'object' && data.message) return String(data.message);
    return '未知错误';
  }
  function platformLabel(platform) {
    if (platform === 'darwin') return 'macOS';
    if (platform === 'win32') return 'Windows';
    if (platform === 'linux') return 'Linux';
    return String(platform || '未知平台');
  }

  Toolbox.registerTool({
    id: 'autoclick', group: '系统', title: '自动点击器',
    subtitle: '鼠标点击与键盘连发：位置模式、随机间隔、全局热键与辅助功能权限（macOS）。',
    mount(root, ctx) {
      const { esc } = ctx;
      root.innerHTML = `
        <div class="tb-page">
          <div id="ac-platform-note" class="tb-card ac-platform-note tb-hidden"></div>
          <div class="tb-split wide-left">
            <div class="tb-stack">
              <div class="tb-card">
                <div class="tb-card-head"><h2>目标与动作</h2><span id="ac-status" class="tb-muted tb-small">就绪</span></div>
                <div class="tb-field-row">
                  <div class="tb-field"><label>操作目标</label><select id="ac-target"><option value="mouse">鼠标点击</option><option value="keyboard">键盘连发</option></select></div>
                </div>
                <div id="ac-mouse-section" class="tb-stack">
                  <div class="tb-field-row">
                    <div class="tb-field"><label>鼠标按键</label><select id="ac-button"><option value="left">左键</option><option value="right">右键</option><option value="middle">中键</option></select></div>
                    <div class="tb-field"><label>点击方式</label><select id="ac-click-style"><option value="single">单击</option><option value="double">双击</option></select></div>
                    <div class="tb-field"><label>按下时长（毫秒）</label><input id="ac-press-ms" type="number" min="0" max="2000" step="5" value="30"></div>
                  </div>
                </div>
                <div id="ac-keyboard-section" class="tb-stack">
                  <div class="tb-field">
                    <label>连发按键（点击后按下要连发的按键，Esc 取消）</label>
                    <div class="tb-inline">
                      <button id="ac-key-capture" class="secondary ac-capture-button" type="button">录制按键</button>
                      <span id="ac-key-display" class="ac-key-chip" title="当前连发按键">A</span>
                    </div>
                  </div>
                  <div class="tb-field">
                    <label>同时按住的修饰键</label>
                    <div class="tb-inline ac-modifiers">
                      <label class="tb-check"><input id="ac-mod-control" type="checkbox"><span>⌃ Control</span></label>
                      <label class="tb-check"><input id="ac-mod-option" type="checkbox"><span>⌥ Option</span></label>
                      <label class="tb-check"><input id="ac-mod-shift" type="checkbox"><span>⇧ Shift</span></label>
                      <label class="tb-check"><input id="ac-mod-command" type="checkbox"><span>⌘ Command</span></label>
                    </div>
                  </div>
                  <label class="tb-check-row"><input id="ac-hold-key" type="checkbox"><span>按住不放（按下后保持到停止，可配合全局热键）</span></label>
                </div>
              </div>
              <div class="tb-card" id="ac-position-card">
                <h2>位置模式</h2>
                <div class="tb-field-row">
                  <div class="tb-field"><label>点击位置</label><select id="ac-position-mode"><option value="cursor">跟随鼠标指针</option><option value="fixed">固定坐标</option></select></div>
                  <div class="tb-field"><label>X 坐标</label><input id="ac-x" type="number" value="0"></div>
                  <div class="tb-field"><label>Y 坐标</label><input id="ac-y" type="number" value="0"></div>
                </div>
                <label class="tb-check-row"><input id="ac-move-pointer" type="checkbox" checked><span>每次点击前自动把鼠标移动到目标位置（仅固定坐标）</span></label>
                <div class="tb-inline">
                  <button id="ac-position" class="secondary" type="button">读取当前鼠标位置</button>
                  <button id="ac-pick" class="secondary" type="button">倒计时取位（3 秒）</button>
                </div>
              </div>
              <div class="tb-card">
                <h2>节奏与重复</h2>
                <div class="tb-field-row">
                  <div class="tb-field"><label>重复方式</label><select id="ac-repeat-mode"><option value="infinite">一直运行到停止</option><option value="count">按次数</option></select></div>
                  <div class="tb-field"><label>重复次数</label><input id="ac-count" type="number" min="1" max="10000000" value="100"></div>
                  <div class="tb-field"><label>间隔（毫秒）</label><input id="ac-interval-ms" type="number" min="10" max="3600000" step="10" value="100"></div>
                </div>
                <label class="tb-check-row"><input id="ac-randomize" type="checkbox"><span>随机间隔（每次在最小与最大间隔之间取值）</span></label>
                <div class="tb-field-row">
                  <div class="tb-field"><label>最小间隔（毫秒）</label><input id="ac-random-min" type="number" min="10" max="3600000" step="10" value="80"></div>
                  <div class="tb-field"><label>最大间隔（毫秒）</label><input id="ac-random-max" type="number" min="10" max="3600000" step="10" value="120"></div>
                </div>
                <label class="tb-check-row"><input id="ac-sound" type="checkbox" checked><span>开始与停止时播放提示音</span></label>
                <div class="tb-actions">
                  <button id="ac-start" type="button">开始</button>
                  <button id="ac-stop" class="secondary danger" type="button" disabled>停止</button>
                </div>
              </div>
              <div class="tb-card">
                <h2>全局热键</h2>
                <div class="ac-hotkey-row">
                  <div class="ac-hotkey-label">开始 / 停止</div>
                  <span id="ac-hotkey-start-display" class="ac-key-chip">F6</span>
                  <button id="ac-hotkey-start-record" class="secondary tb-small" type="button">录制</button>
                  <label class="tb-check"><input id="ac-hotkey-start-enabled" type="checkbox" checked><span>启用</span></label>
                  <span id="ac-hotkey-start-status" class="tb-small tb-muted">检查中…</span>
                </div>
                <div class="ac-hotkey-row">
                  <div class="ac-hotkey-label">拾取指针位置</div>
                  <span id="ac-hotkey-pick-display" class="ac-key-chip">F7</span>
                  <button id="ac-hotkey-pick-record" class="secondary tb-small" type="button">录制</button>
                  <label class="tb-check"><input id="ac-hotkey-pick-enabled" type="checkbox" checked><span>启用</span></label>
                  <span id="ac-hotkey-pick-status" class="tb-small tb-muted">检查中…</span>
                </div>
                <div id="ac-hotkey-message" class="tb-note tb-hidden"></div>
                <div class="tb-note">全局热键由应用级监听：离开本页后仍会生效，应用退出时自动清理。录制时请按下带 ⌘⌃⌥⇧ 的组合键，或直接按 F1–F20 / 方向键 / Home / End / PageUp / PageDown。</div>
              </div>
            </div>
            <div class="tb-stack">
              <div class="tb-card">
                <div class="tb-card-head"><h2>辅助功能权限</h2><span id="ac-perm-status" class="tb-tag warn">检查中</span></div>
                <div id="ac-perm-detail" class="tb-note">正在检查辅助功能权限…</div>
                <div id="ac-perm-diagnostic" class="tb-note tb-small ac-perm-diagnostic"></div>
                <div class="tb-inline">
                  <button id="ac-perm-request" class="secondary" type="button">请求授权</button>
                  <button id="ac-perm-open" class="secondary" type="button">打开系统设置</button>
                  <button id="ac-perm-reset" class="secondary" type="button">重置授权记录</button>
                  <button id="ac-perm-refresh" class="secondary" type="button">重新检查</button>
                </div>
                <div class="tb-note">首次使用需在「系统设置 → 隐私与安全性 → 辅助功能」里允许本应用控制电脑；授权后回到本页会自动重新检查。重置授权记录后需要重新授权，必要时重启应用。</div>
              </div>
              <div class="tb-card">
                <h2>执行日志</h2>
                <div id="ac-log" class="tb-output mono"></div>
              </div>
            </div>
          </div>
        </div>`;

      const state = {
        running: false,
        supported: true,
        platform: ctx.platform || window.sera?.platform || 'darwin',
        permissionAccessible: null,
        config: null,
        keyCode: 0,
        keyLabel: 'A',
        capturingKey: false,
        recordingHotkey: null,
        startHotkey: 'F6',
        pickHotkey: 'F7',
        saveTimer: null,
        countdownTimer: null,
        localStart: false,
        startedAt: null,
        estimatedDurationMs: null,
        completedCount: 0,
        statusTimer: null
      };

      function log(line) {
        const element = ctx.q('#ac-log');
        element.textContent = (element.textContent + line).slice(-4000);
        element.scrollTop = element.scrollHeight;
      }
      function formatDuration(ms) {
        if (ms == null || !Number.isFinite(Number(ms))) return '';
        const value = Math.max(0, Number(ms));
        if (value < 1000) return `${Math.round(value)} 毫秒`;
        if (value < 60000) return `${(value / 1000).toFixed(1)} 秒`;
        const totalSeconds = Math.max(0, Math.round(value / 1000));
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        if (hours > 0) return `${hours} 小时 ${minutes} 分`;
        return `${minutes} 分 ${seconds} 秒`;
      }
      function renderStatus() {
        const element = ctx.q('#ac-status');
        if (!state.running) {
          if (!state.supported) { element.textContent = '当前平台不支持'; return; }
          if (state.permissionAccessible === false) { element.textContent = '等待授权'; return; }
          element.textContent = `就绪 · ${idleSummary()}`;
          return;
        }
        const parts = ['运行中'];
        const elapsed = state.startedAt ? Math.max(0, Date.now() - state.startedAt) : null;
        if (elapsed != null) parts.push(`已运行 ${formatDuration(elapsed)}`);
        if (state.estimatedDurationMs != null) {
          parts.push(`预计总时长 ${formatDuration(state.estimatedDurationMs)}`);
          if (elapsed != null && state.estimatedDurationMs > 0) {
            parts.push(`剩余约 ${formatDuration(Math.max(0, state.estimatedDurationMs - elapsed))}`);
          }
        }
        const target = ctx.q('#ac-target').value;
        const random = ctx.q('#ac-randomize').checked;
        const interval = Number(ctx.q('#ac-interval-ms').value);
        const average = random
          ? ((Number(ctx.q('#ac-random-min').value) || 0) + (Number(ctx.q('#ac-random-max').value) || 0)) / 2
          : interval;
        if (average > 0) parts.push(random ? `平均约 ${(1000 / average).toFixed(1)} 次/秒` : `约 ${(1000 / average).toFixed(1)} 次/秒`);
        if (target === 'mouse' && ctx.q('#ac-position-mode').value === 'fixed') {
          parts.push(`固定坐标 (${Math.round(Number(ctx.q('#ac-x').value) || 0)}, ${Math.round(Number(ctx.q('#ac-y').value) || 0)})`);
        }
        if (ctx.q('#ac-hotkey-start-enabled').checked && state.startHotkey) parts.push(`热键 ${formatAccelerator(state.startHotkey)}`);
        parts.push(`已完成 ${Number(state.completedCount) || 0} 次`);
        element.textContent = parts.join(' · ');
      }
      function idleSummary() {
        const target = ctx.q('#ac-target').value;
        const targetLabel = target === 'keyboard' ? '键盘连发' : '鼠标点击';
        const random = ctx.q('#ac-randomize').checked;
        const interval = Number(ctx.q('#ac-interval-ms').value);
        const average = random
          ? ((Number(ctx.q('#ac-random-min').value) || 0) + (Number(ctx.q('#ac-random-max').value) || 0)) / 2
          : interval;
        const parts = [targetLabel];
        if (average > 0) parts.push(random ? `平均约 ${(1000 / average).toFixed(1)} 次/秒` : `约 ${(1000 / average).toFixed(1)} 次/秒`);
        if (target === 'mouse' && ctx.q('#ac-position-mode').value === 'fixed') {
          parts.push(`固定坐标 (${Math.round(Number(ctx.q('#ac-x').value) || 0)}, ${Math.round(Number(ctx.q('#ac-y').value) || 0)})`);
        }
        if (ctx.q('#ac-hotkey-start-enabled').checked && state.startHotkey) parts.push(`热键 ${formatAccelerator(state.startHotkey)}`);
        return parts.join(' · ');
      }
      function updateStartButton() {
        const blocked = state.running || !state.supported || state.permissionAccessible === false;
        ctx.q('#ac-start').disabled = blocked;
        ctx.q('#ac-stop').disabled = !state.running;
      }
      function setRunning(value, detail) {
        const info = detail && typeof detail === 'object' ? detail : null;
        state.running = !!value;
        if (state.running) {
          if (info && info.startedAt != null) state.startedAt = info.startedAt;
          if (state.startedAt == null) state.startedAt = Date.now();
          if (info && info.estimatedDurationMs !== undefined) {
            state.estimatedDurationMs = info.estimatedDurationMs != null ? Number(info.estimatedDurationMs) : null;
          }
          if (info && info.count != null) state.completedCount = Number(info.count) || 0;
        } else {
          state.startedAt = null;
          state.estimatedDurationMs = null;
          state.completedCount = 0;
        }
        ctx.q('#ac-stop').disabled = !state.running;
        updateStartButton();
        renderStatus();
      }
      function readForm() {
        const modifiers = MODIFIERS.filter((name) => ctx.q(`#ac-mod-${name}`).checked);
        return {
          target: ctx.q('#ac-target').value,
          button: ctx.q('#ac-button').value,
          clickStyle: ctx.q('#ac-click-style').value,
          pressMs: Number(ctx.q('#ac-press-ms').value),
          positionMode: ctx.q('#ac-position-mode').value,
          fixedX: Math.round(Number(ctx.q('#ac-x').value) || 0),
          fixedY: Math.round(Number(ctx.q('#ac-y').value) || 0),
          movePointer: ctx.q('#ac-move-pointer').checked,
          keyCode: state.keyCode,
          keyLabel: state.keyLabel,
          keyModifiers: modifiers,
          holdKey: ctx.q('#ac-hold-key').checked,
          intervalMs: Number(ctx.q('#ac-interval-ms').value),
          randomize: ctx.q('#ac-randomize').checked,
          randomMinMs: Number(ctx.q('#ac-random-min').value),
          randomMaxMs: Number(ctx.q('#ac-random-max').value),
          repeatMode: ctx.q('#ac-repeat-mode').value,
          count: Number(ctx.q('#ac-count').value),
          startHotkey: state.startHotkey,
          startHotkeyEnabled: ctx.q('#ac-hotkey-start-enabled').checked,
          pickHotkey: state.pickHotkey,
          pickHotkeyEnabled: ctx.q('#ac-hotkey-pick-enabled').checked,
          soundFeedback: ctx.q('#ac-sound').checked
        };
      }
      function applyConfig(config) {
        const cfg = config || {};
        state.config = cfg;
        state.keyCode = Number.isFinite(Number(cfg.keyCode)) ? Number(cfg.keyCode) : 0;
        state.keyLabel = cfg.keyLabel || 'A';
        state.startHotkey = cfg.startHotkey || 'F6';
        state.pickHotkey = cfg.pickHotkey || 'F7';
        ctx.q('#ac-target').value = cfg.target === 'keyboard' ? 'keyboard' : 'mouse';
        ctx.q('#ac-button').value = ['left', 'right', 'middle'].includes(cfg.button) ? cfg.button : 'left';
        ctx.q('#ac-click-style').value = cfg.clickStyle === 'double' ? 'double' : 'single';
        ctx.q('#ac-press-ms').value = cfg.pressMs != null ? cfg.pressMs : 30;
        ctx.q('#ac-position-mode').value = cfg.positionMode === 'fixed' ? 'fixed' : 'cursor';
        ctx.q('#ac-x').value = cfg.fixedX != null ? cfg.fixedX : 0;
        ctx.q('#ac-y').value = cfg.fixedY != null ? cfg.fixedY : 0;
        ctx.q('#ac-move-pointer').checked = cfg.movePointer !== false;
        ctx.q('#ac-hold-key').checked = cfg.holdKey === true;
        const modifiers = Array.isArray(cfg.keyModifiers) ? cfg.keyModifiers : [];
        for (const name of MODIFIERS) ctx.q(`#ac-mod-${name}`).checked = modifiers.includes(name);
        ctx.q('#ac-interval-ms').value = cfg.intervalMs != null ? cfg.intervalMs : 100;
        ctx.q('#ac-randomize').checked = cfg.randomize === true;
        ctx.q('#ac-random-min').value = cfg.randomMinMs != null ? cfg.randomMinMs : 80;
        ctx.q('#ac-random-max').value = cfg.randomMaxMs != null ? cfg.randomMaxMs : 120;
        ctx.q('#ac-repeat-mode').value = cfg.repeatMode === 'count' ? 'count' : 'infinite';
        ctx.q('#ac-count').value = cfg.count != null ? cfg.count : 100;
        ctx.q('#ac-hotkey-start-enabled').checked = cfg.startHotkeyEnabled !== false;
        ctx.q('#ac-hotkey-pick-enabled').checked = cfg.pickHotkeyEnabled !== false;
        ctx.q('#ac-sound').checked = cfg.soundFeedback !== false;
        syncUi();
      }
      function syncUi() {
        const target = ctx.q('#ac-target').value;
        ctx.q('#ac-mouse-section').classList.toggle('tb-hidden', target !== 'mouse');
        ctx.q('#ac-keyboard-section').classList.toggle('tb-hidden', target !== 'keyboard');
        ctx.q('#ac-position-card').classList.toggle('tb-hidden', target !== 'mouse');
        const fixed = ctx.q('#ac-position-mode').value === 'fixed';
        ctx.q('#ac-x').disabled = !fixed;
        ctx.q('#ac-y').disabled = !fixed;
        ctx.q('#ac-move-pointer').disabled = !fixed;
        ctx.q('#ac-count').disabled = ctx.q('#ac-repeat-mode').value !== 'count';
        const randomize = ctx.q('#ac-randomize').checked;
        ctx.q('#ac-random-min').disabled = !randomize;
        ctx.q('#ac-random-max').disabled = !randomize;
        ctx.q('#ac-press-ms').disabled = ctx.q('#ac-hold-key').checked;
        const modifiers = MODIFIERS.filter((name) => ctx.q(`#ac-mod-${name}`).checked);
        ctx.q('#ac-key-display').textContent = `${modifiers.map((name) => MODIFIER_SYMBOLS[name]).join('')}${state.keyLabel || 'A'}`;
        ctx.q('#ac-key-capture').textContent = state.capturingKey ? '按下要连发的按键…（Esc 取消）' : '录制按键';
        ctx.q('#ac-key-capture').classList.toggle('recording', state.capturingKey);
        ctx.q('#ac-hotkey-start-display').textContent = formatAccelerator(state.startHotkey);
        ctx.q('#ac-hotkey-pick-display').textContent = formatAccelerator(state.pickHotkey);
        updateStartButton();
      }
      function setHotkeyStatus(id, entry) {
        const element = ctx.q(`#ac-hotkey-${id}-status`);
        if (!entry.enabled) {
          element.textContent = '未启用';
          element.className = 'tb-small tb-muted';
        } else if (entry.registered) {
          element.textContent = '已启用';
          element.className = 'tb-small tb-success';
        } else if (entry.error) {
          element.textContent = entry.error;
          element.className = 'tb-small tb-error';
        } else {
          element.textContent = '未注册';
          element.className = 'tb-small tb-warn';
        }
        element.title = element.textContent;
      }
      function applyHotkeyResult(result) {
        if (!result || typeof result !== 'object') return;
        if (result.start) setHotkeyStatus('start', result.start);
        if (result.pick) setHotkeyStatus('pick', result.pick);
        const message = ctx.q('#ac-hotkey-message');
        const errors = Array.isArray(result.errors) ? result.errors : [];
        if (errors.length) {
          message.textContent = errors.join('；');
          message.className = 'tb-note tb-error';
        } else {
          message.textContent = '';
          message.className = 'tb-note tb-hidden';
        }
      }
      function showPlatformNote(result) {
        const note = ctx.q('#ac-platform-note');
        if (state.supported) {
          note.classList.add('tb-hidden');
          note.textContent = '';
          return;
        }
        const message = (result && result.message) || `自动点击器目前仅支持 macOS（当前平台：${platformLabel(state.platform)}）。`;
        note.textContent = `⚠ ${message} 当前平台可查看与保存配置，但点击、键盘连发、全局热键和取位不可用。`;
        note.className = 'tb-card ac-platform-note tb-error';
      }
      function renderPermission(result) {
        state.platform = result.platform || state.platform;
        state.supported = result.supported !== false && state.platform === 'darwin';
        state.permissionAccessible = state.supported ? result.accessibility === true : null;
        showPlatformNote(result);
        const status = ctx.q('#ac-perm-status');
        const detail = ctx.q('#ac-perm-detail');
        const diagnostic = ctx.q('#ac-perm-diagnostic');
        if (!status || !detail || !diagnostic) return;
        if (!state.supported) {
          status.textContent = '不支持';
          status.className = 'tb-tag bad';
          detail.textContent = result.message || `自动点击器目前仅支持 macOS（当前平台：${platformLabel(state.platform)}）。`;
          diagnostic.textContent = '';
        } else if (result.accessibility) {
          status.textContent = '已授权';
          status.className = 'tb-tag good';
          detail.textContent = `辅助功能：已允许 · 发送输入事件：${result.postEvents ? '已允许' : '未确认（如无法点击请先授予辅助功能权限）'}`;
          const appPath = result.bundlePath || result.appPath || '未知应用路径';
          const hash = result.signatureHash ? `${String(result.signatureHash).slice(0, 16)}…` : '无法读取';
          diagnostic.textContent = `当前运行：${appPath} · 签名哈希：${hash} · 事件投递：${result.postEvents ? '允许' : '未允许'}`;
        } else {
          status.textContent = '未授权';
          status.className = 'tb-tag warn';
          detail.textContent = '尚未获得辅助功能权限：点击「请求授权」或在系统设置中把本应用加入允许列表。';
          const appPath = result.bundlePath || result.appPath || '未知应用路径';
          const hash = result.signatureHash ? `${String(result.signatureHash).slice(0, 16)}…` : '无法读取';
          diagnostic.textContent = `当前运行：${appPath} · 签名哈希：${hash} · 事件投递：${result.postEvents ? '允许' : '未允许'}`;
        }
        setRunning(state.running);
      }
      async function refreshPermission(showError) {
        if (!root.isConnected || !ctx.q('#ac-perm-status')) return null;
        try {
          const result = await ctx.call('autoclick.permission');
          if (!root.isConnected) return null;
          renderPermission(result);
          return result;
        } catch (error) {
          if (!root.isConnected || !ctx.q('#ac-perm-status')) return null;
          state.permissionAccessible = null;
          ctx.q('#ac-perm-status').textContent = '检查失败';
          ctx.q('#ac-perm-status').className = 'tb-tag bad';
          ctx.q('#ac-perm-detail').textContent = `检查权限失败：${error.message}`;
          if (showError) ctx.notify(error.message, true);
          setRunning(state.running);
          return null;
        }
      }
      async function persistConfig(forceRegister) {
        state.config = readForm();
        try {
          const result = await ctx.call('autoclick.config.save', { config: state.config });
          if (result && result.hotkeys) applyHotkeyResult(result.hotkeys);
          else if (forceRegister) {
            const hotkeys = await ctx.call('autoclick.hotkeys.register', { config: state.config });
            applyHotkeyResult(hotkeys);
          }
          if (result && result.config) state.config = result.config;
        } catch (error) {
          ctx.notify(error.message, true);
        }
      }
      function scheduleSave() {
        if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
        state.saveTimer = setTimeout(() => {
          state.saveTimer = null;
          persistConfig(false);
        }, 300);
      }
      function onFormChange() {
        syncUi();
        renderStatus();
        scheduleSave();
      }
      function startKeyCapture() {
        state.capturingKey = true;
        syncUi();
      }
      function stopKeyCapture() {
        state.capturingKey = false;
        syncUi();
      }
      function handleKeyCapture(event) {
        if (event.key === 'Escape') { stopKeyCapture(); return; }
        if (MODIFIER_CODES.has(event.code)) return;
        if (event.repeat) return;
        if (!(event.code in MAC_KEY_CODES)) {
          ctx.notify('该按键暂不支持连发，请换一个键', true);
          return;
        }
        state.keyCode = MAC_KEY_CODES[event.code];
        state.keyLabel = labelForKey(event.code);
        const modifiers = [];
        if (event.ctrlKey) modifiers.push('control');
        if (event.altKey) modifiers.push('option');
        if (event.shiftKey) modifiers.push('shift');
        if (event.metaKey) modifiers.push('command');
        for (const name of MODIFIERS) ctx.q(`#ac-mod-${name}`).checked = modifiers.includes(name);
        stopKeyCapture();
        state.config = readForm();
        scheduleSave();
      }
      function cancelRecording() {
        state.recordingHotkey = null;
        ctx.q('#ac-hotkey-start-record').textContent = '录制';
        ctx.q('#ac-hotkey-pick-record').textContent = '录制';
        ctx.q('#ac-hotkey-start-record').classList.remove('recording');
        ctx.q('#ac-hotkey-pick-record').classList.remove('recording');
      }
      function startHotkeyRecording(id) {
        if (state.recordingHotkey === id) { cancelRecording(); return; }
        state.recordingHotkey = id;
        ctx.q('#ac-hotkey-start-record').textContent = id === 'start' ? '按下快捷键…（Esc 取消）' : '录制';
        ctx.q('#ac-hotkey-pick-record').textContent = id === 'pick' ? '按下快捷键…（Esc 取消）' : '录制';
        ctx.q('#ac-hotkey-start-record').classList.toggle('recording', id === 'start');
        ctx.q('#ac-hotkey-pick-record').classList.toggle('recording', id === 'pick');
      }
      const PUNCTUATION_TOKENS = {
        Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
        Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`'
      };
      function acceleratorToken(event) {
        const code = event.code || '';
        if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
        const arrows = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
        if (arrows[code]) return arrows[code];
        if (['Space', 'Tab', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown'].includes(code)) return code;
        if (code === 'Escape') return 'Esc';
        if (code === 'Enter' || code === 'NumpadEnter') return 'Enter';
        if (/^Key[A-Z]$/.test(code)) return code.slice(3);
        if (/^Digit[0-9]$/.test(code)) return code.slice(5);
        if (/^Numpad[0-9]$/.test(code)) return `num${code.slice(6)}`;
        if (PUNCTUATION_TOKENS[code]) return PUNCTUATION_TOKENS[code];
        return null;
      }
      function finishHotkeyRecording(id, event) {
        if (event.key === 'Escape') { cancelRecording(); return; }
        if (MODIFIER_CODES.has(event.code) || event.repeat) return;
        const token = acceleratorToken(event);
        if (!token) {
          ctx.notify('该按键暂不支持作为全局快捷键，请换一个键', true);
          return;
        }
        const modifiers = [];
        if (event.metaKey) modifiers.push('Command');
        if (event.ctrlKey) modifiers.push('Control');
        if (event.altKey) modifiers.push('Alt');
        if (event.shiftKey) modifiers.push('Shift');
        const functionLike = /^F([1-9]|1[0-9]|2[0-4])$/.test(token) || NO_MODIFIER_TOKENS.has(token);
        if (!modifiers.length && !functionLike) {
          ctx.notify('全局快捷键要带 ⌘⌃⌥⇧，或者用 F1–F20 / 方向键——不然会把你正常打字吃掉', true);
          return;
        }
        const accelerator = [...modifiers, token].join('+');
        if (id === 'start') state.startHotkey = accelerator; else state.pickHotkey = accelerator;
        cancelRecording();
        syncUi();
        state.config = readForm();
        persistConfig(true);
      }
      function onWindowKeydown(event) {
        if (state.recordingHotkey) {
          event.preventDefault();
          event.stopPropagation();
          finishHotkeyRecording(state.recordingHotkey, event);
          return;
        }
        if (state.capturingKey) {
          event.preventDefault();
          event.stopPropagation();
          handleKeyCapture(event);
        }
      }
      window.addEventListener('keydown', onWindowKeydown, true);

      function describeStart(cfg) {
        if (cfg.target === 'keyboard') {
          const mods = (cfg.keyModifiers || []).map((name) => MODIFIER_SYMBOLS[name] || name).join('');
          return `键盘连发：${mods}${cfg.keyLabel || '按键'}${cfg.holdKey ? '（按住不放）' : ''}`;
        }
        return `鼠标点击：${cfg.button === 'left' ? '左键' : cfg.button === 'right' ? '右键' : '中键'}${cfg.clickStyle === 'double' ? '双击' : '单击'}`;
      }
      async function startRun() {
        if (state.running) return;
        if (!state.supported) { ctx.notify('自动点击器目前仅支持 macOS', true); return; }
        const config = readForm();
        state.config = config;
        state.localStart = true;
        state.startedAt = Date.now();
        state.completedCount = 0;
        state.estimatedDurationMs = config.repeatMode === 'count'
          ? Math.max(1, Number(config.count) || 1) * (config.randomize ? (Number(config.randomMinMs) + Number(config.randomMaxMs)) / 2 : Number(config.intervalMs))
          : null;
        try {
          const saved = await ctx.call('autoclick.config.save', { config });
          if (saved && saved.hotkeys) applyHotkeyResult(saved.hotkeys);
          setRunning(true);
          const position = config.positionMode === 'fixed' ? `固定 (${config.fixedX}, ${config.fixedY})` : '跟随鼠标指针';
          const repeat = config.repeatMode === 'count' ? `${config.count} 次` : '一直运行';
          log(`开始：${describeStart(config)} · ${position} · ${repeat} · 间隔 ${config.randomize ? `${config.randomMinMs}–${config.randomMaxMs}` : config.intervalMs}ms\n`);
          const result = await ctx.call('autoclick.start', config);
          if (result && result.started === false) setRunning(false);
          else if (result) {
            if (result.startedAt != null) state.startedAt = result.startedAt;
            if (result.estimatedDurationMs !== undefined) state.estimatedDurationMs = result.estimatedDurationMs;
            renderStatus();
          }
        } catch (error) {
          setRunning(false);
          log(`启动失败：${error.message}\n`);
          ctx.notify(error.message, true);
        } finally {
          state.localStart = false;
        }
      }
      async function stopRun() {
        try { await ctx.call('autoclick.stop'); setRunning(false); log('已停止\n'); }
        catch (error) { ctx.notify(error.message, true); }
      }
      async function readPointer() {
        try {
          const position = await ctx.call('autoclick.position');
          ctx.q('#ac-x').value = position.x;
          ctx.q('#ac-y').value = position.y;
          ctx.q('#ac-position-mode').value = 'fixed';
          syncUi();
          state.config = readForm();
          scheduleSave();
          ctx.notify(`当前鼠标位置：${position.x}, ${position.y}`);
        } catch (error) { ctx.notify(error.message, true); }
      }
      function clearCountdown() {
        if (state.countdownTimer) { clearInterval(state.countdownTimer); state.countdownTimer = null; }
        ctx.q('#ac-pick').disabled = false;
        ctx.q('#ac-pick').textContent = '倒计时取位（3 秒）';
      }
      function countdownPick() {
        if (state.running) { ctx.notify('运行中不能取位，请先停止', true); return; }
        if (state.countdownTimer) { clearCountdown(); return; }
        const button = ctx.q('#ac-pick');
        let left = 3;
        button.disabled = false;
        button.textContent = `${left} 秒后读取指针位置 · 取消`;
        state.countdownTimer = setInterval(() => {
          left -= 1;
          if (left > 0) { button.textContent = `${left} 秒后读取指针位置 · 取消`; return; }
          clearCountdown();
          readPointer();
        }, 1000);
      }
      async function requestPermission() {
        try {
          const result = await ctx.call('autoclick.permission.request');
          renderPermission(result);
          if (result && result.accessibility) ctx.notify('辅助功能权限已授予');
          else ctx.notify('已请求辅助功能权限，请在系统设置中允许本应用');
        } catch (error) { ctx.notify(error.message, true); }
      }
      async function openPermissionSettings() {
        try {
          await ctx.call('autoclick.permission.openSettings');
          ctx.notify('已打开系统设置，授权后回到本页会自动重新检查');
        } catch (error) { ctx.notify(error.message, true); }
      }
      async function resetPermission() {
        if (!window.confirm('重置辅助功能授权记录？重置后需要重新在系统设置中授权，必要时重启应用。')) return;
        try {
          const result = await ctx.call('autoclick.permission.reset');
          ctx.notify(result.message || '授权记录已重置');
          await refreshPermission(false);
        } catch (error) { ctx.notify(error.message, true); }
      }
      const off = ctx.onEvent('autoclick.event', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const { name, data } = payload;
        if (name === 'state') {
          const running = !!(data && data.running);
          if (running && !state.running && !state.localStart) log('全局热键：开始运行\n');
          setRunning(running, data);
        } else if (name === 'progress') {
          if (data && typeof data === 'object') {
            if (data.startedAt != null) state.startedAt = data.startedAt;
            if (data.estimatedDurationMs !== undefined) {
              state.estimatedDurationMs = data.estimatedDurationMs != null ? Number(data.estimatedDurationMs) : null;
            }
            state.completedCount = Number(data.count) || 0;
            renderStatus();
          }
        } else if (name === 'done') {
          const info = data && typeof data === 'object' ? data : {};
          const count = info.count != null ? info.count : 0;
          setRunning(false);
          const elapsed = info.elapsedMs ? ` · 用时 ${formatDuration(info.elapsedMs)}` : '';
          log(`${info.stopped ? '已停止' : '完成'}：共 ${count} 次${elapsed}（代码 ${info.code != null ? info.code : 0}）${info.log ? `\n${info.log}` : ''}\n`);
          ctx.notify(info.stopped ? '自动点击已停止' : '自动点击完成');
        } else if (name === 'error') {
          const message = errorMessage(data);
          setRunning(false);
          log(`出错：${message}\n`);
          ctx.notify(message, true);
        } else if (name === 'pick') {
          if (data && typeof data === 'object') {
            if (data.config) applyConfig(data.config);
            else {
              ctx.q('#ac-x').value = data.x; ctx.q('#ac-y').value = data.y;
              ctx.q('#ac-position-mode').value = 'fixed';
              syncUi();
            }
            log(`热键拾取位置：${data.x}, ${data.y}\n`);
            ctx.notify(`已拾取鼠标位置：${data.x}, ${data.y}`);
          }
        }
      });
      ctx.onCleanup(() => {
        if (typeof off === 'function') off();
        window.removeEventListener('keydown', onWindowKeydown, true);
        window.removeEventListener('focus', onWindowFocus);
        if (state.saveTimer) clearTimeout(state.saveTimer);
        if (state.statusTimer) { clearInterval(state.statusTimer); state.statusTimer = null; }
        clearCountdown();
        // 离开工具页不停止运行、不注销全局热键：它们是应用级生命周期。
        try { ctx.call('autoclick.config.save', { config: readForm() }).catch(() => {}); } catch { /* 页面销毁时忽略 */ }
      });
      function onWindowFocus() {
        if (!state.recordingHotkey && !state.capturingKey && !state.running) refreshPermission(false);
      }
      window.addEventListener('focus', onWindowFocus);

      root.addEventListener('input', onFormChange);
      root.addEventListener('change', onFormChange);
      ctx.q('#ac-key-capture').onclick = () => { if (state.running) return; startKeyCapture(); };
      ctx.q('#ac-hotkey-start-record').onclick = () => startHotkeyRecording('start');
      ctx.q('#ac-hotkey-pick-record').onclick = () => startHotkeyRecording('pick');
      ctx.q('#ac-start').onclick = startRun;
      ctx.q('#ac-stop').onclick = stopRun;
      ctx.q('#ac-position').onclick = readPointer;
      ctx.q('#ac-pick').onclick = countdownPick;
      ctx.q('#ac-perm-request').onclick = requestPermission;
      ctx.q('#ac-perm-open').onclick = openPermissionSettings;
      ctx.q('#ac-perm-reset').onclick = resetPermission;
      ctx.q('#ac-perm-refresh').onclick = () => refreshPermission(true);

      (async () => {
        try {
          const permissionPromise = refreshPermission(false);
          let status = null;
          try { status = await ctx.call('autoclick.status'); } catch { status = null; }
          if (status) {
            state.platform = status.platform || state.platform;
            state.supported = state.platform === 'darwin';
            if (!state.supported) {
              showPlatformNote({ message: `自动点击器目前仅支持 macOS（当前平台：${platformLabel(state.platform)}）。` });
            }
            state.startedAt = status.startedAt || null;
            state.estimatedDurationMs = status.estimatedDurationMs != null ? status.estimatedDurationMs : null;
            state.completedCount = Number(status.count) || 0;
            setRunning(!!status.running, status);
          }
          let configResult = null;
          try { configResult = await ctx.call('autoclick.config.get'); } catch { configResult = null; }
          if (configResult && configResult.config) applyConfig(configResult.config);
          else applyConfig(status && status.config ? status.config : {});
          try {
            const hotkeys = await ctx.call('autoclick.hotkeys.register', { config: readForm() });
            applyHotkeyResult(hotkeys);
          } catch (error) {
            ctx.q('#ac-hotkey-message').textContent = `注册全局热键失败：${error.message}`;
            ctx.q('#ac-hotkey-message').className = 'tb-note tb-error';
          }
          await permissionPromise;
          state.statusTimer = setInterval(() => {
            if (state.running) renderStatus();
            if (state.recordingHotkey || state.capturingKey || state.localStart) return;
            state.statusTick = (state.statusTick || 0) + 1;
            if (state.statusTick % 4 === 0) refreshPermission(false);
          }, 500);
        } catch (error) {
          ctx.notify(error.message, true);
          ctx.q('#ac-perm-status').textContent = '初始化失败';
          ctx.q('#ac-perm-status').className = 'tb-tag bad';
        }
      })();
    }
  });
})();
