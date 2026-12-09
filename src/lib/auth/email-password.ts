/**
 * Local email/password sign-in (this app's Better Auth DB — not the broker).
 *
 * On for local/dev and E2E. Off on Vercel production deploys (Google direct).
 * Build sign-up / sign-in forms with `authClient.signUp.email` /
 * `authClient.signIn.email` from `@/lib/auth/client` (see the auth skill).
 *
 * Do NOT edit `server.ts` for this — that file is frozen pre-wired config.
 */
const isVercelProduction =
  typeof process !== "undefined" &&
  process.env.VERCEL === "1" &&
  process.env.VERCEL_ENV === "production";

/** Local/dev + E2E email auth. Production Vercel uses Google OAuth instead. */
export const emailAndPasswordEnabled =
  typeof process !== "undefined" &&
  (process.env.MEETHINT_E2E === "1" || !isVercelProduction);
