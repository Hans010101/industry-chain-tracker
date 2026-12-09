import { describe, expect, it } from "vitest";
import { normalizeChain } from "../src/analysis";
import { extractJson } from "../src/llm";
import { googleNewsUrl, parseRss } from "../src/news";
import { score, WEIGHTS } from "../src/scoring";
import seed from "../../seed/memory.json";

describe("scoring", () => {
  it("满分 100，新闻信号最多 +6", () => {
    expect(score(Object.fromEntries(Object.keys(WEIGHTS).map((k) => [k, 5]))).score).toBe(100);
    const three = Object.fromEntries(Object.keys(WEIGHTS).map((k) => [k, 3]));
    expect(score(three, 4).news_adj).toBe(4);
    expect(score(three, 100).news_adj).toBe(6);
    expect(score(three, -100).news_adj).toBe(-6);
  });
});

describe("normalizeChain", () => {
  it("修正重复 id、非法阶段和断开的连线", () => {
    const d = normalizeChain(
      { segments: [{ name: "A", id: "x", stage: "上游" }, { name: "B", id: "x", stage: "奇怪" }], links: [{ from: "x", to: "nope" }] },
      "测试",
    );
    expect(d.segments[0].id).not.toBe(d.segments[1].id);
    expect(d.segments[1].stage).toBe("中游");
    expect(d.links).toEqual([]);
    expect(d.news_keywords.length).toBeGreaterThan(0);
  });
  it("示例产业链的连线都有效", () => {
    const d = normalizeChain(seed as any, "存储");
    expect(d.links.length).toBe((seed as any).links.length);
  });
});

describe("extractJson", () => {
  it("处理代码块和多余文字", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('好的：{"a":[1,2]} 以上')).toEqual({ a: [1, 2] });
  });
});

describe("rss", () => {
  it("解析 Google News 格式", () => {
    const xml = `<?xml version="1.0"?><rss><channel><title>Feed</title>
      <item><title><![CDATA[SK hynix raises HBM prices &amp; more]]></title><link>https://ex.com/1</link>
      <pubDate>Mon, 07 Dec 2026 08:00:00 GMT</pubDate><source url="https://r.com">Reuters</source></item>
      <item><title>No link</title></item></channel></rss>`;
    const items = parseRss(xml, "存储", 10);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: "SK hynix raises HBM prices & more", source: "Reuters", url: "https://ex.com/1", query_chain: "存储" });
    expect(items[0].published.startsWith("2026-12-07T08:00:00")).toBe(true);
  });
  it("中文关键词用中文版 Google News", () => {
    expect(googleNewsUrl("光模块")).toContain("hl=zh-CN");
    expect(googleNewsUrl("HBM")).toContain("hl=en-US");
  });
});
