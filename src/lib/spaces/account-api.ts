import { createServerFn } from "@tanstack/react-start";

import { authMiddleware } from "@/lib/auth/middleware";
import { parseAccountSpaceWrite, type AccountCatalog } from "./catalog.ts";

function noDatabase(): boolean {
  return !process.env.DATABASE_URL?.trim();
}

/** Spaces and source metadata for the signed-in account. */
export const loadAccountCatalog = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ ok: true; catalog: AccountCatalog } | { ok: false; reason: "unavailable" | "failed" }> => {
    if (noDatabase()) return { ok: false, reason: "unavailable" };
    try {
      const { getSql } = await import("@/lib/db");
      const { listAccountCatalog } = await import("./account-store.server");
      const catalog = await listAccountCatalog(await getSql(), context.userId);
      return { ok: true, catalog };
    } catch (error) {
      console.error("[spaces] load failed:", error);
      return { ok: false, reason: "failed" };
    }
  });

/** Create or update one space, and upsert its source metadata. */
export const saveAccountSpace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => input)
  .handler(async ({ context, data }): Promise<{ ok: boolean }> => {
    const write = parseAccountSpaceWrite(data);
    if (!write || noDatabase()) return { ok: false };
    try {
      const { getSql } = await import("@/lib/db");
      const { upsertAccountSpace } = await import("./account-store.server");
      await upsertAccountSpace(await getSql(), context.userId, write);
      return { ok: true };
    } catch (error) {
      console.error("[spaces] save failed:", error);
      return { ok: false };
    }
  });
