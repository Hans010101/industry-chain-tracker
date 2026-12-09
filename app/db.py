"""SQLite 存储：产业链、公司、新闻事件、自选标的。"""
import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS chains (
    name TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    source TEXT NOT NULL,          -- seed | llm
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS companies (
    name TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    source TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS news (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    source TEXT,
    published TEXT,
    query_chain TEXT,              -- 抓取时所属的产业链
    analyzed INTEGER NOT NULL DEFAULT 0,
    relevant INTEGER,
    chain TEXT,
    segment_id TEXT,
    event_type TEXT,
    impact TEXT,
    tightness INTEGER,             -- -1 供需放松 / 0 无关 / 1 供需趋紧
    summary TEXT,
    companies TEXT,                -- JSON 列表
    fetched_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_news_chain ON news(chain, published);
CREATE TABLE IF NOT EXISTS watchlist (
    name TEXT PRIMARY KEY,
    ticker TEXT,
    note TEXT,
    added_at TEXT NOT NULL
);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect() -> sqlite3.Connection:
    config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(config.DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


@contextmanager
def session():
    conn = connect()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init() -> None:
    with session() as c:
        c.executescript(SCHEMA)


# ---- 产业链 ----
def save_chain(name: str, data: dict, source: str) -> None:
    with session() as c:
        c.execute(
            "INSERT INTO chains(name, data, source, updated_at) VALUES(?,?,?,?) "
            "ON CONFLICT(name) DO UPDATE SET data=excluded.data, source=excluded.source, updated_at=excluded.updated_at",
            (name, json.dumps(data, ensure_ascii=False), source, now()),
        )


def get_chain(name: str) -> dict | None:
    with session() as c:
        row = c.execute("SELECT * FROM chains WHERE name=?", (name,)).fetchone()
    if not row:
        return None
    data = json.loads(row["data"])
    data["_meta"] = {"source": row["source"], "updated_at": row["updated_at"]}
    return data


def list_chains() -> list[dict]:
    with session() as c:
        rows = c.execute("SELECT name, source, updated_at FROM chains ORDER BY name").fetchall()
    return [dict(r) for r in rows]


# ---- 公司 ----
def save_company(name: str, data: dict, source: str) -> None:
    with session() as c:
        c.execute(
            "INSERT INTO companies(name, data, source, updated_at) VALUES(?,?,?,?) "
            "ON CONFLICT(name) DO UPDATE SET data=excluded.data, source=excluded.source, updated_at=excluded.updated_at",
            (name, json.dumps(data, ensure_ascii=False), source, now()),
        )


def get_company(name: str) -> dict | None:
    with session() as c:
        row = c.execute("SELECT * FROM companies WHERE name=?", (name,)).fetchone()
    if not row:
        return None
    data = json.loads(row["data"])
    data["_meta"] = {"source": row["source"], "updated_at": row["updated_at"]}
    return data


def list_companies() -> list[dict]:
    with session() as c:
        rows = c.execute("SELECT name, source, updated_at FROM companies ORDER BY updated_at DESC").fetchall()
    return [dict(r) for r in rows]


# ---- 新闻 ----
def insert_news(items: list[dict]) -> int:
    added = 0
    with session() as c:
        for it in items:
            cur = c.execute(
                "INSERT OR IGNORE INTO news(url, title, source, published, query_chain, fetched_at) VALUES(?,?,?,?,?,?)",
                (it["url"], it["title"], it.get("source"), it.get("published"), it.get("query_chain"), now()),
            )
            added += cur.rowcount
    return added


def pending_news(limit: int = 50) -> list[dict]:
    with session() as c:
        rows = c.execute(
            "SELECT * FROM news WHERE analyzed=0 ORDER BY published DESC LIMIT ?", (limit,)
        ).fetchall()
    return [dict(r) for r in rows]


def save_news_analysis(news_id: int, a: dict) -> None:
    with session() as c:
        c.execute(
            "UPDATE news SET analyzed=1, relevant=?, chain=?, segment_id=?, event_type=?, impact=?, "
            "tightness=?, summary=?, companies=? WHERE id=?",
            (
                1 if a.get("relevant") else 0,
                a.get("chain"),
                a.get("segment_id"),
                a.get("event_type"),
                a.get("impact"),
                int(a.get("tightness") or 0),
                a.get("summary"),
                json.dumps(a.get("companies") or [], ensure_ascii=False),
                news_id,
            ),
        )


def list_news(chain: str | None = None, segment_id: str | None = None, company: str | None = None,
              limit: int = 100, only_relevant: bool = True) -> list[dict]:
    sql = "SELECT * FROM news WHERE 1=1"
    args: list = []
    if only_relevant:
        sql += " AND (relevant=1 OR analyzed=0)"
    if chain:
        sql += " AND (chain=? OR (chain IS NULL AND query_chain=?))"
        args += [chain, chain]
    if segment_id:
        sql += " AND segment_id=?"
        args.append(segment_id)
    if company:
        sql += " AND (companies LIKE ? OR title LIKE ?)"
        args += [f"%{company}%", f"%{company}%"]
    sql += " ORDER BY published DESC LIMIT ?"
    args.append(limit)
    with session() as c:
        rows = c.execute(sql, args).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["companies"] = json.loads(d["companies"]) if d.get("companies") else []
        out.append(d)
    return out


def segment_signal_counts(chain: str, since_iso: str) -> dict[str, dict]:
    """每个环节近期新闻条数与供需紧张信号合计。"""
    with session() as c:
        rows = c.execute(
            "SELECT segment_id, COUNT(*) n, COALESCE(SUM(tightness),0) t FROM news "
            "WHERE relevant=1 AND chain=? AND published>=? AND segment_id IS NOT NULL GROUP BY segment_id",
            (chain, since_iso),
        ).fetchall()
    return {r["segment_id"]: {"news": r["n"], "tightness": r["t"]} for r in rows}


# ---- 自选 ----
def add_watch(name: str, ticker: str | None, note: str | None) -> None:
    with session() as c:
        c.execute(
            "INSERT INTO watchlist(name, ticker, note, added_at) VALUES(?,?,?,?) "
            "ON CONFLICT(name) DO UPDATE SET ticker=excluded.ticker, note=excluded.note",
            (name, ticker, note, now()),
        )


def remove_watch(name: str) -> None:
    with session() as c:
        c.execute("DELETE FROM watchlist WHERE name=?", (name,))


def list_watch() -> list[dict]:
    with session() as c:
        rows = c.execute("SELECT * FROM watchlist ORDER BY added_at").fetchall()
    return [dict(r) for r in rows]
