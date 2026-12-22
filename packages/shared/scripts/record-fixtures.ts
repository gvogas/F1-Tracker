/**
 * Records upstream API fixtures into test/fixtures. Run manually:
 *   pnpm --filter @slipstream/shared exec tsx scripts/record-fixtures.ts
 * Never run during a live F1 window (OpenF1 is paid then). Trimming happens here
 * so re-recording is reproducible.
 */
import { mkdirSync, writeFileSync } from "node:fs";

const OUT = new URL("../test/fixtures/", import.meta.url);
const OPENF1 = "https://api.openf1.org/v1";
const JOLPICA = "https://api.jolpi.ca/ergast/f1";

const BAHRAIN_MEETING = 1229;
const BAHRAIN_RACE = 9472;
const JEDDAH_MEETING = 1230;
const DRIVERS = [1, 11]; // VER, PER
const WINDOW_MS = 2 * 60 * 1000;

type Row = Record<string, unknown>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string, gapMs: number): Promise<unknown> {
  for (let attempt = 0; attempt < 5; attempt++) {
    await sleep(gapMs);
    console.log("GET", url);
    const res = await fetch(url, { headers: { "User-Agent": "slipstream-fixture-recorder" } });
    if (res.ok) return res.json();
    console.warn(`  -> ${res.status}, retrying`);
    await sleep(5000 * (attempt + 1));
  }
  throw new Error(`Failed: ${url}`);
}

const openf1 = async (path: string): Promise<Row[]> =>
  (await get(`${OPENF1}/${path}`, 2100)) as Row[];
const jolpica = (path: string) => get(`${JOLPICA}/${path}`, 600);

function save(source: string, name: string, data: unknown): void {
  mkdirSync(new URL(`${source}/`, OUT), { recursive: true });
  writeFileSync(new URL(`${source}/${name}.json`, OUT), JSON.stringify(data, null, 1) + "\n");
  console.log(`saved ${source}/${name}.json`);
}

const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");

async function main(): Promise<void> {
  // `tsx scripts/record-fixtures.ts sessions-2023` records only that fixture.
  if (process.argv[2] === "sessions-2023") {
    save("openf1", "sessions-2023", await openf1("sessions?year=2023"));
    return;
  }

  if (process.argv[2] === "results-2024-r1") {
    save("jolpica", "results-2024-r1", await jolpica("2024/1/results.json?limit=100"));
    return;
  }

  if (process.argv[2] === "position-9472") {
    save("openf1", "position-9472", await openf1(`position?session_key=${BAHRAIN_RACE}`));
    return;
  }

  if (process.argv[2] === "qualifying-2024-r1") {
    save("jolpica", "qualifying-2024-r1", await jolpica("2024/1/qualifying.json?limit=100"));
    return;
  }

  // --- OpenF1: whole-list fixtures
  save("openf1", "meetings-2023", await openf1("meetings?year=2023"));
  save("openf1", "sessions-2023", await openf1("sessions?year=2023"));
  save("openf1", "sessions-2024", await openf1("sessions?year=2024"));
  const bahrainSessions = await openf1(`sessions?meeting_key=${BAHRAIN_MEETING}`);
  save("openf1", "sessions-1229", bahrainSessions);
  const race = bahrainSessions.find((s) => s.session_key === BAHRAIN_RACE);
  if (!race || race.session_name !== "Race") throw new Error("Bahrain race session mismatch");

  save("openf1", "drivers-9472", await openf1(`drivers?session_key=${BAHRAIN_RACE}`));

  const jeddahRace = (await openf1(`sessions?meeting_key=${JEDDAH_MEETING}&session_name=Race`))[0];
  if (!jeddahRace) throw new Error("Jeddah race not found");
  const jeddahDrivers = await openf1(`drivers?session_key=${String(jeddahRace.session_key)}`);
  if (!jeddahDrivers.some((d) => d.driver_number === 38)) throw new Error("Bearman missing");
  save("openf1", "drivers-jeddah-race", jeddahDrivers);

  // --- OpenF1: Bahrain race, 2 drivers x first 5 laps
  const laps: Row[] = [];
  const stints: Row[] = [];
  const pit: Row[] = [];
  for (const n of DRIVERS) {
    const q = `session_key=${BAHRAIN_RACE}&driver_number=${n}`;
    laps.push(...(await openf1(`laps?${q}&lap_number<=5`)));
    stints.push(...(await openf1(`stints?${q}`)).filter((s) => (s.lap_start as number) <= 5));
    // Nobody pits in the first 5 laps, so keep all stops for the 2 drivers (tiny).
    pit.push(...(await openf1(`pit?${q}`)));
  }
  save("openf1", "laps-9472", laps);
  save("openf1", "stints-9472", stints);
  save("openf1", "pit-9472", pit);

  const lap1 = laps.find((l) => l.driver_number === 1 && l.lap_number === 1);
  const t0 = Date.parse((lap1?.date_start as string | undefined) ?? (race.date_start as string));
  const from = iso(t0);
  const to = iso(t0 + WINDOW_MS);
  const win = `date>=${from}&date<${to}`;

  const intervals: Row[] = [];
  for (const n of DRIVERS) {
    intervals.push(
      ...(await openf1(`intervals?session_key=${BAHRAIN_RACE}&driver_number=${n}&${win}`)),
    );
  }
  save("openf1", "intervals-9472", intervals);

  const rc = await openf1(`race_control?session_key=${BAHRAIN_RACE}`);
  save(
    "openf1",
    "race_control-9472",
    rc
      .filter((m) => m.driver_number == null || DRIVERS.includes(m.driver_number as number))
      .filter((m) => {
        const t = Date.parse(m.date as string);
        return t >= t0 - 30 * 60 * 1000 && t < t0 + WINDOW_MS;
      }),
  );

  save("openf1", "weather-9472", await openf1(`weather?session_key=${BAHRAIN_RACE}&${win}`));

  // Tiny slices: one driver, ~20 rows
  const loc = await openf1(`location?session_key=${BAHRAIN_RACE}&driver_number=1&${win}`);
  save("openf1", "location-9472", loc.slice(0, 20));
  const car = await openf1(`car_data?session_key=${BAHRAIN_RACE}&driver_number=1&${win}`);
  save("openf1", "car_data-9472", car.slice(0, 20));

  // --- Jolpica
  save("jolpica", "schedule-2023", await jolpica("2023.json?limit=100"));
  save("jolpica", "schedule-2024", await jolpica("2024.json?limit=100"));
  save("jolpica", "results-2024-r1", await jolpica("2024/1/results.json?limit=100"));
  save("jolpica", "results-2024-r2", await jolpica("2024/2/results.json?limit=100"));
  save(
    "jolpica",
    "driverStandings-2024-r2",
    await jolpica("2024/2/driverStandings.json?limit=100"),
  );
  save(
    "jolpica",
    "constructorStandings-2024-r2",
    await jolpica("2024/2/constructorStandings.json?limit=100"),
  );
  save("jolpica", "drivers-2024", await jolpica("2024/drivers.json?limit=100"));
  save("jolpica", "constructors-2024", await jolpica("2024/constructors.json?limit=100"));

  // --- Open-Meteo (forecast, so values drift; the shape is what matters)
  save(
    "openmeteo",
    "forecast-bahrain",
    await get(
      "https://api.open-meteo.com/v1/forecast?latitude=26.0325&longitude=50.5106&hourly=temperature_2m,precipitation_probability,wind_speed_10m&forecast_days=3",
      600,
    ),
  );
}

await main();
