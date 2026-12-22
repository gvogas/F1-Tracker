import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.url(),
  OPENF1_RPS: z.coerce.number().int().positive().default(3),
  OPENF1_RPM: z.coerce.number().int().positive().default(20),
  JOLPICA_RPS: z.coerce.number().int().positive().default(4),
  JOLPICA_RPH: z.coerce.number().int().positive().default(200),
  /** Stored telemetry above this is evicted, least recently watched first. */
  TELEMETRY_BUDGET_MB: z.coerce.number().positive().default(250),
  F1_LIVE_URL: z.url().default("https://livetiming.formula1.com/signalr"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

export type WorkerEnv = z.infer<typeof schema>;

export class EnvError extends Error {
  readonly issues: Array<{ name: string; message: string }>;

  constructor(issues: Array<{ name: string; message: string }>) {
    super(
      `Invalid environment variables:\n${issues.map((i) => `  ${i.name}: ${i.message}`).join("\n")}`,
    );
    this.name = "EnvError";
    this.issues = issues;
  }
}

export function loadWorkerEnv(raw: NodeJS.ProcessEnv): WorkerEnv {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const seen = new Set<string>();
  const issues: Array<{ name: string; message: string }> = [];
  for (const issue of result.error.issues) {
    const name = String(issue.path[0] ?? "(env)");
    if (seen.has(name)) continue;
    seen.add(name);
    issues.push({ name, message: raw[name] === undefined ? "is required" : issue.message });
  }
  throw new EnvError(issues);
}
