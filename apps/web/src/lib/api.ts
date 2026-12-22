import type {
  Calendar,
  ConstructorStandings,
  DriverProfile,
  DriverSeason,
  DriverStandings,
  Result,
  SeasonRaces,
} from "@slipstream/shared";
import { QueryClient, queryOptions } from "@tanstack/react-query";

const BASE = (import.meta.env["VITE_API_URL"] as string | undefined) ?? "";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function get<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, { signal });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(res.status, body?.message ?? `The API answered ${res.status}`);
  }
  return (await res.json()) as T;
}

const query = <T>(path: string) =>
  queryOptions({ queryKey: [path], queryFn: ({ signal }) => get<T>(path, signal) });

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
