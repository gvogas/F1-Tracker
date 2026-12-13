export const LIVE_WINDOW_BEFORE_MS = 30 * 60_000;
export const LIVE_WINDOW_AFTER_MS = 30 * 60_000;

/**
 * End of the live window containing `now` (session ends_at + 30 min), or null
 * when `now` is outside every window. Boundaries are inclusive at both ends.
 * With overlapping windows the latest end wins.
 */
export function liveWindowEnd(
  now: Date,
  sessions: Array<{ starts_at: Date; ends_at: Date }>,
): Date | null {
  const t = now.getTime();
  let latest: number | null = null;
  for (const s of sessions) {
    const end = s.ends_at.getTime() + LIVE_WINDOW_AFTER_MS;
    if (t >= s.starts_at.getTime() - LIVE_WINDOW_BEFORE_MS && t <= end) {
      if (latest === null || end > latest) latest = end;
    }
  }
  return latest === null ? null : new Date(latest);
}
