import type { LiveDriver, LiveState } from "./state.js";

/** Used until anyone has completed a lap. */
const FALLBACK_SECTOR_MS = 30_000;

type Sectors = [number, number, number];

/** Typical sector times: the driver's own best, else the session's. */
function reference(driver: LiveDriver, state: LiveState): Sectors {
  const pick = (i: 0 | 1 | 2) =>
    driver.bestSectors[i] ?? state.best.sectors[i] ?? FALLBACK_SECTOR_MS;
  return [pick(0), pick(1), pick(2)];
}

const wrap = (fraction: number): number => ((fraction % 1) + 1) % 1;

/**
 * Where a car is around the lap (0–1 from the start line) at `now`, from free timing data
 * alone: there is no GPS in the live feed. The car moves at its usual pace from the last line
 * it crossed and waits at the next one until the feed reports the crossing, so the error
 * never outlives a sector. Cars with no lap start yet are placed by their gap to the leader.
 */
export function estimateLapFraction(
  driver: LiveDriver,
  state: LiveState,
  now: number,
): number | null {
  if (driver.retired) return null;
  const own = fromCrossings(driver, state, now);
  if (own !== null) return own;
  if (driver.gapToLeaderMs === null) return null;
  const leader = Object.values(state.drivers).find((d) => d.position === 1);
  const lead = leader && fromCrossings(leader, state, now);
  if (!leader || lead === null || lead === undefined) return null;
  const [s1, s2, s3] = reference(leader, state);
  return wrap(lead - driver.gapToLeaderMs / (s1 + s2 + s3));
}

function fromCrossings(driver: LiveDriver, state: LiveState, now: number): number | null {
  const { lapStartedAt, crossing } = driver;
  if (lapStartedAt === null && crossing === null) return null;
  const sectors = reference(driver, state);
  const lap = sectors[0] + sectors[1] + sectors[2];
  const lines = [0, sectors[0] / lap, (sectors[0] + sectors[1]) / lap, 1];

  // Sector 3's line is the start line, so crossing it puts the car in sector 1 again.
  const onThisLap = crossing !== null && crossing.at > (lapStartedAt ?? 0);
  const sector = onThisLap ? (crossing.sector + 1) % 3 : 0;
  const since = onThisLap ? crossing.at : lapStartedAt!;
  const progress = Math.min(1, Math.max(0, (now - since) / sectors[sector as 0 | 1 | 2]));
  const from = lines[sector]!;
  return wrap(from + (lines[sector + 1]! - from) * Math.min(progress, 0.999));
}
