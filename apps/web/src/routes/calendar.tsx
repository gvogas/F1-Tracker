import type { Calendar } from "@slipstream/shared";
import { useQuery } from "@tanstack/react-query";
import { Link, createRoute } from "@tanstack/react-router";
import { useState } from "react";
import { SeasonNotFound } from "../components/SeasonNotFound";
import { SessionResults } from "../components/SessionResults";
import { TrackOutline } from "../components/TrackOutline";
import { LinkRow, Message, PageHeader, QueryView, tab } from "../components/ui";
import { calendarQuery } from "../lib/api";
import { forecastAt, formatDates, formatSessionTime, timeZone } from "../lib/datetime";
import { currentSeason, parseSeason, seasons } from "../lib/season";
import { rootRoute } from "../root";

export const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/calendar/{-$season}",
  component: CalendarPage,
});

type Meeting = Calendar["meetings"][number];

const endOf = (m: Meeting): string => m.sessions.at(-1)?.endsAt ?? m.dateStart;

function CalendarPage() {
  const season = parseSeason(calendarRoute.useParams().season);
  return (
    <>
      <PageHeader title="Calendar">
        <LinkRow label="Season">
          {seasons().map((s) => (
            <Link
              key={s}
              to="/calendar/{-$season}"
              params={{ season: String(s) }}
              {...tab(s === season)}
            >
              {s}
            </Link>
          ))}
        </LinkRow>
      </PageHeader>
      {season === null ? <SeasonNotFound /> : <Season season={season} />}
    </>
  );
}

function Season({ season }: { season: number }) {
  const query = useQuery(calendarQuery(season));
  return (
    <QueryView query={query} loading="Loading calendar…">
      {({ meetings }) => {
        if (meetings.length === 0) {
          return (
            <Message title={`No ${season} calendar`}>
              {season === currentSeason()
                ? "It appears here once the season's sessions are published."
                : "This season has not been loaded."}
            </Message>
          );
        }
        const now = Date.now();
        const next = meetings.find((m) => m.round !== null && Date.parse(endOf(m)) > now);
        return (
          <>
            <p className="mb-3 text-xs text-muted">
              Session times are in your time zone, {timeZone()}.
            </p>
            <ol className="border border-line bg-bg-1">
              {meetings.map((m) => (
                <MeetingRow
                  key={m.meetingKey}
                  meeting={m}
                  isNext={m === next}
                  isPast={Date.parse(endOf(m)) <= now}
                />
              ))}
            </ol>
          </>
        );
      }}
    </QueryView>
  );
}

function MeetingRow({
  meeting,
  isNext,
  isPast,
}: {
  meeting: Meeting;
  isNext: boolean;
  isPast: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { circuit, round, sessions } = meeting;
  const race = sessions.find((s) => s.kind === "race");
  const resultsId = `results-${meeting.meetingKey}`;
  const place = circuit && [circuit.name, circuit.country].filter(Boolean).join(", ");
  return (
    <li
      className={`border-b border-l-2 border-b-line last:border-b-0 ${isNext ? "border-l-red bg-bg-2" : "border-l-transparent"}`}
    >
      <div className="grid grid-cols-[2.5rem_1fr] items-center gap-x-4 gap-y-3 px-3 py-4 sm:grid-cols-[2.5rem_5rem_1fr] lg:grid-cols-[2.5rem_5rem_minmax(0,2fr)_minmax(0,3fr)_6.5rem]">
        <span className="tabular text-2xl font-bold">
          {round === null ? (
            <span className="text-muted">–</span>
          ) : (
            <>
              <span className="sr-only">Round </span>
              {round}
            </>
          )}
        </span>
        <div className="hidden text-muted sm:block">
          {circuit && <TrackOutline circuit={circuit} className="size-20" />}
        </div>
        <div className="min-w-0">
          {isNext && (
            <p className="mb-1 inline-block bg-text px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-bg-0">
              {Date.parse(meeting.sessions[0]?.startsAt ?? meeting.dateStart) <= Date.now()
                ? "This weekend"
                : "Next"}
            </p>
          )}
          <h2 className="font-bold">{meeting.name}</h2>
          <p className="mt-0.5 text-sm text-muted">{place ?? "Not a championship round"}</p>
          <p className="mt-0.5 text-sm">
            {formatDates(sessions[0]?.startsAt ?? meeting.dateStart, endOf(meeting))}
          </p>
        </div>
        <ul className="col-start-2 grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-x-4 gap-y-2 text-xs sm:col-start-3 lg:col-start-4">
          {sessions.map((s) => {
            const forecast = isPast ? undefined : forecastAt(meeting.forecast, s.startsAt);
            return (
              <li key={s.sessionKey}>
                <span className="block text-muted">{s.name}</span>
                <time dateTime={s.startsAt} className="tabular">
                  {formatSessionTime(s.startsAt)}
                </time>
                {forecast && forecast.tempC !== null && (
                  <span className="block text-muted">
                    {Math.round(forecast.tempC)}°C
                    {forecast.rainProb !== null && `, ${Math.round(forecast.rainProb)}% rain`}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {isPast && race && round !== null && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={resultsId}
            onClick={() => setOpen(!open)}
            className="col-start-2 cursor-pointer justify-self-start border border-line px-3 py-1.5 text-xs font-semibold hover:bg-bg-2 sm:col-start-3 lg:col-start-5 lg:justify-self-end"
          >
            {open ? "Hide results" : "Results"} <span className="sr-only">for {meeting.name}</span>
          </button>
        )}
      </div>
      <div id={resultsId} hidden={!open}>
        {open && race && (
          <div className="border-t border-line bg-bg-0 sm:px-3">
            <p className="px-2 pt-3 text-xs">
              <Link
                to="/replay/$sessionKey"
                params={{ sessionKey: String(race.sessionKey) }}
                className="text-text underline"
              >
                Watch the replay
              </Link>
            </p>
            <SessionResults sessionKey={race.sessionKey} season={meeting.season} />
          </div>
        )}
      </div>
    </li>
  );
}
