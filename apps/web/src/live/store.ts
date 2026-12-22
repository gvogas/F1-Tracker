import { towerOrder, type LiveState } from "@slipstream/shared";
import { createContext, useContext } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { favouritesStore } from "../lib/favourites";

export interface DashboardState {
  live: LiveState | null;
  /** The driver picked by the user. */
  focus: string | null;
  gaps: "leader" | "interval";
  /** Shown instead of the leader when they take part. */
  favourite: string | null;
}

export const createDashboardStore = () =>
  createStore<DashboardState>()(() => ({
    live: null,
    focus: null,
    gaps: "leader",
    favourite: favouritesStore.getState().driverId,
  }));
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
  [ui.focus, ui.favourite].find((id) => id !== null && live.drivers[id]) ??
  towerOrder(live)[0]?.driver.id ??
  null;

export const isRace = (live: Pick<LiveState, "session">): boolean =>
  live.session.kind === "race" || live.session.kind === "sprint";
