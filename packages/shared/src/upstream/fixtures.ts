import { readFileSync } from "node:fs";

/** Test helper: load a recorded fixture as parsed JSON. */
export function loadFixture(source: string, name: string): unknown {
  const url = new URL(`../../test/fixtures/${source}/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}
