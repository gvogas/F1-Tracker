import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload } from "jose";
import { z } from "zod";
import type { ApiEnv } from "./env.js";

/** Resolves to the user id of a valid Supabase access token, and to null for any other token. */
export type VerifyUser = (token: string) => Promise<string | null>;

const UserId = z.uuid();

/** Problems with the token itself. Anything else, such as unreachable keys, is our problem. */
const BAD_TOKEN = [
  errors.JWTExpired,
  errors.JWTClaimValidationFailed,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JWKSNoMatchingKey,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
];

/** Null when Supabase is not configured: the API then runs without accounts. */
export function createVerifier({
  SUPABASE_URL,
  SUPABASE_JWT_SECRET,
}: Pick<ApiEnv, "SUPABASE_URL" | "SUPABASE_JWT_SECRET">): VerifyUser | null {
  if (!SUPABASE_URL) return null;
  const issuer = `${SUPABASE_URL.replace(/\/+$/, "")}/auth/v1`;
  const claims = { issuer, audience: "authenticated" };

  let verify: (token: string) => Promise<{ payload: JWTPayload }>;
  if (SUPABASE_JWT_SECRET) {
    // Projects that still sign with the legacy shared secret.
    const secret = new TextEncoder().encode(SUPABASE_JWT_SECRET);
    verify = (token) => jwtVerify(token, secret, { ...claims, algorithms: ["HS256"] });
  } else {
    const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
    verify = (token) =>
      jwtVerify(token, keys, { ...claims, algorithms: ["ES256", "RS256", "EdDSA"] });
  }
  return async (token) => {
    try {
      const { payload } = await verify(token);
      return UserId.safeParse(payload.sub).data ?? null;
    } catch (err) {
      if (BAD_TOKEN.some((type) => err instanceof type)) return null;
      throw err;
    }
  };
}
