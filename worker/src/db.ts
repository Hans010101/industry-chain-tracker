import { Env, Json } from "./types";
import type { NewsItem } from "./news";

export const now = () => new Date().toISOString().slice(0, 19) + "+00:00";

export async function saveChain(env: Env, name: string, data: Json, source: string) {
  await env.DB.prepare(
    "INSERT INTO chains(name, data, source, updated_at) VALUES(?,?,?,?) " +
      "ON CONFLICT(name) DO UPDATE SET data=excluded.data, source=excluded.source, updated_at=excluded.updated_at",
  )
    .bind(name, JSON.stringify(data), source, now())
    .run();
}

export async function getChain(env: Env, name: string): Promise<Json | null> {
  const row = await env.DB.prepare("SELECT * FROM chains WHERE name=?").bind(name).first<Json>();
  if (!row) return null;
  const data = JSON.parse(row.data);
  data._meta = { source: row.source, updated_at: row.updated_at };
  return data;
}

export async function listChains(env: Env) {
  const { results } = await env.DB.prepare("SELECT name, source, updated_at FROM chains ORDER BY name").all<Json>();
  return results;
}

export async function allChains(env: Env): Promise<Json[]> {
  const { results } = await env.DB.prepare("SELECT data FROM chains ORDER BY name").all<Json>();
  return results.map((r) => JSON.parse(r.data));
}

export async function saveCompany(env: Env, name: string, data: Json, source: string) {
  await env.DB.prepare(
    "INSERT INTO companies(name, data, source, updated_at) VALUES(?,?,?,?) " +
      "ON CONFLICT(name) DO UPDATE SET data=excluded.data, source=excluded.source, updated_at=excluded.updated_at",
  )
    .bind(name, JSON.stringify(data), source, now())
    .run();
}

export async function getCompany(env: Env, name: string): Promise<Json | null> {
  const row = await env.DB.prepare("SELECT * FROM companies WHERE name=?").bind(name).first<Json>();
  if (!row) return null;
  const data = JSON.parse(row.data);
  data._meta = { source: row.source, updated_at: row.updated_at };
  return data;
}

export async function listCompanies(env: Env) {
  const { results } = await env.DB.prepare("SELECT name, source, updated_at FROM companies ORDER BY updated_at DESC").all<Json>();
  return results;
}

export async function insertNews(env: Env, items: NewsItem[]): Promise<number> {
  if (!items.length) return 0;
  const ts = now();
  const stmts = items.map((it) =>
    env.DB.prepare(
      "INSERT OR IGNORE INTO news(url, title, source, published, query_chain, fetched_at) VALUES(?,?,?,?,?,?)",
    ).bind(it.url, it.title, it.source, it.published, it.query_chain, ts),
  );
  const res = await env.DB.batch(stmts);
  return res.reduce((s, r) => s + (r.meta?.changes || 0), 0);
}

export async function pendingNews(env: Env, limit: number) {
  const { results } = await env.DB.prepare("SELECT * FROM news WHERE analyzed=0 ORDER BY published DESC LIMIT ?")
    .bind(limit)
    .all<Json>();
  return results;
}

export function newsAnalysisStmt(env: Env, id: number, a: Json) {
  return env.DB.prepare(
    "UPDATE news SET analyzed=1, relevant=?, chain=?, segment_id=?, event_type=?, impact=?, tightness=?, summary=?, companies=? WHERE id=?",
  ).bind(
    a.relevant ? 1 : 0,
    a.chain ?? null,
    a.segment_id ?? null,
    a.event_type ?? null,
    a.impact ?? null,
    Number(a.tightness) || 0,
    a.summary ?? null,
    JSON.stringify(a.companies || []),
    id,
  );
}

export async function listNews(env: Env, f: { chain?: string | null; segment?: string | null; company?: string | null; limit?: number }) {
  let sql = "SELECT * FROM news WHERE (relevant=1 OR analyzed=0)";
  const args: unknown[] = [];
  if (f.chain) {
    sql += " AND (chain=? OR (chain IS NULL AND query_chain=?))";
    args.push(f.chain, f.chain);
  }
  if (f.segment) {
    sql += " AND segment_id=?";
    args.push(f.segment);
  }
  if (f.company) {
    sql += " AND (companies LIKE ? OR title LIKE ?)";
    args.push(`%${f.company}%`, `%${f.company}%`);
  }
  sql += " ORDER BY published DESC LIMIT ?";
  args.push(Math.min(f.limit || 100, 500));
  const { results } = await env.DB.prepare(sql).bind(...args).all<Json>();
  return results.map((r): Json => ({ ...r, companies: r.companies ? JSON.parse(r.companies) : [] }));
}

export async function segmentSignals(env: Env, chain: string, since: string) {
  const { results } = await env.DB.prepare(
    "SELECT segment_id, COUNT(*) n, COALESCE(SUM(tightness),0) t FROM news " +
      "WHERE relevant=1 AND chain=? AND published>=? AND segment_id IS NOT NULL GROUP BY segment_id",
  )
    .bind(chain, since)
    .all<Json>();
  const out: Record<string, { news: number; tightness: number }> = {};
  for (const r of results) out[r.segment_id] = { news: r.n, tightness: r.t };
  return out;
}

export async function getMeta(env: Env, key: string): Promise<string | null> {
  const r = await env.DB.prepare("SELECT value FROM meta WHERE key=?").bind(key).first<{ value: string }>();
  return r?.value ?? null;
}

export async function setMeta(env: Env, key: string, value: string) {
  await env.DB.prepare("INSERT INTO meta(key, value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind(key, value)
    .run();
}

export async function listWatch(env: Env) {
  const { results } = await env.DB.prepare("SELECT * FROM watchlist ORDER BY added_at").all<Json>();
  return results;
}

export async function addWatch(env: Env, name: string, ticker: string | null, note: string | null) {
  await env.DB.prepare(
    "INSERT INTO watchlist(name, ticker, note, added_at) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET ticker=excluded.ticker, note=excluded.note",
  )
    .bind(name, ticker, note, now())
    .run();
}

export async function removeWatch(env: Env, name: string) {
  await env.DB.prepare("DELETE FROM watchlist WHERE name=?").bind(name).run();
}
