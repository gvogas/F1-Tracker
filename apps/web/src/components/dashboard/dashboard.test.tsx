import {
  liveReducer,
  newLiveDriver,
  newLiveState,
  type LiveEvent,
  type LiveState,
} from "@slipstream/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterContextProvider, createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlaybackClock } from "../../live/clock";
import { PlaybackContext, createDashboardStore } from "../../live/store";
import { createAppRouter } from "../../router";
import { FocusPanel } from "./FocusPanel";
import { PlaybackBar } from "./PlaybackBar";
import { RaceControl } from "./RaceControl";
import { SessionBar } from "./SessionBar";
import { RacePanels } from "./RacePanels";
import { Tower } from "./Tower";

const team = { id: "red_bull", name: "Red Bull", colour: "#3671c6" };
const entry = (n: number, id: string, code: string) =>
  newLiveDriver(n, { id, code, firstName: "", lastName: id, headshotUrl: null }, team);

function setUp(events: LiveEvent[], kind: LiveState["session"]["kind"] = "race") {
  const initial = newLiveState({
    mode: "live",
    session: {
      sessionKey: 1,
      kind,
      name: kind === "race" ? "Race" : "Qualifying",
      meeting: { meetingKey: 1, season: 2024, round: 1, name: "Bahrain Grand Prix" },
    },
    at: 0,
    drivers: [
      entry(1, "verstappen", "VER"),
      entry(16, "leclerc", "LEC"),
      entry(55, "sainz", "SAI"),
    ],
  });
  const store = createDashboardStore();
  store.setState({ live: liveReducer(initial, { at: 0, events }) });
  const send = (...more: LiveEvent[]) =>
    act(() =>
      store.setState((s) => ({
        live: liveReducer(s.live, { at: s.live!.at + 1_000, events: more }),
      })),
    );
  const show = (ui: React.ReactNode) =>
    render(<PlaybackContext value={{ store, now: () => 0 }}>{ui}</PlaybackContext>);
  return { store, send, show };
}
const timing = (driverId: string, position: number, ms: number): LiveEvent => ({
  type: "timing",
  driverId,
  position,
  gapToLeaderMs: ms,
  intervalMs: ms,
});
const rows = () =>
  within(screen.getAllByRole("rowgroup")[1]!)
    .getAllByRole("row")
    .map((r) =>
      within(r)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    );

beforeEach(() => {
  Element.prototype.animate = vi.fn() as never;
});
afterEach(() => vi.useRealTimers());

describe("Tower", () => {
  const field = [timing("verstappen", 1, 0), timing("leclerc", 2, 850), timing("sainz", 3, 9_000)];

  it("orders the field, switches the gap and marks a close fight", () => {
    const { show } = setUp([
      ...field,
      { type: "timing", driverId: "sainz", gapToLeaderMs: 12_000 },
      { type: "lap", driverId: "leclerc", lapMs: 91_000 },
      {
        type: "stint",
        driverId: "leclerc",
        number: 1,
        compound: "HARD",
        lapStart: 1,
        ageAtStart: 4,
      },
    ]);
    show(<Tower />);
    expect(rows()).toEqual([
      ["1", "VERverstappen", "LEADER", ""],
      ["2", "LECleclercFL (fastest lap)", "+0.850, In DRS range", "4 laps oldH"],
      ["3", "SAIsainz", "+12.000", ""],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Interval" }));
    expect(rows()[2]![2]).toBe("+9.000");
    expect(screen.getByRole("img", { name: "Hard" })).toBeDefined();
  });

  it("follows the leader until a driver is picked", () => {
    const { store, send, show } = setUp(field);
    show(<Tower />);
    const pressed = () =>
      within(screen.getByRole("table")).getByRole("button", { pressed: true }).textContent;
    expect(pressed()).toBe("VERverstappen");
    send(timing("leclerc", 1, 0), timing("verstappen", 2, 500));
    expect(pressed()).toBe("LECleclerc");
    fireEvent.click(screen.getByRole("button", { name: "sainz" }));
    expect(store.getState().focus).toBe("sainz");
    expect(pressed()).toBe("SAIsainz");
  });

  it("shows stops and retirements, last", () => {
    const { show } = setUp([
      ...field,
      { type: "timing", driverId: "verstappen", retired: true },
      { type: "timing", driverId: "leclerc", inPit: true },
    ]);
    show(<Tower />);
    expect(rows().map((r) => [r[0], r[2]])).toEqual([
      ["2", "PIT"],
      ["3", "+9.000"],
      ["–", "OUT"],
    ]);
  });

  it("shows best laps when it is not a race", () => {
    const { show } = setUp(
      [
        { type: "timing", driverId: "leclerc", position: 1 },
        { type: "timing", driverId: "sainz", position: 2 },
        { type: "lap", driverId: "leclerc", lapMs: 89_000 },
        { type: "lap", driverId: "sainz", lapMs: 89_250 },
      ],
      "qualifying",
    );
    show(<Tower />);
    expect(rows().map((r) => r[2])).toEqual(["1:29.000", "1:29.250", "–"]);
    fireEvent.click(screen.getByRole("button", { name: "Gap" }));
    expect(rows().map((r) => r[2])).toEqual(["+0.000", "+0.250", "–"]);
  });

  it("announces places gained, but not more than every 15 seconds", () => {
    vi.useFakeTimers();
    const { send, show } = setUp(field);
    const { container } = show(<Tower />);
    const live = () => container.querySelector("[aria-live]")!.textContent;
    send(timing("leclerc", 1, 0), timing("verstappen", 2, 500));
    expect(live()).toBe("");
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(live()).toBe("leclerc up to 1");
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(live()).toBe("");
  });
});

describe("session panels", () => {
  it("shows the session, the flag in words, the lap and the weather", () => {
    const { send, show } = setUp([{ type: "lap-count", current: 12, total: 57 }]);
    show(
      <>
        <SessionBar />
        <RaceControl />
      </>,
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "2024 Bahrain Grand Prix Race",
    );
    expect(screen.getByText("Live")).toBeDefined();
    expect(screen.getByText("12")).toBeDefined();
    expect(screen.getByText("No messages yet.")).toBeDefined();
    const message = { at: 1, lapNumber: 3, category: "Flag", flag: "RED", scope: "Track" };
    send(
      { type: "track-status", status: "red" },
      { type: "race-control", message: { ...message, message: "RED FLAG" } },
      { type: "race-control", message: { ...message, flag: null, message: "PIT EXIT CLOSED" } },
    );
    expect(screen.getByText("Red flag")).toBeDefined();
    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["Lap 3PIT EXIT CLOSED", "Lap 3RED FLAG"]);
    expect(within(items[1]!).getByRole("img", { name: "Red flag." })).toBeDefined();
  });
});

describe("race panels", () => {
  it("shows the last lap of the cars that finish after the winner", () => {
    const { store, show } = setUp([
      { type: "lap-count", current: 2, total: 2 },
      ...["verstappen", "leclerc"].map((driverId): LiveEvent => ({
        type: "timing",
        driverId,
        lap: 2,
      })),
    ]);
    const lap = (driverId: string, lapNumber: number, startedAt: number) => ({
      driverId,
      lapNumber,
      lapMs: 1_000,
      startedAt: new Date(startedAt).toISOString(),
    });
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(
      ["/sessions/1/laps"],
      [
        lap("verstappen", 1, 0),
        lap("leclerc", 1, 300),
        lap("verstappen", 2, 1_000),
        lap("leclerc", 2, 1_300),
      ],
    );
    client.setQueryData(["/sessions/1/stints"], []);
    const at = (t: number) =>
      act(() => store.setState((s) => ({ live: { ...s.live!, mode: "replay", at: t } })));
    at(2_100);
    const { container } = show(
      <QueryClientProvider client={client}>
        <RacePanels />
      </QueryClientProvider>,
    );
    const drawn = () => container.querySelector("svg")!.innerHTML;
    const before = drawn();
    at(2_200);
    expect(drawn()).toBe(before);
    at(2_400);
    expect(drawn()).not.toBe(before);
  });
});

describe("FocusPanel", () => {
  it("returns to the driver's row on closing", () => {
    const { store, show } = setUp([timing("verstappen", 1, 0)]);
    store.setState({ focus: "sainz" });
    show(
      <QueryClientProvider client={new QueryClient()}>
        <RouterContextProvider router={createAppRouter(createMemoryHistory())}>
          <Tower />
          <FocusPanel />
        </RouterContextProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(store.getState().focus).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "sainz" }));
  });
});

describe("PlaybackBar", () => {
  it("counts from a start that is not on a whole second", () => {
    const { store, show } = setUp([]);
    const start = 1_700_000_000_437;
    store.setState((s) => ({ live: { ...s.live!, at: start } }));
    const clock = new PlaybackClock(start, start + 60_437);
    show(
      <PlaybackBar
        replay={{
          store,
          now: () => start,
          clock,
          timeline: {
            start,
            end: start + 60_437,
            laps: [{ lap: 1, at: start + 1_500 }],
            statuses: [],
            events: [],
          } as never,
          retry: null,
        }}
      />,
    );
    const slider = screen.getByRole<HTMLInputElement>("slider");
    expect(slider.getAttribute("aria-valuetext")).toBe("0:00");
    act(() => store.setState((s) => ({ live: { ...s.live!, at: start + 1_999 } })));
    expect(slider.getAttribute("aria-valuetext")).toBe("Lap 1, 0:01");
    // Neither is the end.
    act(() => {
      clock.seek(clock.end);
      store.setState((s) => ({ live: { ...s.live!, at: clock.end } }));
    });
    expect(screen.getByRole("button", { name: "Replay" })).toBeDefined();
  });

  it("plays, changes speed, scrubs and jumps to a lap", () => {
    const { store, show } = setUp([]);
    const clock = new PlaybackClock(0, 600_000, () => 0);
    const laps = [1, 2, 3].map((lap) => ({ lap, at: lap * 90_000 }));
    show(
      <PlaybackBar
        replay={{
          store,
          clock,
          now: () => clock.now(),
          retry: null,
          timeline: {
            start: 0,
            end: 600_000,
            initial: store.getState().live!,
            events: [],
            laps,
            statuses: [{ status: "sc", at: 100_000 }],
          },
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "10×" }));
    expect(clock.status()).toEqual({ playing: true, speed: 10, buffering: false });
    fireEvent.change(screen.getByRole("combobox", { name: "Go to lap" }), {
      target: { value: "2" },
    });
    expect(clock.now()).toBe(180_000);
    fireEvent.change(screen.getByRole("slider"), { target: { value: "300000" } });
    expect(clock.now()).toBe(300_000);
    act(() => store.setState((s) => ({ live: { ...s.live!, at: 300_000 } })));
    expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe("Lap 3, 5:00");
    act(() => clock.setBuffering(true));
    expect(screen.getByRole("status").textContent).toBe("Loading timing…");
  });
});
