// 行情：Yahoo Finance chart 接口（免密钥）。A 股 600584.SS / 300308.SZ，港股 0981.HK。
const LABELS: Record<string, string> = {
  currentPrice: "现价",
  previousClose: "昨收",
  fiftyTwoWeekHigh: "52 周最高",
  fiftyTwoWeekLow: "52 周最低",
  change1y: "近一年涨跌",
  offHigh: "距 52 周高点",
};

export async function fundamentals(ticker: string) {
  if (!ticker) return { error: "没有股票代码" };
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1y&interval=1wk`;
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, cf: { cacheTtl: 900 } } as RequestInit);
    if (!r.ok) return { error: `行情获取失败：Yahoo 返回 ${r.status}` };
    const j: any = await r.json();
    const res = j?.chart?.result?.[0];
    if (!res) return { error: "行情获取失败：没有数据，检查代码格式（如 300308.SZ）" };
    const meta = res.meta || {};
    const ts: number[] = res.timestamp || [];
    const closes: (number | null)[] = res.indicators?.quote?.[0]?.close || [];
    const history = ts
      .map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), close: closes[i] }))
      .filter((h): h is { date: string; close: number } => typeof h.close === "number")
      .map((h) => ({ date: h.date, close: Math.round(h.close * 10000) / 10000 }));
    const price = meta.regularMarketPrice;
    const first = history[0]?.close;
    return {
      ticker,
      name: meta.shortName || meta.longName || meta.symbol,
      currency: meta.currency,
      labels: LABELS,
      currentPrice: price,
      previousClose: meta.chartPreviousClose ?? meta.previousClose,
      fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh,
      fiftyTwoWeekLow: meta.fiftyTwoWeekLow,
      change1y: price && first ? price / first - 1 : null,
      offHigh: price && meta.fiftyTwoWeekHigh ? price / meta.fiftyTwoWeekHigh - 1 : null,
      history,
    };
  } catch (e) {
    return { error: `行情获取失败：${(e as Error).message}` };
  }
}
