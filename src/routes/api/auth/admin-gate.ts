import { createFileRoute } from "@tanstack/react-router";
import { adminGateIsOpen, unlockAdminGate } from "@/lib/admin-signin.server";

/** Private switch for the paused login form. A wrong key looks the same as no key. */
export const Route = createFileRoute("/api/auth/admin-gate")({
  server: {
    handlers: {
      GET: async () => Response.json({ open: await adminGateIsOpen() }),
      POST: async ({ request }) => {
        const body = (await request.json().catch(() => null)) as { key?: unknown } | null;
        const key = typeof body?.key === "string" ? body.key : "";
        const open = await unlockAdminGate(key);
        return Response.json({ open });
      },
    },
  },
});
