import { liveReducer, type LiveBatch, type LiveState } from "@slipstream/shared";
import { useEffect, useMemo, useState } from "react";
import { API_BASE } from "../lib/api";
import { LiveClock } from "./clock";
import { createDashboardStore, type DashboardStore, type Playback } from "./store";

export type StreamStatus = "connecting" | "open" | "reconnecting";

const MAX_BACKOFF_MS = 30_000;
/** The worker sends something every 5 s, so a longer silence means that something is broken. */
const SILENCE_MS = 20_000;

/** Follows the live stream into `store` until the returned function is called. */
export function followStream(
  store: DashboardStore,
  clock: LiveClock,
  onStatus: (status: StreamStatus) => void,
): () => void {
  let source: EventSource;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  /** Went silent. A new connection alone does not end that: the next batch does. */
  let silent = false;

  const show = (live: LiveState | null) => {
    if (live) clock.sync(live.at);
    store.setState({ live });
  };
  const expectBatch = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      // With nothing on air there is nothing to send.
      if (!store.getState().live) return;
      silent = true;
      onStatus("reconnecting");
      clearTimeout(retry);
      source.close();
      connect();
    }, SILENCE_MS);
  };

  function connect(): void {
    source = new EventSource(`${API_BASE}/api/live/stream`);
    expectBatch();
    source.addEventListener("open", () => {
      failures = 0;
      if (!silent) onStatus("open");
    });
    source.addEventListener("snapshot", (e: MessageEvent<string>) => {
      show((JSON.parse(e.data) as { state: LiveState | null }).state);
      expectBatch();
    });
    source.addEventListener("delta", (e: MessageEvent<string>) => {
      const batch = JSON.parse(e.data) as Omit<LiveBatch, "seq">;
      show(liveReducer(store.getState().live, batch));
      expectBatch();
      if (silent) {
        silent = false;
        onStatus("open");
      }
    });
    source.addEventListener("error", () => {
      onStatus("reconnecting");
      // The browser retries a dropped connection itself, but gives up on an error response.
      if (source.readyState !== EventSource.CLOSED) return;
      retry = setTimeout(connect, Math.min(1_000 * 2 ** failures++, MAX_BACKOFF_MS));
    });
  }
  connect();
  return () => {
    clearTimeout(retry);
    clearTimeout(watchdog);
    source.close();
  };
}

export function useLiveStream(): Playback & { status: StreamStatus } {
  const [status, setStatus] = useState<StreamStatus>("connecting");
  const { store, clock } = useMemo(
    () => ({ store: createDashboardStore(), clock: new LiveClock() }),
    [],
  );
  useEffect(() => followStream(store, clock, setStatus), [store, clock]);
  return useMemo(() => ({ store, now: () => clock.now(), status }), [store, clock, status]);
}
