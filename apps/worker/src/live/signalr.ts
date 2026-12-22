import { z } from "zod";

/**
 * A minimal client for the classic ASP.NET SignalR protocol (1.5) that F1 Live Timing speaks:
 * negotiate over HTTP, open a WebSocket, subscribe to topics on the "Streaming" hub, then
 * receive the current value of every topic followed by changes to them.
 */
export interface FeedHandlers {
  /** The current value of every topic, once per connection. */
  onInitial(topics: Record<string, unknown>): void;
  onUpdate(topic: string, data: unknown, at: number): void;
}

export interface FeedOptions extends FeedHandlers {
  /** e.g. https://livetiming.formula1.com/signalr */
  url: string;
  topics: string[];
  signal: AbortSignal;
  /** The server sends an empty message every 10 s or so; longer silence means a dead socket. */
  silenceMs?: number;
}

const HUB = "Streaming";
const PROTOCOL = "1.5";
const CONNECT_TIMEOUT_MS = 15_000;
const SILENCE_MS = 60_000;
const USER_AGENT = "slipstream-live";

const Negotiation = z.looseObject({ ConnectionToken: z.string() });
const Message = z.looseObject({
  /** The reply to Subscribe. */
  R: z.record(z.string(), z.unknown()).optional(),
  /** An error from the hub. */
  E: z.string().optional(),
  M: z.array(z.looseObject({ M: z.string(), A: z.array(z.unknown()) })).optional(),
});

/** Runs one connection. Resolves when it is aborted, and rejects when it fails or drops. */
export async function connectFeed(options: FeedOptions): Promise<void> {
  const { url, topics, signal, silenceMs = SILENCE_MS } = options;
  if (signal.aborted) return;
  const connectionData = JSON.stringify([{ name: HUB }]);
  const query = (extra: Record<string, string>) =>
    new URLSearchParams({ connectionData, clientProtocol: PROTOCOL, ...extra }).toString();

  const res = await fetch(`${url}/negotiate?${query({})}`, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.any([signal, AbortSignal.timeout(CONNECT_TIMEOUT_MS)]),
  });
  if (!res.ok) throw new Error(`F1 live timing negotiate responded with HTTP ${res.status}`);
  const { ConnectionToken: connectionToken } = Negotiation.parse(await res.json());
  // The load balancer's cookie ties the socket to the server that issued the token.
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";", 1)[0])
    .join("; ");

  const socketUrl = `${url.replace(/^http/, "ws")}/connect?${query({ transport: "webSockets", connectionToken })}`;
  // `headers` is an extension of Node's WebSocket that the DOM-based types do not know.
  const socket = new WebSocket(socketUrl, {
    headers: { "User-Agent": USER_AGENT, ...(cookie ? { Cookie: cookie } : {}) },
  });

  await new Promise<void>((resolve, reject) => {
    let timer: NodeJS.Timeout;
    const finish = (error?: Error) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      socket.close();
      if (error) reject(error);
      else resolve();
    };
    const onAbort = () => finish();
    const expectMessage = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(new Error("F1 live timing went silent")), silenceMs);
    };

    signal.addEventListener("abort", onAbort, { once: true });
    expectMessage();
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ H: HUB, M: "Subscribe", A: [topics], I: 1 }));
    });
    socket.addEventListener("close", () => finish(new Error("F1 live timing closed the socket")));
    socket.addEventListener("error", () => finish(new Error("F1 live timing socket failed")));
    socket.addEventListener("message", (event: MessageEvent) => {
      expectMessage();
      try {
        const message = Message.parse(JSON.parse(String(event.data)));
        if (message.E) throw new Error(`F1 live timing refused: ${message.E}`);
        if (message.R) options.onInitial(message.R);
        for (const { M: method, A: args } of message.M ?? []) {
          const [topic, data, at] = args;
          if (method !== "feed" || typeof topic !== "string") continue;
          const time = typeof at === "string" ? Date.parse(at) : NaN;
          options.onUpdate(topic, data, Number.isNaN(time) ? Date.now() : time);
        }
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}
