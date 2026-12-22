import type { Favourites } from "@slipstream/shared";
import { useStore } from "zustand";
import { persist } from "zustand/middleware";
import { createStore } from "zustand/vanilla";
import { accessToken, onSignIn, onSignOut } from "./auth";
import { request } from "./api";

const NONE: Favourites = { driverId: null, teamId: null };

/** Kept in this browser, and with the account of whoever is signed in. */
export const favouritesStore = createStore<Favourites>()(
  persist(() => NONE, { name: "slipstream-favourites" }),
);

export const useFavourites = (): Favourites => useStore(favouritesStore);

/** True for the favourite driver, and for both drivers of the favourite team. */
export const isFavourite = (
  favourites: Favourites,
  driverId: string | null,
  teamId: string | null | undefined,
): boolean =>
  (driverId !== null && favourites.driverId === driverId) ||
  (teamId != null && favourites.teamId === teamId);

const PATH = "/me/favourites";
const save = (token: string, body: Favourites) =>
  request<Favourites>(PATH, { method: "PUT", token, body });

/** Shows the change at once. Rejects when it could not be saved to the account. */
export async function setFavourites(change: Partial<Favourites>): Promise<void> {
  favouritesStore.setState(change);
  const token = await accessToken();
  if (token !== null) await save(token, favouritesStore.getState());
}

/**
 * The account's favourites win. Only on a fresh sign-in does an account without any take the
 * browser's: later, having none means they were cleared on another device.
 */
export async function syncFavourites(token: string, fresh: boolean): Promise<void> {
  const saved = await request<Favourites>(PATH, { token });
  if (!fresh || saved.driverId !== null || saved.teamId !== null) {
    favouritesStore.setState(saved);
    return;
  }
  const local = favouritesStore.getState();
  if (local.driverId === null && local.teamId === null) return;
  await save(token, { driverId: local.driverId, teamId: local.teamId });
}

onSignIn((token, fresh) => {
  syncFavourites(token, fresh).catch((err: unknown) => {
    console.warn("Could not load favourites from the account", err);
  });
});

// They belong to the account, which the next person to use this browser may not.
onSignOut(() => favouritesStore.setState(NONE));
