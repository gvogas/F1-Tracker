import { FIRST_SEASON } from "@slipstream/shared";

export const currentSeason = (): number => new Date().getUTCFullYear();

/** Every season with data, newest first. */
export function seasons(): number[] {
  const latest = currentSeason();
  return Array.from({ length: latest - FIRST_SEASON + 1 }, (_, i) => latest - i);
}

/** The season in a URL: the current one when absent, null when it is not one we cover. */
export function parseSeason(value: string | undefined): number | null {
  if (value === undefined) return currentSeason();
  const season = Number(value);
  return seasons().includes(season) ? season : null;
}
