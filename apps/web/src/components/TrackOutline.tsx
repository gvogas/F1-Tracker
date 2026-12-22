import type { Circuit } from "@slipstream/shared";

/** A circuit's outline, drawn from its 0–1000 plane and centred in a square. */
export function TrackOutline({ circuit, className }: { circuit: Circuit; className?: string }) {
  if (!circuit.outline) return <div className={className} />;
  const xs = circuit.outline.map(([x]) => x);
  const ys = circuit.outline.map(([, y]) => y);
  // The longer side always spans 0–1000, so only the shorter one needs centring.
  const dx = (1000 - Math.max(...xs)) / 2;
  const dy = (1000 - Math.max(...ys)) / 2;
  return (
    <svg
      viewBox="-40 -40 1080 1080"
      role="img"
      aria-label={`${circuit.name} track outline`}
      className={className}
    >
      <polyline
        points={circuit.outline.map(([x, y]) => `${x + dx},${y + dy}`).join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
