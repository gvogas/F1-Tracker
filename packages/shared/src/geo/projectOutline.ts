export type LngLat = [lng: number, lat: number];
export type Point = [x: number, y: number];

const SIZE = 1000;

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Project a lng/lat polyline onto a 0-1000 plane (equirectangular at the
 * centroid latitude, uniform scale, north up) and close the loop.
 */
export function projectOutline(line: LngLat[]): { points: Point[]; length: number } {
  if (line.length < 2) throw new Error("projectOutline needs at least 2 points");

  const lat0 = line.reduce((s, p) => s + p[1], 0) / line.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const raw: Point[] = line.map(([lng, lat]) => [lng * k, lat]);

  const first = raw[0] as Point;
  const last = raw[raw.length - 1] as Point;
  if (first[0] !== last[0] || first[1] !== last[1]) raw.push([first[0], first[1]]);

  const xs = raw.map((p) => p[0]);
  const ys = raw.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxY = Math.max(...ys);
  const span = Math.max(Math.max(...xs) - minX, maxY - Math.min(...ys));
  if (span === 0) throw new Error("projectOutline: degenerate outline");
  const scale = SIZE / span;

  const points = raw.map(([x, y]): Point => [
    round2((x - minX) * scale),
    round2((maxY - y) * scale),
  ]);

  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return { points, length };
}
