import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { sessionQuery } from "../../lib/api";
import { PlaybackContext, isRace, useLive, type Playback } from "../../live/store";
import { usePositionSource } from "../../live/useTelemetry";
import { FocusPanel } from "./FocusPanel";
import { RaceControl } from "./RaceControl";
import { RacePanels } from "./RacePanels";
import { SessionBar } from "./SessionBar";
import { Tower } from "./Tower";
import { TrackMap } from "./TrackMap";

/** The timing dashboard. Live and replay differ only in the playback they pass. */
export function Dashboard({
  playback,
  children,
}: {
  playback: Playback;
  /** Shown under the session bar, e.g. playback controls. */
  children?: ReactNode;
}) {
  return (
    <PlaybackContext value={playback}>
      <div className="grid gap-4">
        <SessionBar />
        {children}
        <Panels />
      </div>
    </PlaybackContext>
  );
}

function Panels() {
  const sessionKey = useLive((s) => s.session.sessionKey);
  const race = useLive(isRace);
  const session = useQuery(sessionQuery(sessionKey)).data;
  const { source, status } = usePositionSource(session);
  return (
    <>
      <div className="grid gap-4 dash:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)_20rem]">
        <Tower />
        <TrackMap
          circuit={session?.circuit ?? null}
          start={session?.start ?? null}
          source={source}
          status={status}
        />
        <div className="grid min-w-0 content-start gap-4 dash:max-xl:col-span-2 dash:max-xl:grid-cols-2">
          <FocusPanel />
          <RaceControl />
        </div>
      </div>
      {race && <RacePanels />}
    </>
  );
}
