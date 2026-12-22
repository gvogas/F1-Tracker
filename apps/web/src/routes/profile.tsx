import type { DriverStandings } from "@slipstream/shared";
import { useQueries } from "@tanstack/react-query";
import { createRoute } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { PageHeader, Panel } from "../components/ui";
import { constructorStandingsQuery, driverStandingsQuery } from "../lib/api";
import { authEnabled, signIn, signOut, useAuth } from "../lib/auth";
import { setFavourites, useFavourites } from "../lib/favourites";
import { currentSeason } from "../lib/season";
import { rootRoute } from "../root";

export const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/profile",
  component: ProfilePage,
});

function ProfilePage() {
  return (
    <>
      <PageHeader title="Profile" />
      <div className="grid max-w-3xl gap-4">
        <FavouritesPanel />
        {authEnabled && <AccountPanel />}
      </div>
    </>
  );
}

const buttonClass =
  "cursor-pointer border border-line px-3 py-1.5 text-sm font-semibold hover:bg-bg-2 disabled:cursor-default disabled:text-muted";

function AccountPanel() {
  const { status, name } = useAuth();
  // GitHub sends the browser back with an error when someone declines.
  const [failed, setFailed] = useState(() => new URLSearchParams(location.search).has("error"));
  const run = (action: () => Promise<void>) => {
    setFailed(false);
    action().catch(() => setFailed(true));
  };
  return (
    <Panel title="Account">
      <div className="flex flex-wrap items-center justify-between gap-4 p-3 text-sm">
        {status === "signed-in" ? (
          <>
            <p>
              Signed in as <span className="font-bold">{name ?? "GitHub user"}</span>
            </p>
            <button type="button" className={buttonClass} onClick={() => run(signOut)}>
              Sign out
            </button>
          </>
        ) : (
          <>
            <p className="text-muted">Sign in to have your favourites on every device.</p>
            <button
              type="button"
              disabled={status === "loading"}
              className={buttonClass}
              onClick={() => run(signIn)}
            >
              {status === "loading" ? "Signing in…" : "Sign in with GitHub"}
            </button>
          </>
        )}
        {failed && (
          <p role="alert" className="w-full">
            {status === "signed-in" ? "Signing out did not work." : "You were not signed in."} Try
            again in a moment.
          </p>
        )}
      </div>
    </Panel>
  );
}

function Field({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  children: ReactNode;
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}
        className="w-full border border-line bg-bg-0 px-2 py-2"
      >
        <option value="">None</option>
        {children}
      </select>
    </label>
  );
}

const byName = <T,>(items: T[], name: (item: T) => string): T[] =>
  items.toSorted((a, b) => name(a).localeCompare(name(b)));

/** This season's field, joined by last season's until the first race has been run. */
function useField() {
  const season = currentSeason();
  const queries = useQueries({
    queries: [
      driverStandingsQuery(season),
      driverStandingsQuery(season - 1),
      constructorStandingsQuery(season),
      constructorStandingsQuery(season - 1),
    ],
  });
  const [now, before, teamsNow, teamsBefore] = queries;
  const pick = <T extends { standings: unknown[] }>(a: T | undefined, b: T | undefined) =>
    a && a.standings.length > 0 ? a : b;
  const drivers: DriverStandings["standings"] = pick(now.data, before.data)?.standings ?? [];
  const teams = pick(teamsNow.data, teamsBefore.data)?.standings ?? [];
  const missing = drivers.length === 0 || teams.length === 0;
  const failed = queries.filter((q) => q.isError);
  return {
    /** Set when a list could not be loaded. */
    retry: missing && failed.length > 0 ? () => failed.forEach((q) => void q.refetch()) : null,
    drivers: byName(
      drivers.map((s) => s.driver),
      (d) => d.lastName,
    ),
    teams: byName(
      teams.map((s) => s.team),
      (t) => t.name,
    ),
  };
}

function FavouritesPanel() {
  const { driverId, teamId } = useFavourites();
  const { drivers, teams, retry } = useField();
  const [failed, setFailed] = useState(false);
  const change = (patch: Parameters<typeof setFavourites>[0]) => {
    setFailed(false);
    setFavourites(patch).catch(() => setFailed(true));
  };
  return (
    <Panel title="Favourites">
      <div className="grid gap-4 p-3 sm:grid-cols-2">
        <Field label="Driver" value={driverId} onChange={(id) => change({ driverId: id })}>
          {/* Keeps a choice visible that is not in the list, or not loaded yet. */}
          {driverId !== null && !drivers.some((d) => d.id === driverId) && (
            <option value={driverId}>{driverId}</option>
          )}
          {drivers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.firstName} {d.lastName}
            </option>
          ))}
        </Field>
        <Field label="Team" value={teamId} onChange={(id) => change({ teamId: id })}>
          {teamId !== null && !teams.some((t) => t.id === teamId) && (
            <option value={teamId}>{teamId}</option>
          )}
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Field>
        {retry && (
          <p role="alert" className="text-sm sm:col-span-2">
            The drivers and teams could not be loaded.{" "}
            <button type="button" onClick={retry} className="cursor-pointer underline">
              Try again
            </button>
          </p>
        )}
        <p className="text-xs text-muted sm:col-span-2">
          Favourites are marked with ★ in the timing, on the map and in the standings. The dashboard
          opens on your driver.
        </p>
        {failed && (
          <p role="alert" className="text-sm sm:col-span-2">
            Saved in this browser, but not to your account. Change it again to retry.
          </p>
        )}
      </div>
    </Panel>
  );
}
