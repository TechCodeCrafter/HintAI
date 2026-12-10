/**
 * Public sign-in stays hidden. The owner opens the form with the private
 * admin gate. End-to-end runs keep the form (VITE_E2E=true).
 */
export const LOGIN_PAUSED = import.meta.env?.VITE_E2E !== "true";
