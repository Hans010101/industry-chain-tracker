// 瓶颈评分：六个维度 0-5 分，加权成 0-100 分（与 app/scoring.py 一致）
export const WEIGHTS: Record<string, number> = {
  concentration: 20,
  substitution: 15,
  rigidity: 15,
  expansion: 15,
  tightness: 20,
  expectation_gap: 15,
};

export const LABELS: Record<string, string> = {
  concentration: "供给集中度",
  substitution: "替代难度",
  rigidity: "需求刚性",
  expansion: "扩产周期",
  tightness: "供需紧张",
  expectation_gap: "预期差",
};

export function clamp(v: unknown, lo = 0, hi = 5): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(lo, Math.min(hi, n));
}

const round1 = (x: number) => Math.round(x * 10) / 10;

export function score(b: Record<string, unknown> | undefined, newsTightness = 0) {
  const dims: Record<string, number> = {};
  for (const k of Object.keys(WEIGHTS)) dims[k] = clamp(b?.[k] ?? 0);
  const base = Object.entries(WEIGHTS).reduce((s, [k, w]) => s + (dims[k] / 5) * w, 0);
  const adj = Math.max(-1.5, Math.min(1.5, 0.25 * newsTightness));
  const adjT = clamp(dims.tightness + adj);
  const total = base + ((adjT - dims.tightness) / 5) * WEIGHTS.tightness;
  return { score: round1(total), base: round1(base), news_adj: round1(total - base), dims };
}
