import { Link, createRoute } from "@tanstack/react-router";
import { Dashboard } from "../components/dashboard/Dashboard";
import { PlaybackBar } from "../components/dashboard/PlaybackBar";
import { Message, PageHeader } from "../components/ui";
import { ApiError } from "../lib/api";
import { useReplay, useReplayData, type ReplayData } from "../live/useReplay";
import { rootRoute } from "../root";

export const replaySessionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/replay/$sessionKey",
  component: ReplaySessionPage,
});

function ReplaySessionPage() {
  const { sessionKey } = replaySessionRoute.useParams();
  const key = Number(sessionKey);
  return Number.isSafeInteger(key) && key > 0 ? <Load key={key} sessionKey={key} /> : <NotFound />;
}

const Picker = () => (
  <Link to="/replay" className="text-text underline">
    Choose another session
  </Link>
);

function NotFound() {
  return (
    <>
      <PageHeader title="Replay" />
      <Message title="There is no such session">
        <Picker />
      </Message>
    </>
  );
}

const ON_ITS_WAY_MS = 2 * 24 * 3_600_000;
const since = (iso: string) => Date.now() - Date.parse(iso);

function Load({ sessionKey }: { sessionKey: number }) {
  const { data, error, retry } = useReplayData(sessionKey);
  if (error instanceof ApiError && error.status === 404) return <NotFound />;
  if (data && data.laps.length > 0) return <Player data={data} />;
  return (
    <>
      <PageHeader title="Replay" />
      {data ? (
        <Message
          title={`There is no timing for the ${data.session.meeting.name} ${data.session.name}`}
        >
          {since(data.session.endsAt) < 0
            ? "The session has not finished yet. "
            : since(data.session.endsAt) < ON_ITS_WAY_MS
              ? "It may still be on its way: timing arrives shortly after a session ends. "
              : "None was recorded, or the session did not take place. "}
          <Picker />
        </Message>
      ) : error ? (
        <div role="alert">
          <Message title="Could not load this session">
            <button
              type="button"
              onClick={retry}
              className="mt-2 cursor-pointer border border-line px-3 py-1.5 text-text hover:bg-bg-2"
            >
              Try again
            </button>
          </Message>
        </div>
      ) : (
        <p role="status" className="px-3 py-8 text-center text-sm text-muted">
          Loading session…
        </p>
      )}
    </>
  );
}

function Player({ data }: { data: ReplayData }) {
  const replay = useReplay(data);
  const { meeting, name } = data.session;
  return (
    <>
      <title>{`${meeting.season} ${meeting.name} ${name} · Slipstream`}</title>
      <Dashboard playback={replay}>
        <PlaybackBar replay={replay} />
      </Dashboard>
    </>
  );
}
