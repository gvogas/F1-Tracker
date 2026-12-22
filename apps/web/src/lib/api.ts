import type {
  Calendar,
  ConstructorStandings,
  DriverProfile,
  DriverSeason,
  DriverStandings,
  Home,
  Lap,
  PitStop,
  RaceControlMessage,
  Result,
  SeasonRaces,
  SessionDetail,
  Stint,
  TelemetryPending,
  TelemetryWindow,
  TimingWindow,
  WeatherSample,
} from "@slipstream/shared";
import { QueryClient, queryOptions } from "@tanstack/react-query";

export const API_BASE = (import.meta.env["VITE_API_URL"] as string | undefined) ?? "";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function request<T>(
  path: string,
  options: { signal?: AbortSignal; method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const { signal, method = "GET", token, body } = options;
  const headers: Record<string, string> = {};
  if (token !== undefined) headers["authorization"] = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${API_BASE}/api${path}`, {
    method,
    headers,
    ...(signal ? { signal } : {}),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(res.status, body?.message ?? `The API answered ${res.status}`);
  }
  return (await res.json()) as T;
}

const query = <T>(path: string) =>
  queryOptions({ queryKey: [path], queryFn: ({ signal }) => request<T>(path, { signal }) });

export const homeQuery = query<Home>("/home");
export const calendarQuery = (season: number) => query<Calendar>(`/calendar/${season}`);
export const resultsQuery = (sessionKey: number) =>
  query<Result[]>(`/sessions/${sessionKey}/results`);
export const driverStandingsQuery = (season: number) =>
  query<DriverStandings>(`/standings/${season}/drivers`);
export const constructorStandingsQuery = (season: number) =>
  query<ConstructorStandings>(`/standings/${season}/constructors`);
export const seasonRacesQuery = (season: number) =>
  query<SeasonRaces>(`/standings/${season}/races`);
export const driverQuery = (driverId: string) =>
  query<DriverProfile>(`/drivers/${encodeURIComponent(driverId)}`);
export const driverSeasonQuery = (driverId: string, season: number) =>
  query<DriverSeason>(`/drivers/${encodeURIComponent(driverId)}/seasons/${season}`);

export const sessionQuery = (sessionKey: number) => query<SessionDetail>(`/sessions/${sessionKey}`);
export const lapsQuery = (sessionKey: number) => query<Lap[]>(`/sessions/${sessionKey}/laps`);
export const stintsQuery = (sessionKey: number) => query<Stint[]>(`/sessions/${sessionKey}/stints`);
export const pitStopsQuery = (sessionKey: number) =>
  query<PitStop[]>(`/sessions/${sessionKey}/pit-stops`);
export const raceControlQuery = (sessionKey: number) =>
  query<RaceControlMessage[]>(`/sessions/${sessionKey}/race-control`);
export const weatherQuery = (sessionKey: number) =>
  query<WeatherSample[]>(`/sessions/${sessionKey}/weather`);

/** Timing and telemetry load five minutes at a time, in windows everyone's browser shares. */
export const WINDOW_MS = 5 * 60_000;
export const windowOf = (at: number): number => Math.floor(at / WINDOW_MS);
const windowRange = (index: number): string => {
  const iso = (i: number) => new Date(i * WINDOW_MS).toISOString();
  return `from=${iso(index)}&to=${iso(index + 1)}`;
};

export const timingQuery = (sessionKey: number, index: number) =>
  queryOptions({
    ...query<TimingWindow>(`/sessions/${sessionKey}/timing?${windowRange(index)}`),
    staleTime: Infinity,
  });

const POLL_MS = { queued: 3_000, hydrating: 3_000, failed: 60_000 };

/** Asks again until the telemetry has been fetched, unless there will not be any. */
const telemetryQuery = (path: string) =>
  queryOptions({
    ...query<TelemetryWindow | TelemetryPending>(path),
    staleTime: (q) => (q.state.data?.status === "ready" ? Infinity : 0),
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      return status === undefined || status === "ready" || status === "unavailable"
        ? false
        : POLL_MS[status];
    },
  });
export const locationQuery = (sessionKey: number, index: number) =>
  telemetryQuery(`/sessions/${sessionKey}/telemetry?kind=location&${windowRange(index)}`);
export const carDataQuery = (sessionKey: number, index: number, driverId: string) =>
  telemetryQuery(
    `/sessions/${sessionKey}/telemetry?kind=car&drivers=${encodeURIComponent(driverId)}&${windowRange(index)}`,
  );

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        // A 4xx will not change on its own; only retry network and server errors.
        retry: (failures, error) =>
          !(error instanceof ApiError && error.status < 500) && failures < 2,
      },
    },
  });
}
