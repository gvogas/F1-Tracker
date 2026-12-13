export interface RateLimits {
  perSecond: number;
  perMinute?: number;
  perHour?: number;
}

export interface RateLimiter {
  acquire(): Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Sliding-window-log limiter: each window caps the number of call start times
 * within the trailing window. Callers are served FIFO.
 */
export function createRateLimiter(
  limits: RateLimits,
  now: () => number = () => Date.now(),
): RateLimiter {
  const windows: { limit: number; ms: number }[] = [{ limit: limits.perSecond, ms: 1_000 }];
  if (limits.perMinute !== undefined) windows.push({ limit: limits.perMinute, ms: 60_000 });
  if (limits.perHour !== undefined) windows.push({ limit: limits.perHour, ms: 3_600_000 });
  const maxWindow = Math.max(...windows.map((w) => w.ms));
  const log: number[] = [];

  const waitTime = (t: number): number => {
    while (log.length > 0 && log[0]! <= t - maxWindow) log.shift();
    let wait = 0;
    for (const { limit, ms } of windows) {
      if (log.length >= limit) {
        wait = Math.max(wait, log[log.length - limit]! + ms - t);
      }
    }
    return wait;
  };

  const take = async (): Promise<void> => {
    for (;;) {
      const wait = waitTime(now());
      if (wait <= 0) break;
      await sleep(wait);
    }
    log.push(now());
  };

  let tail: Promise<void> = Promise.resolve();
  return {
    acquire() {
      const run = tail.then(take);
      tail = run.catch(() => undefined);
      return run;
    },
  };
}
