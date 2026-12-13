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

export interface ResolveInput {
  openf1: OpenF1Entry[];
  jolpica: JolpicaEntry[];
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

type Outcome = { kind: "match"; entry: JolpicaEntry } | { kind: "no_match" | "ambiguous" };

/**
 * Map one session's OpenF1 drivers (by car number) to Jolpica driver/constructor ids.
 * Surname must agree; the number must equal Jolpica's race or permanent number, with a
 * surname-only fallback when the surname is unique. Never matches on number alone.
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
    return { kind: "match", entry: only };
  });

  const claims = new Map<JolpicaEntry, number>();
  for (const o of outcomes) {
    if (o.kind === "match") claims.set(o.entry, (claims.get(o.entry) ?? 0) + 1);
  }

  const resolved: ResolvedEntry[] = [];
  const unresolved: UnresolvedEntry[] = [];
  input.openf1.forEach((row, i) => {
    const o = outcomes[i];
    if (o?.kind === "match" && claims.get(o.entry) === 1) {
      resolved.push({
        driver_number: row.driver_number,
        driver_id: o.entry.driverId,
        team_id: o.entry.constructorId,
      });
    } else {
      unresolved.push({
        driver_number: row.driver_number,
        reason: o?.kind === "no_match" ? "no_match" : "ambiguous",
        raw: row,
      });
    }
  });
  resolved.sort((a, b) => a.driver_number - b.driver_number);
  return { resolved, unresolved };
}
