import type { DriverRef, TeamRef } from "@slipstream/shared";
import { useQuery } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Favourite } from "../components/Favourite";
import { LineChart } from "../components/LineChart";
import type { Series } from "../components/chartLayout";
import { ResultsMatrix } from "../components/ResultsMatrix";
import { SeasonNotFound } from "../components/SeasonNotFound";
import {
  DriverLink,
  LinkRow,
  Message,
  PageHeader,
  Panel,
  QueryView,
  TeamBar,
  tab,
  thClass,
} from "../components/ui";
import { constructorStandingsQuery, driverStandingsQuery, seasonRacesQuery } from "../lib/api";
import { formatPoints } from "../lib/resultLabel";
import { currentSeason, parseSeason, seasons } from "../lib/season";
import { rootRoute } from "../root";

type View = "constructors";

export const standingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/standings/{-$season}",
  validateSearch: (search: Record<string, unknown>): { view?: View } =>
    search["view"] === "constructors" ? { view: "constructors" } : {},
  component: StandingsPage,
});

/** Lines drawn in colour and labelled. More than this and the labels stop being readable. */
const EMPHASISED = 5;

function StandingsPage() {
  const season = parseSeason(standingsRoute.useParams().season);
  const { view } = standingsRoute.useSearch();
  return (
    <>
      <PageHeader title="Standings">
        <LinkRow label="Season">
          {seasons().map((s) => (
            <Link
              key={s}
              to="/standings/{-$season}"
              params={{ season: String(s) }}
              search={(prev) => prev}
              {...tab(s === season)}
            >
              {s}
            </Link>
          ))}
        </LinkRow>
      </PageHeader>
      {season === null ? (
        <SeasonNotFound />
      ) : (
        <>
          <LinkRow label="Championship">
            <Link
              to="/standings/{-$season}"
              params={{ season: String(season) }}
              search={{}}
              activeOptions={{ exact: true }}
              {...tab(view === undefined)}
            >
              Drivers
            </Link>
            <Link
              to="/standings/{-$season}"
              params={{ season: String(season) }}
              search={{ view: "constructors" }}
              {...tab(view === "constructors")}
            >
              Constructors
            </Link>
          </LinkRow>
          <div className="mt-4">
            {view === "constructors" ? (
              <Constructors season={season} />
            ) : (
              <Drivers season={season} />
            )}
          </div>
        </>
      )}
    </>
  );
}

function NoStandings({ season }: { season: number }) {
  return (
    <Message title={`No ${season} standings`}>
      {season === currentSeason()
        ? "They appear here after the first race weekend."
        : "This season's results have not been loaded."}
    </Message>
  );
}

function Drivers({ season }: { season: number }) {
  const query = useQuery(driverStandingsQuery(season));
  const races = useQuery(seasonRacesQuery(season));
  return (
    <QueryView query={query} loading="Loading standings…">
      {(data) => {
        if (data.round === null) return <NoStandings season={season} />;
        const seen = new Set<string>();
        const series = data.standings.map(({ driver, team, history }, i): Series => {
          const dashed = team !== null && seen.has(team.id);
          if (team) seen.add(team.id);
          return {
            id: driver.id,
            label: driver.code ?? driver.lastName,
            colour: team?.colour ?? null,
            dashed,
            emphasised: i < EMPHASISED,
            history: history.map((h) => ({ x: h.round, y: h.points })),
          };
        });
        return (
          <div className="grid gap-4">
            <Overview
              round={data.round}
              series={series}
              rows={data.standings.map((s) => ({ ...s, id: s.driver.id }))}
              name={(row) => <DriverLink driver={row.driver} season={season} />}
              heading="Driver"
            />
            <Panel title="Race results" note="Finishing position by round">
              <QueryView query={races} loading="Loading race results…">
                {(r) => <ResultsMatrix standings={data} races={r.races} />}
              </QueryView>
            </Panel>
          </div>
        );
      }}
    </QueryView>
  );
}

function Constructors({ season }: { season: number }) {
  const query = useQuery(constructorStandingsQuery(season));
  return (
    <QueryView query={query} loading="Loading standings…">
      {(data) => {
        if (data.round === null) return <NoStandings season={season} />;
        const series = data.standings.map(({ team, history }, i): Series => ({
          id: team.id,
          label: team.name.replace(/ F1 Team$/, ""),
          colour: team.colour,
          dashed: false,
          emphasised: i < EMPHASISED,
          history: history.map((h) => ({ x: h.round, y: h.points })),
        }));
        return (
          <Overview
            round={data.round}
            series={series}
            rows={data.standings.map((s) => ({ ...s, id: s.team.id }))}
            name={(row) => <span className="font-bold">{row.team.name}</span>}
            heading="Team"
          />
        );
      }}
    </QueryView>
  );
}

interface Row {
  id: string;
  position: number;
  points: number;
  wins: number;
  driver?: DriverRef;
  team: TeamRef | null;
}

/** The championship table beside its progression chart. */
function Overview<R extends Row>({
  round,
  series,
  rows,
  name,
  heading,
}: {
  round: number;
  series: Series[];
  rows: R[];
  name: (row: R) => ReactNode;
  heading: string;
}) {
  const leader = rows[0]?.points ?? 0;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Panel title="Championship" note={`After round ${round}`}>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className={`${thClass} text-right`}>
                Pos
              </th>
              <th scope="col" className={thClass}>
                {heading}
              </th>
              <th scope="col" className={`${thClass} text-right`}>
                Wins
              </th>
              <th scope="col" className={`${thClass} hidden text-right min-[360px]:table-cell`}>
                Gap
              </th>
              <th scope="col" className={`${thClass} text-right`}>
                Pts
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-line/60 last:border-0 hover:bg-bg-2">
                <td className="tabular px-2 py-1.5 text-right font-bold">{row.position}</td>
                <td className="px-2 py-1.5">
                  <span className="flex items-center gap-2">
                    <TeamBar team={row.team} />
                    <span className="min-w-0">
                      {name(row)}{" "}
                      <Favourite driverId={row.driver?.id ?? null} teamId={row.team?.id} />
                      {row.driver && row.team && (
                        <span className="ml-2 hidden text-xs text-muted xl:inline">
                          {row.team.name}
                        </span>
                      )}
                    </span>
                  </span>
                </td>
                <td className="tabular px-2 py-1.5 text-right text-muted">{row.wins}</td>
                <td className="tabular hidden px-2 py-1.5 text-right text-muted min-[360px]:table-cell">
                  {row.points === leader ? "–" : `-${formatPoints(leader - row.points)}`}
                </td>
                <td className="tabular px-2 py-1.5 text-right font-bold">
                  {formatPoints(row.points)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title="Points progression" note={`Top ${EMPHASISED} in colour`}>
        <div className="py-2">
          <LineChart
            series={series}
            title="Championship points after each round"
            unit="Round"
            format={formatPoints}
          />
        </div>
        <details className="border-t border-line">
          <summary className="cursor-pointer px-3 py-2 text-xs text-muted hover:text-text">
            Show as a table
          </summary>
          <PointsTable series={series} />
        </details>
      </Panel>
    </div>
  );
}

function PointsTable({ series }: { series: Series[] }) {
  const rounds = [...new Set(series.flatMap((s) => s.history.map((h) => h.x)))].sort(
    (a, b) => a - b,
  );
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Points by round">
      <table className="text-xs">
        <thead>
          <tr>
            <th scope="col" className={`${thClass} sticky left-0 bg-bg-1`}>
              Round
            </th>
            {rounds.map((r) => (
              <th key={r} scope="col" className="tabular px-2 py-1 text-right text-muted">
                {r}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {series.map((s) => {
            const at = new Map(s.history.map((h) => [h.x, h.y]));
            return (
              <tr key={s.id}>
                <th scope="row" className="sticky left-0 bg-bg-1 px-2 py-1 text-left">
                  {s.label}
                </th>
                {rounds.map((r) => {
                  const points = at.get(r);
                  return (
                    <td key={r} className="tabular px-2 py-1 text-right">
                      {points === undefined ? "–" : formatPoints(points)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
