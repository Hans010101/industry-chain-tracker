# 产业链追踪（industry-chain-tracker）

新闻驱动的产业链投研工具：输入一个行业，自动拆解上中下游、代表企业、份额和瓶颈环节；输入一家公司，看它在链上的位置、供应商、客户和基本面；新闻按小时自动抓取，由大模型归类到具体环节，并影响该环节的瓶颈评分。

方法论参考“从终端需求倒推上游、找瓶颈环节、再用供需数据验证”的思路（详见规划文档），并补上了卖出纪律等短板。

## 功能

| 页面 | 能做什么 |
| --- | --- |
| 产业链 | 产业链图谱（上游 → 中游 → 下游，配套在底部），节点颜色是瓶颈评分；瓶颈雷达表；点环节看代表企业、跟踪信号和相关新闻；输入新行业让大模型拆解 |
| 公司透视 | 公司在已有产业链中的位置（无需大模型）；大模型生成供应商/客户/竞争对手/护城河/风险；Yahoo Finance 基本面与一年走势 |
| 事件流 | 新闻按产业链筛选，显示事件类型、利好/利空、是否反映供需趋紧 |
| 问答 | 结合本地产业链、瓶颈雷达和近期新闻回答问题，推测内容会标注 |
| 自选 | 记录关注标的和投资论点 |

内置四条示例产业链：半导体、存储、AI 算力与硬件、AI 与软件。示例数据是整理时的大致水平和主观评分，标“披露/报道”的有公开出处，其余为推测。

## 线上部署（Cloudflare）

见 [worker/README.md](worker/README.md)：Workers + D1 + 每小时定时抓新闻，用 Cloudflare Access 限制只有自己能登录。

## 本地运行（Python 版）

```bash
git clone <仓库地址> && cd industry-chain-tracker
cp .env.example .env      # 填入 OPENROUTER_API_KEY
./run.sh                  # 打开 http://127.0.0.1:8000
```

Windows 用户：

```bat
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
python -m app.main
```

不填 Key 也能打开，只能浏览示例数据。

## 瓶颈评分

六个维度各 0–5 分，加权成 0–100 分：供给集中度 20%、替代难度 15%、需求刚性 15%、扩产周期 15%、供需紧张 20%、预期差 15%。近 30 天新闻里“供需趋紧/放松”的净信号会把“供需紧张”维度上下调整，最多 ±1.5 分。权重是初始值，在 `app/scoring.py` 调整。

## 数据源与网络

- 新闻：Google News RSS（中英文关键词）。在中国大陆需要能访问 Google；也可以在 `.env` 的 `EXTRA_FEEDS` 里加国内 RSS 源。
- 可选：`pip install akshare` 后自动接入财联社电报，按关键词过滤。
- 行情：yfinance（Yahoo Finance），A 股代码写成 `600584.SS` / `300308.SZ`，港股 `0981.HK`。
- 大模型：OpenRouter，模型在 `.env` 的 `OPENROUTER_MODEL` 里换。

## 开发

```bash
pip install -r requirements-dev.txt
pytest -q
```

结构：`web/`（前端，两版共用）、`seed/`（示例产业链，两版共用）、`worker/`（Cloudflare 版，TypeScript）、`app/main.py`（接口与定时任务）、`app/analysis.py`（拆解、归类、雷达、问答）、`app/prompts.py`（提示词）、`app/news.py`（抓取）、`app/market.py`（行情）、`app/scoring.py`（评分）。数据存在 `data/tracker.db`（SQLite）。

本工具仅供个人研究，不构成投资建议。
