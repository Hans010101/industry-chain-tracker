// 新闻抓取：Google News RSS（中英文）+ 自定义 RSS。Workers 里没有 DOMParser，用轻量正则解析 RSS。
export interface NewsItem {
  url: string;
  title: string;
  source: string;
  published: string;
  query_chain: string | null;
}

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&")
    .trim();

const tag = (block: string, name: string) => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decode(m[1]) : "";
};

export function parseRss(xml: string, queryChain: string | null, limit: number): NewsItem[] {
  const feedTitle = tag(xml.split(/<item[\s>]/i)[0] || "", "title");
  const out: NewsItem[] = [];
  const re = /<item[\s>][\s\S]*?<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) && out.length < limit) {
    const block = m[0];
    const title = tag(block, "title");
    const link = tag(block, "link") || tag(block, "guid");
    if (!title || !link) continue;
    const d = new Date(tag(block, "pubDate") || tag(block, "dc:date") || Date.now());
    out.push({
      url: link,
      title,
      source: tag(block, "source") || feedTitle,
      published: (isNaN(d.getTime()) ? new Date() : d).toISOString().slice(0, 19) + "+00:00",
      query_chain: queryChain,
    });
  }
  return out;
}

const isAscii = (s: string) => /^[\x00-\x7F]*$/.test(s);

export function googleNewsUrl(query: string): string {
  const params = isAscii(query) ? "hl=en-US&gl=US&ceid=US:en" : "hl=zh-CN&gl=CN&ceid=CN:zh-Hans";
  return `https://news.google.com/rss/search?q=${encodeURIComponent(query + " when:7d")}&${params}`;
}

export async function fetchFeed(url: string, queryChain: string | null, limit: number): Promise<NewsItem[]> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (industry-chain-tracker)" } });
    if (!r.ok) return [];
    return parseRss(await r.text(), queryChain, limit);
  } catch {
    return [];
  }
}
