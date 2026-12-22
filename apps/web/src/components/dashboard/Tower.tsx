import {
  formatGap,
  formatInterval,
  formatLapTime,
  towerOrder,
  tyreAge,
  type LiveDriver,
  type LiveState,
} from "@slipstream/shared";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { focusOf, isRace, useLive, usePlayback, type DashboardState } from "../../live/store";
import { Favourite } from "../Favourite";
import { TeamBar, labelClass, thClass } from "../ui";
import { Tyre } from "./Tyre";

/** Close enough to attack the car ahead. */
const CLOSE_MS = 1_000;

type Shown = Pick<LiveState, "session" | "drivers" | "best" | "trackStatus">;

function gapText(d: LiveDriver, live: Shown, gaps: DashboardState["gaps"]): string {
  if (d.retired) return "OUT";
  if (d.inPit) return "PIT";
  if (!isRace(live)) {
    if (d.bestLapMs === null) return "–";
    if (gaps === "leader") return formatLapTime(d.bestLapMs);
    return live.best.lapMs === null ? "–" : formatInterval(d.bestLapMs - live.best.lapMs);
  }
  if (d.position === 1) return gaps === "leader" ? "LEADER" : "–";
  return gaps === "leader"
    ? formatGap(d.gapToLeaderMs, { lapped: d.gapToLeaderLaps ?? 0 })
    : formatGap(d.intervalMs, { lapped: d.intervalLaps ?? 0 });
}

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Slides rows from where they were to where they are when the order changes. */
function useSlidingRows(order: string) {
  const body = useRef<HTMLTableSectionElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const still = reducedMotion();
    for (const row of body.current?.rows ?? []) {
      const id = row.dataset["driver"]!;
      const from = tops.current.get(id);
      const to = row.offsetTop;
      tops.current.set(id, to);
      if (from === undefined || from === to || still) continue;
      row.animate([{ transform: `translateY(${from - to}px)` }, { transform: "none" }], {
        duration: 300,
        easing: "ease-out",
      });
    }
  }, [order]);
  return body;
}

const ANNOUNCE_MS = 15_000;

/** Tells screen readers about position changes, a few at a time and not too often. */
function Announcer() {
  const { store } = usePlayback();
  const [text, setText] = useState("");
  useEffect(() => {
    let before = new Map<string, number | null>();
    const read = () => {
      const { live } = store.getState();
      if (!live) return;
      const now = new Map(Object.entries(live.drivers).map(([id, d]) => [id, d.position]));
      const gains = [...now].flatMap(([id, position]) => {
        const old = before.get(id);
        return position !== null && old != null && position < old ? [{ id, position }] : [];
      });
      before = now;
      setText(
        gains
          .sort((a, b) => a.position - b.position)
          .slice(0, 3)
          .map((g) => `${live.drivers[g.id]!.driver.lastName} up to ${g.position}`)
          .join(", "),
      );
    };
    read();
    const timer = setInterval(read, ANNOUNCE_MS);
    return () => clearInterval(timer);
  }, [store]);
  return (
    <p aria-live="polite" className="sr-only">
      {text}
    </p>
  );
}

export function Tower() {
  const { store } = usePlayback();
  // Not the whole state: its clock moves on ten times a second.
  const live = useLive(
    useShallow(({ session, drivers, best, trackStatus }) => ({
      session,
      drivers,
      best,
      trackStatus,
    })),
  );
  const gaps = useLive((_, ui) => ui.gaps);
  const focus = useLive(focusOf);
  const race = isRace(live);
  const drivers = towerOrder(live);
  const body = useSlidingRows(drivers.map((d) => d.driver.id).join());
  // DRS was dropped from 2026; the one-second gap still means an attack is on.
  const closeLabel = live.session.meeting.season <= 2025 ? "In DRS range" : "Within a second";
  const racing = live.trackStatus === "clear" || live.trackStatus === "yellow";

  const option = (value: DashboardState["gaps"], label: string) => (
    <button
      type="button"
      aria-pressed={gaps === value}
      onClick={() => store.setState({ gaps: value })}
      className={`cursor-pointer px-2 py-1 text-[11px] font-bold tracking-[0.1em] uppercase hover:text-text ${
        gaps === value ? "bg-bg-2 text-text" : "text-muted"
      }`}
    >
      {label}
    </button>
  );
  return (
    <section aria-label="Timing" className="min-w-0 border border-line bg-bg-1">
      <div className="flex items-center justify-between border-b border-line py-1.5 pr-1.5 pl-3">
        <h2 className={labelClass}>Timing</h2>
        <div className="flex">
          {option("interval", race ? "Interval" : "Gap")}
          {option("leader", race ? "Leader" : "Best lap")}
        </div>
      </div>
      <Announcer />
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-line">
            <th scope="col" className={`${thClass} text-right`}>
              <abbr title="Position" className="no-underline">
                P
              </abbr>
            </th>
            <th scope="col" className={thClass}>
              Driver
            </th>
            <th scope="col" className={`${thClass} text-right`}>
              {race
                ? gaps === "leader"
                  ? "To leader"
                  : "To car ahead"
                : gaps === "leader"
                  ? "Best"
                  : "Gap"}
            </th>
            <th scope="col" className={`${thClass} text-right`}>
              Tyre
            </th>
          </tr>
        </thead>
        <tbody ref={body}>
          {drivers.map((d) => {
            const { id, code, lastName } = d.driver;
            const close =
              race &&
              racing &&
              !d.inPit &&
              !d.retired &&
              d.position !== 1 &&
              d.intervalMs !== null &&
              d.intervalMs < CLOSE_MS;
            const age = tyreAge(d);
            const fastest = live.best.driverId === id;
            return (
              <tr
                key={id}
                data-driver={id}
                className={`relative h-7 border-b border-line/60 last:border-0 hover:bg-bg-2 ${
                  focus === id ? "bg-bg-2 shadow-[inset_2px_0_0_var(--color-red)]" : ""
                } ${d.retired ? "text-muted" : ""}`}
              >
                <td className="tabular w-9 px-2 text-right font-bold">
                  {d.retired ? "–" : (d.position ?? "–")}
                </td>
                <td className="px-2">
                  <span className="flex items-center gap-2">
                    <TeamBar team={d.team} />
                    <button
                      type="button"
                      aria-pressed={focus === id}
                      onClick={() => store.setState({ focus: id })}
                      // The whole row is the target.
                      className="cursor-pointer font-extrabold tracking-[0.04em] after:absolute after:inset-0"
                    >
                      <span aria-hidden="true">{code ?? lastName.slice(0, 3).toUpperCase()}</span>
                      <span className="sr-only">{lastName}</span>
                    </button>
                    <Favourite driverId={id} teamId={d.team?.id} />
                    {fastest && (
                      <span
                        className="border border-sector-purple px-1 text-[9px] font-bold text-sector-purple"
                        title="Fastest lap"
                      >
                        FL<span className="sr-only"> (fastest lap)</span>
                      </span>
                    )}
                  </span>
                </td>
                <td
                  className={`tabular px-2 text-right whitespace-nowrap ${
                    close ? "font-bold text-sector-green" : "text-muted"
                  }`}
                  title={close ? closeLabel : undefined}
                >
                  {gapText(d, live, gaps)}
                  {close && <span className="sr-only">, {closeLabel}</span>}
                </td>
                <td className="px-2">
                  {d.stint && (
                    <span className="flex items-center justify-end gap-1.5">
                      {age !== null && (
                        <span className="tabular text-[11px] text-muted">
                          {age}
                          <span className="sr-only"> laps old</span>
                        </span>
                      )}
                      <Tyre compound={d.stint.compound} />
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
