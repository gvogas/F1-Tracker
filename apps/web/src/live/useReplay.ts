import {
  buildTimeline,
  isDnf,
  type Lap,
  type PitStop,
  type RaceControlMessage,
  type Result,
  type SessionDetail,
  type Stint,
  type Timeline,
  type WeatherSample,
} from "@slipstream/shared";
import { useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  lapsQuery,
  pitStopsQuery,
  raceControlQuery,
  resultsQuery,
  sessionQuery,
  stintsQuery,
  timingQuery,
  weatherQuery,
  windowOf,
} from "../lib/api";
import { PlaybackClock } from "./clock";
import { ReplayEngine } from "./replayEngine";
import { createDashboardStore, type Playback } from "./store";

export interface ReplayData {
  session: SessionDetail;
  laps: Lap[];
  stints: Stint[];
  pitStops: PitStop[];
  raceControl: RaceControlMessage[];
  weather: WeatherSample[];
  results: Result[];
}

/** Everything about a session except its timing and telemetry, which load as it plays. */
export function useReplayData(sessionKey: number) {
  return useQueries({
    queries: [
      sessionQuery(sessionKey),
      lapsQuery(sessionKey),
      stintsQuery(sessionKey),
      pitStopsQuery(sessionKey),
      raceControlQuery(sessionKey),
      weatherQuery(sessionKey),
      resultsQuery(sessionKey),
    ],
    combine: ([session, laps, stints, pitStops, raceControl, weather, results]) => {
      const all = [session, laps, stints, pitStops, raceControl, weather, results];
      const data: ReplayData | null =
        session.data &&
        laps.data &&
        stints.data &&
        pitStops.data &&
        raceControl.data &&
        weather.data &&
        results.data
          ? {
              session: session.data,
              laps: laps.data,
              stints: stints.data,
              pitStops: pitStops.data,
              raceControl: raceControl.data,
              weather: weather.data,
              results: results.data,
            }
          : null;
      return {
        data,
        error: all.find((q) => q.isError)?.error ?? null,
        retry: () => all.filter((q) => q.isError).forEach((q) => void q.refetch()),
      };
    },
  });
}

const TICK_MS = 100;
/** Windows loaded ahead of the one playing. At 20× a window lasts 15 seconds. */
const AHEAD = 2;

export interface Replay extends Playback {
  clock: PlaybackClock;
  timeline: Timeline;
  /** Set when timing for the current moment could not be loaded. */
  retry: (() => void) | null;
}

/** Plays the `data` it is first given: a refetch must not send the viewer back to the start. */
export function useReplay(data: ReplayData): Replay {
  const { sessionKey } = data.session;
  const [{ timeline, clock, engine, store }] = useState(() => {
    const timeline = buildTimeline({
      mode: "replay",
      session: data.session,
      entries: data.session.entries,
      laps: data.laps,
      stints: data.stints,
      pitStops: data.pitStops,
      raceControl: data.raceControl,
      weather: data.weather,
      retired: data.results.filter((r) => isDnf(r.status)).map((r) => r.driver.id),
    });
    const store = createDashboardStore();
    store.setState({ live: timeline.initial });
    return {
      timeline,
      clock: new PlaybackClock(timeline.start, timeline.end),
      engine: new ReplayEngine(timeline),
      store,
    };
  });

  const [index, setIndex] = useState(() => windowOf(timeline.start));
  const last = windowOf(timeline.end);
  const wanted = Array.from({ length: AHEAD + 1 }, (_, i) => index + i).filter((i) => i <= last);
  const windows = useQueries({ queries: wanted.map((i) => timingQuery(sessionKey, i)) });
  useEffect(() => {
    windows.forEach((q, i) => {
      if (q.data && !engine.has(wanted[i]!)) engine.load(wanted[i]!, q.data);
    });
  });
  const current = windows[0];

  useEffect(() => {
    const tick = () => {
      const at = clock.now();
      const window = windowOf(at);
      setIndex(window);
      const ready = engine.has(window);
      clock.setBuffering(!ready);
      if (!ready) return;
      if (at >= clock.end && clock.status().playing) clock.pause();
      const live = engine.stateAt(at);
      if (live !== store.getState().live) store.setState({ live });
    };
    tick();
    const timer = setInterval(tick, TICK_MS);
    // Seeking while paused should show at once.
    const unsubscribe = clock.subscribe(() => queueMicrotask(tick));
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [clock, engine, store]);

  const failed = current?.isError ? current : null;
  return useMemo(
    () => ({
      store,
      clock,
      timeline,
      now: () => clock.now(),
      retry: failed ? () => void failed.refetch() : null,
    }),
    [store, clock, timeline, failed],
  );
}
