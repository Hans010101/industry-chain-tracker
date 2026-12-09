CREATE TABLE IF NOT EXISTS chains (
    name TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    source TEXT NOT NULL,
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
    query_chain TEXT,
    analyzed INTEGER NOT NULL DEFAULT 0,
    relevant INTEGER,
    chain TEXT,
    segment_id TEXT,
    event_type TEXT,
    impact TEXT,
    tightness INTEGER,
    summary TEXT,
    companies TEXT,
    fetched_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_news_chain ON news(chain, published);
CREATE INDEX IF NOT EXISTS idx_news_pending ON news(analyzed, published);
CREATE TABLE IF NOT EXISTS watchlist (
    name TEXT PRIMARY KEY,
    ticker TEXT,
    note TEXT,
    added_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
