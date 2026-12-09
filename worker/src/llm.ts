import { Env, HttpError } from "./types";

export class LLMNotConfigured extends HttpError {
  constructor() {
    super(400, "未配置 OPENROUTER_API_KEY，无法调用大模型。请在 Cloudflare 后台的 Worker 设置里添加这个密钥。");
  }
}

type Msg = { role: "system" | "user" | "assistant"; content: string };

export async function chat(env: Env, messages: Msg[], opts: { temperature?: number; maxTokens?: number; json?: boolean } = {}) {
  if (!env.OPENROUTER_API_KEY) throw new LLMNotConfigured();
  const body: Record<string, unknown> = {
    model: env.OPENROUTER_MODEL,
    messages,
    temperature: opts.temperature ?? 0.2,
    max_tokens: opts.maxTokens ?? 8000,
  };
  if (opts.json) body.response_format = { type: "json_object" };
  const base = env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
  const r = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
      "X-Title": "industry-chain-tracker",
    },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new HttpError(502, `OpenRouter 返回 ${r.status}：${text.slice(0, 300)}`);
  try {
    return (JSON.parse(text).choices?.[0]?.message?.content as string) || "";
  } catch {
    throw new HttpError(502, `OpenRouter 响应格式异常：${text.slice(0, 300)}`);
  }
}

export function extractJson(text: string): any {
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch {}
  const starts = [t.indexOf("{"), t.indexOf("[")].filter((i) => i >= 0);
  if (!starts.length) throw new HttpError(502, "模型输出中没有 JSON。");
  const start = Math.min(...starts);
  const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch (e) {
    throw new HttpError(502, `无法解析模型输出的 JSON：${(e as Error).message}`);
  }
}

export async function chatJson(env: Env, system: string, user: string, maxTokens = 8000) {
  const messages: Msg[] = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
  let out: string;
  try {
    out = await chat(env, messages, { json: true, maxTokens });
  } catch (e) {
    if (e instanceof LLMNotConfigured || !String((e as Error).message).includes("response_format")) throw e;
    out = await chat(env, messages, { maxTokens });
  }
  return extractJson(out);
}
