import { buildApp } from "./app.js";
import { EnvError, loadEnv } from "./env.js";

try {
  const env = loadEnv(process.env);
  const app = buildApp({ env });
  await app.listen({ port: env.PORT, host: "0.0.0.0" });
} catch (err) {
  if (err instanceof EnvError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
