"""瓶颈评分：六个维度 0-5 分，加权成 0-100 分。权重为初始建议，后续用历史案例回测调整。"""

WEIGHTS = {
    "concentration": 20,    # 供给集中度
    "substitution": 15,     # 替代难度
    "rigidity": 15,         # 需求刚性
    "expansion": 15,        # 扩产周期
    "tightness": 20,        # 供需紧张信号
    "expectation_gap": 15,  # 预期差
}

LABELS = {
    "concentration": "供给集中度",
    "substitution": "替代难度",
    "rigidity": "需求刚性",
    "expansion": "扩产周期",
    "tightness": "供需紧张",
    "expectation_gap": "预期差",
}


def clamp(v, lo=0, hi=5) -> float:
    try:
        v = float(v)
    except (TypeError, ValueError):
        return 0.0
    return max(lo, min(hi, v))


def score(b: dict | None, news_tightness: int = 0) -> dict:
    """返回 {score, base, news_adj, dims}。

    news_tightness：近 30 天该环节新闻的供需信号合计（+1 趋紧 / -1 放松）。
    每净 +2 条把“供需紧张”维度上调 0.5 分，最多 ±1.5 分。
    """
    b = b or {}
    dims = {k: clamp(b.get(k, 0)) for k in WEIGHTS}
    base = sum(dims[k] / 5 * w for k, w in WEIGHTS.items())
    adj = max(-1.5, min(1.5, 0.25 * news_tightness))
    adj_t = clamp(dims["tightness"] + adj)
    total = base + (adj_t - dims["tightness"]) / 5 * WEIGHTS["tightness"]
    return {
        "score": round(total, 1),
        "base": round(base, 1),
        "news_adj": round(total - base, 1),
        "dims": dims,
    }
