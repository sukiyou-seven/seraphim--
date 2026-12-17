/* Seraphim 控制台。无构建步骤，原生 JS。
 * 认证：localStorage 里存 Bearer 令牌（config/token 或 config/api-key 任一）。 */
"use strict";

const TOKEN_KEY = "sera_admin_token";
const state = {
  token: "",
  statusTimer: null,
  configTarget: null,   // {provider, id}
  kvpwTarget: null,     // engine
  confirmAction: null,
  promptAction: null,
  settingsDoc: null,
  siteKind: "all",      // 网站列表的类型筛选 tab
  siteItems: [],        // 最近一次拉到的网站列表，tab 切换时免重新请求
  dbTab: "",            // 数据库页当前选中的引擎
  dbItems: [],          // 最近一次拉到的数据库实例列表
  dbConfigEngine: "",   // 正在编辑配置文件的数据库引擎；空 = 站点配置模式
  filesPath: "/www/seraphim",
  cpuChart: null,
  netChart: null,
  counts: {sites: null, databases: null, services: null},
};

/* ---------- 基础工具 ---------- */

const $ = (id) => document.getElementById(id);

function show(el) { el.classList.remove("hidden"); }
function hide(el) { el.classList.add("hidden"); }

function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return n.toFixed(i === 0 ? 0 : 1) + " " + units[i];
}

function fmtRate(n) { return fmtBytes(n) + "/s"; }

function fmtUptime(sec) {
  sec = Math.floor(sec || 0);
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分钟`;
}

function fmtTime(text) {
  if (!text) return "—";
  return text.replace("T", " ").slice(0, 19);
}

async function api(path, options = {}) {
  const headers = Object.assign({"Authorization": "Bearer " + state.token}, options.headers || {});
  const init = Object.assign({}, options, {headers});
  if (options.body && typeof options.body !== "string" && !(options.body instanceof Blob) &&
      !(options.body instanceof ArrayBuffer)) {
    init.body = JSON.stringify(options.body);
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch(path, init);
  if (response.status === 401) { logout(); throw new Error("令牌无效或已过期，请重新登录"); }
  if (!response.ok) {
    let message = "HTTP " + response.status;
    const text = await response.text();
    if (text) message = text.length > 600 ? text.slice(-600) : text;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  if (response.status === 204) return null;
  const type = response.headers.get("Content-Type") || "";
  return type.includes("json") ? response.json() : response.text();
}

function setMsg(el, text, ok) {
  el.textContent = text || "";
  el.className = "form-msg" + (text ? (ok ? " ok" : " err") : "");
}

function esc(text) {
  return String(text == null ? "" : text)
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/* ---------- 模态框 ---------- */

function openModal(id) { show($(id)); }
function closeModal(id) { hide($(id)); }

document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn.dataset.close));
});
document.querySelectorAll(".modal").forEach((modal) => {
  modal.addEventListener("mousedown", (e) => { if (e.target === modal) closeModal(modal.id); });
});

function confirmBox(title, text, action) {
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text;
  state.confirmAction = action;
  openModal("confirm-modal");
}
$("confirm-ok").addEventListener("click", async () => {
  const action = state.confirmAction;
  closeModal("confirm-modal");
  state.confirmAction = null;
  if (action) await action();
});

/* 通用输入框：fields = [{key, label, type, value, placeholder, options}] */
function promptBox(title, fields, action, okLabel = "确定") {
  const wrap = $("prompt-fields");
  wrap.innerHTML = fields.map((f) => {
    const value = esc(f.value == null ? "" : f.value);
    const placeholder = esc(f.placeholder || "");
    if (f.options) {
      const opts = f.options.map((o) =>
        `<option value="${esc(o.value)}"${o.value === f.value ? " selected" : ""}>${esc(o.label)}</option>`).join("");
      return `<label class="field">${esc(f.label)}<select data-key="${esc(f.key)}">${opts}</select></label>`;
    }
    const type = f.type === "password" ? "password" : f.multiline ? "textarea" : "text";
    const control = type === "textarea"
      ? `<textarea data-key="${esc(f.key)}" rows="3" placeholder="${placeholder}">${value}</textarea>`
      : `<input data-key="${esc(f.key)}" type="${type}" value="${value}" placeholder="${placeholder}" autocomplete="off">`;
    return `<label class="field">${esc(f.label)}${control}</label>`;
  }).join("");
  $("prompt-title").textContent = title;
  $("prompt-ok").textContent = okLabel;
  setMsg($("prompt-msg"), "");
  state.promptAction = action;
  openModal("prompt-modal");
  const first = wrap.querySelector("input, select, textarea");
  if (first) first.focus();
}
$("prompt-ok").addEventListener("click", async () => {
  const values = {};
  $("prompt-fields").querySelectorAll("[data-key]").forEach((el) => { values[el.dataset.key] = el.value; });
  const action = state.promptAction;
  state.promptAction = null;
  if (action) {
    const ok = await action(values);
    if (ok !== false) closeModal("prompt-modal");
  } else {
    closeModal("prompt-modal");
  }
});

/* ---------- 登录 / 退出 ---------- */

function logout() {
  localStorage.removeItem(TOKEN_KEY);
  state.token = "";
  if (state.statusTimer) { clearInterval(state.statusTimer); state.statusTimer = null; }
  hide($("app"));
  show($("login"));
  $("token-input").focus();
}

async function login(token, remember) {
  state.token = token;
  try {
    const snapshot = await api("/v1/status");
    if (remember) localStorage.setItem(TOKEN_KEY, token);
    hide($("login"));
    show($("app"));
    $("host-label").textContent = snapshot.host.hostname || "";
    $("login-error").textContent = "";
    state.counts = {sites: null, databases: null, services: null};
    refreshOverview();
    if (!state.statusTimer) state.statusTimer = setInterval(refreshOverview, 4000);
    loadCounts();
    loadSites();
    loadDatabases();
    loadSettings();
  } catch (error) {
    $("login-error").textContent = error.message || "登录失败";
  }
}

$("login-btn").addEventListener("click", () => {
  const token = $("token-input").value.trim();
  if (!token) { $("login-error").textContent = "请先粘贴令牌"; return; }
  $("login-btn").disabled = true;
  login(token, $("remember-token").checked).finally(() => { $("login-btn").disabled = false; });
});
$("token-input").addEventListener("keydown", (e) => { if (e.key === "Enter") $("login-btn").click(); });
$("logout-btn").addEventListener("click", logout);

/* ---------- 导航 ---------- */

const pageLoaders = {
  overview: () => {},
  sites: () => loadSites(),
  projects: () => loadProjects(),
  databases: () => loadDatabases(),
  files: () => loadFiles(state.filesPath),
  logs: () => loadLogs(),
  store: () => { loadStore(); loadServices(); },
  tasks: () => loadTasks(),
  firewall: () => loadFirewall(),
  settings: () => loadSettings(),
};

document.querySelectorAll(".nav-item").forEach((item) => {
  item.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((n) => n.classList.remove("active"));
    item.classList.add("active");
    document.querySelectorAll(".page").forEach((p) => hide(p));
    const page = $("page-" + item.dataset.page);
    show(page);
    page.style.animation = "none";
    void page.offsetWidth; // 重启进入动画
    page.style.animation = "";
    (pageLoaders[item.dataset.page] || (() => {}))();
  });
});

/* ---------- 实时图表 ---------- */

class LineChart {
  constructor(canvas, series) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.series = series; // [{key, color}]
    this.data = this.series.map(() => []);
    this.max = 1;
    this.resize();
  }
  resize() {
    const ratio = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.floor(rect.width * ratio));
    this.canvas.height = Math.max(1, Math.floor(rect.height * ratio));
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  push(values, ceiling) {
    this.series.forEach((s, i) => {
      const points = this.data[i];
      points.push(values[s.key]);
      if (points.length > 60) points.shift();
    });
    if (ceiling != null) this.max = ceiling;
    else this.max = Math.max(1, ...this.data.flat()) * 1.25;
    this.draw();
  }
  draw() {
    const {ctx, canvas} = this;
    // 初始化时页面可能还在登录界面后面（rect 为 0），每次绘制前自检尺寸，
    // 位图与实际显示不符就先重设，避免画进 1×1 的位图里。
    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const wantW = Math.max(1, Math.floor(rect.width * ratio));
    const wantH = Math.max(1, Math.floor(rect.height * ratio));
    if (canvas.width !== wantW || canvas.height !== wantH) {
      this.resize();
    }
    const width = rect.width;
    const height = rect.height;
    ctx.clearRect(0, 0, width, height);
    // 横向网格
    ctx.strokeStyle = "rgba(250,126,35,.08)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const y = (height / 4) * i;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
    this.series.forEach((s, i) => {
      const points = this.data[i];
      if (points.length < 2) return;
      const step = width / 59;
      const path = new Path2D();
      points.forEach((v, index) => {
        const x = index * step;
        const y = height - Math.min(1, v / this.max) * (height - 6) - 2;
        if (index === 0) path.moveTo(x, y); else path.lineTo(x, y);
      });
      // 渐变面积
      const fill = new Path2D(path);
      fill.lineTo((points.length - 1) * step, height);
      fill.lineTo(0, height);
      fill.closePath();
      const gradient = ctx.createLinearGradient(0, 0, 0, height);
      gradient.addColorStop(0, s.color + "3a");
      gradient.addColorStop(1, s.color + "00");
      ctx.fillStyle = gradient;
      ctx.fill(fill);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.stroke(path);
    });
  }
}

/* ---------- 总览 ---------- */

function meterHTML(percent) {
  const level = percent >= 90 ? "danger" : percent >= 70 ? "warn" : "";
  return `<div class="meter"><div class="${level}" style="width:${Math.min(100, Math.max(0, percent)).toFixed(1)}%"></div></div>`;
}

function statCard(label, valueHTML, subHTML) {
  return `<div class="stat">
    <div class="label">${label}</div>
    <div class="value">${valueHTML}</div>
    ${subHTML ? `<div class="sub">${subHTML}</div>` : ""}
  </div>`;
}

function renderOverview(snapshot) {
  const counts = state.counts;
  const netRX = snapshot.network.reduce((sum, n) => sum + n.rx_bytes_per_second, 0);
  const netTX = snapshot.network.reduce((sum, n) => sum + n.tx_bytes_per_second, 0);
  $("stat-grid").innerHTML =
    statCard("CPU", snapshot.cpu.usage_percent.toFixed(1) + "%",
      `负载 ${snapshot.cpu.load_1m.toFixed(2)} / ${snapshot.cpu.load_5m.toFixed(2)} / ${snapshot.cpu.load_15m.toFixed(2)} · ${snapshot.cpu.logical_cores} 核`) +
    statCard("内存", fmtBytes(snapshot.memory.used_bytes),
      `共 ${fmtBytes(snapshot.memory.total_bytes)} · 可用 ${fmtBytes(snapshot.memory.available_bytes)}`) +
    statCard("网络", `↓ ${fmtRate(netRX)}`, `↑ ${fmtRate(netTX)}`) +
    statCard("网站", counts.sites == null ? "…" : counts.sites, counts.databases == null ? "" : `数据库 ${counts.databases} 个`) +
    statCard("运行时长", fmtUptime(snapshot.host.uptime_seconds), snapshot.host.hostname);

  $("cpu-now").textContent = snapshot.cpu.usage_percent.toFixed(1) + "%";
  if (state.cpuChart) state.cpuChart.push({cpu: snapshot.cpu.usage_percent}, 100);
  if (state.netChart) state.netChart.push({rx: netRX, tx: netTX});

  $("mem-info").innerHTML =
    `<div class="disk-row"><div class="dev">内存</div>${meterHTML(snapshot.memory.usage_percent)}
      <div class="cap">${fmtBytes(snapshot.memory.used_bytes)} / ${fmtBytes(snapshot.memory.total_bytes)}</div></div>` +
    (snapshot.swap.total_bytes > 0
      ? `<div class="disk-row"><div class="dev">交换分区</div>${meterHTML(snapshot.swap.usage_percent)}
          <div class="cap">${fmtBytes(snapshot.swap.used_bytes)} / ${fmtBytes(snapshot.swap.total_bytes)}</div></div>`
      : `<div class="disk-row"><div class="dev">交换分区</div><span class="muted">未启用</span></div>`);

  $("disk-list").innerHTML = snapshot.disks.map((d) => `<div class="disk-row">
    <div class="dev" title="${esc(d.device + " → " + d.mountpoint)}">${esc(d.device)} → ${esc(d.mountpoint)}</div>
    ${meterHTML(d.usage_percent)}
    <div class="cap">${fmtBytes(d.used_bytes)} / ${fmtBytes(d.total_bytes)}（剩 ${fmtBytes(d.available_bytes)}）</div>
  </div>`).join("");

  $("host-info").innerHTML = `
    <span class="k">主机名</span><span class="v">${esc(snapshot.host.hostname)}</span>
    <span class="k">操作系统</span><span class="v">${esc(snapshot.host.os)}</span>
    <span class="k">内核</span><span class="v">${esc(snapshot.host.kernel)}</span>
    <span class="k">架构</span><span class="v">${esc(snapshot.host.architecture)} · ${snapshot.cpu.logical_cores} 核</span>
    <span class="k">运行时长</span><span class="v">${fmtUptime(snapshot.host.uptime_seconds)}</span>
    <span class="k">采集时间</span><span class="v">${esc(snapshot.timestamp)}</span>`;
}

async function loadCounts() {
  const jobs = [
    api("/v1/sites").then((d) => { state.counts.sites = (d.items || []).length; })
      .catch(() => { state.counts.sites = "—"; }),
    api("/v1/databases").then((d) => { state.counts.databases = (d.items || []).filter((x) => x.installed).length; })
      .catch(() => { state.counts.databases = "—"; }),
  ];
  await Promise.all(jobs);
}

async function refreshOverview() {
  try { renderOverview(await api("/v1/status")); } catch { /* 下一轮再试 */ }
}

/* ---------- 网站 ---------- */

const kindLabel = {static: "静态", php: "PHP", proxy: "反向代理"};

function siteDomainText(item) {
  const domains = item.domains || [];
  const main = domains[0] || "";
  const extra = domains.length > 1 ? `<div class="domain-sub">等 ${domains.length} 个域名</div>` : "";
  const path = item.resolved_document_root
    ? `<div class="path-sub" title="${esc(item.resolved_document_root)}">${esc(item.resolved_document_root)}</div>`
    : "";
  return `<span class="domain-main">${esc(item.label ? item.label + " · " : "")}${esc(main)}</span>${extra}${path}`;
}

function renderSites(items) {
  state.siteItems = items;
  const shown = state.siteKind === "all" ? items : items.filter((item) => item.kind === state.siteKind);
  const body = $("sites-body");
  const emptyBox = $("sites-empty");
  emptyBox.classList.toggle("hidden", shown.length > 0);
  emptyBox.textContent = state.siteKind === "all"
    ? "还没有网站，点右上角「新建网站」创建第一个。"
    : `${kindLabel[state.siteKind] || state.siteKind} 类型下还没有网站。`;
  body.innerHTML = shown.map((item) => `<tr data-provider="${esc(item.provider)}" data-id="${esc(item.id)}">
    <td>${siteDomainText(item)}</td>
    <td>${kindLabel[item.kind] || esc(item.kind)}</td>
    <td>${esc(item.provider)}</td>
    <td>${item.enabled ? '<span class="badge ok">运行</span>' : '<span class="badge off">已停用</span>'}</td>
    <td>${item.tls ? (() => {
      let days = "";
      if (item.tls_expires_at) {
        const left = Math.floor((new Date(item.tls_expires_at) - Date.now()) / 86400000);
        days = left < 0 ? '<span class="badge warn">已过期</span>'
          : `<span class="domain-sub">剩 ${left} 天${left < 30 ? " · 即将到期" : ""}${item.tls_issuer ? " · " + esc(item.tls_issuer) + " 签发" : ""}</span>`;
      }
      return `
      <span class="badge ok">HTTPS</span>
      ${item.tls_type === "acme" ? '<span class="badge info" title="面板自动续期">自动续期</span>' : ""}
      ${days}`;
    })() : '<span class="badge off">HTTP</span>'}</td>
    <td class="ops">
      <button class="btn small ghost" data-act="folder" title="在文件模块打开站点目录">目录</button>
      <button class="btn small ghost" data-act="toggle">${item.enabled ? "停用" : "启用"}</button>
      <button class="btn small ghost" data-act="config">配置</button>
      <button class="btn small ghost" data-act="cert">证书</button>
      <button class="btn small ghost danger" data-act="delete">删除</button>
    </td>
  </tr>`).join("");
}

async function loadSites() {
  try {
    const data = await api("/v1/sites");
    renderSites(data.items || []);
    state.counts.sites = (data.items || []).length;
  } catch (error) {
    state.siteItems = [];
    $("sites-body").innerHTML = `<tr><td colspan="6" class="empty">${esc(error.message)}</td></tr>`;
  }
}

$("site-tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("button.tab");
  if (!tab) return;
  state.siteKind = tab.dataset.kind;
  document.querySelectorAll("#site-tabs .tab").forEach((t) => t.classList.toggle("active", t === tab));
  renderSites(state.siteItems);
});

$("sites-body").addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-act]");
  if (!button) return;
  const row = button.closest("tr");
  const provider = row.dataset.provider, id = row.dataset.id, act = button.dataset.act;
  if (act === "toggle") {
    const enable = button.textContent === "启用";
    try {
      await api(`/v1/sites/${provider}/${id}`, {method: "PATCH", body: {enabled: enable}});
      loadSites();
    } catch (error) { confirmBox("操作失败", error.message, null); }
  } else if (act === "config") {
    openConfig(provider, id);
  } else if (act === "folder") {
    const item = state.siteItems.find((s) => s.provider === provider && s.id === id);
    const target = (item && (item.resolved_document_root || item.root)) || "/www/seraphim";
    state.filesPath = target;
    document.querySelector('.nav-item[data-page="files"]').click();
  } else if (act === "cert") {
    openCertModal(provider, id);
  } else if (act === "delete") {
    confirmBox("删除网站", `确定删除 ${id}？网站配置与证书会被移除，站点目录保留。`, async () => {
      try { await api(`/v1/sites/${provider}/${id}`, {method: "DELETE"}); loadSites(); }
      catch (error) { confirmBox("删除失败", error.message, null); }
    });
  }
});

/* 证书部署弹窗：粘贴证书与私钥，保存即部署 */
async function openCertModal(provider, id) {
  state.certTarget = {provider, id};
  const item = state.siteItems.find((s) => s.provider === provider && s.id === id);
  $("cert-title").textContent = `证书部署 — ${id}`;
  const status = $("cert-status");
  if (item && item.tls) {
    const badge = item.tls_type === "acme"
      ? '<span class="badge ok">HTTPS 已启用 · 面板自动续期</span>'
      : '<span class="badge ok">HTTPS 已启用</span>';
    status.innerHTML = `
      <span class="k">当前状态</span><span class="v">${badge}</span>
      <span class="k">覆盖域名</span><span class="v">${esc((item.tls_domains || item.domains || []).join(", "))}</span>
      <span class="k">签发者</span><span class="v">${esc(item.tls_issuer || "—")}</span>
      <span class="k">剩余有效期</span><span class="v">${(() => {
        if (!item.tls_expires_at) return "—";
        const left = Math.floor((new Date(item.tls_expires_at) - Date.now()) / 86400000);
        return left < 0 ? "已过期" : `${left} 天（${esc(item.tls_expires_at.slice(0, 10))} 到期）`;
      })()}</span>`;
  } else {
    status.innerHTML = `<span class="k">当前状态</span><span class="v"><span class="badge off">HTTP（未部署证书）</span></span>`;
  }
  $("cert-crt").value = "";
  $("cert-key").value = "";
  setMsg($("cert-msg"), "");
  openModal("cert-modal");
  /* 当前已部署证书：详情 + PEM 原文（异步加载，弹窗先开不等人） */
  $("cert-current-box").classList.add("hidden");
  $("cert-current").textContent = "";
  $("cert-current-summary").textContent = "读取中……";
  try {
    const doc = await api(`/v1/sites/${provider}/${id}/certificate`);
    const sourceLabel = doc.source === "external" ? "外部证书"
      : doc.source === "acme" || doc.auto_renew ? "面板在线签发" : "粘贴上传";
    $("cert-current-summary").textContent = doc.tls && doc.certificate
      ? `${sourceLabel} · ${esc(doc.issuer || "未知签发者")} · 剩余 ${Math.max(0, Math.floor((new Date(doc.expires_at) - Date.now()) / 86400000))} 天 · 点击展开 PEM`
      : "站点尚未部署证书，粘贴或在线签发后这里会显示详情";
    if (doc.tls && doc.certificate) {
      /* 证书原文直接回填进输入框，一眼可见、可直接复制；想换证书整个覆盖粘贴即可 */
      $("cert-crt").value = doc.certificate;
      $("cert-crt").placeholder = "当前证书已回填，如需更换请直接覆盖粘贴新证书（fullchain）";
      $("cert-current").textContent = doc.certificate;
      $("cert-current-box").classList.remove("hidden");
    } else {
      $("cert-crt").placeholder = "-----BEGIN CERTIFICATE-----\n...证书链（fullchain）...\n-----END CERTIFICATE-----";
      $("cert-current-box").classList.remove("hidden");
    }
  } catch (error) {
    $("cert-current-summary").textContent = "当前证书信息读取失败：" + error.message;
    $("cert-current-box").classList.remove("hidden");
  }
}

$("cert-go").addEventListener("click", async () => {
  const target = state.certTarget;
  if (!target) return;
  const certificate = $("cert-crt").value;
  const privateKey = $("cert-key").value;
  if (!certificate.includes("BEGIN CERTIFICATE") || !privateKey.includes("PRIVATE KEY")) {
    setMsg($("cert-msg"), "请粘贴完整的 PEM 证书与私钥。", false);
    return;
  }
  const button = $("cert-go");
  button.disabled = true;
  try {
    setMsg($("cert-msg"), "部署中……", true);
    await api(`/v1/sites/${target.provider}/${target.id}/certificate`,
      {method: "POST", body: {mode: "upload", certificate, private_key: privateKey}});
    closeModal("cert-modal");
    confirmBox("证书已部署", `「${target.id}」的证书已部署，HTTPS 已启用。`, () => loadSites());
  } catch (error) {
    setMsg($("cert-msg"), error.message, false);
  }
  button.disabled = false;
});

/* 在线签发（Let's Encrypt HTTP-01），签发后面板自动续期 */
$("cert-acme").addEventListener("click", async () => {
  const target = state.certTarget;
  if (!target) return;
  const button = $("cert-acme");
  button.disabled = true;
  try {
    setMsg($("cert-msg"), "正在向 Let's Encrypt 申请证书，HTTP-01 验证需要十几秒到几分钟……", true);
    await api(`/v1/sites/${target.provider}/${target.id}/certificate`,
      {method: "POST", body: {mode: "acme", email: $("cert-email").value.trim()}});
    closeModal("cert-modal");
    confirmBox("证书已签发", `「${target.id}」的证书已在线签发并部署，HTTPS 已启用；面板会自动续期。`, () => loadSites());
  } catch (error) {
    setMsg($("cert-msg"), error.message, false);
  }
  button.disabled = false;
});

/* 新建网站 */
$("new-site-btn").addEventListener("click", () => {
  $("site-label").value = "";
  $("site-domains").value = "";
  $("site-upstream").value = "";
  setMsg($("site-msg"), "");
  openModal("site-modal");
});
$("site-kind").addEventListener("change", () => {
  $("site-upstream-field").classList.toggle("hidden", $("site-kind").value !== "proxy");
});
$("site-create").addEventListener("click", async () => {
  const domains = $("site-domains").value.split("\n").map((s) => s.trim()).filter(Boolean);
  const body = {
    provider: $("site-provider").value,
    kind: $("site-kind").value,
    domains,
    label: $("site-label").value.trim(),
  };
  if (body.kind === "proxy") body.upstream = $("site-upstream").value.trim();
  if (!body.label) delete body.label;
  try {
    await api("/v1/sites", {method: "POST", body});
    closeModal("site-modal");
    loadSites();
  } catch (error) { setMsg($("site-msg"), error.message, false); }
});

/* 站点配置编辑 */
async function openConfig(provider, id) {
  state.configTarget = {provider, id};
  state.dbConfigEngine = "";
  $("config-title").textContent = `站点配置 — ${id}`;
  setMsg($("config-msg"), "");
  const editor = $("config-editor");
  editor.value = "";
  editor.disabled = true;
  $("config-custom-badge").classList.remove("hidden");
  $("config-reset").disabled = false;
  openModal("config-modal");
  try {
    const doc = await api(`/v1/sites/${provider}/${id}/config`);
    editor.value = doc.content || "";
    editor.disabled = !doc.editable;
    $("config-custom-badge").classList.toggle("hidden", !doc.custom);
    $("config-reset").disabled = !doc.custom;
    if (!doc.enabled) setMsg($("config-msg"), "网站已停用：先启用网站再修改配置。", false);
  } catch (error) { setMsg($("config-msg"), error.message, false); }
}

/* 数据库配置编辑：复用站点配置的模态框 */
async function openDbConfig(engine) {
  state.dbConfigEngine = engine;
  $("config-title").textContent = `数据库配置 — ${engine}`;
  setMsg($("config-msg"), "");
  const editor = $("config-editor");
  editor.value = "";
  editor.disabled = true;
  $("config-custom-badge").classList.add("hidden");
  $("config-reset").disabled = true;
  openModal("config-modal");
  try {
    const doc = await api(`/v1/databases/${engine}/config`);
    editor.value = doc.content || "";
    editor.disabled = false;
    $("config-title").textContent = `数据库配置 — ${doc.path}`;
  } catch (error) { setMsg($("config-msg"), error.message, false); }
}

$("config-save").addEventListener("click", async () => {
  if (state.dbConfigEngine) {
    const engine = state.dbConfigEngine;
    try {
      await api(`/v1/databases/${engine}/config`,
        {method: "POST", body: {content: $("config-editor").value}});
      setMsg($("config-msg"), "已保存并重启服务。", true);
      setTimeout(() => { closeModal("config-modal"); loadDatabases(); }, 700);
    } catch (error) { setMsg($("config-msg"), error.message, false); }
    return;
  }
  const target = state.configTarget;
  if (!target) return;
  try {
    await api(`/v1/sites/${target.provider}/${target.id}/config`,
      {method: "PUT", body: {content: $("config-editor").value}});
    setMsg($("config-msg"), "已保存并重载服务。", true);
    $("config-custom-badge").classList.remove("hidden");
    $("config-reset").disabled = false;
  } catch (error) { setMsg($("config-msg"), error.message, false); }
});

$("config-reset").addEventListener("click", () => {
  const target = state.configTarget;
  if (!target) return;
  confirmBox("恢复自动生成",
    "人工修改会被丢弃，配置按网站设置重新生成。确定继续？", async () => {
      try {
        const doc = await api(`/v1/sites/${target.provider}/${target.id}/config/reset`, {method: "POST"});
        $("config-editor").value = doc.content || "";
        $("config-custom-badge").classList.add("hidden");
        $("config-reset").disabled = true;
        setMsg($("config-msg"), "已恢复为自动生成的配置。", true);
      } catch (error) { setMsg($("config-msg"), error.message, false); }
    });
});

/* ---------- 数据库 ---------- */

const sqlEngines = new Set(["mysql", "mariadb", "postgresql"]);
const kvEngines = new Set(["redis", "valkey"]);
const kvLevelLabel = {read: "只读", readwrite: "读写", admin: "管理员"};

function dbStatusBadge(db) {
  if (!db.installed) return '<span class="badge off">未安装</span>';
  return db.running ? '<span class="badge ok">运行中</span>' : '<span class="badge danger">已停止</span>';
}

function renderDatabases(items) {
  state.dbItems = items;
  // 选中的引擎还在就保持，否则落到第一个已安装的（没有就第一个）。
  if (!items.some((db) => db.id === state.dbTab)) {
    const installed = items.find((db) => db.installed);
    state.dbTab = installed ? installed.id : (items[0] ? items[0].id : "");
  }
  $("db-tabs").innerHTML = items.map((db) => {
    const dot = !db.installed ? '<span class="badge off">未安装</span>'
      : db.running ? '<span class="badge ok">运行</span>' : '<span class="badge danger">停止</span>';
    return `<button class="tab${db.id === state.dbTab ? " active" : ""}" data-engine="${esc(db.id)}">${esc(db.name)} ${dot}</button>`;
  }).join("");
  const current = items.find((db) => db.id === state.dbTab);
  if (!current) { $("db-info").innerHTML = ""; $("db-detail").innerHTML = ""; return; }

  const isKV = kvEngines.has(current.id);
  const auth = current.auth_state === "configured" ? '<span class="badge ok">已设密码</span>'
    : isKV && current.installed ? '<span class="badge warn">无密码</span>'
    : `<span class="badge off">${esc(current.auth_state || "—")}</span>`;
  const svcOps = current.installed ? `
      <span class="k">操作</span><span class="v svc-ops">
        <button class="btn small ghost" data-act="db-svc" data-action="start"${current.running ? " disabled" : ""}>启动</button>
        <button class="btn small ghost" data-act="db-svc" data-action="stop"${current.running ? "" : " disabled"}>停止</button>
        <button class="btn small ghost" data-act="db-svc" data-action="restart">重启</button>
      </span>` : "";
  $("db-info").innerHTML = `
    <div class="kv">
      <span class="k">引擎</span><span class="v">${esc(current.name)}${current.version ? " · " + esc(current.version) : ""}</span>
      <span class="k">端口</span><span class="v">${current.port || "—"}</span>
      <span class="k">状态</span><span class="v">${dbStatusBadge(current)}</span>
      <span class="k">认证</span><span class="v">${auth}</span>
      <span class="k">管理方式</span><span class="v">${current.manage_users ? (isKV ? "面板托管（ACL 账户 / 配置文件）" : "面板托管（库 / 用户 / 权限）") : "面板仅监控运行状态"}</span>
      ${svcOps}
    </div>`;
  if (!current.installed) {
    $("db-detail").innerHTML = '<div class="card"><p>此引擎尚未安装。到「软件商店」安装后即可在这里管理。</p></div>';
    return;
  }
  if (!current.manage_users) {
    $("db-detail").innerHTML = '<div class="card"><p class="muted">面板未托管此引擎的账户与库管理，仅展示运行状态。</p></div>';
    return;
  }
  $("db-detail").innerHTML = isKV ? `
    <div class="card">
      <h3>默认账户（default）</h3>
      <p class="muted">Redis/Valkey 通过 ACL 管理账户。default 是内置账户，密码由面板托管。</p>
      <div class="toolbar">
        <button class="btn small ghost" data-act="kv-default-pw">查看 default 密码</button>
        <button class="btn small ghost" data-kvpw="${esc(current.id)}">${current.auth_state === "configured" ? "更换 default 密码" : "设置 default 密码"}</button>
      </div>
      <div id="kv-default-pw" class="num"></div>
    </div>
    <div class="card">
      <h3>ACL 账户</h3>
      <div class="inline-form" style="margin-bottom:12px">
        <input id="kv-user-name" type="text" placeholder="账户名">
        <select id="kv-user-level" style="padding:8px 11px;border-radius:9px;border:1px solid var(--border);background:var(--bg-input);color:var(--text)">
          <option value="read">只读</option><option value="readwrite">读写</option><option value="admin">管理员</option>
        </select>
        <button class="btn small primary" data-act="kv-user-create">新建账户</button>
      </div>
      <div class="form-msg" id="kv-msg"></div>
      <div id="kv-users"></div>
    </div>
    ${dbConfigCardHTML}` : `
    <div class="card">
      <h3>数据库（库）</h3>
      <div class="inline-form" style="margin-bottom:12px">
        <input id="sql-db-name" type="text" placeholder="库名">
        <input id="sql-db-user" type="text" placeholder="同时创建的账户（可选）">
        <select id="sql-db-level" style="padding:8px 11px;border-radius:9px;border:1px solid var(--border);background:var(--bg-input);color:var(--text)">
          <option value="readwrite">读写</option><option value="read">只读</option>
        </select>
        <button class="btn small primary" data-act="sql-db-create">新建库</button>
      </div>
      <div class="form-msg" id="sql-db-msg"></div>
      <div id="sql-dbs"></div>
    </div>
    <div class="card">
      <h3>账户（用户 / 密码 / 权限）</h3>
      <div class="inline-form" style="margin-bottom:12px">
        <input id="sql-user-name" type="text" placeholder="账户名">
        <button class="btn small primary" data-act="sql-user-create">新建账户</button>
      </div>
      <div class="form-msg" id="sql-user-msg"></div>
      <div id="sql-users"></div>
    </div>
    <div class="card">
      <h3>配置文件</h3>
      <p class="muted">直接编辑主配置文件（my.cnf / postgresql.conf）。保存会自动重启服务；若配置错误导致启动失败，会自动回滚旧配置并恢复运行。</p>
      <button class="btn small primary" data-act="db-config">编辑配置</button>
    </div>
    <div class="card">
      <h3>自动备份</h3>
      <div id="db-backup"><span class="muted">加载中……</span></div>
    </div>`;
  loadDbDetail(current);
}

async function loadDbDetail(db) {
  if (kvEngines.has(db.id)) {
    try {
      const [acl, cred] = await Promise.all([
        api(`/v1/databases/${db.id}/acl`),
        api(`/v1/databases/${db.id}/acl/credential`).catch(() => null),
      ]);
      renderKVUsers(db.id, acl);
      $("kv-default-pw").textContent = cred ? `default 当前密码：${cred.password}` : "default 尚未设置密码（实例可无密码直连）";
    } catch (error) { $("kv-users").innerHTML = `<div class="empty">${esc(error.message)}</div>`; }
    return;
  }
  try {
    const [catalog, grantsDoc, backupDoc] = await Promise.all([
      api(`/v1/databases/${db.id}/catalog`),
      api(`/v1/databases/${db.id}/grants`).catch(() => ({items: []})),
      api(`/v1/databases/${db.id}/backup`).catch(() => null),
    ]);
    renderSQLDatabases(db.id, catalog.databases || []);
    renderSQLUsers(db.id, catalog.users || [], grantsDoc.items || []);
    if (backupDoc) renderDbBackup(db.id, backupDoc);
  } catch (error) {
    $("sql-dbs").innerHTML = `<div class="empty">${esc(error.message)}</div>`;
    $("sql-users").innerHTML = "";
  }
}

/* 自动备份卡片 */
function renderDbBackup(engine, doc) {
  const files = (doc.files || []).map((f) => `<tr>
    <td><span class="domain-main">${esc(f.database)}</span></td>
    <td class="num">${(f.size / 1024).toFixed(1)} KB</td>
    <td>${esc((f.created || "").replace("T", " ").replace("Z", " UTC"))}</td>
    <td class="ops"><button class="btn small ghost" data-act="backup-download" data-db="${esc(f.database)}" data-name="${esc(f.name)}">下载</button></td>
  </tr>`).join("");
  const mode = doc.mode === "interval" ? "interval" : "daily";
  $("db-backup").innerHTML = `
    <div class="inline-form" style="margin-bottom:10px">
      <select id="backup-enabled" style="padding:8px 11px;border-radius:9px;border:1px solid var(--border);background:var(--bg-input);color:var(--text)">
        <option value="on"${doc.enabled ? " selected" : ""}>开启自动备份</option>
        <option value="off"${doc.enabled ? "" : " selected"}>关闭</option>
      </select>
      <select id="backup-mode" style="padding:8px 11px;border-radius:9px;border:1px solid var(--border);background:var(--bg-input);color:var(--text)">
        <option value="daily"${mode === "daily" ? " selected" : ""}>每天固定时刻</option>
        <option value="interval"${mode === "interval" ? " selected" : ""}>每隔 N 小时</option>
      </select>
      <input id="backup-time" type="text" value="${esc(doc.time || "03:00")}" placeholder="03:00" class="${mode === "daily" ? "" : "hidden"}" style="width:90px">
      <input id="backup-interval" type="number" min="1" max="720" value="${doc.interval || 24}" class="${mode === "interval" ? "" : "hidden"}" style="width:90px">
      <input id="backup-keep" type="number" min="1" max="100" value="${doc.keep || 7}" title="保留份数" style="width:80px">
      <button class="btn small primary" data-act="backup-save">保存</button>
      <button class="btn small ghost" data-act="backup-run">立即备份</button>
    </div>
    <p class="muted small">保留份数：每个库保留最新 N 份，超出自动清理。${doc.last_run ? `上次备份：${esc(doc.last_run.replace("T", " ").replace("Z", " UTC"))}。` : "尚未运行过。"}备份文件存放于 <code class="mono">/www/seraphim/backup/databases/${esc(engine)}/</code>，也可在「文件」模块浏览。</p>
    <div class="form-msg" id="backup-msg"></div>
    <div class="table-wrap"><table class="table">
      <thead><tr><th>库</th><th>大小</th><th>时间</th><th class="ops">操作</th></tr></thead>
      <tbody>${files || `<tr><td colspan="4" class="empty">还没有备份文件</td></tr>`}</tbody>
    </table></div>`;
}

function renderKVUsers(engine, acl) {
  const rows = (acl.users || []).map((u) => `<tr>
    <td><span class="domain-main">${esc(u.name)}</span></td>
    <td>${u.enabled ? '<span class="badge ok">启用</span>' : '<span class="badge off">禁用</span>'}</td>
    <td><span class="badge info">${kvLevelLabel[u.level] || esc(u.level)}</span></td>
    <td class="ops">
      <button class="btn small ghost" data-act="kv-pw" data-name="${esc(u.name)}">密码</button>
      <button class="btn small ghost" data-act="kv-reset" data-name="${esc(u.name)}">重置</button>
      ${u.name === "default" ? "" : `<button class="btn small ghost" data-act="kv-toggle" data-name="${esc(u.name)}" data-enabled="${u.enabled ? "1" : ""}">${u.enabled ? "禁用" : "启用"}</button>
      <button class="btn small ghost danger" data-act="kv-del" data-name="${esc(u.name)}">删除</button>`}
    </td>
  </tr>`).join("");
  $("kv-users").innerHTML = `<div class="table-wrap"><table class="table">
    <thead><tr><th>账户</th><th>状态</th><th>权限级别</th><th class="ops">操作</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="4" class="empty">没有账户</td></tr>`}</tbody>
  </table></div>
  ${acl.persistent ? '<p class="muted small" style="margin-top:8px">ACL 配置已持久化，重启不丢。</p>'
    : '<p class="muted small" style="margin-top:8px">⚠ ACL 配置未持久化，服务重启后会丢失；设置密码时会自动处理。</p>'}`;
}

const dbConfigCardHTML = `
    <div class="card">
      <h3>配置文件</h3>
      <p class="muted">直接编辑主配置文件。保存会自动重启服务；若配置错误导致启动失败，会自动回滚旧配置并恢复运行。</p>
      <button class="btn small primary" data-act="db-config">编辑配置</button>
    </div>`;

function renderSQLDatabases(engine, databases) {
  // 系统库只在引擎内部有意义，界面上直接不显示。
  const systemDatabases = new Set([
    "information_schema", "performance_schema", "mysql", "sys",
    "postgres", "template0", "template1",
  ]);
  const visible = databases.filter((name) => !systemDatabases.has(name));
  const rows = visible.map((name) => `<tr>
    <td><span class="domain-main">${esc(name)}</span></td>
    <td class="ops"><button class="btn small ghost danger" data-act="sql-db-del" data-name="${esc(name)}">删除</button></td>
  </tr>`).join("");
  $("sql-dbs").innerHTML = `<div class="table-wrap"><table class="table">
    <thead><tr><th>库名</th><th class="ops">操作</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="2" class="empty">没有数据库</td></tr>`}</tbody>
  </table></div>`;
}

function renderSQLUsers(engine, users, grants) {
  const grantMap = {};
  grants.forEach((g) => { grantMap[g.user + "@" + (g.host || "")] = g.grants || []; });
  const rows = users.map((u) => {
    const key = u.name + "@" + (u.host || "");
    const lines = (grantMap[key] && grantMap[key].length) ? grantMap[key]
      : ((grantMap[u.name + "@"] && grantMap[u.name + "@"].length) ? grantMap[u.name + "@"] : ["（权限未知）"]);
    const grantHTML = lines.map((line) => `<div class="grant-line" title="${esc(line)}">${esc(line)}</div>`).join("");
    return `<tr>
      <td><span class="domain-main">${esc(u.name)}</span></td>
      <td class="num">${esc(u.host || "—")}</td>
      <td><span class="pw-cell" id="pw-${esc(u.name)}@${esc(u.host || "")}"><button class="btn small ghost" data-act="sql-pw" data-name="${esc(u.name)}">查看</button></span></td>
      <td>${grantHTML}</td>
      <td class="ops">
        <button class="btn small ghost" data-act="sql-reset" data-name="${esc(u.name)}">重置密码</button>
        ${["root", "postgres", "mysql", "mariadb"].includes(u.name) ? "" : `<button class="btn small ghost danger" data-act="sql-user-del" data-name="${esc(u.name)}">删除</button>`}
      </td>
    </tr>`;
  }).join("");
  $("sql-users").innerHTML = `<div class="table-wrap"><table class="table">
    <thead><tr><th>账户</th><th>主机</th><th>密码</th><th>权限</th><th class="ops">操作</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="5" class="empty">没有账户</td></tr>`}</tbody>
  </table></div>`;
}

async function loadDatabases() {
  try {
    const data = await api("/v1/databases");
    renderDatabases(data.items || []);
    state.counts.databases = (data.items || []).filter((x) => x.installed).length;
  } catch (error) {
    $("db-tabs").innerHTML = "";
    $("db-info").innerHTML = "";
    $("db-detail").innerHTML = `<div class="card"><div class="empty">${esc(error.message)}</div></div>`;
  }
}

$("db-tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("button.tab");
  if (!tab) return;
  state.dbTab = tab.dataset.engine;
  renderDatabases(state.dbItems);
});

/* 数据库服务启停（信息卡里的按钮） */
$("db-info").addEventListener("click", (e) => {
  const button = e.target.closest("button[data-act='db-svc']");
  if (!button || button.disabled) return;
  const engine = state.dbTab;
  const action = button.dataset.action;
  const run = async () => {
    try {
      await api(`/v1/databases/${engine}/action`, {method: "POST", body: {action}});
      loadDatabases();
    } catch (error) { confirmBox("操作失败", error.message, () => {}); }
  };
  if (action === "stop") {
    confirmBox("停止数据库", `确定停止「${engine}」？停止期间所有连接都无法访问。`, run);
  } else {
    run();
  }
});

async function revealPassword(container, path) {
  try {
    const doc = await api(path);
    container.innerHTML = `<span class="num" style="color:var(--accent);cursor:pointer" title="点击隐藏">${esc(doc.password)}</span>`;
    container.firstElementChild.addEventListener("click", () => {
      container.innerHTML = '<button class="btn small ghost">查看</button>';
    });
  } catch (error) { container.innerHTML = `<span class="muted small">${esc(error.message)}</span>`; }
}

$("db-detail").addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-act], button[data-kvpw]");
  if (!button) return;
  const engine = state.dbTab;
  const name = button.dataset.name || "";
  const act = button.dataset.act;
  const msg = (id, text, ok) => setMsg($(id), text, ok);
  try {
    if (button.dataset.kvpw) {
      state.kvpwTarget = button.dataset.kvpw;
      $("kvpw-title").textContent = `设置 ${button.dataset.kvpw} default 账户密码`;
      $("kvpw-input").value = "";
      setMsg($("kvpw-msg"), "");
      openModal("kvpw-modal");
      return;
    }
    if (act === "backup-save") {
      const mode = $("backup-mode").value;
      const body = {
        enabled: $("backup-enabled").value === "on",
        mode,
        keep: parseInt($("backup-keep").value, 10) || 7,
      };
      if (mode === "daily") body.time = $("backup-time").value.trim() || "03:00";
      else body.interval = parseInt($("backup-interval").value, 10) || 24;
      await api(`/v1/databases/${engine}/backup`, {method: "PUT", body});
      msg("backup-msg", "备份配置已保存。", true);
      loadDbDetail(state.dbItems.find((d) => d.id === engine));
      return;
    }
    if (act === "backup-run") {
      msg("backup-msg", "备份中，大库可能需要一些时间……", true);
      const doc = await api(`/v1/databases/${engine}/backup`, {method: "POST"});
      msg("backup-msg", "备份完成：" + (doc.databases || []).join("、"), true);
      loadDbDetail(state.dbItems.find((d) => d.id === engine));
      return;
    }
    if (act === "backup-download") {
      const base = (state.settingsDoc && state.settingsDoc.data_root) || "/www/seraphim";
      const path = `${base}/backup/databases/${engine}/${button.dataset.db}/${button.dataset.name}`;
      const response = await fetch("/v1/files/content?path=" + encodeURIComponent(path),
        {headers: {"Authorization": "Bearer " + state.token}});
      if (!response.ok) throw new Error("HTTP " + response.status);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = button.dataset.name;
      link.click();
      URL.revokeObjectURL(url);
      return;
    }
    if (act === "kv-default-pw") {
      const doc = await api(`/v1/databases/${engine}/acl/credential`).catch(() => null);
      $("kv-default-pw").textContent = doc ? `default 当前密码：${doc.password}` : "default 尚未设置密码（实例可无密码直连）";
      return;
    }
    if (act === "db-config") { await openDbConfig(engine); return; }
    if (act === "kv-pw") { await revealPassword(button.parentElement, `/v1/databases/${engine}/acl/users/${encodeURIComponent(name)}:password`); return; }
    if (act === "kv-reset") {
      const doc = await api(`/v1/databases/${engine}/acl/users/${encodeURIComponent(name)}:reset`, {method: "POST"});
      confirmBox("账户密码已重置", `「${name}」的新密码：${doc.password}（只显示这一次，请妥善保存）`, () => loadDbDetail(state.dbItems.find((d) => d.id === engine)));
      return;
    }
    if (act === "kv-toggle") {
      // PUT 是整体更新，先取当前权限级别原样带回，别冲掉。
      const acl = await api(`/v1/databases/${engine}/acl`);
      const target = (acl.users || []).find((x) => x.name === name);
      await api(`/v1/databases/${engine}/acl/users/${encodeURIComponent(name)}`,
        {method: "PUT", body: {enabled: !button.dataset.enabled, level: target ? target.level : "readwrite"}});
      loadDbDetail(state.dbItems.find((d) => d.id === engine));
      return;
    }
    if (act === "kv-del") {
      confirmBox("删除账户", `确定删除 ACL 账户「${name}」？该操作立即生效。`, async () => {
        await api(`/v1/databases/${engine}/acl/users/${encodeURIComponent(name)}`, {method: "DELETE"});
        loadDbDetail(state.dbItems.find((d) => d.id === engine));
      });
      return;
    }
    if (act === "sql-pw") { await revealPassword(button.parentElement, `/v1/databases/${engine}/users/${encodeURIComponent(name)}:password`); return; }
    if (act === "sql-reset") {
      const doc = await api(`/v1/databases/${engine}/users/${encodeURIComponent(name)}:reset`, {method: "POST"});
      confirmBox("密码已重置", `「${name}」的新密码：${doc.password}（只显示这一次，请妥善保存）`, () => loadDbDetail(state.dbItems.find((d) => d.id === engine)));
      return;
    }
    if (act === "sql-user-del") {
      confirmBox("删除账户", `确定删除数据库账户「${name}」？该操作立即生效。`, async () => {
        await api(`/v1/databases/${engine}/users/${encodeURIComponent(name)}`, {method: "DELETE"});
        loadDbDetail(state.dbItems.find((d) => d.id === engine));
      });
      return;
    }
    if (act === "sql-db-del") {
      confirmBox("删除数据库", `确定删除数据库「${name}」？库内所有数据都会丢失，无法恢复。`, async () => {
        await api(`/v1/databases/${engine}/databases/${encodeURIComponent(name)}`, {method: "DELETE"});
        loadDbDetail(state.dbItems.find((d) => d.id === engine));
      });
      return;
    }
    if (act === "kv-user-create") {
      const newName = $("kv-user-name").value.trim();
      const level = $("kv-user-level").value;
      if (!newName) { msg("kv-msg", "请填写账户名。", false); return; }
      const doc = await api(`/v1/databases/${engine}/acl/users`, {method: "POST", body: {name: newName, level}});
      confirmBox("账户已创建", `「${newName}」的新密码：${doc.password}（只显示这一次，请妥善保存）`, () => loadDbDetail(state.dbItems.find((d) => d.id === engine)));
      return;
    }
    if (act === "sql-db-create") {
      const newName = $("sql-db-name").value.trim();
      const user = $("sql-db-user").value.trim();
      const level = $("sql-db-level").value;
      if (!newName) { msg("sql-db-msg", "请填写库名。", false); return; }
      const doc = await api(`/v1/databases/${engine}/databases`, {method: "POST", body: {name: newName, user, level}});
      const text = doc && doc.password
        ? `库「${newName}」已创建；账户「${user}」密码：${doc.password}（只显示这一次）`
        : `库「${newName}」已创建。`;
      confirmBox("创建成功", text, () => loadDbDetail(state.dbItems.find((d) => d.id === engine)));
      return;
    }
    if (act === "sql-user-create") {
      const newName = $("sql-user-name").value.trim();
      if (!newName) { msg("sql-user-msg", "请填写账户名。", false); return; }
      const doc = await api(`/v1/databases/${engine}/users`, {method: "POST", body: {name: newName}});
      confirmBox("账户已创建", `「${newName}」的新密码：${doc.password}（只显示这一次，请妥善保存）`, () => loadDbDetail(state.dbItems.find((d) => d.id === engine)));
      return;
    }
  } catch (error) {
    if (act === "kv-user-create") msg("kv-msg", error.message, false);
    else if (act === "sql-db-create") msg("sql-db-msg", error.message, false);
    else if (act === "sql-user-create") msg("sql-user-msg", error.message, false);
    else confirmBox("操作失败", error.message, () => {});
  }
});

/* 备份模式切换：每天时刻 / 每隔 N 小时 */
$("db-detail").addEventListener("change", (e) => {
  if (e.target.id !== "backup-mode") return;
  const intervalMode = e.target.value === "interval";
  $("backup-time").classList.toggle("hidden", intervalMode);
  $("backup-interval").classList.toggle("hidden", !intervalMode);
});

$("kvpw-save").addEventListener("click", async () => {
  if (!state.kvpwTarget) return;
  const password = $("kvpw-input").value;
  if (password.length < 8) { setMsg($("kvpw-msg"), "密码至少 8 个字符。", false); return; }
  try {
    await api(`/v1/databases/${state.kvpwTarget}/acl/default-password`,
      {method: "POST", body: {password}});
    setMsg($("kvpw-msg"), "密码已设置并持久化。", true);
    setTimeout(() => { closeModal("kvpw-modal"); loadDatabases(); }, 800);
  } catch (error) { setMsg($("kvpw-msg"), error.message, false); }
});

/* ---------- 文件管理 ---------- */

function fileIcon(entry) {
  return entry.kind === "directory" ? "📁" : "📄";
}

function renderBreadcrumb(path) {
  const crumb = $("file-breadcrumb");
  const parts = path.split("/").filter(Boolean);
  let html = `<a data-path="/">/</a>`;
  let current = "";
  for (const part of parts) {
    current += "/" + part;
    html += `<span class="sep">/</span><a data-path="${esc(current)}">${esc(part)}</a>`;
  }
  crumb.innerHTML = html;
  crumb.querySelectorAll("a[data-path]").forEach((a) => {
    a.addEventListener("click", () => loadFiles(a.dataset.path));
  });
}

function renderFiles(doc) {
  const body = $("files-body");
  const entries = doc.entries || [];
  $("files-empty").classList.toggle("hidden", entries.length > 0);
  body.innerHTML = entries.map((entry) => `<tr data-path="${esc(entry.path)}" data-kind="${esc(entry.kind)}">
    <td><span class="file-icon">${fileIcon(entry)}</span><span class="${entry.kind === "directory" ? "dir-name" : ""}">${esc(entry.name)}</span></td>
    <td class="num">${entry.kind === "directory" ? "—" : fmtBytes(entry.size_bytes)}</td>
    <td class="num">${esc(entry.permissions)}</td>
    <td class="num">${esc(entry.owner)}:${esc(entry.group)}</td>
    <td class="num">${esc(fmtTime(entry.modified_at))}</td>
    <td class="ops">
      ${entry.kind === "directory"
        ? `<button class="btn small ghost" data-act="open">打开</button>`
        : `<button class="btn small ghost" data-act="edit">编辑</button>
           <button class="btn small ghost" data-act="download">下载</button>`}
      <button class="btn small ghost" data-act="perm">权限</button>
      <button class="btn small ghost" data-act="rename">重命名</button>
      <button class="btn small ghost danger" data-act="delete">删除</button>
    </td>
  </tr>`).join("");
}

async function loadFiles(path) {
  path = path || state.filesPath;
  try {
    const doc = await api("/v1/files?path=" + encodeURIComponent(path));
    state.filesPath = doc.path || path;
    $("file-path-input").value = state.filesPath;
    renderBreadcrumb(state.filesPath);
    renderFiles(doc);
  } catch (error) {
    $("files-body").innerHTML = `<tr><td colspan="6" class="empty">${esc(error.message)}</td></tr>`;
  }
}

$("file-go").addEventListener("click", () => loadFiles($("file-path-input").value.trim()));
$("file-path-input").addEventListener("keydown", (e) => { if (e.key === "Enter") loadFiles($("file-path-input").value.trim()); });

$("files-body").addEventListener("click", async (e) => {
  const openDir = e.target.closest(".dir-name");
  if (openDir) { loadFiles(openDir.closest("tr").dataset.path); return; }
  const button = e.target.closest("button[data-act]");
  if (!button) return;
  const row = button.closest("tr");
  const path = row.dataset.path, kind = row.dataset.kind, act = button.dataset.act;
  if (act === "open") {
    loadFiles(path);
  } else if (act === "edit") {
    openFileEditor(path);
  } else if (act === "download") {
    try {
      const response = await fetch("/v1/files/content?path=" + encodeURIComponent(path),
        {headers: {"Authorization": "Bearer " + state.token}});
      if (!response.ok) throw new Error("HTTP " + response.status);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = path.split("/").pop();
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) { confirmBox("下载失败", error.message, null); }
  } else if (act === "perm") {
    const cells = row.querySelectorAll("td");
    const curPerm = (cells[2].textContent || "").trim();
    const ownerCell = (cells[3].textContent || "").trim();
    const sep = ownerCell.indexOf(":");
    const curOwner = sep >= 0 ? ownerCell.slice(0, sep).trim() : "";
    const curGroup = sep >= 0 ? ownerCell.slice(sep + 1).trim() : "";
    const fields = [
      {key: "permissions", label: "权限（八进制，如 0644 / 0755）", value: curPerm || "0644"},
      {key: "owner", label: `属主（留空保持 ${curOwner || "不变"}）`, value: curOwner, placeholder: curOwner || "sera"},
      {key: "group", label: `属组（留空保持 ${curGroup || "不变"}）`, value: curGroup, placeholder: curGroup || "sera"},
    ];
    if (kind === "directory") {
      fields.push({key: "scope", label: "应用到目录时", options: [
        {value: "entry", label: "仅此目录本身"},
        {value: "recursive", label: "递归全部子项（含子文件与子目录）"},
      ]});
    }
    promptBox("权限 — " + path, fields, async (v) => {
      const perm = v.permissions.trim().replace(/^0+(\d)/, "0$1");
      if (!/^[0-7]{3,4}$/.test(perm)) { confirmBox("权限修改失败", "权限格式不正确，请填 3-4 位八进制数字，例如 0644。", null); return false; }
      try {
        await api("/v1/files", {method: "POST", body:
          {operation: "chmod", path, permissions: perm, recursive: v.scope === "recursive"}});
        const owner = v.owner.trim(), group = v.group.trim();
        if ((owner && owner !== curOwner) || (group && group !== curGroup)) {
          await api("/v1/files", {method: "POST", body:
            {operation: "chown", path, owner, group, recursive: v.scope === "recursive"}});
        }
        loadFiles(state.filesPath);
      } catch (error) { confirmBox("权限修改失败", error.message, null); }
    }, "保存");
  } else if (act === "rename") {
    promptBox("重命名", [{key: "name", label: "新名称", value: path.split("/").pop()}], async (v) => {
      const name = v.name.trim();
      if (!name || name === path.split("/").pop()) return false;
      try {
        await api("/v1/files", {method: "POST", body:
          {operation: "rename", path, destination: state.filesPath + "/" + name}});
        loadFiles(state.filesPath);
      } catch (error) { confirmBox("重命名失败", error.message, null); }
    });
  } else if (act === "delete") {
    confirmBox("删除", `确定删除 ${path}${kind === "directory" ? " 及其全部内容" : ""}？`, async () => {
      try {
        await api(`/v1/files?path=${encodeURIComponent(path)}&recursive=${kind === "directory"}`, {method: "DELETE"});
        loadFiles(state.filesPath);
      } catch (error) { confirmBox("删除失败", error.message, null); }
    }, "删除");
  }
});

function openFileEditor(path) {
  $("file-title").textContent = "编辑 — " + path;
  setMsg($("file-msg"), "");
  $("file-editor").value = "";
  $("file-editor").disabled = true;
  state.fileTarget = path;
  openModal("file-modal");
  api("/v1/files/content?path=" + encodeURIComponent(path))
    .then((text) => {
      $("file-editor").value = typeof text === "string" ? text : JSON.stringify(text, null, 2);
      $("file-editor").disabled = false;
    })
    .catch((error) => setMsg($("file-msg"), error.message, false));
}

$("file-save").addEventListener("click", async () => {
  if (!state.fileTarget) return;
  try {
    await api("/v1/files/content?path=" + encodeURIComponent(state.fileTarget) + "&overwrite=true",
      {method: "PUT", body: $("file-editor").value,
       headers: {"Content-Type": "application/octet-stream"}});
    setMsg($("file-msg"), "已保存。", true);
  } catch (error) { setMsg($("file-msg"), error.message, false); }
});

$("file-newdir-btn").addEventListener("click", () => {
  promptBox("新建文件夹", [{key: "name", label: "文件夹名称"}], async (v) => {
    const name = v.name.trim();
    if (!name) return false;
    try {
      await api("/v1/files", {method: "POST", body: {operation: "mkdir", path: state.filesPath + "/" + name}});
      loadFiles(state.filesPath);
    } catch (error) { confirmBox("创建失败", error.message, null); }
  }, "创建");
});

$("file-newfile-btn").addEventListener("click", () => {
  promptBox("新建文件", [{key: "name", label: "文件名称"}], async (v) => {
    const name = v.name.trim();
    if (!name) return false;
    try {
      await api("/v1/files/content?path=" + encodeURIComponent(state.filesPath + "/" + name),
        {method: "PUT", body: "", headers: {"Content-Type": "application/octet-stream"}});
      loadFiles(state.filesPath);
    } catch (error) { confirmBox("创建失败", error.message, null); }
  }, "创建");
});

/* ---------- 上传：单文件 / 文件夹 / 拖拽，统一走逐级建目录 + 进度反馈 ---------- */

// 单文件上传走 XHR，fetch 没有 upload 进度事件
function uploadOneXHR(file, relPath, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", "/v1/files/content?path=" + encodeURIComponent(state.filesPath + "/" + relPath) + "&overwrite=true");
    xhr.setRequestHeader("Authorization", "Bearer " + state.token);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total); };
    xhr.onload = () => {
      if (xhr.status === 401) { logout(); reject(new Error("令牌无效或已过期，请重新登录")); return; }
      if (xhr.status < 300) { resolve(); return; }
      reject(new Error(xhr.responseText && xhr.responseText.length ? xhr.responseText.slice(-200) : "HTTP " + xhr.status));
    };
    xhr.onerror = () => reject(new Error("网络错误"));
    xhr.send(file);
  });
}

async function uploadWithDirs(items) {
  // items: [{file, rel}]，rel 是相对当前目录的路径（可含子目录）
  if (!items.length) return;
  const uploadBtn = $("file-upload-btn"), folderBtn = $("file-folder-btn");
  const progressBox = $("upload-progress"), progressText = $("upload-progress-text"), progressFill = $("upload-progress-fill");
  const busy = (text) => { uploadBtn.textContent = text; folderBtn.textContent = text; };
  busy("上传中 0/" + items.length);
  // 收集需要创建的相对目录（多级），逐级 mkdir
  const relDirs = [...new Set(items.map(({rel}) =>
    rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : ""))].filter(Boolean);
  const cache = new Set();
  for (const relDir of relDirs) {
    let cur = state.filesPath;
    for (const seg of relDir.split("/").filter(Boolean)) {
      cur = cur + "/" + seg;
      if (cache.has(cur)) continue;
      cache.add(cur);
      await api("/v1/files", {method: "POST", body: {operation: "mkdir", path: cur}}).catch(() => {});
      // 已存在或失败都不阻塞：真正失败会在 PUT 报错时暴露
    }
  }
  const totalBytes = items.reduce((sum, {file}) => sum + (file.size || 0), 0);
  const fmtBytesShort = (n) => n >= (1 << 20) ? (n / (1 << 20)).toFixed(1) + "MB" : Math.max(0, Math.round(n / 1024)) + "KB";
  let ok = 0, sentBytes = 0;
  const errors = [];
  progressBox.classList.remove("hidden", "done");
  progressFill.style.width = "0%";
  for (let i = 0; i < items.length; i++) {
    const {file, rel} = items[i];
    const before = sentBytes;
    busy(`上传中 ${i + 1}/${items.length}`);
    try {
      await uploadOneXHR(file, rel, (loaded, total) => {
        const overall = before + loaded;
        const pct = totalBytes ? Math.min(100, Math.round((overall / totalBytes) * 100)) : 0;
        progressFill.style.width = pct + "%";
        progressText.innerHTML =
          `<span>${esc(rel)}（${i + 1}/${items.length}）</span>` +
          `<span>${pct}% · ${fmtBytesShort(overall)} / ${fmtBytesShort(totalBytes)}</span>`;
      });
      sentBytes = before + (file.size || 0);
      ok++;
    } catch (error) {
      sentBytes = before + (file.size || 0); // 失败也按完成计，进度条不倒退
      errors.push(`${rel}：${error.message}`);
    }
  }
  progressFill.style.width = "100%";
  progressBox.classList.add("done");
  progressText.innerHTML = `<span>上传完成：${ok} 个成功${errors.length ? `，${errors.length} 个失败` : ""}</span>`;
  busy("上传文件");
  folderBtn.textContent = "上传文件夹";
  await loadFiles(state.filesPath);
  if (errors.length) {
    confirmBox("上传完成（部分失败）", `${ok} 个成功，${errors.length} 个失败：\n` + errors.slice(0, 10).join("\n"), null);
  } else if (ok > 1) {
    confirmBox("上传完成", `成功上传 ${ok} 个文件。`, null);
  }
  setTimeout(() => progressBox.classList.add("hidden"), 4000);
}

$("file-upload-btn").addEventListener("click", () => $("file-upload-input").click());
$("file-folder-btn").addEventListener("click", () => $("file-folder-input").click());
$("file-upload-input").addEventListener("change", async () => {
  const items = Array.from($("file-upload-input").files || []).map((f) => ({file: f, rel: f.name}));
  $("file-upload-input").value = "";
  await uploadWithDirs(items);
});
$("file-folder-input").addEventListener("change", async () => {
  // webkitRelativePath 形如 "myfolder/sub/file.txt"，直接当相对路径用
  const items = Array.from($("file-folder-input").files || []).map((f) =>
    ({file: f, rel: f.webkitRelativePath || f.name}));
  $("file-folder-input").value = "";
  await uploadWithDirs(items);
});

/* 拖拽上传：整个文件夹拖进来也行（递归展开目录项） */
function walkDropEntry(entry, prefix, out) {
  return new Promise((resolve) => {
    if (entry.isFile) {
      entry.file((f) => { out.push({file: f, rel: prefix + f.name}); resolve(); }, () => resolve());
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const kids = [];
      const read = () => reader.readEntries(async (entries) => {
        if (!entries.length) {
          for (const kid of kids) await walkDropEntry(kid, prefix + entry.name + "/", out);
          resolve();
          return;
        }
        kids.push(...entries);
        read(); // readEntries 每次最多返回 100 条，要读到空为止
      }, () => resolve());
      read();
    } else resolve();
  });
}

const filesPage = $("page-files");
let dragDepth = 0;
filesPage.addEventListener("dragenter", (e) => {
  if (![...e.dataTransfer.types].includes("Files")) return;
  e.preventDefault();
  dragDepth++;
  filesPage.classList.add("dragover");
});
filesPage.addEventListener("dragover", (e) => e.preventDefault());
filesPage.addEventListener("dragleave", () => {
  if (--dragDepth <= 0) { dragDepth = 0; filesPage.classList.remove("dragover"); }
});
filesPage.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  filesPage.classList.remove("dragover");
  // webkitGetAsEntry 必须在任何 await 之前同步取出，item 一旦 await 就失效
  const entries = [...(e.dataTransfer.items || [])]
    .map((item) => item.webkitGetAsEntry && item.webkitGetAsEntry()).filter(Boolean);
  const collected = [];
  if (entries.length) {
    for (const entry of entries) await walkDropEntry(entry, "", collected);
  } else {
    for (const f of e.dataTransfer.files) collected.push({file: f, rel: f.name});
  }
  await uploadWithDirs(collected);
});

/* ---------- 软件商店 ---------- */

const envStateBadge = {
  installed: '<span class="badge ok">已安装</span>',
  installing: '<span class="badge info">安装中</span>',
  failed: '<span class="badge danger">失败</span>',
  available: '<span class="badge off">未安装</span>',
};

function renderStore(items) {
  const body = $("store-body");
  body.innerHTML = items.map((env) => `<tr data-id="${esc(env.id)}">
    <td><b>${esc(env.name)}</b> <span class="muted num">${esc(env.id)}</span></td>
    <td class="num">${esc(env.installed_version || "—")}${(env.installations || []).length > 1
      ? `<div class="domain-sub">另有 ${env.installations.length - 1} 个版本</div>` : ""}</td>
    <td>${envStateBadge[env.state] || `<span class="badge off">${esc(env.state)}</span>`}
      ${env.message ? `<div class="domain-sub">${esc(env.message)}</div>` : ""}</td>
    <td class="ops">
      ${env.state === "installed"
        ? `<button class="btn small ghost" data-act="manage">管理版本</button>`
        : `<button class="btn small ghost" data-act="install">安装</button>`}
    </td>
  </tr>`).join("");
}

async function loadStore() {
  try {
    const data = await api("/v1/environments");
    renderStore(data.items || []);
  } catch (error) { $("store-body").innerHTML = `<tr><td colspan="4" class="empty">${esc(error.message)}</td></tr>`; }
}

$("store-body").addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-act]");
  if (!button) return;
  const row = button.closest("tr");
  const id = row.dataset.id, act = button.dataset.act;
  if (act === "install") {
    await installFlow(id, () => loadStore());
  } else if (act === "manage") {
    manageVersionsFlow(id);
  }
});

async function installFlow(id, done) {
  let versions = [];
  try {
    const data = await api(`/v1/environments/${id}/versions`);
    versions = data.versions || [];
  } catch (error) {
    confirmBox("获取版本失败", error.message, null);
    return;
  }
  if (!versions.length) { confirmBox("没有可装版本", "发布源里没有可用版本。", null); return; }
  promptBox(`安装 ${id}`,
    [{key: "version", label: "选择版本（最新的在前）", options: versions.map((v) => ({value: v, label: v}))}],
    async (v) => {
      try {
        const response = await fetch(`/v1/environments/${id}/install`, {
          method: "POST",
          headers: {"Authorization": "Bearer " + state.token, "Content-Type": "application/json"},
          body: JSON.stringify({version: v.version}),
        });
        if (!response.ok && response.status !== 202) {
          throw new Error((await response.text()) || "HTTP " + response.status);
        }
        confirmBox("已开始安装", `${id} ${v.version} 正在后台安装，可在软件商店查看进度。`, null);
        if (done) setTimeout(done, 500);
      } catch (error) { confirmBox("安装失败", error.message, null); }
    }, "开始安装");
}

function manageVersionsFlow(id) {
  api("/v1/environments").then((data) => {
    const env = (data.items || []).find((x) => x.id === id);
    if (!env) return;
    const versions = (env.installations || []).map((inst) =>
      ({value: inst.version, label: `${inst.version}${inst.legacy ? "（旧布局）" : ""}`}));
    if (!versions.length) { confirmBox("没有版本", "没有已安装的版本。", null); return; }
    promptBox(`管理 ${id} 已装版本`,
      [{key: "version", label: "选择要卸载的版本", options: versions}],
      async (v) => {
        confirmBox("卸载版本", `确定卸载 ${id} ${v.version}？依赖它的项目会受影响。`, async () => {
          try {
            await api(`/v1/environments/${id}/versions/${encodeURIComponent(v.version)}/uninstall`,
              {method: "POST", body: {mode: ""}});
            loadStore();
          } catch (error) { confirmBox("卸载失败", error.message, null); }
        });
        return false; // 让卸载确认框接着弹
      }, "卸载");
  });
}

function renderServices(items) {
  const body = $("services-body");
  body.innerHTML = items.map((svc) => {
    const active = svc.active_state === "active";
    return `<tr data-name="${esc(svc.name)}">
      <td class="num">${esc(svc.name)}</td>
      <td>${esc(svc.description)}</td>
      <td>${active ? '<span class="badge ok">运行中</span>' : `<span class="badge off">${esc(svc.active_state || "未知")}</span>`}</td>
      <td class="ops">
        ${active
          ? `<button class="btn small ghost" data-act="restart">重启</button><button class="btn small ghost danger" data-act="stop">停止</button>`
          : `<button class="btn small ghost" data-act="start">启动</button>`}
      </td>
    </tr>`;
  }).join("");
}

async function loadServices() {
  try {
    const data = await api("/v1/services");
    renderServices(data.services || []);
  } catch (error) { $("services-body").innerHTML = `<tr><td colspan="4" class="empty">${esc(error.message)}</td></tr>`; }
}

$("services-body").addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-act]");
  if (!button) return;
  const row = button.closest("tr");
  const name = row.dataset.name, act = button.dataset.act;
  try {
    await api("/v1/services", {method: "POST", body: {name, action: act}});
    setTimeout(loadServices, 900);
  } catch (error) { confirmBox("操作失败", error.message, null); }
});

/* ---------- 计划任务 ---------- */

function taskScheduleText(task) {
  if (task.frequency === "hourly") return `每小时第 ${task.time} 分`;
  if (task.frequency === "daily") return `每天 ${task.time}`;
  if (task.frequency === "weekly") return `每${task.weekday} ${task.time}`;
  return task.frequency;
}

function renderTasks(items) {
  const body = $("tasks-body");
  body.innerHTML = items.map((task) => `<tr data-id="${esc(task.id)}">
    <td><b>${esc(task.name)}</b></td>
    <td>${esc(taskScheduleText(task))}</td>
    <td class="num" style="max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(task.executable + " " + (task.arguments || []).join(" "))}">${esc(task.executable)} ${(task.arguments || []).join(" ")}</td>
    <td class="num">${esc(fmtTime(task.last_run))}${task.last_result ? `<div class="domain-sub">${esc(task.last_result)}</div>` : ""}</td>
    <td>${task.enabled ? '<span class="badge ok">启用</span>' : '<span class="badge off">停用</span>'}</td>
    <td class="ops">
      <button class="btn small ghost" data-act="toggle">${task.enabled ? "停用" : "启用"}</button>
      <button class="btn small ghost danger" data-act="delete">删除</button>
    </td>
  </tr>`).join("") || `<tr><td colspan="6" class="empty">还没有计划任务。</td></tr>`;
}

function renderSystemTasks(items) {
  const rows = (items || []).map((task) => `<tr${task.engine ? ` style="cursor:pointer" data-goto-engine="${esc(task.engine)}"` : ""}>
    <td><b>${esc(task.name)}</b></td>
    <td>${esc(task.schedule || "—")}</td>
    <td style="max-width:420px" class="domain-sub">${esc(task.detail || "")}</td>
    <td class="num">${esc(fmtTime(task.last_run))}</td>
    <td>${task.enabled ? '<span class="badge ok">运行中</span>' : '<span class="badge off">已关闭</span>'}</td>
  </tr>`).join("");
  $("system-tasks-body").innerHTML = rows || `<tr><td colspan="5" class="empty">没有系统任务。</td></tr>`;
}

$("system-tasks-body").addEventListener("click", (e) => {
  const row = e.target.closest("[data-goto-engine]");
  if (!row) return;
  state.dbTab = row.dataset.gotoEngine;
  document.querySelector('.nav-item[data-page="databases"]').click();
});

async function loadTasks() {
  try {
    const [data, system] = await Promise.all([
      api("/v1/tasks"),
      api("/v1/tasks/system").catch(() => ({items: []})),
    ]);
    renderTasks(data.items || []);
    renderSystemTasks(system.items || []);
  } catch (error) { $("tasks-body").innerHTML = `<tr><td colspan="6" class="empty">${esc(error.message)}</td></tr>`; }
}

$("new-task-btn").addEventListener("click", () => {
  promptBox("新建计划任务", [
    {key: "name", label: "任务名称"},
    {key: "frequency", label: "频率", options: [
      {value: "daily", label: "每天"}, {value: "hourly", label: "每小时"}, {value: "weekly", label: "每周"}]},
    {key: "time", label: "时间（每天 HH:MM；每小时 MM）", value: "03:00", placeholder: "03:00"},
    {key: "weekday", label: "星期（每周任务用）", options:
      ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => ({value: d, label: d}))},
    {key: "executable", label: "命令（绝对路径）", placeholder: "/usr/bin/curl"},
    {key: "arguments", label: "参数（空格分隔）", placeholder: "-s https://example.com/ping"},
    {key: "directory", label: "工作目录（绝对路径）", value: "/www/seraphim"},
  ], async (v) => {
    const body = {
      id: "task-" + Date.now().toString(36),
      name: v.name.trim(),
      frequency: v.frequency,
      time: v.time.trim(),
      weekday: v.weekday,
      executable: v.executable.trim(),
      arguments: v.arguments.trim() ? v.arguments.trim().split(/\s+/) : [],
      directory: v.directory.trim(),
      enabled: true,
    };
    if (!body.name || !body.executable || !body.directory) return false;
    try {
      await api("/v1/tasks", {method: "POST", body});
      loadTasks();
    } catch (error) { confirmBox("创建失败", error.message, null); }
  }, "创建");
});

$("tasks-body").addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-act]");
  if (!button) return;
  const id = button.closest("tr").dataset.id, act = button.dataset.act;
  try {
    if (act === "delete") {
      await api(`/v1/tasks/${encodeURIComponent(id)}`, {method: "DELETE"});
    } else if (act === "toggle") {
      // PUT 部分更新：只传 enabled 需要先取原任务；简单起见直接取列表再提交。
      const data = await api("/v1/tasks");
      const task = (data.items || []).find((t) => t.id === id);
      if (!task) return;
      task.enabled = !task.enabled;
      await api(`/v1/tasks/${encodeURIComponent(id)}`, {method: "PUT", body: task});
    }
    loadTasks();
  } catch (error) { confirmBox("操作失败", error.message, null); }
});

/* ---------- 防火墙 ---------- */

function renderFirewall(doc) {
  $("firewall-info").innerHTML = `
    <span class="k">后端</span><span class="v">${esc(doc.backend || "—")}</span>
    <span class="k">区域</span><span class="v">${esc(doc.zone || "—")}</span>
    <span class="k">规则数</span><span class="v">${(doc.rules || []).length}</span>`;
  const body = $("firewall-body");
  body.innerHTML = (doc.rules || []).map((rule) => `<tr data-port="${rule.port}" data-protocol="${esc(rule.protocol)}">
    <td class="num">${rule.port}</td>
    <td>${esc(rule.protocol)}</td>
    <td class="num">${esc(rule.source || "所有来源")}</td>
    <td class="ops">${rule.port === 22 || rule.port === 27520
      ? '<span class="badge warn">面板端口，不可删</span>'
      : `<button class="btn small ghost danger" data-act="remove">删除</button>`}</td>
  </tr>`).join("") || `<tr><td colspan="4" class="empty">没有放行规则。</td></tr>`;
}

async function loadFirewall() {
  try { renderFirewall(await api("/v1/firewall")); }
  catch (error) { $("firewall-body").innerHTML = `<tr><td colspan="4" class="empty">${esc(error.message)}</td></tr>`; }
}

$("new-rule-btn").addEventListener("click", () => {
  promptBox("放行端口", [
    {key: "port", label: "端口", placeholder: "8080"},
    {key: "protocol", label: "协议", options: [{value: "tcp", label: "TCP"}, {value: "udp", label: "UDP"}]},
  ], async (v) => {
    const port = parseInt(v.port, 10);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;
    try {
      await api("/v1/firewall", {method: "POST", body: {action: "add", port, protocol: v.protocol}});
      loadFirewall();
    } catch (error) { confirmBox("放行失败", error.message, null); }
  }, "放行");
});

$("firewall-body").addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-act]");
  if (!button) return;
  const row = button.closest("tr");
  confirmBox("删除规则", `确定关闭端口 ${row.dataset.port}/${row.dataset.protocol}？确认没有服务还在用它。`, async () => {
    try {
      await api("/v1/firewall", {method: "POST", body:
        {action: "remove", port: parseInt(row.dataset.port, 10), protocol: row.dataset.protocol}});
      loadFirewall();
    } catch (error) { confirmBox("删除失败", error.message, null); }
  }, "删除");
});

/* ---------- 服务器设置 ---------- */

function diskRowHTML(label, percent, text) {
  return `<div class="disk-row">
    <div class="dev" title="${esc(label)}">${esc(label)}</div>
    ${meterHTML(percent)}
    <div class="cap">${esc(text)}</div>
  </div>`;
}

function renderSettings(doc) {
  state.settingsDoc = doc;
  const migrated = doc.data_root && doc.data_root !== doc.root;
  $("storage-info").innerHTML = `
    <span class="k">程序位置</span><span class="v">${esc(doc.root)}（系统盘，固定不动）</span>
    <span class="k">数据位置</span><span class="v">${esc(doc.data_root || doc.root)}
      ${migrated ? '<span class="badge ok">已迁移</span>' : '<span class="badge off">系统盘</span>'}</span>
    <span class="k">接入方式</span><span class="v">${migrated
      ? `系统盘目录是指向 ${esc(doc.data_root)} 的符号链接，程序不用改任何配置`
      : "数据和程序同在系统盘"}</span>`;
  $("migrate-back-btn").classList.toggle("hidden", !migrated);
  $("data-root-input").value = "";

  $("mount-list").innerHTML = (doc.disks || []).map((d) => diskRowHTML(
    `${d.device} → ${d.mountpoint}`, d.usage_percent,
    `${fmtBytes(d.used_bytes)} / ${fmtBytes(d.total_bytes)}（剩 ${fmtBytes(d.available_bytes)}）`)).join("")
    || '<span class="muted">没有挂载点数据</span>';

  $("device-list").innerHTML = (doc.devices || []).map((dev) => diskRowHTML(
    "/dev/" + dev.name, 0,
    `${fmtBytes(dev.size_bytes)}${dev.mounted ? " · 已挂载 " + dev.mountpoint : " · <b>未挂载</b>"}`)).join("")
    || '<span class="muted">没有块设备数据</span>';
}

async function loadSettings() {
  try { renderSettings(await api("/v1/settings")); }
  catch (error) { $("storage-info").innerHTML = `<span class="v">${esc(error.message)}</span>`; }
}

async function migrateDataRoot(path, busyButton) {
  busyButton.disabled = true;
  setMsg($("migrate-msg"), "迁移中，请勿关闭页面……", true);
  try {
    await api("/v1/settings/data-root", {method: "POST", body: {path}});
    setMsg($("migrate-msg"), "迁移完成，面板即将自动重启一次，稍后刷新页面。", true);
    setTimeout(loadSettings, 1500);
  } catch (error) { setMsg($("migrate-msg"), error.message, false); }
  busyButton.disabled = false;
}

$("migrate-btn").addEventListener("click", () => {
  const path = $("data-root-input").value.trim();
  if (!path) { setMsg($("migrate-msg"), "请先填写新数据目录。", false); return; }
  confirmBox("迁移数据",
    `网站、项目、日志、软件数据会整体迁移到 ${path}，期间相关服务短暂停止。确定继续？`,
    () => migrateDataRoot(path, $("migrate-btn")));
});

$("migrate-back-btn").addEventListener("click", () => {
  const root = (state.settingsDoc && state.settingsDoc.root) || "/www/seraphim";
  confirmBox("迁回系统盘",
    "数据会从当前数据盘拷回系统盘并拆除符号链接，期间相关服务短暂停止。确定继续？",
    () => migrateDataRoot(root, $("migrate-back-btn")));
});

/* ---------- 日志 ---------- */

const logCategoryOrder = ["网站", "项目", "数据库", "面板", "软件"];
let logFollowTimer = null;

async function loadLogs() {
  try {
    const doc = await api("/v1/logs");
    state.logItems = doc.items || [];
    renderLogList(state.logItems);
  } catch (error) {
    $("log-list").innerHTML = `<div class="empty">${esc(error.message)}</div>`;
  }
}

function renderLogList(items) {
  const keyword = $("log-filter").value.trim().toLowerCase();
  const shown = keyword ? items.filter((l) => l.name.toLowerCase().includes(keyword)) : items;
  const groups = new Map();
  shown.forEach((l) => {
    if (!groups.has(l.category)) groups.set(l.category, []);
    groups.get(l.category).push(l);
  });
  const ordered = [...groups.keys()].sort((a, b) => {
    const ia = logCategoryOrder.indexOf(a), ib = logCategoryOrder.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  const html = ordered.map((category) => `
    <div class="log-group-title">${esc(category)}</div>
    ${groups.get(category).map((l) => `
      <button class="log-item" data-path="${esc(l.path)}"
        title="${esc(l.path)}（${fmtBytes(l.size)} · ${fmtTime(l.modified)}）">
        <span class="domain-main">${esc(l.name)}</span>
        <span class="log-size">${fmtBytes(l.size)}</span>
      </button>`).join("")}`).join("");
  $("log-list").innerHTML = html || `<div class="empty">没有匹配的日志。</div>`;
}

$("log-filter").addEventListener("input", () => renderLogList(state.logItems || []));

$("log-list").addEventListener("click", (e) => {
  const item = e.target.closest(".log-item");
  if (!item) return;
  document.querySelectorAll("#log-list .log-item").forEach((n) => n.classList.remove("active"));
  item.classList.add("active");
  loadLogContent(item.dataset.path, item.querySelector(".domain-main").textContent);
});

async function loadLogContent(path, name) {
  state.logPath = path;
  state.logName = name;
  $("log-current").textContent = name;
  $("log-download").disabled = false;
  $("log-view").textContent = "加载中……";
  await refreshLogContent();
}

async function refreshLogContent() {
  if (!state.logPath) return;
  try {
    const doc = await api(`/v1/logs/content?path=${encodeURIComponent(state.logPath)}&tail=${$("log-tail").value}`);
    // 尾部读取可能从行中间开始，把第一行残缺的部分丢掉再展示。
    let content = doc.content || "";
    if (doc.truncated) {
      const newline = content.indexOf("\n");
      if (newline >= 0) content = content.slice(newline + 1);
    }
    $("log-view").textContent = content || "（空日志）";
    $("log-meta").textContent = `${fmtBytes(doc.size)} 全量 · 显示末尾 ${fmtBytes(content.length)}${doc.truncated ? "（已截断）" : ""} · ${fmtTime(state.logItems && (state.logItems.find((l) => l.path === state.logPath) || {}).modified)}`;
  } catch (error) {
    $("log-view").textContent = "";
    $("log-meta").textContent = error.message;
  }
}

$("log-refresh").addEventListener("click", () => refreshLogContent());
$("log-tail").addEventListener("change", () => refreshLogContent());

$("log-follow").addEventListener("change", () => {
  if (logFollowTimer) { clearInterval(logFollowTimer); logFollowTimer = null; }
  if ($("log-follow").checked) {
    logFollowTimer = setInterval(() => {
      if (!$("page-logs").classList.contains("hidden")) refreshLogContent();
    }, 5000);
  }
});

$("log-download").addEventListener("click", async () => {
  if (!state.logPath) return;
  try {
    const response = await fetch("/v1/files/content?path=" + encodeURIComponent(state.logPath),
      {headers: {"Authorization": "Bearer " + state.token}});
    if (!response.ok) throw new Error("HTTP " + response.status);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = state.logName || "log.txt";
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) { confirmBox("下载失败", error.message, null); }
});

/* ---------- 项目 ---------- */

state.projectItems = [];
state.projectRuntimes = [];
state.projectEditID = "";
state.projectLogID = "";
state.projectTab = "";        // 运行时筛选；空 = 全部
state.projectEnvPairs = [];   // [{key, value}]
state.projectPickerMode = ""; // directory | entry
state.projectGlobalNames = [];

function projectStatusBadge(item) {
  if (item.active_state === "active") return '<span class="badge ok">运行中</span>';
  if (item.active_state === "failed" || item.result === "failure") return '<span class="badge warn">异常</span>';
  if (item.active_state === "activating" || item.active_state === "deactivating") return '<span class="badge info">切换中</span>';
  return '<span class="badge off">已停止</span>';
}

function projectDepCell(item) {
  const marks = [];
  const dep = item.dependency;
  if (dep && dep.present) {
    if (dep.installed) marks.push('<span class="badge ok">依赖已装</span>');
    else marks.push(`<span class="badge warn" title="${esc(dep.detail || "")}">依赖未装</span>
      <button class="btn small ghost" data-act="deps" title="${esc(dep.command || "安装依赖")}">装依赖</button>`);
  }
  if (item.runtime === "python" && item.use_venv) {
    marks.push(item.venv_ready ? '<span class="badge ok">venv</span>'
      : '<span class="badge warn">venv 未建</span><button class="btn small ghost" data-act="venv">建 venv</button>');
  }
  if (!marks.length) marks.push('<span class="muted">—</span>');
  return marks.join(" ");
}

async function loadProjects() {
  try {
    const doc = await api("/v1/projects");
    state.projectItems = doc.items || [];
    state.projectRuntimes = doc.runtimes || [];
    renderProjects();
  } catch (error) {
    $("projects-body").innerHTML = `<tr><td colspan="7" class="empty">${esc(error.message)}</td></tr>`;
  }
}

function renderProjects() {
  const items = state.projectTab ? state.projectItems.filter((p) => p.runtime === state.projectTab) : state.projectItems;
  renderProjectTabs();
  $("projects-empty").classList.toggle("hidden", items.length > 0);
  $("projects-empty").textContent = state.projectTab ? "这个运行环境还没有项目。" : "还没有项目，点右上角「新建项目」创建第一个。";
  $("projects-body").innerHTML = items.map((item) => `
    <tr data-id="${esc(item.id)}">
      <td><strong>${esc(item.name || item.id)}</strong><div class="domain-sub">${esc(item.id)}</div></td>
      <td>${projectStatusBadge(item)}${item.enabled ? '<span class="badge info">自启</span>' : ""}</td>
      <td>${esc(item.runtime)}${item.runtime_version ? " " + esc(item.runtime_version) : ""}
        ${item.runtime_ready ? "" : '<div class="domain-sub">运行时未就绪</div>'}</td>
      <td>${item.port || "—"}</td>
      <td class="mono small">${esc(item.entry || "—")}</td>
      <td>${projectDepCell(item)}</td>
      <td class="ops">
        <button class="btn small ghost" data-act="${item.active_state === "active" ? "stop" : "start"}">${item.active_state === "active" ? "停止" : "启动"}</button>
        <button class="btn small ghost" data-act="restart">重启</button>
        <button class="btn small ghost" data-act="log">日志</button>
        <button class="btn small ghost" data-act="config">配置</button>
        <button class="btn small ghost" data-act="folder">目录</button>
        <button class="btn small ghost danger" data-act="delete">删除</button>
      </td>
    </tr>`).join("");
}

function defaultProjectEntry(runtime) {
  return ({python: "main.py", node: "index.js", go: ".", openjdk: "app.jar",
    dotnet: "app.dll", ruby: "app.rb", bun: "index.ts", deno: "main.ts"})[runtime] || "main.py";
}

function projectDirectory(id) {
  const typed = $("p-directory").value.trim();
  if (typed) return typed.replace(/\/$/, "");
  return "/www/seraphim/projects/" + (id.trim() || "项目标识");
}

function renderProjectTabs() {
  const counts = {};
  state.projectItems.forEach((p) => { counts[p.runtime] = (counts[p.runtime] || 0) + 1; });
  const ids = state.projectRuntimes.map((r) => r.id).filter((id) => counts[id] || id === "python");
  const all = [{id: "", name: "全部", count: state.projectItems.length}]
    .concat(ids.map((id) => {
      const meta = state.projectRuntimes.find((r) => r.id === id);
      return {id, name: meta ? meta.name : id, count: counts[id] || 0};
    }));
  $("project-tabs").innerHTML = all.map((t) =>
    `<button class="tab${state.projectTab === t.id ? " active" : ""}" data-runtime="${esc(t.id)}">${esc(t.name)}${t.count ? ` <span class="muted small">${t.count}</span>` : ""}</button>`).join("");
}

$("project-tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("button.tab");
  if (!tab) return;
  state.projectTab = tab.dataset.runtime;
  renderProjectTabs();
  renderProjects();
});
$("projects-refresh-btn").addEventListener("click", loadProjects);

function syncProjectRuntime() {
  const runtime = $("p-runtime").value;
  const meta = state.projectRuntimes.find((r) => r.id === runtime);
  const current = $("p-runtime-version").value;
  const versions = (meta && meta.versions) || [];
  const versionsWithCurrent = current && !versions.includes(current) ? [current, ...versions] : versions;
  $("p-runtime-version").innerHTML = versionsWithCurrent.length
    ? versionsWithCurrent.map((v) => `<option value="${esc(v)}"${v === current ? " selected" : ""}>${esc(v)}</option>`).join("")
    : '<option value="">（未安装 / 稍后选择）</option>';
  $("p-python-box").classList.toggle("hidden", runtime !== "python");
  syncPythonServer();
}

function syncPythonServer() {
  const server = $("p-python-server").value;
  const advanced = [$("p-callable").closest(".field-row"), $("p-workers").closest(".field-row"),
    $("p-use-venv"), $("p-python-box").querySelector("p.muted")];
  advanced.forEach((el) => { if (el) el.classList.toggle("hidden", server === "direct"); });
  if (server !== "direct") $("p-use-venv").checked = true;
}

function openProjectModal(id) {
  state.projectEditID = id || "";
  const item = state.projectItems.find((p) => p.id === id);
  setMsg($("project-msg"), "");
  $("project-modal-title").textContent = item ? `编辑项目 — ${item.name || item.id}` : "新建项目";
  $("p-id").value = item ? item.id : "";
  $("p-id").disabled = !!item;
  $("p-name").value = item ? (item.name || "") : "";
  const runtimes = state.projectRuntimes.map((r) =>
    `<option value="${esc(r.id)}"${r.id === (item ? item.runtime : "python") ? " selected" : ""}>${esc(r.name)}${r.installed ? "" : "（未安装）"}</option>`).join("");
  $("p-runtime").innerHTML = runtimes || '<option value="python">Python</option>';
  $("p-runtime-version").innerHTML = "";
  $("p-port").value = item ? (item.port || "") : 3000;
  $("p-entry").value = item ? (item.entry || "") : defaultProjectEntry($("p-runtime").value);
  $("p-directory").value = item ? (item.directory || "") : "";
  state.projectEnvPairs = item ? Object.entries(item.env || {}).map(([key, value]) => ({key, value})) : [];
  renderProjectEnvRows();
  updateProjectDirectoryHint();
  $("p-python-server").value = item && item.python_server ? item.python_server : "gunicorn";
  $("p-python-worker").value = item && item.python_worker ? item.python_worker : "sync";
  $("p-callable").value = item ? (item.python_callable || "app") : "app";
  $("p-workers").value = item && item.python_workers ? item.python_workers : 1;
  $("p-threads").value = item && item.python_threads ? item.python_threads : 1;
  $("p-use-venv").checked = item ? !!item.use_venv : false;
  $("p-env-file").checked = item ? !!item.env_file : false;
  $("p-use-global-env").checked = item ? item.use_global_env === true : false;
  syncProjectRuntime();
  refreshGlobalEnvHint();
  openModal("project-modal");
}

function updateProjectDirectoryHint() {
  $("p-directory-hint").textContent = "默认目录：" + projectDirectory($("p-id").value.trim());
}

function renderProjectEnvRows() {
  $("p-env-rows").innerHTML = state.projectEnvPairs.map((pair, i) => `
    <div class="field-row" data-env-index="${i}" style="align-items:end">
      <label class="field">名称<input data-env-key="key" value="${esc(pair.key)}" placeholder="如 DATABASE_URL" autocomplete="off"></label>
      <label class="field">值<input data-env-key="value" value="${esc(pair.value)}" placeholder="值" autocomplete="off"></label>
      <button class="btn small ghost danger" data-env-remove="${i}" type="button" style="margin-bottom:12px">删除</button>
    </div>`).join("");
}

function collectProjectEnv() {
  const env = {};
  for (const row of $("p-env-rows").querySelectorAll("[data-env-index]")) {
    const key = row.querySelector('[data-env-key="key"]').value.trim();
    const value = row.querySelector('[data-env-key="value"]').value;
    if (!key) continue;
    if (["PORT", "PATH", "HOME", "VIRTUAL_ENV"].includes(key)) throw new Error(`变量 ${key} 由面板管理，不能在此覆盖`);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`变量名 ${key} 不合法`);
    if (env[key] !== undefined) throw new Error(`变量名 ${key} 重复`);
    env[key] = value;
  }
  return env;
}

async function refreshGlobalEnvHint() {
  try {
    const doc = await api("/v1/variables");
    const names = (doc.items || doc.variables || []).map((v) => v.name || v.key || "");
    state.projectGlobalNames = names.filter(Boolean);
    $("p-global-env-hint").textContent = state.projectGlobalNames.length
      ? "将加载 " + state.projectGlobalNames.length + " 项公用变量：" + state.projectGlobalNames.join("、")
      : "「环境变量管理」里还没有定义公用变量。";
  } catch (error) { $("p-global-env-hint").textContent = ""; }
}

$("p-env-add").addEventListener("click", () => {
  if (state.projectEnvPairs.length >= 64) return;
  state.projectEnvPairs.push({key: "", value: ""});
  renderProjectEnvRows();
});
$("p-env-rows").addEventListener("input", (e) => {
  const row = e.target.closest("[data-env-index]");
  if (!row) return;
  const pair = state.projectEnvPairs[Number(row.dataset.envIndex)];
  if (pair) pair[e.target.dataset.envKey] = e.target.value;
});
$("p-env-rows").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-env-remove]");
  if (!btn) return;
  state.projectEnvPairs.splice(Number(btn.dataset.envRemove), 1);
  renderProjectEnvRows();
});
$("p-id").addEventListener("input", updateProjectDirectoryHint);
$("p-directory").addEventListener("input", updateProjectDirectoryHint);

$("p-runtime").addEventListener("change", () => {
  if (!state.projectEditID) $("p-entry").value = defaultProjectEntry($("p-runtime").value);
  syncProjectRuntime();
});
$("p-python-server").addEventListener("change", syncPythonServer);
$("p-port-suggest").addEventListener("click", async () => {
  try {
    const after = Number($("p-port").value || 0);
    const doc = await api(`/v1/projects/ports?after=${after}`);
    if (doc.ports && doc.ports.length) $("p-port").value = doc.ports[0];
  } catch (error) { setMsg($("project-msg"), "推荐端口读取失败：" + error.message, false); }
});

$("project-save").addEventListener("click", async () => {
  const id = $("p-id").value.trim().toLowerCase();
  const name = $("p-name").value.trim();
  const runtime = $("p-runtime").value;
  const version = $("p-runtime-version").value;
  const port = Number($("p-port").value || 0);
  const entry = $("p-entry").value.trim();
  const directory = $("p-directory").value.trim();
  const editing = !!state.projectEditID;
  if (!editing && !/^[a-z][a-z0-9-]{0,47}$/.test(id)) {
    setMsg($("project-msg"), "项目 ID 须以小写字母开头，仅含小写字母、数字和连字符（最多 48 字符）。", false); return;
  }
  if (!name || !entry) { setMsg($("project-msg"), "名称与入口不能为空。", false); return; }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    setMsg($("project-msg"), "端口须在 0 至 65535 之间。", false); return;
  }
  let env;
  try { env = collectProjectEnv(); }
  catch (error) { setMsg($("project-msg"), error.message, false); return; }
  const payload = {name, runtime, runtime_version: version, entry, port, directory, env,
    env_file: $("p-env-file").checked, use_global_env: $("p-use-global-env").checked};
  if (runtime === "python") {
    const server = $("p-python-server").value;
    const workers = Number($("p-workers").value || 0), threads = Number($("p-threads").value || 0);
    if (server !== "direct") {
      if (port === 0) { setMsg($("project-msg"), "Python 启动器需要一个监听端口。", false); return; }
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test($("p-callable").value.trim())) {
        setMsg($("project-msg"), "应用对象须是合法的 Python 标识符（如 app）。", false); return;
      }
      if (workers < 1 || workers > 32 || threads < 1 || threads > 64) {
        setMsg($("project-msg"), "进程数须为 1–32，线程数须为 1–64。", false); return;
      }
    }
    Object.assign(payload, {use_venv: server !== "direct" || $("p-use-venv").checked,
      python_server: server, python_worker: server === "gunicorn" ? $("p-python-worker").value : "",
      python_callable: server !== "direct" ? $("p-callable").value.trim() : "",
      python_workers: server !== "direct" ? workers : 0, python_threads: server !== "direct" ? threads : 0});
  }
  const btn = $("project-save");
  btn.disabled = true; btn.textContent = "保存中…";
  try {
    if (editing) await api(`/v1/projects/${state.projectEditID}`, {method: "PUT", body: payload});
    else await api("/v1/projects", {method: "POST", body: Object.assign({id}, payload)});
    closeModal("project-modal");
    await loadProjects();
  } catch (error) {
    setMsg($("project-msg"), error.message, false);
  } finally { btn.disabled = false; btn.textContent = "保存"; }
});

$("new-project-btn").addEventListener("click", () => openProjectModal(null));

function openProjectImport() {
  setMsg($("im-msg"), "");
  $("im-id").value = ""; $("im-name").value = "";
  $("im-runtime").innerHTML = state.projectRuntimes.map((r) =>
    `<option value="${esc(r.id)}"${r.id === "python" ? " selected" : ""}>${esc(r.name)}${r.installed ? "" : "（未安装）"}</option>`).join("")
    || '<option value="python">Python</option>';
  $("im-entry").value = "main.py";
  $("im-port").value = "";
  $("im-file").value = "";
  $("im-overwrite").checked = false;
  $("im-start").checked = false;
  openModal("project-import-modal");
}

$("import-project-btn").addEventListener("click", openProjectImport);
$("im-go").addEventListener("click", async () => {
  const id = $("im-id").value.trim().toLowerCase();
  const file = $("im-file").files[0];
  if (!/^[a-z][a-z0-9-]{0,47}$/.test(id)) { setMsg($("im-msg"), "项目 ID 须以小写字母开头，仅含小写字母、数字和连字符。", false); return; }
  if (!file) { setMsg($("im-msg"), "请先选择 zip / tar.gz 压缩包。", false); return; }
  const params = new URLSearchParams({
    id, name: $("im-name").value.trim() || id, runtime: $("im-runtime").value,
    entry: $("im-entry").value.trim() || "main.py", port: $("im-port").value.trim() || "0",
    overwrite: $("im-overwrite").checked ? "true" : "false", start: $("im-start").checked ? "true" : "false",
  });
  const btn = $("im-go");
  btn.disabled = true; btn.textContent = "导入中…";
  try {
    const result = await api(`/v1/projects/import?${params}`, {method: "POST", body: file,
      headers: {"Content-Type": "application/octet-stream"}});
    closeModal("project-import-modal");
    await loadProjects();
    confirmBox("导入完成", `项目 ${id} 已导入：${result.files} 个文件，${fmtBytes(result.bytes)}${result.started ? "，已启动" : ""}。`, null);
  } catch (error) { setMsg($("im-msg"), error.message, false); }
  finally { btn.disabled = false; btn.textContent = "导入"; }
});

function projectPathBase() { return projectDirectory($("p-id").value.trim()); }

async function openProjectPicker(mode) {
  state.projectPickerMode = mode;
  $("project-picker-title").textContent = mode === "directory" ? "选择服务器工程目录" : "选择服务器入口文件";
  setMsg($("picker-msg"), "");
  // 入口选择器也要从已存在的目录起步：新建时 ID 还没填，默认工程目录尚不存在。
  $("picker-path").value = $("p-directory").value.trim() || "/www/seraphim/projects";
  openModal("project-picker-modal");
  await loadProjectPicker($("picker-path").value);
}

async function loadProjectPicker(path) {
  $("picker-list").innerHTML = '<div class="picker-empty">读取中……</div>';
  try {
    const doc = await api("/v1/files?path=" + encodeURIComponent(path || "/"));
    $("picker-path").value = doc.path || path;
    $("picker-list").dataset.parent = doc.parent || "/";
    const isDirMode = state.projectPickerMode === "directory";
    const entries = (doc.entries || []).filter((e) => e.kind === "directory" || !isDirMode)
      .sort((a, b) => (a.kind === "directory") === (b.kind === "directory")
        ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1);
    $("picker-list").innerHTML = entries.length ? entries.map((e) => `
      <div class="picker-row">
        <span class="pico${e.kind === "directory" ? "" : " file"}">${e.kind === "directory" ? "▸" : "·"}</span>
        <span class="pname" title="${esc(e.path)}">${esc(e.name)}</span>
        ${e.kind === "directory"
          ? `<button class="btn small ghost" data-pick="enter" data-path="${esc(e.path)}">进入</button>
             ${($("p-runtime").value === "go" || isDirMode) ? `<button class="btn small ghost" data-pick="directory" data-path="${esc(e.path)}">选择</button>` : ""}`
          : `<button class="btn small ghost" data-pick="entry" data-path="${esc(e.path)}">选择</button>`}
      </div>`).join("") : '<div class="picker-empty">此目录没有可选内容</div>';
  } catch (error) {
    setMsg($("picker-msg"), error.message, false);
    $("picker-list").innerHTML = '<div class="picker-empty">读取失败</div>';
  }
}

function chooseProjectPath(kind, path) {
  if (kind === "directory" || ($("p-runtime").value === "go" && state.projectPickerMode === "entry")) {
    $("p-directory").value = path;
    if ($("p-runtime").value === "go") $("p-entry").value = ".";
  } else {
    const base = projectPathBase();
    if (path.startsWith(base + "/")) $("p-entry").value = path.slice(base.length + 1);
    else {
      $("p-directory").value = path.slice(0, path.lastIndexOf("/")) || "/";
      $("p-entry").value = path.slice(path.lastIndexOf("/") + 1);
    }
  }
  updateProjectDirectoryHint();
  closeModal("project-picker-modal");
}

$("p-directory-pick").addEventListener("click", () => openProjectPicker("directory"));
$("p-entry-pick").addEventListener("click", () => openProjectPicker("entry"));
$("picker-go").addEventListener("click", () => loadProjectPicker($("picker-path").value.trim()));
$("picker-path").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); loadProjectPicker($("picker-path").value.trim()); }
});
$("picker-up").addEventListener("click", () => loadProjectPicker($("picker-list").dataset.parent || "/"));
$("picker-list").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-pick]");
  if (!btn) return;
  if (btn.dataset.pick === "enter") loadProjectPicker(btn.dataset.path);
  else chooseProjectPath(btn.dataset.pick, btn.dataset.path);
});

async function runProjectAction(id, action) {
  try {
    await api(`/v1/projects/${id}/action`, {method: "POST", body: {action}});
    await loadProjects();
  } catch (error) { confirmBox("操作失败", error.message, null); }
}

async function openProjectLog(id) {
  state.projectLogID = id;
  const item = state.projectItems.find((p) => p.id === id);
  $("project-log-title").textContent = `项目日志 — ${item ? (item.name || id) : id}`;
  openModal("project-log-modal");
  await refreshProjectLog();
}

async function refreshProjectLog() {
  if (!state.projectLogID) return;
  $("project-log-view").textContent = "读取中……";
  try {
    const text = await api(`/v1/projects/${state.projectLogID}/log`);
    $("project-log-view").textContent = text && text.trim() ? text : "（日志为空）";
  } catch (error) { $("project-log-view").textContent = "读取失败：" + error.message; }
}

$("project-log-refresh").addEventListener("click", refreshProjectLog);
$("project-log-clear").addEventListener("click", () => {
  const id = state.projectLogID;
  confirmBox("清空日志", "清空后不可恢复，确定继续？", async () => {
    try { await api(`/v1/projects/${id}/log`, {method: "DELETE"}); await refreshProjectLog(); }
    catch (error) { confirmBox("清空失败", error.message, null); }
  });
});

$("projects-body").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const row = e.target.closest("tr[data-id]");
  if (!row) return;
  const id = row.dataset.id, act = btn.dataset.act;
  if (act === "config") { openProjectModal(id); return; }
  if (act === "log") { openProjectLog(id); return; }
  if (act === "folder") {
    const item = state.projectItems.find((p) => p.id === id);
    state.filesPath = (item && item.directory) || "/www/seraphim/projects";
    document.querySelector('.nav-item[data-page="files"]').click();
    return;
  }
  if (act === "delete") {
    confirmBox("删除项目", `删除项目 ${id} 的配置与 systemd 单元（不会删除工程目录），确定继续？`, async () => {
      try { await api(`/v1/projects/${id}`, {method: "DELETE"}); await loadProjects(); }
      catch (error) { confirmBox("删除失败", error.message, null); }
    });
    return;
  }
  if (act === "stop") {
    confirmBox("停止项目", `停止 ${id} 会中断所有访问，确定继续？`, () => runProjectAction(id, "stop"));
    return;
  }
  if (act === "deps") {
    confirmBox("安装依赖", "按项目清单安装依赖，可能耗时数分钟，期间请勿关闭页面。", async () => {
      try { await api(`/v1/projects/${id}/deps`, {method: "POST"}); await loadProjects(); }
      catch (error) { confirmBox("安装失败", error.message, null); }
    });
    return;
  }
  if (act === "venv") {
    try { await api(`/v1/projects/${id}/venv`, {method: "POST", body: {action: "create"}}); await loadProjects(); }
    catch (error) { confirmBox("创建虚拟环境失败", error.message, null); }
    return;
  }
  if (act === "start" || act === "restart") { await runProjectAction(id, act); }
});

/* ---------- 启动 ---------- */

window.addEventListener("resize", () => {
  if (state.cpuChart) state.cpuChart.resize();
  if (state.netChart) state.netChart.resize();
});

(function init() {
  state.cpuChart = new LineChart($("cpu-chart"), [{key: "cpu", color: "#fa7e23"}]);
  state.netChart = new LineChart($("net-chart"), [{key: "rx", color: "#3ddc97"}, {key: "tx", color: "#ffb020"}]);
  const saved = localStorage.getItem(TOKEN_KEY);
  if (saved) {
    $("token-input").value = saved;
    login(saved, true);
  } else {
    show($("login"));
    $("token-input").focus();
  }
})();
