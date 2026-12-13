const DASH = "—";

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

/** Formats a lap time in milliseconds as `m:ss.mmm` (minutes are unbounded). */
export function formatLapTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    throw new RangeError(`formatLapTime: expected a finite, non-negative number, got ${ms}`);
  }
  const total = Math.round(ms);
  const minutes = Math.floor(total / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  return `${minutes}:${pad(seconds, 2)}.${pad(total % 1000, 3)}`;
}

function formatDelta(ms: number): string {
  const total = Math.round(Math.max(0, ms));
  return `+${Math.floor(total / 1000)}.${pad(total % 1000, 3)}`;
}

/**
 * Formats a gap to the leader as `+s.mmm`. Null yields an em dash.
 * When `lapped` is >= 1 the time is ignored and `+1 LAP` / `+N LAPS` is returned.
 */
export function formatGap(ms: number | null, opts?: { lapped?: number }): string {
  const lapped = opts?.lapped;
  if (lapped !== undefined && lapped >= 1) {
    return lapped === 1 ? "+1 LAP" : `+${lapped} LAPS`;
  }
  return ms === null ? DASH : formatDelta(ms);
}

/** Formats the interval to the car ahead as `+s.mmm`. Null yields an em dash. */
export function formatInterval(ms: number | null): string {
  return ms === null ? DASH : formatDelta(ms);
}
