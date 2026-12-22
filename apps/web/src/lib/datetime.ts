import type { ForecastHour } from "@slipstream/shared";

// Everything is shown in the browser's own time zone and locale.
const dayMonth = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const weekdayTime = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const dayTime = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export const timeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const formatDates = (from: string, to: string): string =>
  dayMonth.formatRange(new Date(from), new Date(to));
export const formatDayTime = (at: string): string => dayTime.format(new Date(at));
export const formatSessionTime = (at: string): string => weekdayTime.format(new Date(at));

const HOUR_MS = 3_600_000;

/** The hourly forecast covering `at`, if there is one. */
export function forecastAt(forecast: ForecastHour[], at: string): ForecastHour | undefined {
  const t = Date.parse(at);
  return forecast.find((f) => {
    const start = Date.parse(f.at);
    return t >= start && t < start + HOUR_MS;
  });
}
