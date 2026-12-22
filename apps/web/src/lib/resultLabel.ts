import { didStart, isClassified } from "@slipstream/shared";

/** What a results cell shows: the position, or why there is none. */
export function resultLabel(position: number | null, status: string | null): string {
  if (status === null) return position === null ? "–" : String(position);
  if (status === "Disqualified") return "DSQ";
  if (!didStart(status)) return "DNS";
  if (!isClassified(status)) return "DNF";
  return position === null ? "–" : String(position);
}

export const formatPoints = (points: number): string => String(Math.round(points * 100) / 100);
