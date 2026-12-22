import {
  createOutlinePath,
  packChunks,
  projectOutline,
  type TrackTransform,
} from "@slipstream/shared";
import { sql } from "drizzle-orm";
import { loadCircuitLine } from "../src/circuits.js";
import { createDb, type DbClient } from "../src/client.js";
import * as schema from "../src/schema/index.js";

// Fills an empty database with a made-up season: two races run, the next one in three days, and a
// full replay of the latest. For trying the app without a backfill, and for the end-to-end tests.
// Teams and drivers are invented on purpose, so that nobody mistakes this for real results.

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const LAPS = 12;
const LAP_MS = 84_000;
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

const TEAMS = (
  [
    ["Aurora", "#3671C6"],
    ["Bastion", "#E80020"],
    ["Cinder", "#FF8000"],
    ["Dynamo", "#27F4D2"],
    ["Ember", "#229971"],
    ["Fathom", "#FF87BC"],
    ["Glacier", "#64C4FF"],
    ["Harrier", "#6692FF"],
    ["Ion", "#52E252"],
    ["Juniper", "#B6BABD"],
  ] as const
).map(([name, colour]) => ({ id: name.toLowerCase(), name, colour }));

const DRIVERS = [
  "Ada Alder",
  "Ben Birch",
  "Cara Cedar",
  "Dan Dogwood",
  "Eva Elm",
  "Finn Fir",
  "Gia Gorse",
  "Hugo Hazel",
  "Ines Ivy",
  "Jon Jasmine",
  "Kai Kauri",
  "Lea Larch",
  "Max Maple",
  "Nia Nutmeg",
  "Oli Oak",
  "Pia Pine",
  "Quin Quince",
  "Ray Rowan",
  "Sue Spruce",
  "Tom Teak",
].map((name, i) => {
  const [firstName, lastName] = name.split(" ") as [string, string];
  return {
    id: lastName.toLowerCase(),
    code: lastName.slice(0, 3).toUpperCase(),
    firstName,
    lastName,
    number: i + 1,
    team: TEAMS[Math.floor(i / 2)]!,
  };
});

/** The same numbers on every run. */
let state = 7;
const random = (): number => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647;

const TRACKS = [
  { id: "silverstone", name: "Silverstone Circuit", country: "UK", race: "British Grand Prix" },
  {
    id: "monza",
    name: "Autodromo Nazionale di Monza",
    country: "Italy",
    race: "Italian Grand Prix",
  },
  { id: "suzuka", name: "Suzuka Circuit", country: "Japan", race: "Japanese Grand Prix" },
];

/** GPS in the demo is the outline plane, enlarged and centred. */
const TRANSFORM: TrackTransform = {
  matrix: [0.05, 0, 500, 0, 0.05, 500],
  startFraction: 0.1,
  reversed: false,
  rms: 0,
};

type Db = DbClient["db"];

async function insert<T extends Parameters<Db["insert"]>[0]>(
  db: Db,
  table: T,
  rows: Array<T["$inferInsert"]>,
): Promise<void> {
  for (let i = 0; i < rows.length; i += 1_000) {
    await db.insert(table).values(rows.slice(i, i + 1_000) as never);
  }
}

/** Laps, tyres, timing and telemetry of one race that starts at `start`. Returns finish times. */
async function race(db: Db, sessionKey: number, start: number, outline: Array<[number, number]>) {
  const cars = DRIVERS.map((driver, i) => {
    const stop = 5 + (i % 3);
    // lines[n] is when lap n + 1 starts.
    const lines = [start + i * 200];
    for (let lap = 1; lap <= LAPS; lap++) {
      const ms = LAP_MS + i * 60 + random() * 1_200 + (lap === 1 ? 3_000 : 0);
      lines.push(Math.round(lines.at(-1)! + ms + (lap === stop ? 20_000 : 0)));
    }
    return { driver, stop, lines };
  });
  type Car = (typeof cars)[number];
  const finish = (car: Car) => car.lines[LAPS]!;
  const end = Math.max(...cars.map(finish)) + 10_000;
  /** Laps covered at `at`, as a fraction. */
  const covered = ({ lines }: Car, at: number): number => {
    const lap = lines.findLastIndex((t) => t <= at);
    if (lap < 0) return 0;
    const [from, to] = [lines[lap]!, lines[lap + 1] ?? lines[lap]! + LAP_MS];
    return Math.min(LAPS + 0.05, lap + (at - from) / (to - from));
  };

  await insert(
    db,
    schema.laps,
    cars.flatMap(({ driver, stop, lines }) =>
      lines.slice(0, LAPS).map((at, i) => {
        const lapMs = lines[i + 1]! - at;
        const [s1Ms, s2Ms] = [Math.round(lapMs * 0.3), Math.round(lapMs * 0.4)];
        return {
          sessionKey,
          driverId: driver.id,
          lapNumber: i + 1,
          lapMs,
          s1Ms,
          s2Ms,
          s3Ms: lapMs - s1Ms - s2Ms,
          pitOut: i === stop,
          startedAt: new Date(at),
        };
      }),
    ),
  );
  await insert(
    db,
    schema.stints,
    cars.flatMap(({ driver, stop }) => [
      {
        sessionKey,
        driverId: driver.id,
        stintNumber: 1,
        compound: driver.number % 3 ? "MEDIUM" : "SOFT",
        lapStart: 1,
        lapEnd: stop,
        tyreAgeAtStart: 0,
      },
      {
        sessionKey,
        driverId: driver.id,
        stintNumber: 2,
        compound: "HARD",
        lapStart: stop + 1,
        lapEnd: LAPS,
        tyreAgeAtStart: 0,
      },
    ]),
  );
  await insert(
    db,
    schema.pitStops,
    cars.map(({ driver, stop, lines }) => ({
      sessionKey,
      driverId: driver.id,
      lapNumber: stop,
      durationMs: 22_000,
      at: new Date(lines[stop]! - 10_000),
    })),
  );

  const timing: Array<typeof schema.timingSamples.$inferInsert> = [];
  for (let at = start - 2_000; at < end; at += 4_000) {
    const order = cars
      .map((car) => ({ car, laps: covered(car, at) }))
      .sort((a, b) => b.laps - a.laps || finish(a.car) - finish(b.car));
    const gap = (i: number, j: number) => Math.round((order[i]!.laps - order[j]!.laps) * LAP_MS);
    order.forEach(({ car }, i) =>
      timing.push({
        sessionKey,
        driverId: car.driver.id,
        at: new Date(at),
        position: i + 1,
        gapToLeaderMs: gap(0, i),
        intervalMs: i === 0 ? null : gap(i - 1, i),
      }),
    );
  }
  await insert(db, schema.timingSamples, timing);

  const path = createOutlinePath(outline);
  for (const car of cars) {
    const location: Array<{ at: number; x: number; y: number }> = [];
    const data: Array<Record<"at" | (typeof CAR_KEYS)[number], number>> = [];
    for (let at = start - 30_000; at < end; at += 270) {
      const laps = covered(car, at);
      const [x, y] = path.at(TRANSFORM.startFraction + laps);
      location.push({ at, x: (x - 500) * 20, y: (y - 500) * 20 });
      const effort = Math.sin(laps * 45);
      data.push({
        at: at + 60,
        speed: Math.round(200 + effort * 110),
        throttle: Math.round(Math.max(0, effort) * 100),
        brake: effort < -0.6 ? 100 : 0,
        gear: Math.round(5 + effort * 3),
        rpm: Math.round(10_000 + effort * 1_500),
        drs: effort > 0.8 ? 12 : 8,
      });
    }
    const owner = { sessionKey, driverId: car.driver.id };
    await insert(
      db,
      schema.locationChunks,
      packChunks(location, ["x", "y"]).map(({ t0, n, dt, columns }) => ({
        ...owner,
        t0: new Date(t0),
        n,
        dt,
        xs: columns.x,
        ys: columns.y,
      })),
    );
    await insert(
      db,
      schema.carChunks,
      packChunks(data, CAR_KEYS, ["rpm"]).map(({ t0, n, dt, columns }) => ({
        ...owner,
        t0: new Date(t0),
        n,
        dt,
        ...columns,
      })),
    );
  }

  const control = (minute: number, flag: string | null, message: string, category = "Flag") => ({
    sessionKey,
    at: new Date(start + minute * MIN),
    lapNumber: Math.max(1, Math.ceil((minute * MIN) / LAP_MS)),
    category,
    flag,
    scope: flag === null ? null : "Track",
    message,
  });
  await insert(db, schema.raceControl, [
    control(0, "GREEN", "GREEN LIGHT - PIT EXIT OPEN"),
    control(4, null, "SAFETY CAR DEPLOYED", "SafetyCar"),
    control(6, null, "SAFETY CAR IN THIS LAP", "SafetyCar"),
    control(7, "CLEAR", "TRACK CLEAR"),
    control((end - start) / MIN - 0.5, "CHEQUERED", "CHEQUERED FLAG"),
  ]);
  await insert(
    db,
    schema.weather,
    Array.from({ length: 20 }, (_, i) => ({
      sessionKey,
      at: new Date(start + i * MIN),
      airC: 24,
      trackC: 36,
      humidity: 50,
      windMs: 2,
      windDir: 120,
      rainfall: false,
    })),
  );
  return { end, finishers: cars.toSorted((a, b) => finish(a) - finish(b)) };
}

const CAR_KEYS = ["speed", "throttle", "brake", "gear", "rpm", "drs"] as const;

async function seed(db: Db, now: number): Promise<void> {
  const season = new Date(now).getUTCFullYear();
  await insert(db, schema.teams, TEAMS);
  await insert(
    db,
    schema.drivers,
    DRIVERS.map(({ id, code, firstName, lastName }) => ({ id, code, firstName, lastName })),
  );

  const totals = new Map(DRIVERS.map((d) => [d.id, { driver: d, points: 0, wins: 0 }]));
  for (const [i, track] of TRACKS.entries()) {
    const round = i + 1;
    const line = loadCircuitLine(track.id);
    if (!line) throw new Error(`no outline for ${track.id}`);
    const outline = projectOutline(line);
    await insert(db, schema.circuits, [
      {
        id: track.id,
        name: track.name,
        country: track.country,
        outline: outline.points,
        outlineLength: outline.length,
        openf1Transform: TRANSFORM,
      },
    ]);

    // Races 14 and 7 days ago; the last weekend begins in three days.
    const raceAt = now + [-14, -7, 5][i]! * DAY;
    const meetingKey = 9_000 + round;
    await insert(db, schema.meetings, [
      {
        meetingKey,
        season,
        round,
        name: track.race,
        circuitId: track.id,
        dateStart: new Date(raceAt - 2 * DAY),
      },
    ]);
    const session = (
      key: number,
      kind: "practice" | "qualifying" | "race",
      name: string,
      at: number,
    ) => ({
      sessionKey: meetingKey * 10 + key,
      meetingKey,
      kind,
      name,
      startsAt: new Date(at),
      endsAt: new Date(at + 60 * MIN),
    });
    const raceKey = meetingKey * 10 + 3;
    const qualifyingKey = meetingKey * 10 + 2;
    await insert(db, schema.sessions, [
      session(1, "practice", "Practice 1", raceAt - 2 * DAY),
      session(2, "qualifying", "Qualifying", raceAt - DAY),
      { ...session(3, "race", "Race", raceAt), telemetryStatus: raceAt < now ? "ready" : "none" },
    ]);
    if (raceAt > now) {
      await insert(
        db,
        schema.weatherForecasts,
        Array.from({ length: 72 }, (_, hour) => ({
          meetingKey,
          at: new Date(Math.floor((raceAt - 2 * DAY) / (60 * MIN)) * 60 * MIN + hour * 60 * MIN),
          tempC: 21,
          rainProb: 20,
          windKmh: 10,
          fetchedAt: new Date(now),
        })),
      );
      continue;
    }

    await insert(
      db,
      schema.sessionEntries,
      [qualifyingKey, raceKey].flatMap((sessionKey) =>
        DRIVERS.map((d) => ({
          sessionKey,
          driverNumber: d.number,
          driverId: d.id,
          teamId: d.team.id,
        })),
      ),
    );
    await insert(
      db,
      schema.results,
      DRIVERS.map((d, place) => ({
        sessionKey: qualifyingKey,
        driverId: d.id,
        position: place + 1,
        q1Ms: 81_500 + place * 80,
        q2Ms: place < 15 ? 81_000 + place * 80 : null,
        q3Ms: place < 10 ? 80_500 + place * 80 : null,
      })),
    );
    const { finishers } = await race(db, raceKey, raceAt + MIN, outline.points);
    const winner = finishers[0]!.lines;
    await insert(
      db,
      schema.results,
      finishers.map(({ driver, lines }, place) => {
        const points = POINTS[place] ?? 0;
        const total = totals.get(driver.id)!;
        total.points += points;
        total.wins += place === 0 ? 1 : 0;
        return {
          sessionKey: raceKey,
          driverId: driver.id,
          position: place + 1,
          grid: driver.number,
          status: "Finished",
          points,
          timeMs: lines[LAPS]! - winner[0]!,
          gapMs: lines[LAPS]! - winner[LAPS]!,
        };
      }),
    );
    const ranked = [...totals.values()].sort((a, b) => b.points - a.points);
    await insert(
      db,
      schema.driverStandings,
      ranked.map(({ driver, points, wins }, place) => ({
        season,
        round,
        driverId: driver.id,
        position: place + 1,
        points,
        wins,
      })),
    );
    await insert(
      db,
      schema.constructorStandings,
      TEAMS.map((team) => {
        const own = ranked.filter((r) => r.driver.team.id === team.id);
        return {
          teamId: team.id,
          points: own.reduce((sum, r) => sum + r.points, 0),
          wins: own.reduce((sum, r) => sum + r.wins, 0),
        };
      })
        .sort((a, b) => b.points - a.points)
        .map((row, place) => ({ season, round, position: place + 1, ...row })),
    );
  }
}

const url = process.env["DATABASE_URL"];
if (!url) {
  console.error("DATABASE_URL is required but not set");
  process.exit(1);
}
const client = createDb(url);
try {
  const [row] = await client.db.select({ n: sql<number>`count(*)::int` }).from(schema.meetings);
  if (row!.n > 0) {
    console.error("This database already has a calendar. Demo data only goes into an empty one.");
    process.exitCode = 1;
  } else {
    await seed(client.db, Date.now());
    console.log("demo season ready");
  }
} finally {
  await client.close();
}
