import * as A from "./analysis";
import * as db from "./db";
import { fundamentals } from "./market";
import { SCHEMA } from "./schema";
import { LABELS, WEIGHTS } from "./scoring";
import { Env, HttpError, Json } from "./types";

import semiconductor from "../../seed/semiconductor.json";
import memory from "../../seed/memory.json";
import aiCompute from "../../seed/ai-compute.json";
import aiSoftware from "../../seed/ai-software.json";

const SEEDS: Json[] = [semiconductor, memory, aiCompute, aiSoftware];
let ready: Promise<void> | null = null;

/** 首次请求时建表并载入示例产业链（已存在的不覆盖）。 */
async function ensureReady(env: Env) {
  ready ??= (async () => {
    await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
    if ((await db.getMeta(env, "seeded")) === "1") return;
    for (const seed of SEEDS)
      if (!(await db.getChain(env, seed.name))) await db.saveChain(env, seed.name, A.normalizeChain(seed, seed.name), "seed");
    await db.setMeta(env, "seeded", "1");
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

async function body(req: Request): Promise<Json> {
  try {
    return (await req.json()) as Json;
  } catch {
    return {};
  }
}

/** 备用的简单密码保护（推荐用 Cloudflare Access，这里只在设置了 APP_PASSWORD 时生效）。 */
function checkPassword(req: Request, env: Env): Response | null {
  if (!env.APP_PASSWORD) return null;
  const h = req.headers.get("Authorization") || "";
  if (h.startsWith("Basic ")) {
    const [, pass] = atob(h.slice(6)).split(":");
    if (pass === env.APP_PASSWORD) return null;
  }
  return new Response("需要登录", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="industry-chain-tracker", charset="UTF-8"' } });
}

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const path = decodeURIComponent(url.pathname);
  const q = url.searchParams;
  const m = req.method;
  const seg = (prefix: string) => (path.startsWith(prefix) ? path.slice(prefix.length) : null);

  if (path === "/api/status")
    return json({
      llm: !!env.OPENROUTER_API_KEY,
      model: env.OPENROUTER_MODEL,
      news_refresh_minutes: 60,
      last_refresh: await db.getMeta(env, "last_refresh"),
      weights: WEIGHTS,
      labels: LABELS,
    });

  // 产业链
  if (path === "/api/chains" && m === "GET") return json(await db.listChains(env));
  if (path === "/api/chains" && m === "POST") {
    const b = await body(req);
    const name = String(b.name || "").trim();
    if (!name) throw new HttpError(400, "请输入行业名称");
    const ch = (await A.buildChain(env, name, String(b.focus || "").trim()))!;
    return json({ ...ch, radar: await A.radar(env, ch) });
  }
  let name = seg("/api/chains/");
  if (name && m === "GET") {
    const ch = await db.getChain(env, name);
    if (!ch) throw new HttpError(404, "还没有这条产业链，可以点“生成”让大模型拆解。");
    return json({ ...ch, radar: await A.radar(env, ch) });
  }

  // 公司
  if (path === "/api/companies" && m === "GET") return json(await db.listCompanies(env));
  if (path === "/api/companies" && m === "POST") {
    const n = String((await body(req)).name || "").trim();
    if (!n) throw new HttpError(400, "请输入公司名称");
    return json({ company: await A.buildCompany(env, n), in_chains: await A.findCompanyInChains(env, n) });
  }
  name = seg("/api/companies/");
  if (name && m === "GET") return json({ company: await db.getCompany(env, name), in_chains: await A.findCompanyInChains(env, name) });

  name = seg("/api/market/");
  if (name && m === "GET") return json(await fundamentals(name));

  // 新闻
  if (path === "/api/news" && m === "GET")
    return json(await db.listNews(env, { chain: q.get("chain"), segment: q.get("segment"), company: q.get("company"), limit: Number(q.get("limit") || 100) }));
  if (path === "/api/news/refresh" && m === "POST") {
    const b = await body(req);
    return json(await A.refreshNews(env, Array.isArray(b.chains) ? b.chains : null));
  }

  // 问答
  if (path === "/api/ask" && m === "POST") {
    const b = await body(req);
    const question = String(b.question || "").trim();
    if (!question) throw new HttpError(400, "请输入问题");
    return json(await A.answer(env, question, b.chain || null, b.company || null));
  }

  // 自选
  if (path === "/api/watchlist" && m === "GET") return json(await db.listWatch(env));
  if (path === "/api/watchlist" && m === "POST") {
    const b = await body(req);
    const n = String(b.name || "").trim();
    if (!n) throw new HttpError(400, "请输入名称");
    await db.addWatch(env, n, String(b.ticker || "").trim() || null, b.note || null);
    return json(await db.listWatch(env));
  }
  name = seg("/api/watchlist/");
  if (name && m === "DELETE") {
    await db.removeWatch(env, name);
    return json(await db.listWatch(env));
  }

  throw new HttpError(404, "接口不存在");
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const denied = checkPassword(req, env);
    if (denied) return denied;
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      await ensureReady(env);
      return await route(req, env, ctx);
    } catch (e) {
      if (e instanceof HttpError) return json({ detail: e.message }, e.status);
      console.error(e);
      return json({ detail: `服务器错误：${(e as Error).message}` }, 500);
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        await ensureReady(env);
        console.log("定时刷新新闻", JSON.stringify(await A.refreshNews(env)));
      })(),
    );
  },
} satisfies ExportedHandler<Env>;
