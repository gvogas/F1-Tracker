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

/** Parses `m:ss.mmm` or `ss.mmm` into milliseconds; null when the text is not a lap time. */
export function parseLapTime(text: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,2})\.(\d{1,3})$/.exec(text.trim());
  if (!m) return null;
  const [, minutes = "0", seconds = "0", fraction = "0"] = m;
  return Number(minutes) * 60_000 + Number(seconds) * 1000 + Number(fraction.padEnd(3, "0"));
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

/** A race duration: h:mm:ss.mmm, or as a lap time when under an hour. */
export function formatRaceTime(ms: number): string {
  const hours = Math.floor(ms / 3_600_000);
  if (hours === 0) return formatLapTime(ms);
  return `${hours}:${formatLapTime(ms % 3_600_000).padStart(9, "0")}`;
}
