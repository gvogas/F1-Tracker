import { existsSync, readFileSync } from "node:fs";

/** Jolpica circuitId -> f1-circuits file id (filename without extension), 2023-2026 circuits. */
export const circuitMap: Record<string, string> = {
  albert_park: "au-1953",
  americas: "us-2012",
  bahrain: "bh-2002",
  baku: "az-2016",
  catalunya: "es-1991",
  hungaroring: "hu-1986",
  imola: "it-1953",
  interlagos: "br-1977",
  jeddah: "sa-2021",
  losail: "qa-2004",
  madring: "es-2026",
  marina_bay: "sg-2008",
  miami: "us-2022",
  monaco: "mc-1929",
  monza: "it-1922",
  red_bull_ring: "at-1969",
  rodriguez: "mx-1962",
  sepang: "my-1999",
  shanghai: "cn-2004",
  silverstone: "gb-1948",
  spa: "be-1925",
  suzuka: "jp-1962",
  vegas: "us-2023",
  villeneuve: "ca-1978",
  yas_marina: "ae-2009",
  zandvoort: "nl-1948",
};

const circuitsDir = new URL("../seed/circuits/", import.meta.url);

/** Vendored outline for a Jolpica circuit as [lng, lat] pairs, or null when none is vendored. */
export function loadCircuitLine(jolpicaCircuitId: string): Array<[number, number]> | null {
  const file = circuitMap[jolpicaCircuitId];
  if (!file) return null;
  const url = new URL(`${file}.geojson`, circuitsDir);
  if (!existsSync(url)) return null;
  const parsed = JSON.parse(readFileSync(url, "utf8")) as {
    features?: Array<{ geometry?: { type?: string; coordinates?: Array<[number, number]> } }>;
  };
  const geometry = parsed.features?.[0]?.geometry;
  if (geometry?.type !== "LineString" || !geometry.coordinates) return null;
  return geometry.coordinates.map(([lng, lat]) => [lng, lat] as [number, number]);
}
