import {
  formatGap,
  formatLapTime,
  tyreAge,
  type LiveDriver,
  type SectorTime,
} from "@slipstream/shared";
import { useEffect, useState } from "react";
import { readCar, type CarReading } from "../../live/positions";
import { focusOf, isRace, useLive, usePlayback } from "../../live/store";
import { useCarData } from "../../live/useTelemetry";
import { DriverLink, TeamBar, labelClass } from "../ui";
import { Tyre, tyreName } from "./Tyre";

const SECTOR: Record<SectorTime["status"], { label: string; colour: string }> = {
  session: { label: "Session best", colour: "var(--color-sector-purple)" },
  personal: { label: "Personal best", colour: "var(--color-sector-green)" },
  slower: { label: "Slower", colour: "var(--color-sector-yellow)" },
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="tabular mt-0.5 text-[15px]">{children}</dd>
    </div>
  );
}

const seconds = (ms: number) => (ms / 1000).toFixed(3);

function Sectors({ driver }: { driver: LiveDriver }) {
  return (
    <ol className="grid grid-cols-3 gap-1.5">
      {driver.sectors.map((s, i) => {
        const look = s && SECTOR[s.status];
        return (
          <li key={i}>
            <div className="h-1.5 bg-bg-2" style={look ? { background: look.colour } : undefined} />
            <p className="mt-1.5 text-[11px] text-muted">Sector {i + 1}</p>
            <p className="tabular text-sm">{s ? seconds(s.ms) : "–"}</p>
            <p className="text-[11px] text-muted">{look?.label ?? " "}</p>
          </li>
        );
      })}
    </ol>
  );
}

function Bar({ label, value, colour }: { label: string; value: number | null; colour: string }) {
  return (
    <div className="grid grid-cols-[4.5rem_1fr_2.5rem] items-center gap-2 text-xs">
      <span className="text-muted">{label}</span>
      <span aria-hidden="true" className="h-2 bg-bg-2">
        <span className="block h-full" style={{ width: `${value ?? 0}%`, background: colour }} />
      </span>
      <span className="tabular text-right">{value === null ? "–" : `${value}%`}</span>
    </div>
  );
}

const CAR_MS = 100;

/** Speed, gear and pedals. Only replays have these: the live feed keeps them behind a login. */
function CarData({ driverId }: { driverId: string }) {
  const { now } = usePlayback();
  const chunks = useCarData(driverId);
  const season = useLive((s) => s.session.meeting.season);
  const [car, setCar] = useState<CarReading | null>(null);
  useEffect(() => {
    if (!chunks) return;
    const read = () => setCar(readCar(chunks, now()));
    read();
    const timer = setInterval(read, CAR_MS);
    return () => {
      clearInterval(timer);
      setCar(null);
    };
  }, [chunks, now]);
  if (!chunks) return null;
  return (
    <div className="border-t border-line p-3">
      <div className="mb-3 flex items-end justify-between">
        <p>
          <span className="tabular text-5xl leading-none font-bold">{car?.speed ?? "–"}</span>{" "}
          <span className="text-xs text-muted">km/h</span>
        </p>
        {season <= 2025 && (
          <p
            className={`border px-2 py-1 text-[11px] font-bold ${
              car?.drsOpen ? "border-sector-green text-sector-green" : "border-line text-muted"
            }`}
          >
            DRS {car ? (car.drsOpen ? "open" : "closed") : "–"}
          </p>
        )}
        <p>
          <span className="text-xs text-muted">Gear</span>{" "}
          <span className="tabular text-3xl leading-none font-bold">
            {car ? (car.gear === 0 ? "N" : car.gear) : "–"}
          </span>
        </p>
      </div>
      <div className="grid gap-1.5">
        <Bar label="Throttle" value={car?.throttle ?? null} colour="var(--color-sector-green)" />
        <Bar label="Brake" value={car?.brake ?? null} colour="var(--color-red)" />
      </div>
    </div>
  );
}

/** One driver in detail. On small screens it is a sheet, shown once a driver is picked. */
export function FocusPanel() {
  const { store } = usePlayback();
  const focus = useLive(focusOf);
  const picked = useLive((_, ui) => ui.focus !== null);
  const driver = useLive((s) => (focus === null ? undefined : s.drivers[focus]));
  const race = useLive(isRace);
  const season = useLive((s) => s.session.meeting.season);
  if (!driver) return null;
  const { stint } = driver;
  const age = tyreAge(driver);
  const leading = driver.position === 1;
  const close = () => {
    store.setState({ focus: null });
    // The button is about to go: carry on from the driver's row in the timing.
    document
      .querySelector<HTMLElement>(`[data-driver="${CSS.escape(driver.driver.id)}"] button`)
      ?.focus({ preventScroll: true });
  };
  return (
    <section
      aria-label="Driver in focus"
      data-sheet={picked ? "open" : undefined}
      className={`min-w-0 border border-line bg-bg-1 max-dash:fixed max-dash:inset-x-0 max-dash:bottom-0 max-dash:z-10 max-dash:max-h-[60vh] max-dash:overflow-y-auto max-dash:border-x-0 max-dash:border-t-2 max-dash:border-t-muted ${
        picked ? "" : "max-dash:hidden"
      }`}
    >
      <div className="flex items-center gap-3 border-b border-line p-3">
        <span className="tabular w-14 text-4xl leading-none font-bold">{driver.driverNumber}</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-tight">
            <DriverLink driver={driver.driver} season={season} />
          </h2>
          <p className="mt-0.5 flex items-center gap-2 text-xs text-muted">
            <TeamBar team={driver.team} />
            {driver.team?.name}
          </p>
        </div>
        <button
          type="button"
          onClick={close}
          className="cursor-pointer self-start border border-line px-2 py-1 text-xs hover:bg-bg-2 dash:hidden"
        >
          Close
        </button>
      </div>
      <dl className="grid grid-cols-3 gap-x-2 gap-y-3 p-3">
        <Fact label="Position">
          {driver.retired ? "Out" : driver.position === null ? "–" : `P${driver.position}`}
        </Fact>
        <Fact label="Last lap">
          {driver.lastLapMs === null ? "–" : formatLapTime(driver.lastLapMs)}
        </Fact>
        <Fact label="Best lap">
          {driver.bestLapMs === null ? "–" : formatLapTime(driver.bestLapMs)}
        </Fact>
        {race && (
          <>
            <Fact label="To leader">
              {leading
                ? "Leading"
                : formatGap(driver.gapToLeaderMs, { lapped: driver.gapToLeaderLaps ?? 0 })}
            </Fact>
            <Fact label="Car ahead">
              {leading ? "–" : formatGap(driver.intervalMs, { lapped: driver.intervalLaps ?? 0 })}
            </Fact>
          </>
        )}
        <div>
          <dt className="text-[11px] text-muted">Tyre</dt>
          <dd className="mt-0.5 flex items-center gap-1.5 text-[13px]">
            {stint ? (
              <>
                <Tyre compound={stint.compound} />
                <span aria-hidden="true">{tyreName(stint.compound)}</span>
                {age !== null && <span className="tabular text-muted">{age}</span>}
              </>
            ) : (
              "–"
            )}
          </dd>
        </div>
      </dl>
      <div className="border-t border-line p-3">
        <h3 className={`${labelClass} sr-only`}>Sectors</h3>
        <Sectors driver={driver} />
      </div>
      <CarData key={driver.driver.id} driverId={driver.driver.id} />
    </section>
  );
}
