/** Worker to API: a live batch, or `{ seq, stored: true }` when it is in live_batches. */
export const LIVE_CHANNEL = "live";
/** API to worker: "I just connected, send me the whole state". */
export const LIVE_HELLO_CHANNEL = "live_hello";
/** API to worker: a session was marked `queued`; the payload is its key. */
export const TELEMETRY_CHANNEL = "telemetry_requested";
