import { useQuery } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { SeasonNotFound } from "../components/SeasonNotFound";
import { LinkRow, Message, PageHeader, QueryView, tab } from "../components/ui";
import { calendarQuery } from "../lib/api";
import { formatDates } from "../lib/datetime";
import { parseSeason, seasons } from "../lib/season";
import { rootRoute } from "../root";

export const replayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/replay",
  validateSearch: (search: Record<string, unknown>): { season?: number } =>
    search["season"] === undefined ? {} : { season: Number(search["season"]) },
  component: ReplayPage,
});

function ReplayPage() {
  const search = replayRoute.useSearch();
  const season = parseSeason(search.season === undefined ? undefined : String(search.season));
  return (
    <>
      <PageHeader title="Replay">
        <LinkRow label="Season">
          {seasons().map((s) => (
            <Link key={s} to="/replay" search={{ season: s }} {...tab(s === season)}>
              {s}
            </Link>
          ))}
        </LinkRow>
      </PageHeader>
      {season === null ? <SeasonNotFound /> : <Sessions season={season} />}
    </>
  );
}

function Sessions({ season }: { season: number }) {
  const query = useQuery(calendarQuery(season));
  return (
    <QueryView query={query} loading="Loading sessions…">
      {({ meetings }) => {
        const now = Date.now();
        const past = meetings
          // The rest without a round were cancelled, but keep their place in the calendar.
          .filter((m) => m.round !== null || /testing/i.test(m.name))
          .map((m) => ({ ...m, sessions: m.sessions.filter((s) => Date.parse(s.endsAt) < now) }))
          .filter((m) => m.sessions.length > 0)
          .toReversed();
        if (past.length === 0) {
          return (
            <Message title={`Nothing to replay from ${season} yet`}>
              Sessions appear here once they have finished.
            </Message>
          );
        }
        return (
          <ol className="border border-line bg-bg-1">
            {past.map((m) => (
              <li
                key={m.meetingKey}
                className="grid gap-x-6 gap-y-2 border-b border-line px-3 py-3 last:border-b-0 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:items-center"
              >
                <div>
                  <h2 className="font-bold">{m.name}</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    {m.round === null ? "Testing" : `Round ${m.round}`},{" "}
                    {formatDates(m.sessions[0]!.startsAt, m.sessions.at(-1)!.endsAt)}
                  </p>
                </div>
                <ul className="flex flex-wrap gap-2">
                  {m.sessions.map((s) => (
                    <li key={s.sessionKey}>
                      <Link
                        to="/replay/$sessionKey"
                        params={{ sessionKey: String(s.sessionKey) }}
                        className={`block border px-3 py-1.5 text-xs font-semibold hover:bg-bg-2 ${
                          s.kind === "race" ? "border-muted" : "border-line text-muted"
                        }`}
                      >
                        {s.name} <span className="sr-only">, {m.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        );
      }}
    </QueryView>
  );
}
