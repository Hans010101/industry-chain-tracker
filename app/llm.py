"""OpenRouter 调用封装（OpenAI 兼容接口）。"""
import json
import re

import httpx

from . import config


class LLMError(RuntimeError):
    pass


class LLMNotConfigured(LLMError):
    pass


def chat(messages: list[dict], *, temperature: float = 0.2, max_tokens: int = 8000,
         json_mode: bool = False, timeout: float = 180.0) -> str:
    if not config.llm_enabled():
        raise LLMNotConfigured("未配置 OPENROUTER_API_KEY，无法调用大模型。")
    body = {
        "model": config.OPENROUTER_MODEL,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    headers = {
        "Authorization": f"Bearer {config.OPENROUTER_API_KEY}",
        "Content-Type": "application/json",
        "X-Title": "industry-chain-tracker",
    }
    try:
        r = httpx.post(f"{config.OPENROUTER_BASE_URL}/chat/completions", json=body,
                       headers=headers, timeout=timeout)
    except httpx.HTTPError as e:
        raise LLMError(f"请求 OpenRouter 失败：{e}") from e
    if r.status_code >= 400:
        raise LLMError(f"OpenRouter 返回 {r.status_code}：{r.text[:300]}")
    data = r.json()
    try:
        return data["choices"][0]["message"]["content"] or ""
    except (KeyError, IndexError) as e:
        raise LLMError(f"OpenRouter 响应格式异常：{str(data)[:300]}") from e


def extract_json(text: str):
    """从模型输出里取出 JSON（容忍 ```json 包裹和前后多余文字）。"""
    text = text.strip()
    m = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
    if m:
        text = m.group(1).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    starts = [i for i in (text.find("{"), text.find("[")) if i >= 0]
    if not starts:
        raise LLMError("模型输出中没有 JSON。")
    start = min(starts)
    end = max(text.rfind("}"), text.rfind("]"))
    try:
        return json.loads(text[start:end + 1])
    except json.JSONDecodeError as e:
        raise LLMError(f"无法解析模型输出的 JSON：{e}") from e


def chat_json(system: str, user: str, **kw):
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    try:
        out = chat(messages, json_mode=True, **kw)
    except LLMError as e:
        # 部分模型不支持 response_format，退回普通模式
        if isinstance(e, LLMNotConfigured) or "response_format" not in str(e):
            raise
        out = chat(messages, **kw)
    return extract_json(out)
