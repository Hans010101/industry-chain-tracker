"""行情与基本面（yfinance，支持美股、港股 0981.HK、A 股 688981.SS / 300308.SZ）。"""
import logging
from functools import lru_cache
import time

log = logging.getLogger(__name__)

FIELDS = {
    "currentPrice": "现价",
    "marketCap": "市值",
    "trailingPE": "市盈率(TTM)",
    "forwardPE": "预期市盈率",
    "priceToSalesTrailing12Months": "市销率",
    "revenueGrowth": "营收同比",
    "grossMargins": "毛利率",
    "operatingMargins": "营业利润率",
    "freeCashflow": "自由现金流",
    "numberOfAnalystOpinions": "分析师覆盖数",
    "heldPercentInstitutions": "机构持股比例",
    "currency": "币种",
}


@lru_cache(maxsize=256)
def _cached(ticker: str, bucket: int) -> dict:
    import yfinance as yf

    t = yf.Ticker(ticker)
    info = t.info or {}
    data = {k: info.get(k) for k in FIELDS}
    data["name"] = info.get("shortName") or info.get("longName")
    hist = t.history(period="1y", interval="1wk")
    data["history"] = [
        {"date": idx.strftime("%Y-%m-%d"), "close": round(float(row["Close"]), 4)}
        for idx, row in hist.iterrows()
    ]
    return data


def fundamentals(ticker: str) -> dict:
    """15 分钟缓存。失败时返回 {error}。"""
    if not ticker:
        return {"error": "没有股票代码"}
    try:
        data = _cached(ticker.strip(), int(time.time() // 900))
    except Exception as e:
        log.warning("行情获取失败 %s: %s", ticker, e)
        return {"error": f"行情获取失败：{e}"}
    return {"ticker": ticker, "labels": FIELDS, **data}
