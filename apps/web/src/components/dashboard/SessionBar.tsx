import type { LiveState, TrackStatus } from "@slipstream/shared";
import { isRace, useLive } from "../../live/store";

export const STATUS: Record<TrackStatus, { label: string; short: string; colour: string }> = {
  clear: { label: "Track clear", short: "Clear", colour: "var(--color-sector-green)" },
  yellow: { label: "Yellow flag", short: "Yellow", colour: "var(--color-sector-yellow)" },
  sc: { label: "Safety car", short: "SC", colour: "var(--color-sector-yellow)" },
  vsc: { label: "Virtual safety car", short: "VSC", colour: "var(--color-sector-yellow)" },
  red: { label: "Red flag", short: "Red", colour: "var(--color-red)" },
  finished: { label: "Chequered flag", short: "Finish", colour: "var(--color-text)" },
};

function Fact({ label, children }: { label: string; children: string }) {
  return (
    <div className="flex gap-1.5">
      <dt className="text-muted">{label}</dt>
      <dd className="tabular">{children}</dd>
    </div>
  );
}

function Weather({ weather }: { weather: NonNullable<LiveState["weather"]> }) {
  const { airC, trackC, windMs, rainfall } = weather;
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {airC !== null && <Fact label="Air">{`${Math.round(airC)}°C`}</Fact>}
      {trackC !== null && <Fact label="Track">{`${Math.round(trackC)}°C`}</Fact>}
      {windMs !== null && <Fact label="Wind">{`${windMs.toFixed(1)} m/s`}</Fact>}
      {rainfall !== null && <Fact label="Rain">{rainfall ? "Yes" : "No"}</Fact>}
    </dl>
  );
}

/** What is on screen: the session, whether it is live, and how it is going. */
export function SessionBar() {
  const session = useLive((s) => s.session);
  const live = useLive((s) => s.mode === "live");
  const race = useLive(isRace);
  const lap = useLive((s) => s.lap);
  const status = STATUS[useLive((s) => s.trackStatus)];
  const weather = useLive((s) => s.weather);
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border border-line bg-bg-1 px-3 py-2.5">
      <div className="flex items-center gap-3">
        <span
          className={`px-2 py-0.5 text-[11px] font-extrabold tracking-[0.14em] uppercase ${
            live ? "bg-red text-bg-0" : "bg-text text-bg-0"
          }`}
        >
          {live ? "Live" : "Replay"}
        </span>
        <h1 className="text-sm font-bold">
          {session.meeting.season} {session.meeting.name}{" "}
          <span className="font-semibold text-muted">{session.name}</span>
        </h1>
      </div>
      <p className="flex items-center gap-2 text-xs font-semibold">
        <span aria-hidden="true" className="size-3" style={{ background: status.colour }} />
        {status.label}
      </p>
      <div className="ml-auto flex flex-wrap items-center gap-x-6 gap-y-1">
        {weather && <Weather weather={weather} />}
        {race && lap && (
          <p className="flex items-baseline gap-1.5">
            <span className="text-[11px] font-semibold tracking-[0.14em] text-muted uppercase">
              Lap
            </span>{" "}
            <span className="tabular text-xl font-bold">{lap.current}</span>
            {lap.total !== null && (
              <span className="tabular text-xs text-muted">/ {lap.total}</span>
            )}
          </p>
        )}
      </div>
    </div>
  );
}
