/**
 * Who may finish sign-in while the public login page stays paused.
 * The owner tests with this account. Everyone else is refused.
 */
const ADMIN_SIGN_IN_EMAILS = ["prajva.dev@gmail.com"];

export function isAdminSignInEmail(email: string | null | undefined): boolean {
  const value = email?.trim().toLowerCase() ?? "";
  return ADMIN_SIGN_IN_EMAILS.includes(value);
}

/** End-to-end runs sign in as their own test users. */
export function adminSignInEnforced(): boolean {
  return process.env.MEETHINT_E2E !== "1";
}
