import { SignJWT, exportJWK, generateKeyPair } from "jose";
import type { FastifyInstance } from "fastify";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "@slipstream/db";
import { startTestDb } from "@slipstream/db/testing";
import type { Favourites } from "@slipstream/shared";
import { buildApp } from "./app.js";
import { createVerifier } from "./auth.js";
import { loadEnv } from "./env.js";
import { createHub } from "./liveHub.js";

const URL_ = "https://project.supabase.co";
const SECRET = "a-shared-secret-of-enough-length";
const key = new TextEncoder().encode(SECRET);
const [ANNA, BEN] = [
  "6f9619ff-8b86-4d01-b42d-00cf4fc964ff",
  "0e37df36-f698-4e6d-9a4b-8cf8d1f1c2aa",
];

const sign = (sub: string, over: { iss?: string; aud?: string; exp?: string } = {}) =>
  new SignJWT({ role: "authenticated" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(sub)
    .setIssuer(over.iss ?? `${URL_}/auth/v1`)
    .setAudience(over.aud ?? "authenticated")
    .setExpirationTime(over.exp ?? "1h");

describe("favourites", () => {
  let testDb: Awaited<ReturnType<typeof startTestDb>>;
  let app: FastifyInstance;
  let env: ReturnType<typeof loadEnv>;

  beforeAll(async () => {
    testDb = await startTestDb();
    await testDb.db.insert(schema.teams).values({ id: "ferrari", name: "Ferrari" });
    await testDb.db
      .insert(schema.drivers)
      .values({ id: "leclerc", code: "LEC", firstName: "Charles", lastName: "Leclerc" });
    env = loadEnv({
      DATABASE_URL: testDb.url,
      LOG_LEVEL: "silent",
      SUPABASE_URL: URL_,
      SUPABASE_JWT_SECRET: SECRET,
    });
    app = buildApp({ env, db: testDb.db, live: createHub() });
  });
  afterAll(async () => {
    await app?.close();
    await testDb?.stop();
  });

  const call = async (token: string | null, body?: unknown) => {
    const res = await app.inject({
      url: "/api/me/favourites",
      method: body === undefined ? "GET" : "PUT",
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { payload: body as object }),
    });
    return { status: res.statusCode, body: res.json<Favourites>(), headers: res.headers };
  };

  it("keeps each user's favourites apart", async () => {
    const [anna, ben] = [await sign(ANNA).sign(key), await sign(BEN).sign(key)];
    expect((await call(anna)).body).toEqual({ driverId: null, teamId: null });
    const both = { driverId: "leclerc", teamId: "ferrari" };
    expect(await call(anna, both)).toMatchObject({ status: 200, body: both });
    expect((await call(ben)).body).toEqual({ driverId: null, teamId: null });
    await call(anna, { driverId: null, teamId: "ferrari" });
    const { body, headers } = await call(anna);
    expect(body).toEqual({ driverId: null, teamId: "ferrari" });
    expect(headers["cache-control"]).toBe("private, no-store");
  });

  it("refuses missing, expired, foreign and forged tokens", async () => {
    const [head, , signature] = (await sign(ANNA).sign(key)).split(".");
    const other = (await sign(BEN).sign(key)).split(".")[1];
    const unsigned = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${other}.`;
    for (const token of [
      null,
      "nonsense",
      unsigned,
      `${head}.${other}.${signature}`,
      await sign(ANNA, { exp: "-1m" }).sign(key),
      await sign(ANNA, { iss: "https://other.supabase.co/auth/v1" }).sign(key),
      await sign(ANNA, { aud: "anon" }).sign(key),
      await sign("not-a-uuid").sign(key),
      await sign(ANNA).sign(new TextEncoder().encode("another-secret-of-enough-length!")),
    ]) {
      expect((await call(token)).status, String(token)).toBe(401);
    }
  });

  it("rejects unknown drivers and teams", async () => {
    const token = await sign(ANNA).sign(key);
    expect((await call(token, { driverId: "nobody", teamId: null })).status).toBe(400);
    expect((await call(token, { driverId: null, teamId: "nobody" })).status).toBe(400);
    expect((await call(token, { driverId: 1 })).status).toBe(400);
  });

  it("lets the web app send its token across origins", async () => {
    const res = await app.inject({
      method: "OPTIONS",
      url: "/api/me/favourites",
      headers: {
        origin: env.WEB_ORIGIN,
        "access-control-request-method": "PUT",
        "access-control-request-headers": "authorization,content-type",
      },
    });
    expect(res.headers["access-control-allow-methods"]).toContain("PUT");
    expect(res.headers["access-control-allow-headers"]).toContain("authorization");
  });

  it("counts failed sign-ins towards the rate limit", async () => {
    const strict = buildApp({
      env: { ...env, RATE_LIMIT_PER_MINUTE: 2 },
      db: testDb.db,
      live: createHub(),
    });
    const codes = [];
    for (let i = 0; i < 4; i++) {
      codes.push((await strict.inject({ url: "/api/me/favourites" })).statusCode);
    }
    expect(codes).toEqual([401, 401, 429, 429]);
    await strict.close();
  });

  it("answers 503 when accounts are not set up", async () => {
    const plain = buildApp({
      env: loadEnv({ DATABASE_URL: testDb.url, LOG_LEVEL: "silent", SUPABASE_URL: "" }),
      db: testDb.db,
      live: createHub(),
    });
    expect((await plain.inject({ url: "/api/me/favourites" })).statusCode).toBe(503);
    await plain.close();
  });
});

describe("createVerifier with published keys", () => {
  let server: Server;
  let keys: object[] = [];
  let up = true;
  let url: string;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (!up || req.url !== "/auth/v1/.well-known/jwks.json") res.writeHead(500).end();
      else res.setHeader("content-type", "application/json").end(JSON.stringify({ keys }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  it("accepts the project's key, refuses others, and does not blame the user for an outage", async () => {
    const [ours, theirs] = [await generateKeyPair("ES256"), await generateKeyPair("ES256")];
    keys = [{ ...(await exportJWK(ours.publicKey)), kid: "k1", alg: "ES256" }];
    const token = (pair: typeof ours, kid: string) =>
      new SignJWT({})
        .setProtectedHeader({ alg: "ES256", kid })
        .setSubject(ANNA)
        .setIssuer(`${url}/auth/v1`)
        .setAudience("authenticated")
        .setExpirationTime("1h")
        .sign(pair.privateKey);
    const verify = createVerifier({ SUPABASE_URL: `${url}/` })!;
    expect(await verify(await token(ours, "k1"))).toBe(ANNA);
    expect(await verify(await token(theirs, "k1"))).toBeNull();
    expect(await verify(await token(theirs, "k2"))).toBeNull();
    // Signed with the public key as if it were a shared secret.
    const confused = await sign(ANNA, { iss: `${url}/auth/v1` }).sign(key);
    expect(await verify(confused)).toBeNull();

    up = false;
    const fresh = createVerifier({ SUPABASE_URL: url })!;
    await expect(fresh(await token(ours, "k1"))).rejects.toThrow();
  });
});
