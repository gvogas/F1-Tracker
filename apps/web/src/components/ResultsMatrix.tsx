import type { DriverStandings, SeasonRaces } from "@slipstream/shared";
import { resultLabel } from "../lib/resultLabel";
import { DriverLink, TeamBar, thClass } from "./ui";

/** Wins are inverted and podiums raised, so the pattern reads without relying on hue. */
function cellClass(label: string, points: number | null): string {
  if (label === "1") return "bg-text font-bold text-bg-0";
  if (label === "2" || label === "3") return "bg-line font-bold";
  return points !== null && points > 0 ? "" : "text-muted";
}

export function ResultsMatrix({
  standings,
  races,
}: {
  standings: DriverStandings;
  races: SeasonRaces["races"];
}) {
  const byRace = races.map((race) => ({
    ...race,
    of: new Map(race.results.map((r) => [r.driverId, r])),
  }));
  return (
    // Focusable, so the overflow can be scrolled from the keyboard.
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Race results by round">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line">
            <th scope="col" className={`${thClass} sticky left-0 z-10 bg-bg-1`}>
              Driver
            </th>
            {byRace.map(({ sessionKey, meeting }) => (
              <th
                key={sessionKey}
                scope="col"
                className="tabular px-0 py-2 text-center text-[11px] font-normal text-muted"
              >
                <abbr title={meeting.name} className="no-underline">
                  {meeting.round}
                </abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {standings.standings.map(({ driver, team }) => (
            <tr key={driver.id} className="border-b border-line/60 last:border-0">
              <th
                scope="row"
                className="sticky left-0 z-10 bg-bg-1 px-2 py-1 text-left font-normal whitespace-nowrap"
              >
                <span className="flex items-center gap-2">
                  <TeamBar team={team} />
                  <DriverLink driver={driver} season={standings.season} />
                </span>
              </th>
              {byRace.map(({ sessionKey, of }) => {
                const r = of.get(driver.id);
                const label = r ? resultLabel(r.position, r.status) : "";
                return (
                  <td key={sessionKey} className="p-px text-center">
                    <span
                      className={`tabular block min-w-8 px-1 py-1 text-xs ${cellClass(label, r?.points ?? null)}`}
                    >
                      {label}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
