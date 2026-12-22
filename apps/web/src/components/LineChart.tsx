import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useWidth } from "../lib/useWidth";
import { spreadLabels, ticks, type Series } from "./chartLayout";

const LABEL_OFFSET = 17;
const GREY = "var(--color-dim)";

const strokeOf = (s: Series) => (s.emphasised ? (s.colour ?? "var(--color-muted)") : GREY);

/**
 * One line per series over a shared, evenly spaced x axis. Hover, or focus and use the arrow
 * keys, to read values.
 */
export function LineChart({
  series,
  title,
  unit,
  format,
  height: HEIGHT = 340,
  max,
  inverted = false,
}: {
  series: Series[];
  title: string;
  /** What one step along x is, e.g. "Round". */
  unit: string;
  format: (y: number) => string;
  height?: number;
  /** Cuts the y axis off here, so that one outlier does not flatten the rest. */
  max?: number;
  /** Puts zero at the top. */
  inverted?: boolean;
}) {
  const clipId = useId();
  const [ref, width] = useWidth<HTMLDivElement>(640);
  const [active, setActive] = useState<number | null>(null);

  const context = series.filter((s) => !s.emphasised);
  const emphasised = series.filter((s) => s.emphasised && s.history.length > 0);
  // Room for the longest end label: 11px bold text runs to about 7px a character.
  const longest = Math.max(0, ...emphasised.map((s) => s.label.length));
  const margin = { top: 14, right: LABEL_OFFSET + longest * 7 + 10, bottom: 26, left: 40 };

  const xs = [...new Set(series.flatMap((s) => s.history.map((h) => h.x)))].sort((a, b) => a - b);
  const yTicks = ticks(
    Math.min(max ?? Infinity, Math.max(0, ...series.flatMap((s) => s.history.map((h) => h.y)))),
  );
  const top = yTicks.at(-1)!;
  const innerWidth = Math.max(1, width - margin.left - margin.right);
  const innerHeight = HEIGHT - margin.top - margin.bottom;
  const x = (value: number) =>
    margin.left + (xs.length < 2 ? innerWidth : (xs.indexOf(value) / (xs.length - 1)) * innerWidth);
  const y = (value: number) =>
    margin.top + innerHeight * (inverted ? value / top : 1 - value / top);

  const ends = emphasised.map((s) => s.history.at(-1)!);
  const labelYs = spreadLabels(
    ends.map((h) => y(Math.min(h.y, top))),
    15,
    margin.top,
    HEIGHT - margin.bottom,
  );
  const labelEvery = Math.ceil(xs.length / Math.max(1, Math.floor(innerWidth / 28)));

  const activeX = active === null ? undefined : xs[active];
  const readout =
    activeX === undefined
      ? []
      : emphasised
          .flatMap((s) => {
            const at = s.history.find((h) => h.x === activeX);
            return at ? [{ series: s, value: at.y }] : [];
          })
          .sort((a, b) => (inverted ? a.value - b.value : b.value - a.value));

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left - margin.left;
    const i = Math.round((px / innerWidth) * (xs.length - 1));
    setActive(Math.min(xs.length - 1, Math.max(0, i)));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const last = xs.length - 1;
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
    s.history.map((h, i) => `${i === 0 ? "M" : "L"}${x(h.x)},${y(h.y)}`).join("");

  return (
    <div ref={ref} className="relative">
      <svg
        width={width}
        height={HEIGHT}
        role="group"
        aria-label={`${title}. Use the arrow keys to read each ${unit.toLowerCase()}.`}
        tabIndex={0}
        className="block touch-pan-y"
        onPointerMove={onPointerMove}
        onPointerLeave={() => setActive(null)}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) setActive(xs.length - 1);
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
              {format(t)}
            </text>
          </g>
        ))}
        {xs.map(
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
        {activeX !== undefined && (
          <line
            x1={x(activeX)}
            x2={x(activeX)}
            y1={margin.top}
            y2={HEIGHT - margin.bottom}
            stroke="var(--color-muted)"
          />
        )}
        <clipPath id={clipId}>
          <rect x={margin.left} y={margin.top - 2} width={innerWidth} height={innerHeight + 4} />
        </clipPath>
        {[...context, ...emphasised.toReversed()].map((s) => (
          <path
            key={s.id}
            clipPath={`url(#${clipId})`}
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
          const [ex, ey, ly] = [x(end.x), y(Math.min(end.y, top)), labelYs[i]!];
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
          activeX === undefined
            ? undefined
            : x(activeX) > width / 2
              ? { right: width - x(activeX) + 12 }
              : { left: x(activeX) + 12 }
        }
      >
        {activeX !== undefined && (
          <>
            <p className="mb-1 font-semibold">
              {unit} {activeX}
            </p>
            <ul>
              {readout.map(({ series: s, value }) => (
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
                  <span className="tabular min-w-8 text-right font-bold">{format(value)}</span>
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
