import { formatGap, towerOrder, type Lap, type Stint } from "@slipstream/shared";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { lapsQuery, stintsQuery } from "../../lib/api";
import { gapsByLap, lapEnds, stintBars } from "../../live/analysis";
import { focusOf, useLive, usePlayback } from "../../live/store";
import { LineChart } from "../LineChart";
import { Panel, QueryView } from "../ui";
import type { Series } from "../chartLayout";
import { tyreLook, tyreName } from "./Tyre";

/** Lines in colour besides the driver in focus. */
const LEADERS = 3;
/** Further back than this is not a fight for the lead, and would flatten the rest. */
const MAX_GAP_MS = 60_000;

/** Tyre stints and the gap to the leader, both only as far as the race has got. */
export function RacePanels() {
  const sessionKey = useLive((s) => s.session.sessionKey);
  // A live session is recorded as it goes, so its laps keep arriving.
  const refetchInterval = useLive((s) => (s.mode === "live" ? 30_000 : (false as const)));
  const laps = useQuery({ ...lapsQuery(sessionKey), refetchInterval });
  const stints = useQuery({ ...stintsQuery(sessionKey), refetchInterval });
  return (
    <div className="grid items-start gap-4 dash:grid-cols-2">
      <Panel title="Gap to leader" note="At the end of each lap">
        <QueryView query={laps} loading="Loading laps…">
          {(data) => <GapChart laps={data} />}
        </QueryView>
      </Panel>
      <Panel title="Tyre stints" note="Laps on each set">
        <QueryView query={stints} loading="Loading stints…">
          {(data) => <StintChart stints={data} />}
        </QueryView>
      </Panel>
    </div>
  );
}

function GapChart({ laps }: { laps: Lap[] }) {
  const { store } = usePlayback();
  const ends = useMemo(() => lapEnds(laps), [laps]);
  // By every car, not only the leader: the last ones finish after the leader's last lap.
  const finished = useLive((s) => ends.findLastIndex((at) => at <= s.at));
  const focus = useLive(focusOf);
  const series = useMemo((): Series[] => {
    const live = store.getState().live!;
    const gaps = gapsByLap(laps, live.at);
    const seen = new Set<string>();
    return towerOrder(live).flatMap((d, i) => {
      const { id, code, lastName } = d.driver;
      const history = gaps.get(id);
      if (!history) return [];
      const emphasised = i < LEADERS || id === focus;
      const dashed = emphasised && d.team !== null && seen.has(d.team.id);
      if (emphasised && d.team) seen.add(d.team.id);
      return [
        {
          id,
          label: code ?? lastName,
          colour: d.team?.colour ?? null,
          dashed,
          emphasised,
          history,
        },
      ];
    });
    // Recomputed when a car finishes a lap: nothing changes in between.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laps, finished, focus, store]);
  if (series.length === 0) {
    return <p className="px-3 py-10 text-center text-sm text-muted">Starts after the first lap.</p>;
  }
  return (
    <div className="py-2">
      <LineChart
        series={series}
        title="Gap to the leader after each lap"
        unit="Lap"
        format={(ms) => (ms === 0 ? "0" : formatGap(ms).replace(/\.0+$/, ""))}
        height={300}
        max={MAX_GAP_MS}
        inverted
      />
    </div>
  );
}

function StintChart({ stints }: { stints: Stint[] }) {
  const { store } = usePlayback();
  const driven = useLive((s) => Object.values(s.drivers).reduce((sum, d) => sum + (d.lap ?? 0), 0));
  const rows = useMemo(() => {
    const live = store.getState().live!;
    const bars = stintBars(stints, live);
    return towerOrder(live).flatMap((d) => {
      const own = bars.get(d.driver.id);
      return own ? [{ driver: d.driver, bars: own }] : [];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stints, driven, store]);
  const total = useLive((s) => s.lap?.total ?? s.lap?.current ?? 1);
  if (rows.length === 0) {
    return <p className="px-3 py-10 text-center text-sm text-muted">No tyres recorded yet.</p>;
  }
  return (
    <ul className="grid gap-px p-3 text-[11px]">
      {rows.map(({ driver, bars }) => (
        <li key={driver.id} className="grid grid-cols-[2.5rem_1fr] items-center">
          <span className="font-bold">{driver.code ?? driver.lastName}</span>
          <ol className="relative h-3.5 bg-bg-2">
            {bars.map((b) => {
              const { letter, colour, dark } = tyreLook(b.compound);
              const laps = b.to - b.from + 1;
              const text = `${tyreName(b.compound)}, laps ${b.from} to ${b.to}`;
              return (
                <li
                  key={b.number}
                  title={text}
                  className="tabular absolute inset-y-0 overflow-hidden border-r-2 border-bg-1 pl-1 text-[10px] leading-[14px] font-bold text-bg-0"
                  style={{
                    left: `${((b.from - 1) / total) * 100}%`,
                    width: `${(laps / total) * 100}%`,
                    background: colour,
                    ...(dark ? { color: "var(--color-text)" } : {}),
                  }}
                >
                  <span aria-hidden="true">{letter}</span>
                  <span className="sr-only">{text}</span>
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ul>
  );
}
