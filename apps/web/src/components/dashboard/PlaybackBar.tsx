import { formatRaceTime } from "@slipstream/shared";
import { useSyncExternalStore } from "react";
import { SPEEDS } from "../../live/clock";
import { isRace, useLive } from "../../live/store";
import type { Replay } from "../../live/useReplay";
import { STATUS } from "./SessionBar";

const elapsed = (ms: number) =>
  formatRaceTime(Math.max(0, Math.floor(ms / 1000) * 1000)).replace(/\.000$/, "");
const buttonClass = "cursor-pointer border border-line px-3 py-1.5 text-xs font-bold hover:bg-bg-2";

export function PlaybackBar({ replay }: { replay: Replay }) {
  const { clock, timeline, retry } = replay;
  const { start, end, laps, statuses } = timeline;
  // To the second, counted from the start: finer steps would only cost renders.
  const shown = useLive((s) => start + Math.floor((s.at - start) / 1000) * 1000);
  const { playing, speed, buffering } = useSyncExternalStore(clock.subscribe, clock.status);
  // While buffering the state on screen stays behind the clock.
  const at = buffering ? clock.now() : shown;
  // `at` is rounded down, so it rarely reaches the end.
  const ended = clock.now() >= end;
  const race = useLive(isRace);
  const span = end - start;
  const percent = (t: number) => ((Math.min(end, Math.max(start, t)) - start) / span) * 100;
  const lapAt = (t: number) => laps.findLast((l) => l.at <= t)?.lap;
  // Not from `shown`, which would still name the lap before for up to a second.
  const shownLap = useLive((s) => lapAt(s.at));
  const lap = buffering ? lapAt(at) : shownLap;
  const position = `${race && lap !== undefined ? `Lap ${lap}, ` : ""}${elapsed(at - start)}`;
  const flagged = statuses.flatMap((s, i) =>
    s.status === "clear" || s.status === "finished"
      ? []
      : [{ ...s, until: statuses[i + 1]?.at ?? end }],
  );
  return (
    <section
      aria-label="Playback"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 border border-line bg-bg-1 px-3 py-2.5"
    >
      <button
        type="button"
        onClick={() => (playing ? clock.pause() : clock.play())}
        className={`${buttonClass} w-20 bg-text text-bg-0 hover:bg-muted`}
      >
        {playing ? "Pause" : ended ? "Replay" : "Play"}
      </button>
      <fieldset className="flex pl-px">
        <legend className="sr-only">Speed</legend>
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={speed === s}
            onClick={() => clock.setSpeed(s)}
            className={`tabular -ml-px cursor-pointer border border-line px-2 py-1.5 text-xs font-bold hover:text-text ${
              speed === s ? "bg-bg-2 text-text" : "text-muted"
            }`}
          >
            {s}×
          </button>
        ))}
      </fieldset>
      <div className="relative min-w-52 flex-1 basis-80 pt-3.5">
        <div aria-hidden="true" className="absolute inset-x-0 top-0 h-3.5">
          {race &&
            laps
              .filter((l) => l.lap % 10 === 0)
              .map((l) => (
                <span
                  key={l.lap}
                  className="tabular absolute -translate-x-1/2 text-[10px] text-muted"
                  style={{ left: `${percent(l.at)}%` }}
                >
                  {l.lap}
                </span>
              ))}
        </div>
        <div className="relative h-5">
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 bg-bg-2"
          >
            <span
              className="absolute inset-y-0 left-0 bg-muted"
              style={{ width: `${percent(at)}%` }}
            />
            {flagged.map((s) => (
              <span
                key={s.at}
                title={STATUS[s.status].label}
                className="absolute -top-1 h-1"
                style={{
                  left: `${percent(s.at)}%`,
                  width: `max(2px, ${percent(s.until) - percent(s.at)}%)`,
                  background: STATUS[s.status].colour,
                }}
              />
            ))}
          </div>
          <input
            type="range"
            min={start}
            max={end}
            step={1_000}
            value={at}
            onChange={(e) => clock.seek(Number(e.target.value))}
            aria-label="Position in the session"
            aria-valuetext={position}
            className="scrubber absolute inset-0 w-full cursor-pointer"
          />
        </div>
      </div>
      <p className="tabular text-xs whitespace-nowrap">
        {elapsed(at - start)} <span className="text-muted">/ {elapsed(span)}</span>
      </p>
      {race && laps.length > 0 && (
        <label className="flex items-center gap-2 text-xs text-muted">
          Go to lap
          <select
            value={lap ?? ""}
            onChange={(e) => {
              const target = laps.find((l) => l.lap === Number(e.target.value));
              if (target) clock.seek(target.at);
            }}
            className="tabular border border-line bg-bg-0 px-2 py-1.5 text-text"
          >
            {lap === undefined && <option value="">–</option>}
            {laps.map((l) => (
              <option key={l.lap} value={l.lap}>
                {l.lap}
              </option>
            ))}
          </select>
        </label>
      )}
      {buffering && (
        <p role="status" className="w-full text-xs text-muted">
          {retry ? (
            <>
              Timing for this moment could not be loaded.{" "}
              <button type="button" onClick={retry} className="cursor-pointer text-text underline">
                Try again
              </button>
            </>
          ) : (
            "Loading timing…"
          )}
        </p>
      )}
    </section>
  );
}
