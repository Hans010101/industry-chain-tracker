"""FastAPI 入口：python -m app.main 或 uvicorn app.main:app"""
import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import analysis, config, db, llm, market, scoring

log = logging.getLogger("ict")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

WEB = config.ROOT / "web"
STATIC = WEB / "static"
SEED = config.ROOT / "seed"


def load_seeds() -> int:
    """首次启动时载入示例产业链（已存在的不覆盖）。"""
    n = 0
    for f in sorted(SEED.glob("*.json")):
        data = json.loads(f.read_text(encoding="utf-8"))
        name = data["name"]
        if db.get_chain(name) is None:
            db.save_chain(name, analysis.normalize_chain(data, name), "seed")
            n += 1
    return n


def _scheduled_refresh() -> None:
    try:
        log.info("定时刷新新闻：%s", analysis.refresh_news())
    except Exception:
        log.exception("定时刷新新闻失败")


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init()
    log.info("载入示例产业链 %d 条", load_seeds())
    scheduler = None
    if config.SCHEDULER_ENABLED:
        from apscheduler.schedulers.background import BackgroundScheduler

        scheduler = BackgroundScheduler()
        scheduler.add_job(_scheduled_refresh, "interval", minutes=config.NEWS_REFRESH_MINUTES,
                          id="news", max_instances=1, coalesce=True)
        scheduler.start()
    yield
    if scheduler:
        scheduler.shutdown(wait=False)


app = FastAPI(title="产业链追踪", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


def _llm_call(fn, *a, **kw):
    try:
        return fn(*a, **kw)
    except llm.LLMNotConfigured as e:
        raise HTTPException(400, str(e))
    except llm.LLMError as e:
        raise HTTPException(502, str(e))


@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


@app.get("/api/status")
def status():
    return {"llm": config.llm_enabled(), "model": config.OPENROUTER_MODEL,
            "news_refresh_minutes": config.NEWS_REFRESH_MINUTES,
            "weights": scoring.WEIGHTS, "labels": scoring.LABELS}


# ---- 产业链 ----
class ChainReq(BaseModel):
    name: str
    focus: str = ""


@app.get("/api/chains")
def chains():
    return db.list_chains()


@app.get("/api/chains/{name}")
def chain(name: str):
    ch = db.get_chain(name)
    if not ch:
        raise HTTPException(404, "还没有这条产业链，可以点“生成”让大模型拆解。")
    ch["radar"] = analysis.radar(name)
    return ch


@app.post("/api/chains")
def create_chain(req: ChainReq):
    name = req.name.strip()
    if not name:
        raise HTTPException(400, "请输入行业名称")
    ch = _llm_call(analysis.build_chain, name, req.focus)
    ch["radar"] = analysis.radar(name)
    return ch


# ---- 公司 ----
class CompanyReq(BaseModel):
    name: str


@app.get("/api/companies")
def companies():
    return db.list_companies()


@app.get("/api/companies/{name}")
def company(name: str):
    co = db.get_company(name)
    return {"company": co, "in_chains": analysis.find_company_in_chains(name)}


@app.post("/api/companies")
def create_company(req: CompanyReq):
    name = req.name.strip()
    if not name:
        raise HTTPException(400, "请输入公司名称")
    co = _llm_call(analysis.build_company, name)
    return {"company": co, "in_chains": analysis.find_company_in_chains(name)}


@app.get("/api/market/{ticker}")
def market_data(ticker: str):
    return market.fundamentals(ticker)


# ---- 新闻 ----
@app.get("/api/news")
def list_news(chain: str | None = None, segment: str | None = None, company: str | None = None,
              limit: int = 100):
    return db.list_news(chain=chain, segment_id=segment, company=company, limit=min(limit, 500))


class RefreshReq(BaseModel):
    chains: list[str] | None = None


@app.post("/api/news/refresh")
def refresh(req: RefreshReq):
    return _llm_call(analysis.refresh_news, req.chains)


# ---- 问答 ----
class AskReq(BaseModel):
    question: str
    chain: str | None = None
    company: str | None = None


@app.post("/api/ask")
def ask(req: AskReq):
    if not req.question.strip():
        raise HTTPException(400, "请输入问题")
    return _llm_call(analysis.answer, req.question, req.chain, req.company)


# ---- 自选 ----
class WatchReq(BaseModel):
    name: str
    ticker: str | None = None
    note: str | None = None


@app.get("/api/watchlist")
def watchlist():
    return db.list_watch()


@app.post("/api/watchlist")
def add_watch(req: WatchReq):
    db.add_watch(req.name.strip(), (req.ticker or "").strip() or None, req.note)
    return db.list_watch()


@app.delete("/api/watchlist/{name}")
def del_watch(name: str):
    db.remove_watch(name)
    return db.list_watch()


def main():
    import os
    import uvicorn

    uvicorn.run("app.main:app", host=os.getenv("HOST", "127.0.0.1"), port=int(os.getenv("PORT", "8000")))


if __name__ == "__main__":
    main()
