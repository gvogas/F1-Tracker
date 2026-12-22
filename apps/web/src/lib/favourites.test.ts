import { beforeEach, describe, expect, it, vi } from "vitest";
import { favouritesStore, isFavourite, setFavourites, syncFavourites } from "./favourites";

const auth = vi.hoisted(() => ({ token: null as string | null, signOut: () => {} }));
vi.mock("./auth", () => ({
  onSignIn: () => undefined,
  onSignOut: (listener: () => void) => (auth.signOut = listener),
  accessToken: () => Promise.resolve(auth.token),
}));

const calls: Array<{ method: string; token: string | null; body: unknown }> = [];
let account = { driverId: null as string | null, teamId: null as string | null };

beforeEach(() => {
  auth.token = null;
  calls.length = 0;
  account = { driverId: null, teamId: null };
  favouritesStore.setState({ driverId: null, teamId: null });
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const body = init.body ? (JSON.parse(init.body as string) as typeof account) : undefined;
    calls.push({ method: init.method!, token: headers["authorization"] ?? null, body });
    if (body) account = body;
    return Promise.resolve(new Response(JSON.stringify(account)));
  });
});

describe("favourites", () => {
  it("stay in the browser when signed out", async () => {
    await setFavourites({ driverId: "leclerc" });
    await setFavourites({ teamId: "haas" });
    expect(calls).toEqual([]);
    expect(JSON.parse(localStorage.getItem("slipstream-favourites")!)).toMatchObject({
      state: { driverId: "leclerc", teamId: "haas" },
    });
  });

  it("are saved to the account when signed in", async () => {
    auth.token = "t";
    await setFavourites({ driverId: "leclerc" });
    expect(calls).toEqual([
      { method: "PUT", token: "Bearer t", body: { driverId: "leclerc", teamId: null } },
    ]);
  });

  it("come from the account on signing in, or go to it when it has none", async () => {
    favouritesStore.setState({ driverId: "leclerc" });
    await syncFavourites("t", true);
    expect(account).toEqual({ driverId: "leclerc", teamId: null });
    account = { driverId: "sainz", teamId: "haas" };
    await syncFavourites("t", false);
    expect(favouritesStore.getState()).toEqual({ driverId: "sainz", teamId: "haas" });
  });

  it("stay cleared when another device cleared them", async () => {
    favouritesStore.setState({ driverId: "leclerc" });
    await syncFavourites("t", false);
    expect(favouritesStore.getState()).toEqual({ driverId: null, teamId: null });
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });

  it("leave the browser on signing out, so the next account does not get them", () => {
    favouritesStore.setState({ driverId: "leclerc" });
    auth.signOut();
    expect(favouritesStore.getState()).toEqual({ driverId: null, teamId: null });
  });

  it("mark the driver, and both drivers of the team", () => {
    const favourites = { driverId: "leclerc", teamId: "haas" };
    expect(isFavourite(favourites, "leclerc", "ferrari")).toBe(true);
    expect(isFavourite(favourites, "bearman", "haas")).toBe(true);
    expect(isFavourite(favourites, "sainz", "williams")).toBe(false);
    expect(isFavourite({ driverId: null, teamId: null }, null, null)).toBe(false);
  });
});
