import { Link, createRoute } from "@tanstack/react-router";
import { useStore } from "zustand";
import { Dashboard } from "../components/dashboard/Dashboard";
import { Message, PageHeader } from "../components/ui";
import { useLiveStream } from "../live/useLiveStream";
import { rootRoute } from "../root";

export const liveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/live",
  component: LivePage,
});

function LivePage() {
  const stream = useLiveStream();
  const { status } = stream;
  const mode = useStore(stream.store, (s) => s.live?.mode ?? null);
  if (mode === null) {
    return (
      <>
        <PageHeader title="Live" />
        {status === "open" ? (
          <Message title="Nothing is on air yet">
            The timing appears here as soon as a session starts. Until then, there is the{" "}
            <Link to="/replay" className="text-text underline">
              replay archive
            </Link>
            .
          </Message>
        ) : (
          <p role="status" className="px-3 py-8 text-center text-sm text-muted">
            {status === "connecting"
              ? "Connecting to live timing…"
              : "Live timing cannot be reached. Trying again…"}
          </p>
        )}
      </>
    );
  }
  return (
    <>
      <title>Live · Slipstream</title>
      <Dashboard playback={stream}>
        {status === "reconnecting" ? (
          <p role="status" className="border border-sector-yellow px-3 py-2 text-xs">
            The connection was lost. Reconnecting…
          </p>
        ) : (
          mode === "replay" && (
            <p className="text-xs text-muted">
              No session is live, so the latest race is playing on a loop. Everyone sees the same
              moment.
            </p>
          )
        )}
      </Dashboard>
    </>
  );
}
