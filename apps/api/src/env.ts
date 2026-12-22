import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url(),
  WEB_ORIGIN: z.url().default("http://localhost:5173"),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

export type ApiEnv = z.infer<typeof schema>;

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

export function loadEnv(raw: NodeJS.ProcessEnv): ApiEnv {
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
