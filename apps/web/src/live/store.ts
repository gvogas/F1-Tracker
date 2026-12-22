import { towerOrder, type LiveState } from "@slipstream/shared";
import { createContext, useContext } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

export interface DashboardState {
  live: LiveState | null;
  /** The driver picked by the user; the leader is shown until there is one. */
  focus: string | null;
  gaps: "leader" | "interval";
}

export const createDashboardStore = () =>
  createStore<DashboardState>()(() => ({ live: null, focus: null, gaps: "leader" }));
export type DashboardStore = ReturnType<typeof createDashboardStore>;

/** What every dashboard panel reads, whether the session is live or a replay. */
export interface Playback {
  store: DashboardStore;
  /** Session time right now, more often than the store changes. */
  now: () => number;
}

export const PlaybackContext = createContext<Playback | null>(null);

export function usePlayback(): Playback {
  const playback = useContext(PlaybackContext);
  if (!playback) throw new Error("Dashboard panels need a PlaybackContext");
  return playback;
}

/** Selects from the state on screen. Panels are only rendered once there is one. */
export function useLive<T>(select: (live: LiveState, ui: DashboardState) => T): T {
  return useStore(usePlayback().store, (s) => select(s.live!, s));
}

export const focusOf = (live: LiveState, ui: DashboardState): string | null =>
  (ui.focus !== null && live.drivers[ui.focus] ? ui.focus : towerOrder(live)[0]?.driver.id) ?? null;

export const isRace = (live: Pick<LiveState, "session">): boolean =>
  live.session.kind === "race" || live.session.kind === "sprint";
