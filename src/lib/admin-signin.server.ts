import { timingSafeEqual } from "node:crypto";

/** Reveals the sign-in form. It is not a password. */
const ADMIN_GATE_KEY = "1ef91b043151e52fd1f7b658162e7a9e68f4";
const ADMIN_GATE_COOKIE = "__Host-meethint.admin_gate";
const ADMIN_GATE_COOKIE_VALUE = "a7c3e91b04d258f6e0c1a9b7d4f38215";

export function adminGateKeyMatches(key: string | null | undefined): boolean {
  const given = Buffer.from(key ?? "");
  const expected = Buffer.from(ADMIN_GATE_KEY);
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}

export async function adminGateIsOpen(): Promise<boolean> {
  const { getCookie } = await import("@tanstack/react-start/server");
  return getCookie(ADMIN_GATE_COOKIE) === ADMIN_GATE_COOKIE_VALUE;
}

export async function unlockAdminGate(key: string | null | undefined): Promise<boolean> {
  if (!adminGateKeyMatches(key)) return false;
  const { setCookie } = await import("@tanstack/react-start/server");
  setCookie(ADMIN_GATE_COOKIE, ADMIN_GATE_COOKIE_VALUE, {
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 14,
  });
  return true;
}
