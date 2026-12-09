/**
 * Temporary. Signed-in sessions are unchanged. Signed-out visitors are not
 * offered the form. End-to-end runs keep the form (VITE_E2E=true).
 * Set this to false to show Log in again.
 */
export const LOGIN_PAUSED = import.meta.env?.VITE_E2E !== "true";
