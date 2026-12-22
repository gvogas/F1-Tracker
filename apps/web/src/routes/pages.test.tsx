import {
  CalendarDto,
  ConstructorStandingsDto,
  DriverProfileDto,
  DriverSeasonDto,
  DriverStandingsDto,
  HomeDto,
  ResultDto,
  SeasonRacesDto,
} from "@slipstream/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../lib/api";
import { favouritesStore } from "../lib/favourites";
import { createAppRouter } from "../router";

const redBull = { id: "red_bull", name: "Red Bull", colour: "#3671c6" };
const ver = {
  id: "max_verstappen",
  code: "VER",
  firstName: "Max",
  lastName: "Verstappen",
  headshotUrl: null,
};
const per = { id: "perez", code: "PER", firstName: "Sergio", lastName: "Pérez", headshotUrl: null };
const bahrain = {
  meetingKey: 1,
  season: 2024,
  round: 1,
  name: "Bahrain Grand Prix",
  dateStart: "2024-02-29T00:00:00.000Z",
};
const jeddah = { ...bahrain, meetingKey: 2, round: 2, name: "Saudi Arabian Grand Prix" };
const session = (sessionKey: number, kind: string, name: string, startsAt: string) => ({
  sessionKey,
  kind,
  name,
  startsAt,
  endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
});
const circuit = {
  id: "bahrain",
  name: "Bahrain International Circuit",
  locality: "Sakhir",
  country: "Bahrain",
  outline: [
    [0, 0],
    [1000, 0],
    [1000, 500],
    [0, 0],
  ],
};

// Parsed with the API's own schemas, so these fixtures cannot drift from the contract.
const responses: Record<string, unknown> = {
  "/api/standings/2024/drivers": DriverStandingsDto.parse({
    season: 2024,
    round: 2,
    standings: [
      {
        position: 1,
        points: 51,
        wins: 2,
        history: [
          { round: 1, position: 1, points: 26 },
          { round: 2, position: 1, points: 51 },
        ],
        driver: ver,
        team: redBull,
      },
      {
        position: 2,
        points: 18,
        wins: 0,
        history: [
          { round: 1, position: 2, points: 18 },
          { round: 2, position: 2, points: 18 },
        ],
        driver: per,
        team: redBull,
      },
    ],
  }),
  "/api/standings/2024/constructors": ConstructorStandingsDto.parse({
    season: 2024,
    round: 1,
    standings: [
      {
        position: 1,
        points: 44,
        wins: 1,
        history: [{ round: 1, position: 1, points: 44 }],
        team: redBull,
      },
    ],
  }),
  "/api/standings/2024/races": SeasonRacesDto.parse({
    season: 2024,
    races: [
      {
        sessionKey: 11,
        meeting: bahrain,
        results: [
          { driverId: ver.id, position: 1, status: "Finished", points: 26 },
          { driverId: per.id, position: 2, status: "Finished", points: 18 },
        ],
      },
      {
        sessionKey: 21,
        meeting: jeddah,
        results: [
          { driverId: ver.id, position: 1, status: "Finished", points: 25 },
          { driverId: per.id, position: 19, status: "Retired", points: 0 },
        ],
      },
    ],
  }),
  "/api/standings/2025/drivers": DriverStandingsDto.parse({
    season: 2025,
    round: null,
    standings: [],
  }),
  "/api/standings/2025/races": SeasonRacesDto.parse({ season: 2025, races: [] }),
  "/api/calendar/2024": CalendarDto.parse({
    season: 2024,
    meetings: [
      { ...bahrain, meetingKey: 9, round: null, name: "Pre-Season Testing", circuit: null },
      { ...bahrain, circuit },
      { ...jeddah, circuit: { ...circuit, id: "jeddah", name: "Jeddah Corniche Circuit" } },
    ].map((m, i) => ({
      ...m,
      sessions: [
        session(i * 10 + 1, "qualifying", "Qualifying", `2024-03-0${i + 1}T16:00:00.000Z`),
        session(i * 10 + 2, "race", "Race", `2024-03-0${i + 2}T15:00:00.000Z`),
      ],
      forecast: [{ at: `2024-03-0${i + 2}T15:00:00.000Z`, tempC: 24.4, rainProb: 5, windKmh: 10 }],
    })),
  }),
  "/api/sessions/12/results": ResultDto.array().parse([
    {
      driver: ver,
      team: redBull,
      position: 1,
      grid: 1,
      points: 26,
      status: "Finished",
      timeMs: 5_504_742,
      gapMs: null,
      q1Ms: null,
      q2Ms: null,
      q3Ms: null,
    },
    {
      driver: per,
      team: redBull,
      position: 2,
      grid: 5,
      points: 18,
      status: "Finished",
      timeMs: 5_527_199,
      gapMs: 22_457,
      q1Ms: null,
      q2Ms: null,
      q3Ms: null,
    },
  ]),
  "/api/drivers/perez": DriverProfileDto.parse({
    driver: { ...per, headshotUrl: null, nationality: "Mexican" },
    team: redBull,
    since: 2023,
    totals: { races: 24, wins: 2, podiums: 9, poles: 2, points: 303, dnfs: 2 },
    seasons: [
      { season: 2024, team: redBull, championship: { position: 2, points: 18, wins: 0 } },
      { season: 2023, team: redBull, championship: { position: 2, points: 285, wins: 2 } },
    ],
  }),
  "/api/drivers/perez/seasons/2024": DriverSeasonDto.parse({
    season: 2024,
    driver: per,
    team: redBull,
    championship: { position: 2, points: 18, wins: 0 },
    stats: {
      races: 2,
      wins: 0,
      podiums: 1,
      poles: 0,
      points: 18,
      dnfs: 1,
      avgFinish: 2,
      avgGrid: 4,
    },
    rounds: [
      {
        meeting: bahrain,
        qualifying: { sessionKey: 10, position: 5 },
        sprint: null,
        race: { sessionKey: 11, grid: 5, position: 2, points: 18, status: "Finished" },
      },
      {
        meeting: jeddah,
        qualifying: { sessionKey: 20, position: 3 },
        sprint: null,
        race: { sessionKey: 21, grid: 0, position: 19, points: 0, status: "Retired" },
      },
    ],
    teammates: [{ driver: ver, qualifying: { won: 0, lost: 2 }, race: { won: 0, lost: 1 } }],
  }),
};

const result = (position: number, driver: typeof ver, timeMs: number) => ({
  position,
  driver,
  team: redBull,
  grid: position,
  status: "Finished",
  points: 0,
  timeMs,
  gapMs: timeMs - 5_504_742,
  q1Ms: null,
  q2Ms: null,
  q3Ms: null,
});
const race = {
  ...session(11, "race", "Race", "2024-03-02T15:00:00.000Z"),
  meeting: bahrain,
  circuit,
};
const home = HomeDto.parse({
  live: null,
  next: {
    ...session(20, "practice", "Practice 1", "2024-03-05T14:30:00.000Z"),
    meeting: jeddah,
    circuit,
    forecast: [{ at: "2024-03-05T14:00:00.000Z", tempC: 24.4, rainProb: 5, windKmh: 12 }],
  },
  leaders: {
    season: 2024,
    round: 1,
    drivers: [{ position: 1, points: 26, wins: 1, driver: ver, team: redBull }],
    constructors: [{ position: 1, points: 44, wins: 1, team: redBull }],
  },
  latestRace: {
    session: race,
    podium: [result(1, ver, 5_504_742), result(2, per, 5_527_199)],
    battles: [
      {
        position: 1,
        ahead: result(1, ver, 5_504_742),
        behind: result(2, per, 5_527_199),
        gapMs: 22_457,
      },
    ],
  },
});
responses["/api/home"] = home;

const NOW = Date.parse("2024-03-03T12:00:00Z");

beforeEach(() => {
  // Only the clock is faked: queries and the router keep real timers.
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      Promise.resolve(
        url in responses
          ? Response.json(responses[url])
          : Response.json(
              { statusCode: 404, error: "Not Found", message: `No ${url}` },
              { status: 404 },
            ),
      ),
    ),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open(path: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, client };
}
const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole("cell")
    .map((c) => c.textContent);

describe("pages that cannot be shown", () => {
  it("says so for an unknown address, inside the app", async () => {
    open("/nowhere");
    expect(await screen.findByText("There is no such page")).toBeDefined();
    expect(screen.getByRole("link", { name: "Standings" })).toBeDefined();
  });

  it("keeps the rest of the app when a page fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    responses["/api/home"] = { ...home, latestRace: {} };
    try {
      open("/");
      expect(await screen.findByText("This page could not be shown")).toBeDefined();
      expect(screen.getByRole("link", { name: "Standings" })).toBeDefined();
    } finally {
      responses["/api/home"] = home;
      vi.restoreAllMocks();
    }
  });
});

describe("home", () => {
  it("counts down to the next session and offers the latest race", async () => {
    open("/");
    expect(await screen.findByRole("heading", { name: "Saudi Arabian Grand Prix" })).toBeDefined();
    expect(screen.getByRole("timer").textContent).toBe("02 days02 hours30 min00 sec");
    expect(screen.getByText(/Forecast: 24°C, 5% chance of rain/)).toBeDefined();
    const replay = screen.getByRole("link", { name: "Watch the replay" });
    expect(replay.getAttribute("href")).toBe("/replay/11");
    expect(screen.getByText("22.457")).toBeDefined();
  });

  it("points to live timing while a session is on", async () => {
    responses["/api/home"] = { ...home, live: { ...race, name: "Qualifying" } };
    try {
      open("/");
      const link = await screen.findByRole("link", { name: "Open live timing" });
      expect(link.getAttribute("href")).toBe("/live");
    } finally {
      responses["/api/home"] = home;
    }
  });
});

describe("profile", () => {
  it("offers a retry when the lists cannot be loaded", async () => {
    const working = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(Response.json({ message: "bad" }, { status: 400 })),
    );
    open("/profile");
    const retry = await screen.findByRole("button", { name: "Try again" });
    vi.mocked(fetch).mockImplementation(working);
    fireEvent.click(retry);
    expect(await screen.findByRole("option", { name: "Sergio Pérez" })).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("marks the favourites chosen there", async () => {
    const { router } = open("/profile");
    await screen.findByRole("option", { name: "Sergio Pérez" });
    fireEvent.change(screen.getByLabelText("Driver"), { target: { value: "perez" } });
    // Without a Supabase project there are no accounts to offer.
    expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull();
    await act(() => router.navigate({ to: "/standings/{-$season}" }));
    const [table] = await screen.findAllByRole("table");
    const row = within(table!).getByRole("row", { name: /Pérez/ });
    expect(within(row).getByRole("img", { name: "Favourite" })).toBeDefined();
    expect(within(table!).getAllByRole("img", { name: "Favourite" })).toHaveLength(1);
    favouritesStore.setState({ driverId: null, teamId: null });
  });
});

describe("replay", () => {
  it("lists testing, but not a cancelled round", async () => {
    vi.setSystemTime(Date.parse("2024-06-01T00:00:00Z"));
    const calendar = CalendarDto.parse(responses["/api/calendar/2024"]);
    const cancelled = { ...calendar.meetings[0]!, meetingKey: 99, name: "Imola Grand Prix" };
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ ...calendar, meetings: [...calendar.meetings, cancelled] }),
    );
    open("/replay?season=2024");
    expect(await screen.findByText(/^Testing/)).toBeDefined();
    expect(screen.queryByText("Imola Grand Prix")).toBeNull();
  });
});

describe("standings", () => {
  it("shows the current season's drivers, points gaps and race matrix", async () => {
    open("/standings");
    const [table] = await screen.findAllByRole("table");
    const rows = within(table!).getAllByRole("row").slice(1);
    expect(cells(rows[1]!)).toEqual(["2", "Sergio Pérez Red Bull", "0", "-33", "18"]);

    const matrix = await screen.findByRole("region", { name: "Race results by round" });
    expect(cells(within(matrix).getByRole("row", { name: /Pérez/ }))).toEqual(["2", "DNF"]);
    expect(within(matrix).getByTitle("Saudi Arabian Grand Prix").textContent).toBe("2");
  });

  it("reads out chart values from the keyboard", async () => {
    open("/standings/2024");
    const chart = await screen.findByRole("group", { name: /points after each round/ });
    fireEvent.keyDown(chart, { key: "Home" });
    const readout = screen.getByText("Round 1").parentElement!;
    expect(
      within(readout)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["26VER", "18PER"]);
    fireEvent.keyDown(chart, { key: "ArrowRight" });
    expect(screen.getByText("Round 2")).toBeTruthy();
    fireEvent.keyDown(chart, { key: "Escape" });
    expect(screen.queryByText("Round 2")).toBeNull();
  });

  it("switches to constructors through the URL", async () => {
    const { router } = open("/standings/2024");
    fireEvent.click(await screen.findByRole("link", { name: "Constructors" }));
    expect(await screen.findByRole("columnheader", { name: "Team" })).toBeTruthy();
    expect(router.state.location.href).toBe("/standings/2024?view=constructors");
  });

  it("explains an unknown season without asking the API", async () => {
    open("/standings/1999");
    expect(await screen.findByText("No such season")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("explains a season with no races yet", async () => {
    vi.setSystemTime(Date.parse("2025-01-10T00:00:00Z"));
    open("/standings");
    expect(await screen.findByText("No 2025 standings")).toBeTruthy();
    expect(screen.getByText(/after the first race weekend/)).toBeTruthy();
  });

  it("offers a retry when the API fails", async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ message: "bad" }, { status: 400 }));
    open("/standings/2024?view=constructors");
    const retry = await screen.findByRole("button", { name: "Try again" });
    vi.mocked(fetch).mockResolvedValue(
      Response.json(responses["/api/standings/2024/constructors"]),
    );
    fireEvent.click(retry);
    expect(await screen.findByRole("columnheader", { name: "Team" })).toBeTruthy();
  });

  it("keeps showing what it has when a refresh fails", async () => {
    const { client } = open("/standings/2024?view=constructors");
    await screen.findByRole("columnheader", { name: "Team" });
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(Response.json({ message: "bad" }, { status: 400 })),
    );
    await act(() => client.refetchQueries());
    expect(client.getQueryState(["/standings/2024/constructors"])?.status).toBe("error");
    expect(screen.getByRole("columnheader", { name: "Team" })).toBeTruthy();
  });
});

describe("calendar", () => {
  it("marks the next round and shows its forecast, but not for past sessions", async () => {
    open("/calendar/2024");
    const items = (await screen.findAllByRole("heading", { level: 2 })).map((h) =>
      h.closest("li")!,
    );
    expect(items).toHaveLength(3);
    expect(within(items[0]!).getByText("Not a championship round")).toBeTruthy();
    expect(within(items[1]!).getByText("This weekend")).toBeTruthy();
    expect(within(items[1]!).getByText("24°C, 5% rain")).toBeTruthy();
    expect(within(items[0]!).queryByText(/rain/)).toBeNull();
    expect(
      within(items[1]!).getByRole("img", { name: "Bahrain International Circuit track outline" }),
    ).toBeTruthy();
  });

  it("opens the results of a finished race", async () => {
    vi.setSystemTime(Date.parse("2024-06-01T00:00:00Z"));
    open("/calendar/2024");
    const button = await screen.findByRole("button", { name: "Results for Bahrain Grand Prix" });
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(await screen.findByText("1:31:44.742")).toBeTruthy();
    expect(screen.getByText("+22.457")).toBeTruthy();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    // Testing has no results to show.
    expect(screen.queryByRole("button", { name: /Pre-Season/ })).toBeNull();
  });
});

describe("driver", () => {
  it("shows the latest season's stats, rounds and teammate score", async () => {
    open("/drivers/perez");
    expect(await screen.findByRole("heading", { level: 1, name: "Sergio Pérez" })).toBeTruthy();
    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(cells(rows[0]!)).toEqual(["1", "Bahrain", "5", "5", "2", "18"]);
    expect(cells(rows[1]!)).toEqual(["2", "Saudi Arabian", "3", "Pit", "DNF", "0"]);
    expect(screen.getByText("Championship").nextSibling?.textContent).toBe("P2");
    expect(screen.getByRole("link", { name: "2024" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Max Verstappen" }).getAttribute("href")).toBe(
      "/drivers/max_verstappen?season=2024",
    );
  });

  it("says when the driver does not exist", async () => {
    open("/drivers/nobody");
    expect(await screen.findByText("Not found")).toBeTruthy();
  });
});
