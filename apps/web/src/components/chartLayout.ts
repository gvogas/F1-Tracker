export interface Series {
  id: string;
  /** Short name drawn at the end of the line, e.g. a driver code. */
  label: string;
  colour: string | null;
  /** Tells apart two series of the same colour. */
  dashed: boolean;
  /** Coloured and labelled; the others are grey context. */
  emphasised: boolean;
  /** Ordered by x. */
  history: Array<{ x: number; y: number }>;
}

/** Evenly spaced ticks from 0 that cover `max`, at most six. */
export function ticks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 5;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? rough,
  );
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

/**
 * Moves label positions apart to at least `gap`, keeping their order and staying within
 * [min, max] when they fit. Returns positions in the input's order.
 */
export function spreadLabels(ys: number[], gap: number, min: number, max: number): number[] {
  const order = ys.map((_, i) => i).sort((a, b) => ys[a]! - ys[b]!);
  const out = [...ys];
  let floor = min;
  for (const i of order) {
    out[i] = Math.max(out[i]!, floor);
    floor = out[i] + gap;
  }
  let ceiling = max;
  for (const i of order.toReversed()) {
    out[i] = Math.min(out[i]!, ceiling);
    ceiling = out[i] - gap;
  }
  return out;
}
