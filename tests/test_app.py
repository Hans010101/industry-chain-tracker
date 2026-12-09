import json
import re

from app import analysis, db, llm, news, scoring


def test_seed_chains_load_and_radar(client):
    names = [c["name"] for c in client.get("/api/chains").json()]
    assert {"半导体", "存储", "AI 算力与硬件", "AI 与软件"} <= set(names)
    ch = client.get("/api/chains/存储").json()
    ids = {s["id"] for s in ch["segments"]}
    assert all(l["from"] in ids and l["to"] in ids for l in ch["links"])
    radar = ch["radar"]
    assert radar[0]["score"] >= radar[-1]["score"]
    assert radar[0]["segment_id"] in ("hbm", "dram")


def test_score_weights_and_news_adjustment():
    full = scoring.score({k: 5 for k in scoring.WEIGHTS})
    assert full["score"] == 100
    base = scoring.score({k: 3 for k in scoring.WEIGHTS})
    up = scoring.score({k: 3 for k in scoring.WEIGHTS}, news_tightness=4)
    assert up["score"] > base["score"] and up["news_adj"] == 4.0
    capped = scoring.score({k: 3 for k in scoring.WEIGHTS}, news_tightness=100)
    assert capped["news_adj"] == 6.0  # 最多 +1.5 分 × 20/5


def test_normalize_chain_fixes_bad_ids_and_links():
    raw = {"segments": [{"name": "A", "id": "x", "stage": "上游"}, {"name": "B", "id": "x", "stage": "奇怪"}],
           "links": [{"from": "x", "to": "nope"}, {"from": "x", "to": "x"}]}
    data = analysis.normalize_chain(raw, "测试")
    a, b = data["segments"]
    assert a["id"] != b["id"] and b["stage"] == "中游"
    assert data["links"] == []
    assert data["news_keywords"]


def test_extract_json_variants():
    assert llm.extract_json('```json\n{"a":1}\n```') == {"a": 1}
    assert llm.extract_json('好的：{"a":[1,2]} 以上') == {"a": [1, 2]}


def test_generate_chain_with_mocked_llm(client, monkeypatch):
    fake = {"name": "人形机器人", "summary": "s", "segments": [
        {"id": "reducer", "stage": "上游", "name": "减速器", "bottleneck": {"concentration": 4},
         "companies": [{"name": "绿的谐波", "ticker": "688017.SS", "confidence": "报道"}]},
        {"id": "robot", "stage": "下游", "name": "整机", "companies": []}],
        "links": [{"from": "reducer", "to": "robot", "label": "减速器"}], "news_keywords": ["人形机器人"]}
    monkeypatch.setattr(llm, "chat_json", lambda *a, **k: fake)
    r = client.post("/api/chains", json={"name": "人形机器人"})
    assert r.status_code == 200
    body = r.json()
    assert body["_meta"]["source"] == "llm" and len(body["radar"]) == 2
    hits = client.get("/api/companies/绿的谐波").json()["in_chains"]
    assert hits and hits[0]["segment"] == "减速器"


def test_news_pipeline_with_mocked_sources(client, monkeypatch):
    rss = """<?xml version="1.0"?><rss><channel><title>t</title>
      <item><title>SK hynix raises HBM prices</title><link>https://ex.com/1</link><pubDate>Mon, 07 Dec 2026 08:00:00 GMT</pubDate></item>
      <item><title>Unrelated sports news</title><link>https://ex.com/2</link><pubDate>Mon, 07 Dec 2026 09:00:00 GMT</pubDate></item>
    </channel></rss>"""
    monkeypatch.setattr(news, "google_news", lambda q, lang, chain, limit: news.parse_feed(rss, chain, limit))
    monkeypatch.setattr(news, "cls_telegraph", lambda *a, **k: [])

    def fake_llm(system, user, **kw):
        ids = [int(m) for m in re.findall(r"^(\d+) \| ", user, re.M)]
        return {"results": [
            {"id": ids[0], "relevant": True, "chain": "存储", "segment_id": "hbm", "event_type": "涨价",
             "impact": "利好", "tightness": 1, "companies": [{"name": "SK 海力士", "direction": "利好"}], "summary": "海力士 HBM 涨价"},
            {"id": ids[1], "relevant": False}]}
    monkeypatch.setattr(llm, "chat_json", fake_llm)
    r = client.post("/api/news/refresh", json={"chains": ["存储"]}).json()
    assert r == {"added": 2, "analyzed": 2}
    items = client.get("/api/news?chain=存储").json()
    assert len(items) == 1 and items[0]["segment_id"] == "hbm"
    radar = {x["segment_id"]: x for x in client.get("/api/chains/存储").json()["radar"]}
    assert radar["hbm"]["news_30d"] == 1 and radar["hbm"]["tightness_30d"] == 1


def test_llm_not_configured_returns_400(client, monkeypatch):
    from app import config
    monkeypatch.setattr(config, "OPENROUTER_API_KEY", "")
    r = client.post("/api/ask", json={"question": "HBM 谁最强？"})
    assert r.status_code == 400 and "OPENROUTER_API_KEY" in r.json()["detail"]


def test_watchlist_roundtrip(client):
    client.post("/api/watchlist", json={"name": "中际旭创", "ticker": "300308.SZ"})
    assert client.get("/api/watchlist").json()[0]["ticker"] == "300308.SZ"
    client.delete("/api/watchlist/中际旭创")
    assert client.get("/api/watchlist").json() == []
