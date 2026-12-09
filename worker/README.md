# Cloudflare Workers 版部署

线上版用 Cloudflare Workers + D1 数据库 + 定时触发器（每小时抓一次新闻），前端和本地 Python 版共用 `web/`，示例产业链共用 `seed/`。免费额度对个人使用基本够用。

## 一次性部署（在自己电脑上执行）

```bash
cd worker
npm install
npx wrangler login                 # 浏览器里授权 Cloudflare 账号
npx wrangler d1 create ict         # 把输出里的 database_id 填进 wrangler.jsonc
npx wrangler deploy                # 输出里就是网址：https://industry-chain-tracker.<你的子域>.workers.dev
npx wrangler secret put OPENROUTER_API_KEY   # 粘贴 OpenRouter Key，回车
```

数据表会在第一次访问时自动创建，并载入四条示例产业链。

## 只让自己访问（强烈建议）

网站公开后，任何人都能调用大模型，花的是你的 OpenRouter 额度。两种保护方式任选其一：

1. **Cloudflare Access（推荐，免费）**：Cloudflare 后台 → Workers 和 Pages → 选中 `industry-chain-tracker` → 设置 → 域和路由 → 在 `workers.dev` 一行打开 “Cloudflare Access”，按提示把允许的邮箱设成你自己的。之后访问需要邮箱验证码登录。
2. **简单密码**：`npx wrangler secret put APP_PASSWORD`，访问时浏览器会弹出登录框，用户名随便填，密码填这个。

## 以后自动部署

把仓库连到 Cloudflare：后台 → Workers 和 Pages → `industry-chain-tracker` → 设置 → 构建 → 连接 GitHub 仓库，根目录填 `worker`，部署命令 `npx wrangler deploy`。之后每次推送到 main 都会自动上线。

## 可调参数（wrangler.jsonc 的 vars）

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| OPENROUTER_MODEL | OpenRouter 模型 id | anthropic/claude-sonnet-5.5 |
| NEWS_PER_QUERY | 每个关键词取几条新闻 | 12 |
| FEEDS_PER_RUN | 每次定时任务抓几个 RSS（受 Workers 免费版每次 50 个外部请求的限制，所有关键词会轮流抓） | 16 |
| EXTRA_FEEDS | 额外 RSS 地址，逗号分隔（用 `wrangler secret put` 或后台变量设置） | 空 |

## 本地开发

```bash
cd worker
cp .dev.vars.example .dev.vars   # 填 OPENROUTER_API_KEY
npx wrangler dev                 # http://127.0.0.1:8787
npm test                         # 单元测试
```

和 Python 版的差别：行情只用 Yahoo 的走势接口，没有市盈率等估值字段；新闻源只有 Google News 和自定义 RSS（没有 akshare）。
