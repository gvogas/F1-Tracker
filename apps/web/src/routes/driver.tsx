import type { DriverProfile, DriverSeason } from "@slipstream/shared";
import { useQuery } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { useState } from "react";
import {
  DriverLink,
  LinkRow,
  Message,
  Panel,
  QueryView,
  TeamBar,
  labelClass,
  tab,
  thClass,
} from "../components/ui";
import { driverQuery, driverSeasonQuery } from "../lib/api";
import { formatPoints, resultLabel } from "../lib/resultLabel";
import { rootRoute } from "../root";

export const driverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/drivers/$driverId",
  validateSearch: (search: Record<string, unknown>): { season?: number } => {
    const season = Number(search["season"]);
    return Number.isInteger(season) && season > 0 ? { season } : {};
  },
  component: DriverPage,
});

function DriverPage() {
  const { driverId } = driverRoute.useParams();
  const query = useQuery(driverQuery(driverId));
  return (
    <QueryView query={query} loading="Loading driver…">
      {(profile) => <Profile key={driverId} profile={profile} />}
    </QueryView>
  );
}

function Profile({ profile }: { profile: DriverProfile }) {
  const { driver, seasons } = profile;
  const requested = driverRoute.useSearch().season;
  const season = requested ?? seasons[0]?.season;
  // The team they drove for that year, not the current one.
  const team = seasons.find((s) => s.season === season)?.team ?? profile.team;
  const name = `${driver.firstName} ${driver.lastName}`;
  return (
    <>
      <title>{`${name} · Slipstream`}</title>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="flex items-center gap-4">
          <Headshot url={driver.headshotUrl} />
          <div>
            <h1 className="text-2xl leading-tight">
              {driver.firstName} <span className="font-extrabold">{driver.lastName}</span>
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
              {team && (
                <>
                  <TeamBar team={team} />
                  {team.name}
                </>
              )}
              {team && driver.nationality && <span aria-hidden="true">·</span>}
              {driver.nationality}
            </p>
          </div>
        </div>
        {seasons.length > 0 && (
          <LinkRow label="Season">
            {seasons.map((s) => (
              <Link
                key={s.season}
                to="/drivers/$driverId"
                params={{ driverId: driver.id }}
                search={{ season: s.season }}
                {...tab(s.season === season)}
              >
                {s.season}
              </Link>
            ))}
          </LinkRow>
        )}
      </div>
      {season === undefined ? (
        <Message title="No results yet">{name} has not taken part in a session we cover.</Message>
      ) : (
        <Season driverId={driver.id} season={season} name={name} />
      )}
      <p className="mt-4 text-xs text-muted">
        Since {profile.since}: {profile.totals.races} races, {profile.totals.wins} wins,{" "}
        {profile.totals.podiums} podiums, {profile.totals.poles} poles and{" "}
        {formatPoints(profile.totals.points)} points.
      </p>
    </>
  );
}

function Headshot({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) return null;
  return (
    <img
      src={url}
      alt=""
      width={72}
      height={72}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="size-18 border border-line bg-bg-1 object-cover object-top"
    />
  );
}

function Season({ driverId, season, name }: { driverId: string; season: number; name: string }) {
  const query = useQuery(driverSeasonQuery(driverId, season));
  return (
    <QueryView query={query} loading="Loading season…">
      {(data) =>
        data.rounds.length === 0 ? (
          <Message title={`No ${season} results`}>{name} has no results in this season.</Message>
        ) : (
          <div className="grid gap-4">
            <Stats data={data} />
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <Rounds data={data} />
              <HeadToHead data={data} />
            </div>
          </div>
        )
      }
    </QueryView>
  );
}

function Stats({ data }: { data: DriverSeason }) {
  const { stats, championship } = data;
  const items: Array<[label: string, value: string | number]> = [
    ["Championship", championship ? `P${championship.position}` : "–"],
    ["Points", formatPoints(stats.points)],
    ["Wins", stats.wins],
    ["Podiums", stats.podiums],
    ["Poles", stats.poles],
    ["Retirements", stats.dnfs],
    ["Average grid", stats.avgGrid ?? "–"],
    ["Average finish", stats.avgFinish ?? "–"],
  ];
  return (
    <dl className="grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4 xl:grid-cols-8">
      {items.map(([label, value]) => (
        <div key={label} className="flex flex-col-reverse justify-end gap-1 bg-bg-1 px-3 py-3">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="tabular text-2xl font-bold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Rounds({ data }: { data: DriverSeason }) {
  const hasSprints = data.rounds.some((r) => r.sprint);
  const cell = "tabular px-2 py-1.5 text-right";
  return (
    <Panel title="Results">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line">
            <th scope="col" className={`${thClass} text-right`}>
              <abbr title="Round" className="no-underline">
                Rd
              </abbr>
            </th>
            <th scope="col" className={thClass}>
              Grand Prix
            </th>
            {["Quali", "Grid", ...(hasSprints ? ["Sprint"] : []), "Race", "Pts"].map((h) => (
              <th
                key={h}
                scope="col"
                className={`${thClass} text-right ${h === "Grid" || h === "Sprint" ? "hidden sm:table-cell" : ""}`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rounds.map(({ meeting, qualifying, sprint, race }) => (
            <tr key={meeting.meetingKey} className="border-b border-line/60 last:border-0">
              <td className={`${cell} text-muted`}>{meeting.round}</td>
              <td className="px-2 py-1.5">{meeting.name.replace(/ Grand Prix$/, "")}</td>
              <td className={cell}>{qualifying?.position ?? "–"}</td>
              <td className={`${cell} hidden sm:table-cell`}>
                {race?.grid === 0 ? "Pit" : (race?.grid ?? "–")}
              </td>
              {hasSprints && (
                <td className={`${cell} hidden sm:table-cell`}>
                  {sprint ? resultLabel(sprint.position, sprint.status) : ""}
                </td>
              )}
              <td className={`${cell} font-bold`}>
                {race ? resultLabel(race.position, race.status) : "–"}
              </td>
              <td className={cell}>{formatPoints((race?.points ?? 0) + (sprint?.points ?? 0))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function HeadToHead({ data }: { data: DriverSeason }) {
  const own = data.driver.code ?? data.driver.lastName;
  return (
    <Panel title="Against teammates">
      {data.teammates.length === 0 ? (
        <p className="px-3 py-6 text-sm text-muted">No teammate results this season.</p>
      ) : (
        <ul>
          {data.teammates.map((mate) => (
            <li key={mate.driver.id} className="border-b border-line px-3 py-4 last:border-0">
              <h3 className="mb-3 text-sm">
                <DriverLink driver={mate.driver} season={data.season} />
              </h3>
              <Split
                label="Qualifying"
                own={own}
                mate={mate.driver.code ?? mate.driver.lastName}
                {...mate.qualifying}
                colour={data.team?.colour ?? null}
              />
              <Split
                label="Race"
                own={own}
                mate={mate.driver.code ?? mate.driver.lastName}
                {...mate.race}
                colour={data.team?.colour ?? null}
              />
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-line px-3 py-2 text-[11px] text-muted">
        Races count only when both drivers were classified.
      </p>
    </Panel>
  );
}

function Split({
  label,
  own,
  mate,
  won,
  lost,
  colour,
}: {
  label: string;
  own: string;
  mate: string;
  won: number;
  lost: number;
  colour: string | null;
}) {
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <span>
          {own} <b className="tabular text-sm">{won}</b>
        </span>
        <span className={labelClass}>{label}</span>
        <span>
          <b className="tabular text-sm">{lost}</b> {mate}
        </span>
      </div>
      <div aria-hidden="true" className="flex h-2 gap-0.5 bg-bg-2">
        {won > 0 && <div style={{ flexGrow: won, background: colour ?? "var(--color-text)" }} />}
        {lost > 0 && <div className="bg-dim" style={{ flexGrow: lost }} />}
      </div>
    </div>
  );
}
