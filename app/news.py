"""新闻抓取：Google News RSS（中英文）、财联社电报（需安装 akshare）、自定义 RSS。"""
import logging
import time
from datetime import datetime, timezone
from urllib.parse import quote

import feedparser
import httpx

from . import config

log = logging.getLogger(__name__)

UA = {"User-Agent": "Mozilla/5.0 (industry-chain-tracker)"}


def _iso(struct_time) -> str | None:
    if not struct_time:
        return None
    return datetime.fromtimestamp(time.mktime(struct_time), tz=timezone.utc).isoformat(timespec="seconds")


def parse_feed(content: bytes | str, query_chain: str | None, limit: int) -> list[dict]:
    feed = feedparser.parse(content)
    out = []
    for e in feed.entries[:limit]:
        link = e.get("link")
        title = (e.get("title") or "").strip()
        if not link or not title:
            continue
        src = ""
        if e.get("source") and hasattr(e.source, "get"):
            src = e.source.get("title", "")
        out.append({
            "url": link,
            "title": title,
            "source": src or feed.feed.get("title", ""),
            "published": _iso(e.get("published_parsed")) or datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "query_chain": query_chain,
        })
    return out


def google_news(query: str, lang: str, query_chain: str | None, limit: int) -> list[dict]:
    if lang == "zh":
        params = "hl=zh-CN&gl=CN&ceid=CN:zh-Hans"
    else:
        params = "hl=en-US&gl=US&ceid=US:en"
    url = f"https://news.google.com/rss/search?q={quote(query + ' when:7d')}&{params}"
    try:
        r = httpx.get(url, headers=UA, timeout=20, follow_redirects=True)
        r.raise_for_status()
    except httpx.HTTPError as e:
        log.warning("Google News 抓取失败 %s: %s", query, e)
        return []
    return parse_feed(r.content, query_chain, limit)


def rss(url: str, limit: int) -> list[dict]:
    try:
        r = httpx.get(url, headers=UA, timeout=20, follow_redirects=True)
        r.raise_for_status()
    except httpx.HTTPError as e:
        log.warning("RSS 抓取失败 %s: %s", url, e)
        return []
    return parse_feed(r.content, None, limit)


def cls_telegraph(keywords: list[str], query_chain: str | None, limit: int = 50) -> list[dict]:
    """财联社电报（通过 akshare），按关键词过滤。没装 akshare 时返回空。"""
    try:
        import akshare as ak  # type: ignore
    except ImportError:
        return []
    try:
        df = ak.stock_info_global_cls(symbol="全部")
    except Exception as e:  # akshare 接口经常变动
        log.warning("财联社电报抓取失败: %s", e)
        return []
    cols = list(df.columns)
    title_col = next((c for c in cols if "标题" in c), None)
    body_col = next((c for c in cols if "内容" in c), None)
    date_col = next((c for c in cols if "日期" in c), None)
    time_col = next((c for c in cols if "时间" in c), None)
    out = []
    for _, row in df.iterrows():
        title = str(row.get(title_col) or "") if title_col else ""
        body = str(row.get(body_col) or "") if body_col else ""
        text = title or body[:80]
        if not text or not any(k.lower() in (title + body).lower() for k in keywords):
            continue
        published = f"{row.get(date_col, '')}T{row.get(time_col, '')}" if date_col else None
        out.append({
            "url": f"cls://{published}/{hash(text) & 0xffffffff:x}",
            "title": text,
            "source": "财联社电报",
            "published": published,
            "query_chain": query_chain,
        })
        if len(out) >= limit:
            break
    return out


def fetch_for_chain(chain: dict) -> list[dict]:
    name = chain.get("name")
    keywords = chain.get("news_keywords") or [name]
    items: list[dict] = []
    for kw in keywords[:12]:
        lang = "en" if kw.isascii() else "zh"
        items += google_news(kw, lang, name, config.NEWS_PER_QUERY)
    items += cls_telegraph(keywords, name)
    return items


def fetch_for_company(company: dict) -> list[dict]:
    keywords = company.get("news_keywords") or [company.get("name", "")]
    items: list[dict] = []
    for kw in keywords[:6]:
        lang = "en" if kw.isascii() else "zh"
        items += google_news(kw, lang, None, config.NEWS_PER_QUERY)
    return items


def fetch_extra() -> list[dict]:
    items: list[dict] = []
    for url in config.EXTRA_FEEDS:
        items += rss(url, 50)
    return items
