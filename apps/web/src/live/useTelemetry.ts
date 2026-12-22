import type { LocationChunk, SessionDetail, TelemetryPending } from "@slipstream/shared";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { carDataQuery, locationQuery, windowOf } from "../lib/api";
import { createEstimatedSource, createGpsSource, type PositionSource } from "./positions";
import { useLive } from "./store";

export type TelemetryStatus = "ready" | TelemetryPending["status"] | "loading" | "error";

/** Measured positions when the session has them, and estimated ones until then. */
export function usePositionSource(session: SessionDetail | undefined): {
  source: PositionSource | null;
  status: TelemetryStatus;
  /** Where on the outline the start line is, as a part of its length. */
  origin: number;
} {
  const index = useLive((live) => windowOf(live.at));
  // There is no GPS in the live feed.
  const recorded = useLive((live) => live.mode === "replay");
  const sessionKey = useLive((live) => live.session.sessionKey);
  const first = useQuery({ ...locationQuery(sessionKey, index), enabled: recorded });
  const ready = first.data?.status === "ready";
  const ahead = useQueries({
    queries: [index + 1, index + 2].map((i) => ({
      ...locationQuery(sessionKey, i),
      enabled: recorded && ready,
    })),
  });

  const outline = session?.circuit?.outline ?? null;
  const start = session?.start ?? null;
  const estimated = useMemo(
    () => (outline ? createEstimatedSource(outline, start) : null),
    [outline, start],
  );
  const current = first.data;
  const next = ahead[0]?.data;
  const source = useMemo(() => {
    if (current?.status !== "ready" || !current.transform) return estimated;
    const windows = new Map<number, LocationChunk[]>([[index, current.location]]);
    if (next?.status === "ready") windows.set(index + 1, next.location);
    return createGpsSource(windows, current.transform);
  }, [current, next, index, estimated]);

  const status = !recorded
    ? "unavailable"
    : (current?.status ?? (first.isError ? "error" : "loading"));
  // The first viewer's session was loaded before its GPS had shown where the start line is.
  const transform = current?.status === "ready" ? current.transform : null;
  return { source, status, origin: transform?.startFraction ?? start?.fraction ?? 0 };
}

/** The focused driver's car data around now, or null while there is none. */
export function useCarData(driverId: string) {
  const index = useLive((live) => windowOf(live.at));
  const recorded = useLive((live) => live.mode === "replay");
  const sessionKey = useLive((live) => live.session.sessionKey);
  const current = useQuery({
    ...carDataQuery(sessionKey, index, driverId),
    enabled: recorded,
  });
  useQuery({
    ...carDataQuery(sessionKey, index + 1, driverId),
    enabled: recorded && current.data?.status === "ready",
  });
  return current.data?.status === "ready" ? current.data.car : null;
}
