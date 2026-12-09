"""核心分析：产业链拆解、公司透视、新闻归类、瓶颈雷达、问答。"""
import json
import logging
import re
from datetime import datetime, timedelta, timezone

from . import db, llm, news, prompts, scoring

log = logging.getLogger(__name__)

STAGES = ["上游", "中游", "下游", "配套"]


def _slug(s: str, used: set) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-") or "seg"
    sid, i = base, 2
    while sid in used:
        sid, i = f"{base}-{i}", i + 1
    used.add(sid)
    return sid


def normalize_chain(data: dict, name: str) -> dict:
    """补齐字段、修正 id 和连线，保证前端可以直接画图。"""
    data = dict(data or {})
    data["name"] = name
    data.setdefault("summary", "")
    used: set = set()
    segs = []
    for s in data.get("segments") or []:
        if not isinstance(s, dict) or not s.get("name"):
            continue
        s = dict(s)
        sid = str(s.get("id") or "").strip()
        s["id"] = sid if sid and sid not in used else _slug(sid or s["name"], used)
        used.add(s["id"])
        if s.get("stage") not in STAGES:
            s["stage"] = "中游"
        s.setdefault("description", "")
        s.setdefault("structure", "")
        s["bottleneck"] = {k: scoring.clamp((s.get("bottleneck") or {}).get(k, 0)) for k in scoring.WEIGHTS}
        comps = []
        for c in s.get("companies") or []:
            if isinstance(c, dict) and c.get("name"):
                c.setdefault("ticker", "")
                c.setdefault("market", "")
                c.setdefault("share", "")
                c.setdefault("advantages", "")
                if c.get("confidence") not in ("披露", "报道", "推测"):
                    c["confidence"] = "推测"
                comps.append(c)
        s["companies"] = comps
        s.setdefault("watch_signals", [])
        segs.append(s)
    data["segments"] = segs
    ids = {s["id"] for s in segs}
    data["links"] = [
        l for l in (data.get("links") or [])
        if isinstance(l, dict) and l.get("from") in ids and l.get("to") in ids and l["from"] != l["to"]
    ]
    kws = [k for k in (data.get("news_keywords") or []) if isinstance(k, str) and k.strip()]
    data["news_keywords"] = kws or [name] + [s["name"] for s in segs[:6]]
    return data


def build_chain(name: str, focus: str = "") -> dict:
    focus_txt = f"重点关注：{focus}。" if focus else ""
    raw = llm.chat_json(prompts.CHAIN_SYSTEM,
                        prompts.CHAIN_USER.format(industry=name, focus=focus_txt),
                        max_tokens=12000)
    data = normalize_chain(raw, name)
    data["as_of"] = datetime.now(timezone.utc).date().isoformat()
    db.save_chain(name, data, "llm")
    return db.get_chain(name)


def normalize_company(data: dict, name: str) -> dict:
    data = dict(data or {})
    data.setdefault("name", name)
    for key in ("positions", "suppliers", "customers", "competitors", "moat", "risks",
                "watch_signals", "news_keywords"):
        if not isinstance(data.get(key), list):
            data[key] = []
    for key in ("suppliers", "customers"):
        for it in data[key]:
            if isinstance(it, dict) and it.get("confidence") not in ("披露", "报道", "推测"):
                it["confidence"] = "推测"
    if not data["news_keywords"]:
        data["news_keywords"] = [data["name"]]
    return data


def build_company(name: str) -> dict:
    raw = llm.chat_json(prompts.COMPANY_SYSTEM, prompts.COMPANY_USER.format(company=name), max_tokens=8000)
    data = normalize_company(raw, name)
    data["as_of"] = datetime.now(timezone.utc).date().isoformat()
    db.save_company(name, data, "llm")
    return db.get_company(name)


def find_company_in_chains(name: str) -> list[dict]:
    """在已建好的产业链里找这家公司出现在哪些环节（不需要大模型）。"""
    hits = []
    key = name.lower()
    for meta in db.list_chains():
        chain = db.get_chain(meta["name"])
        for s in chain.get("segments", []):
            for c in s.get("companies", []):
                if key in c.get("name", "").lower() or (c.get("ticker") and key == c["ticker"].lower()):
                    hits.append({"chain": chain["name"], "segment_id": s["id"], "segment": s["name"],
                                 "stage": s["stage"], "company": c})
    return hits


def radar(chain_name: str, days: int = 30) -> list[dict]:
    chain = db.get_chain(chain_name)
    if not chain:
        return []
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")
    signals = db.segment_signal_counts(chain_name, since)
    rows = []
    for s in chain["segments"]:
        sig = signals.get(s["id"], {"news": 0, "tightness": 0})
        sc = scoring.score(s.get("bottleneck"), sig["tightness"])
        rows.append({
            "segment_id": s["id"], "segment": s["name"], "stage": s["stage"],
            "structure": s.get("structure", ""), "reason": s.get("bottleneck_reason", ""),
            "news_30d": sig["news"], "tightness_30d": sig["tightness"], **sc,
            "companies": [c["name"] for c in s.get("companies", [])],
        })
    rows.sort(key=lambda r: r["score"], reverse=True)
    return rows


def _catalog() -> tuple[str, dict]:
    lines, valid = [], {}
    for meta in db.list_chains():
        ch = db.get_chain(meta["name"])
        valid[ch["name"]] = {s["id"] for s in ch["segments"]}
        segs = "; ".join(f"{s['id']}: {s['name']}" for s in ch["segments"])
        lines.append(f"{ch['name']} → {segs}")
    return "\n".join(lines), valid


def analyze_pending(batch: int = 25, max_batches: int = 8) -> int:
    """用大模型给未分析的新闻归类，返回处理条数。"""
    catalog, valid = _catalog()
    done = 0
    for _ in range(max_batches):
        items = db.pending_news(batch)
        if not items:
            break
        text = "\n".join(f"{it['id']} | {it['title']} | {it.get('source') or ''}" for it in items)
        res = llm.chat_json(prompts.NEWS_SYSTEM, prompts.NEWS_USER.format(catalog=catalog, items=text),
                            max_tokens=6000)
        results = {r.get("id"): r for r in (res.get("results") if isinstance(res, dict) else res) or []
                   if isinstance(r, dict)}
        for it in items:
            a = results.get(it["id"]) or {"relevant": False}
            if a.get("chain") not in valid:
                a["chain"] = it.get("query_chain") if a.get("relevant") else None
            if a.get("segment_id") and a["segment_id"] not in valid.get(a.get("chain"), set()):
                a["segment_id"] = None
            db.save_news_analysis(it["id"], a)
            done += 1
    return done


def refresh_news(chain_names: list[str] | None = None, analyze: bool = True) -> dict:
    names = chain_names or [c["name"] for c in db.list_chains()]
    added = 0
    for n in names:
        ch = db.get_chain(n)
        if ch:
            added += db.insert_news(news.fetch_for_chain(ch))
    added += db.insert_news(news.fetch_extra())
    analyzed = 0
    if analyze:
        try:
            analyzed = analyze_pending()
        except llm.LLMNotConfigured:
            pass
    return {"added": added, "analyzed": analyzed}


def answer(question: str, chain: str | None = None, company: str | None = None) -> dict:
    ctx = []
    if chain and (ch := db.get_chain(chain)):
        slim = {k: v for k, v in ch.items() if k not in ("_meta", "news_keywords")}
        ctx.append(f"【产业链 {chain}】\n" + json.dumps(slim, ensure_ascii=False)[:30000])
        ctx.append("【瓶颈雷达】\n" + json.dumps(radar(chain)[:10], ensure_ascii=False))
    if company and (co := db.get_company(company)):
        ctx.append(f"【公司 {company}】\n" + json.dumps(co, ensure_ascii=False)[:15000])
    recent = db.list_news(chain=chain, company=company, limit=40)
    if recent:
        ctx.append("【近期新闻】\n" + "\n".join(
            f"- {n.get('published', '')[:10]} {n.get('summary') or n['title']}（{n.get('source') or ''}）" for n in recent))
    if not ctx:
        ctx.append("（暂无本地资料，请基于通用知识回答并标注推测。）")
    out = llm.chat([{"role": "system", "content": prompts.QA_SYSTEM},
                    {"role": "user", "content": prompts.QA_USER.format(context="\n\n".join(ctx), question=question)}],
                   temperature=0.3, max_tokens=3000)
    return {"answer": out, "context_news": len(recent)}
