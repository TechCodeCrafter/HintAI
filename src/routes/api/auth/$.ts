import { createFileRoute } from "@tanstack/react-router";
import { adminSignInEnforced, isAdminSignInEmail } from "@/lib/admin-signin";
import { auth } from "@/lib/auth/server";

const SESSION_COOKIES = [
  "__Host-grok-auth.session_token",
  "__Host-grok-auth.session_data",
  "__Host-grok-auth.account_data",
  "__Host-grok-auth.dont_remember",
];

function pausedSignIn(): Response {
  return Response.json({ message: "Sign-in is paused." }, { status: 403 });
}

function clearSession(init: { status: number; body: string | null; location?: string }): Response {
  const headers = new Headers();
  if (init.body !== null) headers.set("content-type", "application/json");
  if (init.location) headers.set("location", init.location);
  for (const name of SESSION_COOKIES) {
    headers.append("set-cookie", `${name}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`);
  }
  return new Response(init.body, { status: init.status, headers });
}

function cookieHeaderFrom(response: Response): string {
  const list = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  return list
    .map((line) => line.split(";")[0]?.trim())
    .filter(Boolean)
    .join("; ");
}

async function emailFromSessionResponse(response: Response): Promise<string | null> {
  const cookie = cookieHeaderFrom(response);
  if (!cookie.includes("session_token")) return null;
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  const email = session?.user?.email;
  return typeof email === "string" ? email : null;
}

async function handle(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  const enforced = adminSignInEnforced();

  if (enforced && request.method === "POST" && /\/(sign-in|sign-up)\/email\/?$/.test(path)) {
    const body = (await request.clone().json().catch(() => null)) as { email?: unknown } | null;
    const email = typeof body?.email === "string" ? body.email : "";
    if (!isAdminSignInEmail(email)) return pausedSignIn();
  }

  const response = await auth.handler(request);
  if (!enforced) return response;

  if (request.method === "GET" && /\/callback\//.test(path)) {
    const email = await emailFromSessionResponse(response);
    if (email && !isAdminSignInEmail(email)) {
      return clearSession({ status: 302, body: null, location: "/login?denied=1" });
    }
  }

  if (path.endsWith("/get-session")) {
    const data = (await response.clone().json().catch(() => null)) as { user?: { email?: unknown } } | null;
    const email = typeof data?.user?.email === "string" ? data.user.email : null;
    if (email && !isAdminSignInEmail(email)) {
      return clearSession({ status: 200, body: "null" });
    }
  }

  return response;
}

/** Same-origin Better Auth handler — session cookies and OAuth callbacks land here. */
export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      POST: ({ request }) => handle(request),
    },
  },
});
