import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { House, PanelLeft, Plus, X } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AuthChrome } from "@/components/auth-chrome";
import { CreateSpaceModal } from "@/components/create-space-modal";
import { MeetHintMark } from "@/components/meethint-mark";
import { spaceHasSources } from "@/lib/context/kinds";
import { listSpaceSummaries, type SpaceSummary } from "@/lib/context/service";
import { useAccountVaultReady } from "@/lib/auth/account-session";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useMeetHint } from "@/lib/store";

const SIDEBAR_KEY = "meethint.home.sidebar";

type NavControls = {
  navOpen: boolean;
  setNavOpen: (open: boolean | ((current: boolean) => boolean)) => void;
};

const NavContext = createContext<NavControls | null>(null);
const CreateContext = createContext<(() => void) | null>(null);
const ActiveContext = createContext<((id: string | null) => void) | null>(null);

export function useDashNav(): NavControls {
  const value = useContext(NavContext);
  if (!value) throw new Error("Dash navigation is only available inside the dashboard frame.");
  return value;
}

export function useOpenCreateSpace(): () => void {
  const value = useContext(CreateContext);
  if (!value) throw new Error("Create space is only available inside the dashboard frame.");
  return value;
}

export function useSidebarSpace(): (id: string | null) => void {
  const value = useContext(ActiveContext);
  if (!value) throw new Error("The sidebar is only available inside the dashboard frame.");
  return value;
}

export function DashFrame({
  activeSpaceId,
  children,
}: {
  activeSpaceId?: string | null;
  children: ReactNode;
}) {
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [markedId, setMarkedId] = useState<string | null>(activeSpaceId ?? null);

  useEffect(() => {
    if (activeSpaceId) setMarkedId(activeSpaceId);
  }, [activeSpaceId]);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(SIDEBAR_KEY) === "collapsed");
    } catch {
      /* preference only */
    }
  }, []);

  function toggleCollapsed() {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? "collapsed" : "open");
      } catch {
        /* preference only */
      }
      return next;
    });
  }

  return (
    <NavContext.Provider value={{ navOpen, setNavOpen }}>
      <CreateContext.Provider
        value={() => {
          setNavOpen(false);
          setCreateOpen(true);
        }}
      >
        <ActiveContext.Provider value={setMarkedId}>
          <div className={navOpen ? "dash is-nav-open" : "dash"}>
            <a className="dash-skip" href="#dash-content">
              Skip to content
            </a>
            <DashSidebar
              collapsed={collapsed}
              onToggleCollapsed={toggleCollapsed}
              onClose={() => setNavOpen(false)}
              activeSpaceId={markedId}
            />
            {navOpen ? (
              <button type="button" className="dash-scrim" aria-label="Close menu" onClick={() => setNavOpen(false)} />
            ) : null}
            <div className="dash-main">{children}</div>
            <CreateSpaceModal open={createOpen} onClose={() => setCreateOpen(false)} />
          </div>
        </ActiveContext.Provider>
      </CreateContext.Provider>
    </NavContext.Provider>
  );
}

function DashSidebar({
  collapsed,
  onToggleCollapsed,
  onClose,
  activeSpaceId,
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onClose: () => void;
  activeSpaceId: string | null;
}) {
  const navigate = useNavigate();
  const openCreate = useOpenCreateSpace();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { ready: vaultReady, accountId } = useAccountVaultReady();
  const { user } = useCurrentUserState();
  const spaceCatalogEpoch = useMeetHint((state) => state.spaceCatalogEpoch);
  const [spaces, setSpaces] = useState<SpaceSummary[] | null>(null);
  const accountLabel = user?.primaryEmail || user?.displayName?.trim() || "Personal workspace";

  useEffect(() => {
    if (!vaultReady) return;
    void listSpaceSummaries()
      .then(setSpaces)
      .catch(() => setSpaces([]));
  }, [vaultReady, accountId, spaceCatalogEpoch]);

  function goHome() {
    onClose();
    void navigate({ to: "/home" });
  }

  return (
    <aside className="dash-side" data-collapsed={collapsed ? "true" : "false"} aria-label="Primary">
      <div className="dash-side-top">
        <Link to="/home" className="dash-brand" onClick={onClose}>
          <MeetHintMark decorative className="dash-mark" />
          <span className="dash-label">MeetHint</span>
        </Link>
        <button
          type="button"
          className="dash-icon-btn dash-collapse"
          aria-expanded={!collapsed}
          aria-controls="home-nav"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={onToggleCollapsed}
        >
          <PanelLeft aria-hidden className="size-4" />
        </button>
        <button type="button" className="dash-icon-btn dash-drawer-close" aria-label="Close menu" onClick={onClose}>
          <X aria-hidden className="size-4" />
        </button>
      </div>

      <button type="button" className="dash-new" data-testid="create-space-button" onClick={openCreate}>
        <Plus aria-hidden className="size-4" />
        <span className="dash-label">New space</span>
      </button>

      <nav id="home-nav" className="dash-nav" aria-label="MeetHint">
        <button type="button" className="dash-nav-link" aria-current={pathname === "/home" ? "page" : undefined} onClick={goHome}>
          <House aria-hidden className="size-4" />
          <span className="dash-label">Home</span>
        </button>
      </nav>

      <div className="dash-side-spaces">
        <p className="dash-kicker dash-label">Knowledge Spaces</p>
        {spaces && spaces.length > 0 ? (
          <ul className="dash-side-list">
            {spaces.map((item) => (
              <li key={item.space.id}>
                <button
                  type="button"
                  className="dash-side-space"
                  aria-pressed={item.space.id === activeSpaceId}
                  aria-label={`Select ${item.space.name}`}
                  onClick={() => {
                    onClose();
                    void navigate({ to: "/context/$id", params: { id: item.space.id } });
                  }}
                >
                  <span className="dash-dot" data-status={spaceHasSources(item) ? item.status : "ready"} aria-hidden />
                  <span className="dash-label dash-ellipsis">{item.space.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dash-side-empty dash-label">{spaces ? "None yet" : "Loading"}</p>
        )}
      </div>

      <div className="dash-side-foot">
        <a href="/privacy" className="dash-nav-link">
          <span className="dash-label">Privacy</span>
        </a>
        <div className="dash-account">
          <AuthChrome />
          <div className="dash-account-copy dash-label">
            <p className="dash-ellipsis" title={accountLabel}>
              {accountLabel}
            </p>
            <p className="dash-account-meta">Private beta</p>
          </div>
        </div>
      </div>
    </aside>
  );
}
