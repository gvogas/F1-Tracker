import type { WorkerEnv } from "../env.js";
import { createUpstreamClient, type UpstreamClient } from "./client.js";

export const OPENMETEO_RPS = 5;

export interface Clients {
  openf1: UpstreamClient;
  jolpica: UpstreamClient;
  openmeteo: UpstreamClient;
}

export function createClients(env: WorkerEnv): Clients {
  return {
    openf1: createUpstreamClient({
      name: "openf1",
      baseUrl: "https://api.openf1.org/v1",
      limits: { perSecond: env.OPENF1_RPS, perMinute: env.OPENF1_RPM },
    }),
    jolpica: createUpstreamClient({
      name: "jolpica",
      baseUrl: "https://api.jolpi.ca/ergast/f1",
      limits: { perSecond: env.JOLPICA_RPS, perHour: env.JOLPICA_RPH },
    }),
    openmeteo: createUpstreamClient({
      name: "openmeteo",
      baseUrl: "https://api.open-meteo.com",
      limits: { perSecond: OPENMETEO_RPS },
    }),
  };
}
