// 产业链追踪前端（无构建步骤，原生 JS）
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STAGE_X = { "上游": 0, "中游": 1, "下游": 2, "配套": 1 };
const SCORE_COLORS = ["#d7e7d3", "#e9ecc4", "#f6dfa6", "#f4b98a", "#e8826e"];
const state = { chain: null, chainData: null, cy: null, status: {} };

function toast(msg, ms = 3500) {
  const t = $("#toast"); t.textContent = msg; t.style.display = "block";
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.style.display = "none"), ms);
}

async function api(path, opts = {}) {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail || `请求失败 ${r.status}`);
  return data;
}

async function busy(btn, fn) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = "处理中…";
  try { return await fn(); } catch (e) { toast(e.message, 6000); } finally { btn.disabled = false; btn.textContent = label; }
}

const scoreColor = (s) => SCORE_COLORS[Math.min(4, Math.max(0, Math.floor((s || 0) / 20)))];
const badge = (t) => (t ? `<span class="badge ${esc(t)}">${esc(t)}</span>` : "");
const coLink = (name) => `<span class="co" data-co="${esc(name)}">${esc(name)}</span>`;

// ---------- 标签页 ----------
document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
function showTab(name) {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === `tab-${name}`));
  if (name === "chain" && state.cy) state.cy.resize();
  if (name === "news") loadNews();
  if (name === "watch") loadWatch();
}
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-co]");
  if (el) { $("#company-input").value = el.dataset.co; showTab("company"); loadCompany(el.dataset.co); }
});

// ---------- 产业链 ----------
async function loadChains(select) {
  const list = await api("/api/chains");
  $("#chain-list").innerHTML = list.map((c) =>
    `<li data-chain="${esc(c.name)}"><span>${esc(c.name)}</span><span class="badge">${c.source === "seed" ? "示例" : "AI"}</span></li>`).join("");
  document.querySelectorAll("#chain-list li").forEach((li) => li.addEventListener("click", () => loadChain(li.dataset.chain)));
  for (const sel of ["#news-chain", "#ask-chain"]) {
    const keep = $(sel).value;
    $(sel).innerHTML = $(sel).options[0].outerHTML + list.map((c) => `<option>${esc(c.name)}</option>`).join("");
    $(sel).value = keep;
  }
  const target = select || state.chain || (list[0] && list[0].name);
  if (target) loadChain(target);
}

async function loadChain(name) {
  state.chain = name;
  document.querySelectorAll("#chain-list li").forEach((li) => li.classList.toggle("active", li.dataset.chain === name));
  const ch = await api(`/api/chains/${encodeURIComponent(name)}`);
  state.chainData = ch;
  const meta = ch._meta || {};
  $("#chain-head").innerHTML = `<h2>${esc(ch.name)}</h2><p>${esc(ch.summary)}</p>
    ${ch.note ? `<p class="note">${esc(ch.note)}</p>` : ""}
    <p class="hint">更新于 ${esc((meta.updated_at || "").slice(0, 16).replace("T", " "))} UTC · 来源：${meta.source === "seed" ? "内置示例" : "大模型生成"}</p>`;
  drawGraph(ch);
  drawRadar(ch.radar || []);
  $("#segment-detail").innerHTML = `<p class="muted">点击图上的环节查看代表企业、跟踪信号和相关新闻。</p>`;
}

function drawGraph(ch) {
  const scores = Object.fromEntries((ch.radar || []).map((r) => [r.segment_id, r.score]));
  const cols = {}; const nodes = [];
  for (const s of ch.segments) {
    const isSupport = s.stage === "配套";
    const key = isSupport ? "support" : s.stage;
    cols[key] = (cols[key] || 0) + 1;
    const x = isSupport ? 200 + (cols[key] - 1) * 260 : STAGE_X[s.stage] * 320;
    const y = isSupport ? 0 : (cols[key] - 1) * 80;
    nodes.push({ data: { id: s.id, label: `${s.name}\n${Math.round(scores[s.id] || 0)}`, color: scoreColor(scores[s.id]) }, position: { x, y }, _support: isSupport });
  }
  const maxY = Math.max(0, ...nodes.filter((n) => !n._support).map((n) => n.position.y));
  nodes.filter((n) => n._support).forEach((n) => (n.position.y = maxY + 120));
  const edges = (ch.links || []).map((l, i) => ({ data: { id: `e${i}`, source: l.from, target: l.to, label: l.label || "" } }));
  if (state.cy) state.cy.destroy();
  state.cy = cytoscape({
    container: $("#graph"), elements: [...nodes.map(({ data, position }) => ({ data, position })), ...edges],
    layout: { name: "preset", fit: true, padding: 30 },
    style: [
      { selector: "node", style: { shape: "round-rectangle", width: 170, height: 50, "background-color": "data(color)",
        "border-width": 1, "border-color": "#9a988f", label: "data(label)", "text-wrap": "wrap", "text-valign": "center",
        "font-size": 12, color: "#1d1d1f" } },
      { selector: "node:selected", style: { "border-width": 3, "border-color": "#2563eb" } },
      { selector: "edge", style: { width: 1.2, "line-color": "#b5b3aa", "target-arrow-color": "#b5b3aa", "target-arrow-shape": "triangle",
        "curve-style": "bezier", label: "data(label)", "font-size": 10, color: "#6b6b70", "text-background-color": "#fff",
        "text-background-opacity": 0.8, "text-background-padding": 2 } },
    ],
  });
  state.cy.on("tap", "node", (e) => showSegment(e.target.id()));
}

function drawRadar(rows) {
  $("#radar").innerHTML = `<tr><th>环节</th><th>位置</th><th>评分</th><th>近30天新闻</th><th>格局</th></tr>` +
    rows.map((r) => `<tr class="click" data-seg="${esc(r.segment_id)}">
      <td>${esc(r.segment)}</td><td>${esc(r.stage)}</td>
      <td><span class="score" style="background:${scoreColor(r.score)}">${r.score}</span>${r.news_adj ? `<span class="hint"> (新闻${r.news_adj > 0 ? "+" : ""}${r.news_adj})</span>` : ""}</td>
      <td>${r.news_30d}${r.tightness_30d ? `（紧张信号 ${r.tightness_30d > 0 ? "+" : ""}${r.tightness_30d}）` : ""}</td>
      <td class="hint">${esc(r.structure)}</td></tr>`).join("");
  document.querySelectorAll("#radar tr[data-seg]").forEach((tr) => tr.addEventListener("click", () => showSegment(tr.dataset.seg)));
}

async function showSegment(id) {
  const ch = state.chainData; const s = ch.segments.find((x) => x.id === id); if (!s) return;
  if (state.cy) { state.cy.$(":selected").unselect(); state.cy.$id(id).select(); }
  const r = (ch.radar || []).find((x) => x.segment_id === id) || { dims: {} };
  const labels = state.status.labels || {};
  const dims = Object.entries(r.dims || {}).map(([k, v]) => `<div>${esc(labels[k] || k)}<b>${v} / 5</b></div>`).join("");
  $("#segment-detail").innerHTML = `<div class="card"><h3>${esc(s.name)} <span class="badge">${esc(s.stage)}</span></h3>
    <p>${esc(s.description)}</p>
    <p><b>瓶颈评分 ${r.score ?? "-"}</b> · ${esc(s.bottleneck_reason || "")}</p>
    <div class="kv">${dims}</div>
    <h4>代表企业</h4>
    <table><tr><th>公司</th><th>代码</th><th>份额/地位</th><th>优势</th></tr>
    ${s.companies.map((c) => `<tr><td>${coLink(c.name)}${badge(c.confidence)}</td><td>${esc(c.ticker)}<div class="hint">${esc(c.market)}</div></td><td>${esc(c.share)}</td><td>${esc(c.advantages)}</td></tr>`).join("")}
    </table>
    ${s.watch_signals?.length ? `<h4>跟踪信号</h4><ul>${s.watch_signals.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
    <h4>相关新闻</h4><div id="seg-news" class="muted">加载中…</div></div>`;
  const items = await api(`/api/news?chain=${encodeURIComponent(ch.name)}&segment=${encodeURIComponent(id)}&limit=15`);
  $("#seg-news").innerHTML = items.length ? items.map(newsHtml).join("") : "暂无。配置大模型并抓取新闻后，这里会显示归类到该环节的事件。";
}

$("#btn-new-chain").addEventListener("click", (e) => busy(e.target, async () => {
  const name = $("#new-chain").value.trim(); if (!name) return toast("请输入行业名称");
  toast("正在让大模型拆解产业链，大约需要 1–2 分钟…", 120000);
  await api("/api/chains", { method: "POST", body: { name, focus: $("#new-chain-focus").value.trim() } });
  toast("生成完成"); await loadChains(name);
}));

// ---------- 公司 ----------
async function loadCompany(name) {
  name = (name || "").trim(); if (!name) return;
  const view = $("#company-view"); view.innerHTML = `<p class="muted">加载中…</p>`;
  const { company, in_chains } = await api(`/api/companies/${encodeURIComponent(name)}`);
  renderCompany(name, company, in_chains);
}

function renderCompany(name, co, inChains) {
  const ticker = co?.ticker || inChains.find((h) => h.company.ticker)?.company.ticker || "";
  const pos = inChains.length ? `<table><tr><th>产业链</th><th>环节</th><th>位置</th><th>份额/地位</th><th>优势</th></tr>${inChains.map((h) =>
    `<tr><td>${esc(h.chain)}</td><td>${esc(h.segment)}</td><td>${esc(h.stage)}</td><td>${esc(h.company.share)}</td><td>${esc(h.company.advantages)}</td></tr>`).join("")}</table>`
    : `<p class="muted">已建好的产业链里还没有这家公司。</p>`;
  let html = `<div class="card"><h2>${esc(co?.name || name)} ${ticker ? `<span class="badge">${esc(ticker)}</span>` : ""}</h2>
    ${co?.business ? `<p>${esc(co.business)}</p>` : ""}<h4>在产业链中的位置</h4>${pos}</div>
    <div class="card" id="fund"><h3>基本面</h3><p class="muted">${ticker ? "加载行情中…" : "没有股票代码，无法获取行情。"}</p></div>`;
  if (co) {
    const rows = (arr, cols) => arr.length ? `<table><tr>${cols.map((c) => `<th>${c[1]}</th>`).join("")}</tr>${arr.map((it) =>
      `<tr>${cols.map(([k], i) => `<td>${i === 0 ? coLink(it[k]) + badge(it.confidence) : esc(it[k])}</td>`).join("")}</tr>`).join("")}</table>` : `<p class="muted">无</p>`;
    html += `<div class="two"><div class="card"><h3>主要供应商</h3>${rows(co.suppliers, [["name", "公司"], ["ticker", "代码"], ["supplies", "供应"], ["dependency", "依赖度"]])}</div>
      <div class="card"><h3>主要客户</h3>${rows(co.customers, [["name", "公司"], ["ticker", "代码"], ["buys", "采购"], ["revenue_share", "收入占比"]])}</div></div>
      <div class="two"><div class="card"><h3>护城河</h3><ul>${co.moat.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>
        <h3>瓶颈视角</h3><p>${esc(co.bottleneck_view || "")}</p></div>
      <div class="card"><h3>风险</h3><ul>${co.risks.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>
        <h3>竞争对手</h3><p>${co.competitors.map((c) => coLink(c.name) + (c.note ? `（${esc(c.note)}）` : "")).join("；")}</p>
        <h3>跟踪信号</h3><ul>${co.watch_signals.map((m) => `<li>${esc(m)}</li>`).join("")}</ul></div></div>
      <p class="hint">上下游由大模型生成于 ${esc(co.as_of || "")}，标“推测”的关系需要核实。</p>`;
  } else {
    html += `<div class="card"><p class="muted">还没有这家公司的上下游拆解，点上方“用大模型生成/刷新上下游”。</p></div>`;
  }
  html += `<div class="card"><h3>相关新闻</h3><div id="co-news" class="muted">加载中…</div></div>`;
  $("#company-view").innerHTML = html;
  if (ticker) loadFundamentals(ticker);
  api(`/api/news?company=${encodeURIComponent(co?.name || name)}&limit=20`).then((items) => {
    $("#co-news").innerHTML = items.length ? items.map(newsHtml).join("") : "暂无。";
  });
}

function fmt(k, v) {
  if (v === null || v === undefined) return "-";
  if (["revenueGrowth", "grossMargins", "operatingMargins", "heldPercentInstitutions", "change1y", "offHigh"].includes(k)) return (v * 100).toFixed(1) + "%";
  if (["marketCap", "freeCashflow"].includes(k)) return v >= 1e12 ? (v / 1e12).toFixed(2) + " 万亿" : (v / 1e8).toFixed(1) + " 亿";
  if (typeof v === "number") return v.toFixed(2).replace(/\.00$/, "");
  return esc(v);
}

function sparkline(hist) {
  if (!hist || hist.length < 2) return "";
  const W = 600, H = 120, xs = hist.map((h) => h.close), lo = Math.min(...xs), hi = Math.max(...xs);
  const pts = xs.map((v, i) => `${(i / (xs.length - 1)) * W},${H - ((v - lo) / (hi - lo || 1)) * (H - 10) - 5}`).join(" ");
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:600px;height:120px"><polyline fill="none" stroke="#2563eb" stroke-width="2" points="${pts}"/></svg>
    <div class="hint">近一年周线：${hist[0].date} ${hist[0].close} → ${hist.at(-1).date} ${hist.at(-1).close}</div>`;
}

async function loadFundamentals(ticker) {
  const d = await api(`/api/market/${encodeURIComponent(ticker)}`).catch((e) => ({ error: e.message }));
  const box = $("#fund"); if (!box) return;
  if (d.error) { box.innerHTML = `<h3>基本面</h3><p class="muted">${esc(d.error)}</p>`; return; }
  const kv = Object.entries(d.labels).filter(([k]) => k !== "currency").map(([k, l]) => `<div>${esc(l)}<b>${fmt(k, d[k])}</b></div>`).join("");
  box.innerHTML = `<h3>基本面 <span class="hint">${esc(d.name || "")} · ${esc(d.currency || "")} · 数据来自 Yahoo Finance，可能有延迟</span></h3><div class="kv">${kv}</div>${sparkline(d.history)}`;
}

$("#btn-company").addEventListener("click", () => loadCompany($("#company-input").value));
$("#company-input").addEventListener("keydown", (e) => e.key === "Enter" && loadCompany(e.target.value));
$("#btn-company-gen").addEventListener("click", (e) => busy(e.target, async () => {
  const name = $("#company-input").value.trim(); if (!name) return toast("请输入公司");
  toast("正在让大模型拆解上下游，大约 1 分钟…", 90000);
  const { company, in_chains } = await api("/api/companies", { method: "POST", body: { name } });
  toast("生成完成"); renderCompany(name, company, in_chains);
}));

// ---------- 事件流 ----------
function newsHtml(n) {
  const cos = (n.companies || []).map((c) => `${coLink(c.name)}${c.direction && c.direction !== "中性" ? badge(c.direction) : ""}`).join(" ");
  const href = n.url.startsWith("http") ? n.url : "#";
  return `<div class="news-item"><a href="${esc(href)}" target="_blank" rel="noopener">${esc(n.title)}</a>
    ${n.summary ? `<div>${esc(n.summary)}</div>` : ""}
    <div class="meta">${esc((n.published || "").slice(0, 16).replace("T", " "))} · ${esc(n.source || "")}
    ${n.chain ? ` · ${esc(n.chain)}` : ""}${n.event_type ? ` · ${esc(n.event_type)}` : ""}${n.impact ? badge(n.impact) : ""}
    ${n.tightness > 0 ? `<span class="badge">供需趋紧</span>` : n.tightness < 0 ? `<span class="badge">供需放松</span>` : ""}
    ${n.analyzed ? "" : `<span class="badge">未分析</span>`} ${cos}</div></div>`;
}

async function loadNews() {
  const q = new URLSearchParams({ limit: 200 });
  if ($("#news-chain").value) q.set("chain", $("#news-chain").value);
  if ($("#news-company").value.trim()) q.set("company", $("#news-company").value.trim());
  const items = await api(`/api/news?${q}`);
  $("#news-list").innerHTML = items.length ? items.map(newsHtml).join("") : `<p class="muted">还没有新闻。点“立即抓取并分析”，之后系统会每 ${state.status.news_refresh_minutes || 60} 分钟自动更新。</p>`;
}
$("#btn-news-filter").addEventListener("click", loadNews);
$("#btn-news-refresh").addEventListener("click", (e) => busy(e.target, async () => {
  toast("正在抓取新闻并用大模型归类，可能需要几分钟…", 300000);
  const chain = $("#news-chain").value;
  const r = await api("/api/news/refresh", { method: "POST", body: { chains: chain ? [chain] : null } });
  toast(`新增 ${r.added} 条，分析 ${r.analyzed} 条`); loadNews();
}));

// ---------- 问答 ----------
$("#btn-ask").addEventListener("click", (e) => busy(e.target, async () => {
  const question = $("#ask-q").value.trim(); if (!question) return toast("请输入问题");
  $("#ask-a").textContent = "思考中…";
  const r = await api("/api/ask", { method: "POST", body: { question, chain: $("#ask-chain").value || null, company: $("#ask-company").value.trim() || null } });
  $("#ask-a").textContent = r.answer;
}));

// ---------- 自选 ----------
async function loadWatch() {
  const list = await api("/api/watchlist");
  $("#watch-table").innerHTML = `<tr><th>名称</th><th>代码</th><th>备注</th><th></th></tr>` + list.map((w) =>
    `<tr><td>${coLink(w.name)}</td><td>${esc(w.ticker || "")}</td><td>${esc(w.note || "")}</td><td><button class="secondary" data-del="${esc(w.name)}">移除</button></td></tr>`).join("");
  document.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    await api(`/api/watchlist/${encodeURIComponent(b.dataset.del)}`, { method: "DELETE" }); loadWatch();
  }));
}
$("#btn-watch-add").addEventListener("click", async () => {
  const name = $("#w-name").value.trim(); if (!name) return toast("请输入名称");
  await api("/api/watchlist", { method: "POST", body: { name, ticker: $("#w-ticker").value.trim(), note: $("#w-note").value.trim() } });
  ["#w-name", "#w-ticker", "#w-note"].forEach((s) => ($(s).value = "")); loadWatch();
});

// ---------- 启动 ----------
(async () => {
  state.status = await api("/api/status");
  $("#status").textContent = state.status.llm ? `模型：${state.status.model}` : "未配置 OpenRouter Key：只能浏览示例数据";
  await loadChains();
})();
