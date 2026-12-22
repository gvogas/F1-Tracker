import { createOutlinePath, type Circuit, type Point } from "@slipstream/shared";
import { useEffect, useRef, type MouseEvent } from "react";
import type { PositionSource } from "../../live/positions";
import { focusOf, usePlayback } from "../../live/store";
import type { TelemetryStatus } from "../../live/useTelemetry";
import { favouritesStore, isFavourite } from "../../lib/favourites";
import { labelClass } from "../ui";
import { STATUS } from "./SessionBar";

const PADDING = 34;
const PICK_RADIUS = 22;
/** With reduced motion, cars are moved this often instead of every frame. */
const REDUCED_MS = 1_000;

const NOTES: Partial<Record<TelemetryStatus, string>> = {
  queued: "Fetching GPS for this session. Positions are estimated until it is here.",
  hydrating: "Fetching GPS for this session. Positions are estimated until it is here.",
  failed: "GPS could not be fetched for this session.",
  error: "GPS could not be loaded.",
};

interface View {
  scale: number;
  dx: number;
  dy: number;
}

function fit(outline: Point[], width: number, height: number): View {
  const xs = outline.map(([x]) => x);
  const ys = outline.map(([, y]) => y);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(
    (width - 2 * PADDING) / Math.max(1, right - left),
    (height - 2 * PADDING) / Math.max(1, bottom - top),
  );
  return {
    scale,
    dx: width / 2 - ((left + right) / 2) * scale,
    dy: height / 2 - ((top + bottom) / 2) * scale,
  };
}

/** `var(--x)` as the colour it stands for: canvases do not read custom properties. */
function resolveColour(style: CSSStyleDeclaration, colour: string): string {
  const name = /^var\((.+)\)$/.exec(colour)?.[1];
  return name ? style.getPropertyValue(name).trim() : colour;
}

export function TrackMap({
  circuit,
  origin,
  source,
  status,
}: {
  circuit: Circuit | null;
  /** Where on the outline the start line is, as a part of its length. */
  origin: number;
  source: PositionSource | null;
  status: TelemetryStatus;
}) {
  const { store, now } = usePlayback();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawn = useRef<Array<{ id: string; x: number; y: number }>>([]);
  const outline = circuit?.outline ?? null;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !outline || !source) return;
    const style = getComputedStyle(document.documentElement);
    const colour = (value: string) => resolveColour(style, value);
    const [text, muted, dark, panel] = [
      "var(--color-text)",
      "var(--color-muted)",
      "var(--color-bg-0)",
      "var(--color-bg-2)",
    ].map(colour) as [string, string, string, string];

    const path = createOutlinePath(outline);
    let view: View = { scale: 1, dx: 0, dy: 0 };
    let [width, height] = [0, 0];
    const place = ([x, y]: Point): Point => [x * view.scale + view.dx, y * view.scale + view.dy];
    let shape = new Path2D();

    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      ({ clientWidth: width, clientHeight: height } = canvas);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      view = fit(outline, width, height);
      shape = new Path2D();
      outline.forEach((point, i) => {
        const [x, y] = place(point);
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      });
      // Resizing has cleared the canvas.
      draw();
    };

    const draw = () => {
      const { live, ...ui } = store.getState();
      if (!live) return;
      ctx.clearRect(0, 0, width, height);
      ctx.lineJoin = "round";
      ctx.strokeStyle = panel;
      ctx.lineWidth = 12;
      ctx.stroke(shape);
      ctx.strokeStyle =
        live.trackStatus === "clear" ? muted : colour(STATUS[live.trackStatus].colour);
      ctx.lineWidth = 2;
      ctx.stroke(shape);

      // The start line, across the track.
      const [ax, ay] = place(path.at(origin - 0.002));
      const [bx, by] = place(path.at(origin + 0.002));
      const length = Math.hypot(bx - ax, by - ay) || 1;
      const [nx, ny] = [-(by - ay) / length, (bx - ax) / length];
      const [sx, sy] = [(ax + bx) / 2, (ay + by) / 2];
      ctx.strokeStyle = text;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(sx - nx * 9, sy - ny * 9);
      ctx.lineTo(sx + nx * 9, sy + ny * 9);
      ctx.stroke();

      const at = now();
      const focus = focusOf(live, { live, ...ui });
      const cars = Object.values(live.drivers).flatMap((d) => {
        const point = d.retired ? null : source.at(d, live, at);
        if (!point) return [];
        const [x, y] = place(point);
        return [{ id: d.driver.id, d, x, y }];
      });
      drawn.current = cars;
      // The focused car last, so that it is on top; then favourites and the leader.
      const favourites = favouritesStore.getState();
      const starred = (c: (typeof cars)[number]) => isFavourite(favourites, c.id, c.d.team?.id);
      const rank = (c: (typeof cars)[number]) =>
        c.id === focus ? 3 : starred(c) ? 2 : c.d.position === 1 ? 1 : 0;
      for (const car of cars.sort((a, b) => rank(a) - rank(b))) {
        const { d, x, y } = car;
        const focused = car.id === focus;
        ctx.globalAlpha = d.inPit ? 0.45 : 1;
        ctx.beginPath();
        ctx.arc(x, y, focused ? 8 : 6, 0, 2 * Math.PI);
        ctx.fillStyle = d.team?.colour ?? muted;
        ctx.fill();
        ctx.lineWidth = focused ? 3 : 1.5;
        ctx.strokeStyle = focused ? text : dark;
        ctx.stroke();
        if (rank(car) > 0) {
          const label = `${d.driver.code ?? d.driver.lastName}${starred(car) ? " ★" : ""}`;
          ctx.font = "700 11px 'JetBrains Mono', monospace";
          const w = ctx.measureText(label).width + 8;
          const left = x + 12 + w > width ? x - 12 - w : x + 12;
          ctx.fillStyle = dark;
          ctx.fillRect(left, y - 8, w, 16);
          ctx.fillStyle = text;
          ctx.textBaseline = "middle";
          ctx.fillText(label, left + 4, y + 0.5);
        }
        ctx.globalAlpha = 1;
      }
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    let frame = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      timer = setInterval(draw, REDUCED_MS);
    } else {
      const loop = () => {
        draw();
        frame = requestAnimationFrame(loop);
      };
      loop();
    }
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(timer);
      observer.disconnect();
    };
  }, [outline, origin, source, store, now]);

  const pick = (e: MouseEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const [x, y] = [e.clientX - box.left, e.clientY - box.top];
    const nearest = drawn.current
      .map((c) => ({ id: c.id, distance: Math.hypot(c.x - x, c.y - y) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (nearest && nearest.distance <= PICK_RADIUS) store.setState({ focus: nearest.id });
  };

  const note = NOTES[status];
  return (
    <section aria-label="Track map" className="flex min-w-0 flex-col border border-line bg-bg-1">
      <div className="flex items-center justify-between gap-4 border-b border-line px-3 py-2.5">
        <h2 className={labelClass}>{circuit?.name ?? "Track map"}</h2>
        {source && (
          <p className="shrink-0 text-[11px] font-semibold tracking-[0.14em] text-muted">
            {source.estimated ? "EST. POSITIONS" : "GPS"}
          </p>
        )}
      </div>
      {outline ? (
        // Out of the flow, or the canvas's own size would hold the panel open.
        <div className="relative h-72 dash:h-auto dash:min-h-96 dash:flex-1">
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={`Cars on a map of ${circuit!.name}. The timing table lists the same cars.`}
            onClick={pick}
            className="absolute inset-0 size-full"
          />
        </div>
      ) : (
        <p className="px-3 py-16 text-center text-sm text-muted">
          There is no map of this circuit.
        </p>
      )}
      {note && outline && (
        <p role="status" className="border-t border-line px-3 py-2 text-xs text-muted">
          {note}
        </p>
      )}
    </section>
  );
}
