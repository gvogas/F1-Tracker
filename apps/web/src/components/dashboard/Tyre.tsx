interface TyreLook {
  letter: string;
  colour: string;
  /** Needs light text on it. */
  dark?: true;
}
const TYRES: Record<string, TyreLook> = {
  SOFT: { letter: "S", colour: "var(--color-tyre-s)" },
  MEDIUM: { letter: "M", colour: "var(--color-tyre-m)" },
  HARD: { letter: "H", colour: "var(--color-tyre-h)" },
  INTERMEDIATE: { letter: "I", colour: "var(--color-tyre-i)" },
  WET: { letter: "W", colour: "var(--color-tyre-w)", dark: true },
};

export const tyreLook = (compound: string | null): TyreLook =>
  TYRES[compound ?? ""] ?? { letter: "?", colour: "var(--color-dim)", dark: true };

export const tyreName = (compound: string | null): string =>
  compound === null ? "Unknown tyre" : compound[0] + compound.slice(1).toLowerCase();

export function Tyre({ compound }: { compound: string | null }) {
  const { letter, colour } = tyreLook(compound);
  return (
    <span
      role="img"
      aria-label={tyreName(compound)}
      title={tyreName(compound)}
      className="tabular inline-grid size-[18px] shrink-0 place-items-center rounded-full border-[3px] text-[9px] leading-none font-bold"
      style={{ borderColor: colour }}
    >
      {letter}
    </span>
  );
}
