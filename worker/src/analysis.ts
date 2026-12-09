import * as db from "./db";
import { chat, chatJson, LLMNotConfigured } from "./llm";
import * as P from "./prompts";
import { fetchFeed, googleNewsUrl, NewsItem } from "./news";
import { clamp, score, WEIGHTS } from "./scoring";
import { Env, Json } from "./types";

const STAGES = ["上游", "中游", "下游", "配套"];
const CONF = ["披露", "报道", "推测"];

function slug(s: string, used: Set<string>) {
  const base = (s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "seg";
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
  used.add(id);
  return id;
}

export function normalizeChain(raw: Json, name: string): Json {
  const data: Json = { ...(raw || {}) };
  data.name = name;
  data.summary ??= "";
  const used = new Set<string>();
  const segs: Json[] = [];
  for (const s0 of data.segments || []) {
    if (!s0 || typeof s0 !== "object" || !s0.name) continue;
    const s: Json = { ...s0 };
    const sid = String(s.id || "").trim();
    if (sid && !used.has(sid)) {
      s.id = sid;
      used.add(sid);
    } else s.id = slug(sid || s.name, used);
    if (!STAGES.includes(s.stage)) s.stage = "中游";
    s.description ??= "";
    s.structure ??= "";
    const b = s.bottleneck || {};
    s.bottleneck = Object.fromEntries(Object.keys(WEIGHTS).map((k) => [k, clamp(b[k] ?? 0)]));
    s.companies = (s.companies || [])
      .filter((c: Json) => c && typeof c === "object" && c.name)
      .map((c: Json) => ({ ticker: "", market: "", share: "", advantages: "", ...c, confidence: CONF.includes(c.confidence) ? c.confidence : "推测" }));
    s.watch_signals ||= [];
    segs.push(s);
  }
  data.segments = segs;
  const ids = new Set(segs.map((s) => s.id));
  data.links = (data.links || []).filter((l: Json) => l && ids.has(l.from) && ids.has(l.to) && l.from !== l.to);
  const kws = (data.news_keywords || []).filter((k: unknown) => typeof k === "string" && k.trim());
  data.news_keywords = kws.length ? kws : [name, ...segs.slice(0, 6).map((s) => s.name)];
  return data;
}

export async function buildChain(env: Env, name: string, focus: string) {
  const raw = await chatJson(env, P.CHAIN_SYSTEM, P.CHAIN_USER(name, focus ? `重点关注：${focus}。` : ""), 12000);
  const data = normalizeChain(raw, name);
  data.as_of = new Date().toISOString().slice(0, 10);
  await db.saveChain(env, name, data, "llm");
  return db.getChain(env, name);
}

export function normalizeCompany(raw: Json, name: string): Json {
  const data: Json = { ...(raw || {}) };
  data.name ||= name;
  for (const k of ["positions", "suppliers", "customers", "competitors", "moat", "risks", "watch_signals", "news_keywords"])
    if (!Array.isArray(data[k])) data[k] = [];
  for (const k of ["suppliers", "customers"])
    for (const it of data[k]) if (it && !CONF.includes(it.confidence)) it.confidence = "推测";
  if (!data.news_keywords.length) data.news_keywords = [data.name];
  return data;
}

export async function buildCompany(env: Env, name: string) {
  const raw = await chatJson(env, P.COMPANY_SYSTEM, P.COMPANY_USER(name), 8000);
  const data = normalizeCompany(raw, name);
  data.as_of = new Date().toISOString().slice(0, 10);
  await db.saveCompany(env, name, data, "llm");
  return db.getCompany(env, name);
}

export async function findCompanyInChains(env: Env, name: string) {
  const key = name.toLowerCase();
  const hits: Json[] = [];
  for (const ch of await db.allChains(env))
    for (const s of ch.segments || [])
      for (const c of s.companies || [])
        if (String(c.name).toLowerCase().includes(key) || (c.ticker && String(c.ticker).toLowerCase() === key))
          hits.push({ chain: ch.name, segment_id: s.id, segment: s.name, stage: s.stage, company: c });
  return hits;
}

export async function radar(env: Env, chain: Json, days = 30) {
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 19);
  const sig = await db.segmentSignals(env, chain.name, since);
  const rows = (chain.segments || []).map((s: Json) => {
    const g = sig[s.id] || { news: 0, tightness: 0 };
    return {
      segment_id: s.id,
      segment: s.name,
      stage: s.stage,
      structure: s.structure || "",
      reason: s.bottleneck_reason || "",
      news_30d: g.news,
      tightness_30d: g.tightness,
      ...score(s.bottleneck, g.tightness),
      companies: (s.companies || []).map((c: Json) => c.name),
    };
  });
  return rows.sort((a: Json, b: Json) => b.score - a.score);
}

export async function analyzePending(env: Env, batch = 25, maxBatches = 2) {
  const chains = await db.allChains(env);
  const valid: Record<string, Set<string>> = {};
  const catalog = chains
    .map((ch) => {
      valid[ch.name] = new Set(ch.segments.map((s: Json) => s.id));
      return `${ch.name} → ${ch.segments.map((s: Json) => `${s.id}: ${s.name}`).join("; ")}`;
    })
    .join("\n");
  let done = 0;
  for (let b = 0; b < maxBatches; b++) {
    const items = await db.pendingNews(env, batch);
    if (!items.length) break;
    const text = items.map((it) => `${it.id} | ${it.title} | ${it.source || ""}`).join("\n");
    const res = await chatJson(env, P.NEWS_SYSTEM, P.NEWS_USER(catalog, text), 6000);
    const list: Json[] = (Array.isArray(res) ? res : res?.results) || [];
    const byId = new Map(list.filter((r) => r && typeof r === "object").map((r) => [Number(r.id), r]));
    const stmts = items.map((it) => {
      const a: Json = { ...(byId.get(it.id) || { relevant: false }) };
      if (!(a.chain in valid)) a.chain = a.relevant ? it.query_chain : null;
      if (a.segment_id && !valid[a.chain]?.has(a.segment_id)) a.segment_id = null;
      return db.newsAnalysisStmt(env, it.id, a);
    });
    await env.DB.batch(stmts);
    done += items.length;
  }
  return done;
}

/** 所有待抓的 RSS 地址（产业链关键词 + 自选 + 额外源），按轮转游标每次只抓一部分，避开 Workers 子请求上限。 */
async function feedList(env: Env, onlyChains?: string[] | null) {
  const feeds: { url: string; chain: string | null }[] = [];
  for (const ch of await db.allChains(env)) {
    if (onlyChains?.length && !onlyChains.includes(ch.name)) continue;
    for (const kw of (ch.news_keywords || []).slice(0, 15)) feeds.push({ url: googleNewsUrl(kw), chain: ch.name });
  }
  if (!onlyChains?.length) {
    for (const w of await db.listWatch(env)) feeds.push({ url: googleNewsUrl(w.name), chain: null });
    for (const u of (env.EXTRA_FEEDS || "").split(",").map((s) => s.trim()).filter(Boolean)) feeds.push({ url: u, chain: null });
  }
  return feeds;
}

export async function refreshNews(env: Env, onlyChains?: string[] | null, analyze = true) {
  const feeds = await feedList(env, onlyChains);
  const per = Number(env.FEEDS_PER_RUN || 16);
  const limit = Number(env.NEWS_PER_QUERY || 12);
  const cursorKey = onlyChains?.length ? `cursor:${onlyChains.join(",")}` : "cursor:all";
  const start = Number((await db.getMeta(env, cursorKey)) || 0) % Math.max(feeds.length, 1);
  const picked = Array.from({ length: Math.min(per, feeds.length) }, (_, i) => feeds[(start + i) % feeds.length]);
  await db.setMeta(env, cursorKey, String(start + picked.length));
  const results = await Promise.all(picked.map((f) => fetchFeed(f.url, f.chain, limit)));
  const items: NewsItem[] = results.flat();
  const added = await db.insertNews(env, items);
  let analyzed = 0;
  if (analyze) {
    try {
      analyzed = await analyzePending(env);
    } catch (e) {
      if (!(e instanceof LLMNotConfigured)) throw e;
    }
  }
  await db.setMeta(env, "last_refresh", db.now());
  return { added, analyzed, feeds: picked.length, total_feeds: feeds.length };
}

export async function answer(env: Env, question: string, chainName?: string | null, company?: string | null) {
  const ctx: string[] = [];
  if (chainName) {
    const ch = await db.getChain(env, chainName);
    if (ch) {
      const { _meta, news_keywords, ...slim } = ch;
      ctx.push(`【产业链 ${chainName}】\n` + JSON.stringify(slim).slice(0, 30000));
      ctx.push("【瓶颈雷达】\n" + JSON.stringify((await radar(env, ch)).slice(0, 10)));
    }
  }
  if (company) {
    const co = await db.getCompany(env, company);
    if (co) ctx.push(`【公司 ${company}】\n` + JSON.stringify(co).slice(0, 15000));
  }
  const recent = await db.listNews(env, { chain: chainName, company, limit: 40 });
  if (recent.length)
    ctx.push("【近期新闻】\n" + recent.map((n) => `- ${String(n.published || "").slice(0, 10)} ${n.summary || n.title}（${n.source || ""}）`).join("\n"));
  if (!ctx.length) ctx.push("（暂无本地资料，请基于通用知识回答并标注推测。）");
  const out = await chat(env, [
    { role: "system", content: P.QA_SYSTEM },
    { role: "user", content: P.QA_USER(ctx.join("\n\n"), question) },
  ], { temperature: 0.3, maxTokens: 3000 });
  return { answer: out, context_news: recent.length };
}
