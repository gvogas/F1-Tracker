export interface OpenF1Entry {
  driver_number: number;
  last_name: string;
  team_name: string;
}

export interface JolpicaEntry {
  driverId: string;
  permanentNumber?: string | undefined;
  familyName: string;
  constructorId: string;
  number?: string | undefined;
}

/** A driver from Jolpica's season driver list (no constructor attached). */
export interface SeasonDriver {
  driverId: string;
  familyName: string;
  permanentNumber?: string | undefined;
}

export interface ResolveInput {
  openf1: OpenF1Entry[];
  jolpica: JolpicaEntry[];
  /**
   * Optional fallback pool for drivers missing from the round's results (e.g. a
   * driver who practised but did not race). Their team is taken from a teammate
   * resolved in the same session under the same OpenF1 team_name.
   */
  seasonDrivers?: SeasonDriver[];
  /**
   * Set when `jolpica` may be out of date, such as last season's results: a driver whose
   * OpenF1 team_name is exactly one of these teams drives for it now.
   */
  teams?: Array<{ id: string; name: string }>;
}

export interface ResolvedEntry {
  driver_number: number;
  driver_id: string;
  team_id: string;
}

export interface UnresolvedEntry {
  driver_number: number;
  reason: "no_match" | "ambiguous";
  raw: unknown;
}

export interface ResolveOutput {
  resolved: ResolvedEntry[];
  unresolved: UnresolvedEntry[];
}

function normaliseSurname(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\s\-'’]/g, "");
}

type Outcome =
  { kind: "match"; entry: JolpicaEntry; viaNumber: boolean } | { kind: "no_match" | "ambiguous" };

/**
 * Map one session's OpenF1 drivers (by car number) to Jolpica driver/constructor ids.
 * Surname must agree; the number must equal Jolpica's race or permanent number, with a
 * surname-only fallback when the surname is unique. Never matches on number alone.
 * When two rows claim one Jolpica entry, a number match beats surname-only matches
 * (the losers become no_match); otherwise all claimants are ambiguous.
 * Rows still no_match then try `seasonDrivers` (see ResolveInput).
 */
export function resolveEntries(input: ResolveInput): ResolveOutput {
  const outcomes = input.openf1.map((row): Outcome => {
    const surname = normaliseSurname(row.last_name);
    const candidates = input.jolpica.filter((j) => normaliseSurname(j.familyName) === surname);
    if (candidates.length === 0) return { kind: "no_match" };
    const n = String(row.driver_number);
    const byNumber = candidates.filter((j) => j.number === n || j.permanentNumber === n);
    const pool = byNumber.length > 0 ? byNumber : candidates;
    const [only, ...rest] = pool;
    if (only === undefined || rest.length > 0) return { kind: "ambiguous" };
    return { kind: "match", entry: only, viaNumber: byNumber.length > 0 };
  });

  const claimants = new Map<JolpicaEntry, number[]>();
  outcomes.forEach((o, i) => {
    if (o.kind === "match") claimants.set(o.entry, [...(claimants.get(o.entry) ?? []), i]);
  });
  for (const idxs of claimants.values()) {
    if (idxs.length < 2) continue;
    const byNumber = idxs.filter((i) => {
      const o = outcomes[i];
      return o?.kind === "match" && o.viaNumber;
    });
    for (const i of idxs) {
      if (byNumber.length === 1) {
        if (i !== byNumber[0]) outcomes[i] = { kind: "no_match" };
      } else outcomes[i] = { kind: "ambiguous" };
    }
  }

  const teamNamed = new Map(input.teams?.map((t) => [t.name.toLowerCase(), t.id]));
  const resolved: ResolvedEntry[] = [];
  const pending: number[] = [];
  const unresolvedAt = new Map<number, UnresolvedEntry>();
  input.openf1.forEach((row, i) => {
    const o = outcomes[i];
    if (o?.kind === "match") {
      resolved.push({
        driver_number: row.driver_number,
        driver_id: o.entry.driverId,
        team_id: teamNamed.get(row.team_name.toLowerCase()) ?? o.entry.constructorId,
      });
    } else {
      const reason = o?.kind === "ambiguous" ? "ambiguous" : "no_match";
      unresolvedAt.set(i, { driver_number: row.driver_number, reason, raw: row });
      if (reason === "no_match") pending.push(i);
    }
  });

  if (input.seasonDrivers && pending.length > 0) {
    seasonFallback(input, input.seasonDrivers, pending, resolved, unresolvedAt);
  }

  resolved.sort((a, b) => a.driver_number - b.driver_number);
  const unresolved = [...unresolvedAt.entries()].sort(([a], [b]) => a - b).map(([, u]) => u);
  return { resolved, unresolved };
}

function seasonFallback(
  input: ResolveInput,
  seasonDrivers: SeasonDriver[],
  pending: number[],
  resolved: ResolvedEntry[],
  unresolvedAt: Map<number, UnresolvedEntry>,
): void {
  // OpenF1 team_name → constructorId, from rows resolved against the round's results.
  const teamOf = new Map<string, string | null>();
  const rowByNumber = new Map(input.openf1.map((r) => [r.driver_number, r]));
  for (const r of resolved) {
    const name = rowByNumber.get(r.driver_number)?.team_name;
    if (!name) continue;
    const prev = teamOf.get(name);
    teamOf.set(name, prev === undefined || prev === r.team_id ? r.team_id : null);
  }
  const taken = new Set(resolved.map((r) => r.driver_id));

  const picks = new Map<number, ResolvedEntry>();
  for (const i of pending) {
    const row = input.openf1[i];
    if (!row) continue;
    const team = teamOf.get(row.team_name);
    if (!team) continue;
    const surname = normaliseSurname(row.last_name);
    let pool = seasonDrivers.filter(
      (d) => normaliseSurname(d.familyName) === surname && !taken.has(d.driverId),
    );
    if (pool.length > 1) pool = pool.filter((d) => d.permanentNumber === String(row.driver_number));
    const [only, ...rest] = pool;
    if (only === undefined || rest.length > 0) continue;
    picks.set(i, { driver_number: row.driver_number, driver_id: only.driverId, team_id: team });
  }

  const claims = new Map<string, number>();
  for (const p of picks.values()) claims.set(p.driver_id, (claims.get(p.driver_id) ?? 0) + 1);
  for (const [i, p] of picks) {
    if (claims.get(p.driver_id) === 1) {
      resolved.push(p);
      unresolvedAt.delete(i);
    } else {
      const u = unresolvedAt.get(i);
      if (u) u.reason = "ambiguous";
    }
  }
}
