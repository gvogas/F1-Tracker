import {
  firstAfter,
  liveReducer,
  sampleEvents,
  type LiveEvent,
  type LiveState,
  type TimedEvent,
  type Timeline,
  type TimingWindow,
} from "@slipstream/shared";
import { WINDOW_MS, windowOf } from "../lib/api";

/**
 * The state of a finished session at any moment. Moving forward applies only what happened
 * since; anything else is rebuilt from the start, which takes a few milliseconds.
 */
export class ReplayEngine {
  readonly #windows = new Map<number, { initial: TimedEvent[]; events: TimedEvent[] }>();
  #state: LiveState;
  #at = -Infinity;

  constructor(private readonly timeline: Pick<Timeline, "initial" | "events">) {
    this.#state = timeline.initial;
  }

  has(index: number): boolean {
    return this.#windows.has(index);
  }

  load(index: number, { initial, samples }: TimingWindow): void {
    this.#windows.set(index, {
      // What the tower showed just before the window, whenever that was recorded.
      initial: sampleEvents(initial).map((e) => ({ ...e, at: index * WINDOW_MS })),
      events: sampleEvents(samples),
    });
  }

  /** Needs the window around `at` to be loaded. */
  stateAt(at: number): LiveState {
    const index = windowOf(at);
    const forward = at >= this.#at && this.#covered(windowOf(this.#at), index);
    if (at === this.#at) return this.#state;
    if (forward) {
      this.#apply(at, [
        ...between(this.timeline.events, this.#at, at),
        ...this.#samples(windowOf(this.#at), index, this.#at, at),
      ]);
    } else {
      this.#state = this.timeline.initial;
      const window = this.#windows.get(index);
      this.#apply(at, [
        ...between(this.timeline.events, -Infinity, at),
        ...(window?.initial ?? []),
        ...between(window?.events ?? [], -Infinity, at),
      ]);
    }
    this.#at = at;
    return this.#state;
  }

  /** Whether every window from `first` to `last` is loaded, so no sample would be skipped. */
  #covered(first: number, last: number): boolean {
    if (!Number.isFinite(first)) return false;
    for (let i = first; i <= last; i++) if (!this.has(i)) return false;
    return true;
  }

  #samples(first: number, last: number, from: number, to: number): TimedEvent[] {
    const found: TimedEvent[] = [];
    for (let i = first; i <= last; i++) {
      found.push(...between(this.#windows.get(i)!.events, from, to));
    }
    return found;
  }

  #apply(at: number, events: TimedEvent[]): void {
    // Timing samples and stored events set different fields, so their order does not matter.
    const batch: LiveEvent[] = events.map((e) => e.event);
    this.#state = liveReducer(this.#state, { at, events: batch })!;
  }
}

const between = (events: TimedEvent[], from: number, to: number): TimedEvent[] =>
  events.slice(firstAfter(events, from), firstAfter(events, to));
