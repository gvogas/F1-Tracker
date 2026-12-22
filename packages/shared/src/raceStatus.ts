const CLASSIFIED = /^(Finished|Lapped|\+\d+ Laps?)$/;
const NOT_STARTED = new Set([
  "Did not start",
  "Did not qualify",
  "Did not prequalify",
  "Withdrew",
  "Withdrawn",
]);

/** True when a Jolpica result status means the car reached the flag, on the lead lap or not. */
export function isClassified(status: string | null): boolean {
  return status !== null && CLASSIFIED.test(status);
}

export function didStart(status: string | null): boolean {
  return status !== null && !NOT_STARTED.has(status);
}

/** Started but retired. A disqualification is neither a finish nor a DNF. */
export function isDnf(status: string | null): boolean {
  return didStart(status) && !isClassified(status) && status !== "Disqualified";
}
