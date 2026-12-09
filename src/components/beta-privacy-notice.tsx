import { useEffect, useState } from "react";
import { useAccountVaultReady } from "@/lib/auth/account-session";
import { readAccountStorage, writeAccountStorage } from "@/lib/auth/account-boundary";

const DISMISS_KEY = "meethint.betaPrivacyDismissed";

export function BetaPrivacyNotice() {
  const { ready: vaultReady, accountId } = useAccountVaultReady();
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!vaultReady) return;
    setDismissed(readAccountStorage(DISMISS_KEY) === "1");
  }, [vaultReady, accountId]);

  if (dismissed) return null;

  return (
    <aside
      className="rounded-sm border border-line/60 bg-surface/40 px-3 py-2.5 text-xs text-muted"
      data-testid="beta-privacy-notice"
    >
      <p className="font-medium text-body">How your material is handled</p>
      <p className="mt-1.5">
        Indexes stay in this browser. A question sends only the retrieved excerpts. Telemetry on this device records
        timings and feedback, not file contents.
      </p>
      <div className="mt-2 flex flex-wrap gap-3">
        <a href="/privacy" className="text-accent hover:underline">
          Privacy policy
        </a>
        <button
          type="button"
          className="hover:text-fg"
          onClick={() => {
            writeAccountStorage(DISMISS_KEY, "1");
            setDismissed(true);
          }}
        >
          Dismiss
        </button>
      </div>
    </aside>
  );
}
