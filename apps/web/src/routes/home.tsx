import type { Home, Result, TeamRef } from "@slipstream/shared";
import { useQuery } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Favourite } from "../components/Favourite";
import { TrackOutline } from "../components/TrackOutline";
import { DriverLink, Panel, QueryView, TeamBar, labelClass } from "../components/ui";
import { homeQuery } from "../lib/api";
import { forecastAt, formatDayTime } from "../lib/datetime";
import { formatPoints } from "../lib/resultLabel";
import { rootRoute } from "../root";

export const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: HomePage,
});

function HomePage() {
  const query = useQuery({ ...homeQuery, refetchInterval: 60_000 });
  return (
    <>
      <title>Slipstream · F1 live timing and replays</title>
      <h1 className="sr-only">Slipstream</h1>
      <QueryView query={query} loading="Loading…">
        {(home) => (
          <div className="grid gap-4">
            <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              {home.next ? <NextSession next={home.next} /> : <SeasonOver />}
              <OnAir home={home} />
            </div>
            {home.latestRace && <LatestRace race={home.latestRace} />}
            {home.leaders && <Leaders leaders={home.leaders} />}
            {!home.latestRace && !home.leaders && (
              <p className="py-4 text-center text-sm text-muted">
                Results and standings appear here after the first race weekend.
              </p>
            )}
          </div>
        )}
      </QueryView>
    </>
  );
}

const ctaClass =
  "inline-block border border-text px-4 py-2 text-sm font-bold hover:bg-text hover:text-bg-0";

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

function Countdown({ to }: { to: string }) {
  const left = Math.max(0, Math.floor((Date.parse(to) - useNow(1_000)) / 1_000));
  if (left === 0) return <p className="text-4xl font-extrabold">Starting now</p>;
  const parts: Array<[number, string]> = [
    [Math.floor(left / 86_400), "days"],
    [Math.floor(left / 3_600) % 24, "hours"],
    [Math.floor(left / 60) % 60, "min"],
    [left % 60, "sec"],
  ];
  return (
    <div role="timer" aria-label="Time until the session starts" className="flex gap-4 sm:gap-6">
      {parts.map(([value, unit]) => (
        <p key={unit}>
          <span className="tabular block text-4xl leading-none font-bold sm:text-5xl">
            {String(value).padStart(2, "0")}
          </span>{" "}
          <span className="text-xs text-muted">{unit}</span>
        </p>
      ))}
    </div>
  );
}

function NextSession({ next }: { next: NonNullable<Home["next"]> }) {
  const { meeting, circuit, forecast } = next;
  const weather = forecastAt(forecast, next.startsAt);
  const place = circuit && [circuit.name, circuit.country].filter(Boolean).join(", ");
  return (
    <Panel
      title="Next session"
      note={meeting.round === null ? undefined : `Round ${meeting.round}`}
    >
      <div className="flex items-center gap-6 p-4 sm:p-6">
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl leading-tight font-extrabold sm:text-3xl">{meeting.name}</h2>
          <p className="mt-1 text-sm text-muted">{place}</p>
          <div className="my-6">
            <Countdown to={next.startsAt} />
          </div>
          <p className="text-sm">
            <span className="font-bold">{next.name}</span>{" "}
            <time dateTime={next.startsAt} className="text-muted">
              {formatDayTime(next.startsAt)}
            </time>
          </p>
          {weather && weather.tempC !== null && (
            <p className="mt-1 text-sm text-muted">
              Forecast: {Math.round(weather.tempC)}°C
              {weather.rainProb !== null && `, ${Math.round(weather.rainProb)}% chance of rain`}
              {weather.windKmh !== null && `, wind ${Math.round(weather.windKmh)} km/h`}
            </p>
          )}
        </div>
        {circuit && (
          <TrackOutline circuit={circuit} className="hidden size-56 shrink-0 text-muted sm:block" />
        )}
      </div>
      <p className="border-t border-line px-4 py-2.5 text-xs">
        <Link to="/calendar/{-$season}" className="hover:underline">
          Full calendar
        </Link>
      </p>
    </Panel>
  );
}

function SeasonOver() {
  return (
    <Panel title="Next session">
      <p className="p-6 text-sm text-muted">No session is scheduled yet.</p>
    </Panel>
  );
}

function OnAir({ home: { live, latestRace } }: { home: Home }) {
  if (live) {
    return (
      <section className="flex flex-col items-start justify-center gap-4 border border-red bg-bg-1 p-6">
        <p className="bg-red px-2 py-0.5 text-[11px] font-extrabold tracking-[0.14em] text-bg-0 uppercase">
          Live now
        </p>
        <div>
          <h2 className="text-xl font-extrabold">{live.meeting.name}</h2>
          <p className="mt-1 text-sm text-muted">{live.name}</p>
        </div>
        <Link to="/live" className={ctaClass}>
          Open live timing
        </Link>
      </section>
    );
  }
  if (!latestRace) return null;
  const { session } = latestRace;
  return (
    <section className="flex flex-col items-start justify-center gap-4 border border-line bg-bg-1 p-6">
      <p className={labelClass}>Latest race</p>
      <div>
        <h2 className="text-xl font-extrabold">{session.meeting.name}</h2>
        <p className="mt-1 text-sm text-muted">
          Follow every car around the track, from lights to flag.
        </p>
      </div>
      <Link
        to="/replay/$sessionKey"
        params={{ sessionKey: String(session.sessionKey) }}
        className={ctaClass}
      >
        Watch the replay
      </Link>
    </section>
  );
}

function Fighter({ result }: { result: Result }) {
  return (
    <p className="flex items-center gap-2">
      <TeamBar team={result.team} />
      <span className="tabular w-8 text-sm text-muted">P{result.position}</span>
      <DriverLink driver={result.driver} />
      <Favourite driverId={result.driver.id} teamId={result.team?.id} />
    </p>
  );
}

function LatestRace({ race }: { race: NonNullable<Home["latestRace"]> }) {
  const { session, podium, battles } = race;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <Panel title="Podium" note={session.meeting.name}>
        <ol className="grid gap-3 p-4">
          {podium.map((r) => (
            <li key={r.driver.id} className="flex items-center gap-3">
              <span className="tabular w-6 text-2xl font-bold">{r.position}</span>
              <TeamBar team={r.team} />
              <span>
                <DriverLink driver={r.driver} />{" "}
                <Favourite driverId={r.driver.id} teamId={r.team?.id} />
                <span className="block text-xs text-muted">{r.team?.name}</span>
              </span>
            </li>
          ))}
        </ol>
      </Panel>
      {battles.length > 0 && (
        <Panel title="Battles to watch" note={`Closest finishes in the ${session.meeting.name}`}>
          <ul className="grid overflow-hidden sm:grid-cols-2">
            {battles.map(({ ahead, behind, gapMs }) => (
              <li
                key={behind.driver.id}
                className="-mr-px -mb-px grid gap-2 border-r border-b border-line p-4"
              >
                <Fighter result={ahead} />
                <Fighter result={behind} />
                <p className="mt-1 text-sm text-muted">
                  <span className="tabular text-lg font-bold text-text">
                    {(gapMs / 1000).toFixed(3)}
                  </span>{" "}
                  s apart
                </p>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

function Leaders({ leaders }: { leaders: NonNullable<Home["leaders"]> }) {
  const note = `After round ${leaders.round}`;
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <Panel title="Drivers' championship" note={note}>
        <Table
          view={undefined}
          season={leaders.season}
          rows={leaders.drivers.map((s) => ({
            ...s,
            id: s.driver.id,
            name: (
              <>
                <DriverLink driver={s.driver} season={leaders.season} />{" "}
                <Favourite driverId={s.driver.id} teamId={s.team?.id} />
              </>
            ),
          }))}
        />
      </Panel>
      <Panel title="Constructors' championship" note={note}>
        <Table
          view="constructors"
          season={leaders.season}
          rows={leaders.constructors.map((s) => ({
            ...s,
            id: s.team.id,
            name: (
              <>
                <span className="font-bold">{s.team.name}</span>{" "}
                <Favourite driverId={null} teamId={s.team.id} />
              </>
            ),
          }))}
        />
      </Panel>
    </div>
  );
}

function Table({
  rows,
  season,
  view,
}: {
  rows: Array<{
    id: string;
    position: number;
    points: number;
    team: TeamRef | null;
    name: ReactNode;
  }>;
  season: number;
  view: "constructors" | undefined;
}) {
  return (
    <>
      <ol className="text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 border-b border-line/60 px-4 py-2">
            <span className="tabular w-5 text-right font-bold">{r.position}</span>
            <TeamBar team={r.team} />
            <span className="min-w-0 flex-1">{r.name}</span>
            <span className="tabular font-bold">
              {formatPoints(r.points)} <span className="text-xs font-normal text-muted">pts</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="px-4 py-2.5 text-xs">
        <Link
          to="/standings/{-$season}"
          params={{ season: String(season) }}
          search={view ? { view } : {}}
          className="hover:underline"
        >
          Full standings
        </Link>
      </p>
    </>
  );
}
