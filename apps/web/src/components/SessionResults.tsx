import { formatGap, formatRaceTime, type Result } from "@slipstream/shared";
import { useQuery } from "@tanstack/react-query";
import { resultsQuery } from "../lib/api";
import { formatPoints, resultLabel } from "../lib/resultLabel";
import { DriverLink, QueryView, TeamBar, thClass } from "./ui";

function time(r: Result): string {
  if (r.position === 1 && r.timeMs !== null) return formatRaceTime(r.timeMs);
  if (r.gapMs !== null) return formatGap(r.gapMs);
  return r.status ?? "–";
}

export function SessionResults({ sessionKey, season }: { sessionKey: number; season: number }) {
  const query = useQuery(resultsQuery(sessionKey));
  return (
    <QueryView query={query} loading="Loading results…">
      {(results) =>
        results.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted">No results yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className={`${thClass} text-right`}>
                  Pos
                </th>
                <th scope="col" className={thClass}>
                  Driver
                </th>
                <th scope="col" className={`${thClass} hidden md:table-cell`}>
                  Team
                </th>
                <th scope="col" className={`${thClass} hidden text-right sm:table-cell`}>
                  Grid
                </th>
                <th scope="col" className={`${thClass} text-right`}>
                  Time
                </th>
                <th scope="col" className={`${thClass} text-right`}>
                  Pts
                </th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.driver.id} className="border-b border-line/60 last:border-0">
                  <td className="tabular px-2 py-1.5 text-right font-bold">
                    {resultLabel(r.position, r.status)}
                  </td>
                  <td className="px-2 py-1.5">
                    <span className="flex items-center gap-2">
                      <TeamBar team={r.team} />
                      <DriverLink driver={r.driver} season={season} />
                    </span>
                  </td>
                  <td className="hidden px-2 py-1.5 text-muted md:table-cell">{r.team?.name}</td>
                  <td className="tabular hidden px-2 py-1.5 text-right text-muted sm:table-cell">
                    {r.grid === 0 ? "Pit" : (r.grid ?? "–")}
                  </td>
                  <td className="tabular px-2 py-1.5 text-right">{time(r)}</td>
                  <td className="tabular px-2 py-1.5 text-right">
                    {r.points === null ? "–" : formatPoints(r.points)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      }
    </QueryView>
  );
}
