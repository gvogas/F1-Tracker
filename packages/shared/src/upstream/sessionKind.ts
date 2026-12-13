export type SessionKind = "practice" | "qualifying" | "sprint_qualifying" | "sprint" | "race";

/** Map an OpenF1 session to the DB session_kind enum. Matches on session_name first. */
export function mapSessionKind(openf1SessionName: string, sessionType: string): SessionKind {
  void sessionType; // name is authoritative; type kept for API symmetry
  switch (openf1SessionName) {
    case "Sprint Shootout":
    case "Sprint Qualifying":
      return "sprint_qualifying";
    case "Sprint":
      return "sprint";
    case "Race":
      return "race";
    case "Qualifying":
      return "qualifying";
  }
  if (/^Practice \d$/.test(openf1SessionName) || /^Day \d$/.test(openf1SessionName)) {
    return "practice";
  }
  throw new Error(`Unknown OpenF1 session name: ${openf1SessionName}`);
}
