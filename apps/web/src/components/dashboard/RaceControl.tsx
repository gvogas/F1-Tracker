import { useLive } from "../../live/store";
import { Panel } from "../ui";

const FLAGS: Record<string, { label: string; colour: string }> = {
  GREEN: { label: "Green", colour: "var(--color-sector-green)" },
  CLEAR: { label: "Clear", colour: "var(--color-sector-green)" },
  YELLOW: { label: "Yellow", colour: "var(--color-sector-yellow)" },
  "DOUBLE YELLOW": { label: "Double yellow", colour: "var(--color-sector-yellow)" },
  RED: { label: "Red", colour: "var(--color-red)" },
  BLUE: { label: "Blue", colour: "var(--color-tyre-w)" },
  CHEQUERED: { label: "Chequered", colour: "var(--color-text)" },
  "BLACK AND WHITE": { label: "Black and white", colour: "var(--color-muted)" },
};

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

/** Messages from race control, newest first. */
export function RaceControl() {
  const messages = useLive((s) => s.raceControl);
  return (
    <Panel title="Race control">
      {messages.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-muted">No messages yet.</p>
      ) : (
        <ol
          tabIndex={0}
          aria-label="Race control messages"
          className="max-h-72 overflow-y-auto text-xs"
        >
          {messages.toReversed().map((m, i) => {
            const flag = m.flag === null ? undefined : FLAGS[m.flag];
            return (
              <li
                key={`${m.at}-${messages.length - i}`}
                className="grid grid-cols-[3.25rem_1fr] gap-2 border-b border-line/60 px-3 py-2 last:border-0"
              >
                <span className="tabular text-muted">
                  {m.lapNumber === null ? clock.format(m.at) : `Lap ${m.lapNumber}`}
                </span>
                <span>
                  {flag && (
                    <span
                      role="img"
                      aria-label={`${flag.label} flag.`}
                      title={`${flag.label} flag`}
                      className="mr-2 inline-block h-2.5 w-3.5"
                      style={{ background: flag.colour }}
                    />
                  )}
                  {m.message}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}
