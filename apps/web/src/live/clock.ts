/** Session time for a live stream: runs between batches and is corrected by each of them. */
export class LiveClock {
  #offset: number | null = null;
  #last = 0;

  constructor(private readonly wall: () => number = () => performance.now()) {}

  /** `at` is the session time a batch that has just arrived is valid for. */
  sync(at: number): void {
    const sample = at - this.wall();
    this.#last = at;
    if (this.#offset === null || Math.abs(sample - this.#offset) > JUMP_MS) {
      this.#offset = sample;
    } else {
      // The batch with the least delay is the most accurate; later ones only nudge.
      this.#offset += (sample - this.#offset) * (sample > this.#offset ? 1 : 0.02);
    }
  }

  now(): number {
    if (this.#offset === null) return 0;
    // Without news, do not run on for ever.
    return Math.min(this.wall() + this.#offset, this.#last + COAST_MS);
  }
}

const JUMP_MS = 5_000;
const COAST_MS = 15_000;

export const SPEEDS = [1, 2, 5, 10, 20] as const;
export type Speed = (typeof SPEEDS)[number];

export interface PlaybackStatus {
  playing: boolean;
  speed: Speed;
  /** Waiting for data: time stands still, but resumes by itself. */
  buffering: boolean;
}

/** Session time for a replay, with speed, seeking and waiting for data. */
export class PlaybackClock {
  #at: number;
  #since: number | null = null;
  #status: PlaybackStatus = { playing: false, speed: 1, buffering: false };
  readonly #listeners = new Set<() => void>();

  constructor(
    readonly start: number,
    readonly end: number,
    private readonly wall: () => number = () => performance.now(),
  ) {
    this.#at = start;
  }

  now(): number {
    const elapsed = this.#since === null ? 0 : (this.wall() - this.#since) * this.#status.speed;
    return Math.min(this.end, this.#at + elapsed);
  }

  #change(patch: Partial<PlaybackStatus>, at = this.now()): void {
    const status = { ...this.#status, ...patch };
    this.#at = Math.min(this.end, Math.max(this.start, at));
    this.#status = status;
    this.#since = status.playing && !status.buffering ? this.wall() : null;
    for (const listener of this.#listeners) listener();
  }

  /** At the end, starts over. */
  play(): void {
    this.#change({ playing: true }, this.now() >= this.end ? this.start : this.now());
  }
  pause(): void {
    this.#change({ playing: false });
  }
  seek(at: number): void {
    this.#change({}, at);
  }
  setSpeed(speed: Speed): void {
    this.#change({ speed });
  }
  setBuffering(buffering: boolean): void {
    if (buffering !== this.#status.buffering) this.#change({ buffering });
  }

  // For useSyncExternalStore.
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
  readonly status = (): PlaybackStatus => this.#status;
}
