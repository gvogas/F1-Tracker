import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatPoints } from "../lib/resultLabel";
import { useWidth } from "../lib/useWidth";
import { spreadLabels, ticks, type Series } from "./chartLayout";

const HEIGHT = 340;
const LABEL_OFFSET = 17;
const GREY = "var(--color-dim)";

const strokeOf = (s: Series) => (s.emphasised ? (s.colour ?? "var(--color-muted)") : GREY);

/** Championship points after each round. Hover, or focus and use the arrow keys, to read values. */
export function PointsChart({ series, title }: { series: Series[]; title: string }) {
  const [ref, width] = useWidth<HTMLDivElement>(640);
  const [active, setActive] = useState<number | null>(null);

  const context = series.filter((s) => !s.emphasised);
  const emphasised = series.filter((s) => s.emphasised && s.history.length > 0);
  // Room for the longest end label: 11px bold text runs to about 7px a character.
  const longest = Math.max(0, ...emphasised.map((s) => s.label.length));
  const margin = { top: 14, right: LABEL_OFFSET + longest * 7 + 10, bottom: 26, left: 40 };

  const rounds = [...new Set(series.flatMap((s) => s.history.map((h) => h.round)))].sort(
    (a, b) => a - b,
  );
  const yTicks = ticks(Math.max(0, ...series.flatMap((s) => s.history.map((h) => h.points))));
  const top = yTicks.at(-1)!;
  const innerWidth = Math.max(1, width - margin.left - margin.right);
  const innerHeight = HEIGHT - margin.top - margin.bottom;
  const x = (round: number) =>
    margin.left +
    (rounds.length < 2 ? innerWidth : (rounds.indexOf(round) / (rounds.length - 1)) * innerWidth);
  const y = (points: number) => margin.top + innerHeight * (1 - points / top);

  const ends = emphasised.map((s) => s.history.at(-1)!);
  const labelYs = spreadLabels(
    ends.map((h) => y(h.points)),
    15,
    margin.top,
    HEIGHT - margin.bottom,
  );
  const labelEvery = Math.ceil(rounds.length / Math.max(1, Math.floor(innerWidth / 28)));

  const activeRound = active === null ? undefined : rounds[active];
  const readout =
    activeRound === undefined
      ? []
      : emphasised
          .flatMap((s) => {
            const at = s.history.find((h) => h.round === activeRound);
            return at ? [{ series: s, points: at.points }] : [];
          })
          .sort((a, b) => b.points - a.points);

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left - margin.left;
    const i = Math.round((px / innerWidth) * (rounds.length - 1));
    setActive(Math.min(rounds.length - 1, Math.max(0, i)));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const last = rounds.length - 1;
    const from = active ?? last;
    const to = {
      ArrowLeft: Math.max(0, from - 1),
      ArrowRight: Math.min(last, from + 1),
      Home: 0,
      End: last,
    }[e.key];
    if (e.key === "Escape") setActive(null);
    if (to === undefined) return;
    e.preventDefault();
    setActive(to);
  };

  const path = (s: Series) =>
    s.history.map((h, i) => `${i === 0 ? "M" : "L"}${x(h.round)},${y(h.points)}`).join("");

  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={HEIGHT}
        role="group"
        aria-label={`${title}. Use the arrow keys to read each round.`}
        tabIndex={0}
        className="block touch-pan-y"
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) setActive(rounds.length - 1);
        }}
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
      >
        {yTicks.map((t) => (
          <g key={t}>
            <line
              x1={margin.left}
              x2={width - margin.right}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--color-line)"
            />
            <text
              x={margin.left - 8}
              y={y(t)}
              dy="0.32em"
              textAnchor="end"
              className="tabular fill-muted text-[11px]"
            >
              {t}
            </text>
          </g>
        ))}
        {rounds.map(
          (r, i) =>
            i % labelEvery === 0 && (
              <text
                key={r}
                x={x(r)}
                y={HEIGHT - 8}
                textAnchor="middle"
                className="tabular fill-muted text-[11px]"
              >
                {r}
              </text>
            ),
        )}
        {activeRound !== undefined && (
          <line
            x1={x(activeRound)}
            x2={x(activeRound)}
            y1={margin.top}
            y2={HEIGHT - margin.bottom}
            stroke="var(--color-muted)"
          />
        )}
        {[...context, ...emphasised.toReversed()].map((s) => (
          <path
            key={s.id}
            d={path(s)}
            fill="none"
            stroke={strokeOf(s)}
            strokeWidth={s.emphasised ? 2 : 1}
            strokeDasharray={s.emphasised && s.dashed ? "6 4" : undefined}
            strokeLinejoin="round"
          />
        ))}
        {emphasised.map((s, i) => {
          const end = ends[i]!;
          const [ex, ey, ly] = [x(end.round), y(end.points), labelYs[i]!];
          return (
            <g key={s.id}>
              {Math.abs(ly - ey) > 1 && (
                <path
                  d={`M${ex + 5},${ey}L${ex + 14},${ly}`}
                  stroke="var(--color-muted)"
                  fill="none"
                />
              )}
              <circle
                cx={ex}
                cy={ey}
                r={4}
                fill={strokeOf(s)}
                stroke="var(--color-bg-1)"
                strokeWidth={2}
              />
              <text
                x={ex + LABEL_OFFSET}
                y={ly}
                dy="0.32em"
                className="fill-text text-[11px] font-bold"
              >
                {s.label}
              </text>
            </g>
          );
        })}
      </svg>
      <div
        aria-live="polite"
        className="pointer-events-none absolute top-3 border border-line bg-bg-2 px-3 py-2 text-xs empty:hidden"
        style={
          activeRound === undefined
            ? undefined
            : x(activeRound) > width / 2
              ? { right: width - x(activeRound) + 12 }
              : { left: x(activeRound) + 12 }
        }
      >
        {activeRound !== undefined && (
          <>
            <p className="mb-1 font-semibold">Round {activeRound}</p>
            <ul>
              {readout.map(({ series: s, points }) => (
                <li key={s.id} className="flex items-center gap-2">
                  <svg width="16" height="8" aria-hidden="true">
                    <line
                      x2="16"
                      y1="4"
                      y2="4"
                      stroke={strokeOf(s)}
                      strokeWidth="2"
                      strokeDasharray={s.dashed ? "5 3" : undefined}
                    />
                  </svg>
                  <span className="tabular min-w-8 text-right font-bold">
                    {formatPoints(points)}
                  </span>
                  <span className="text-muted">{s.label}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
