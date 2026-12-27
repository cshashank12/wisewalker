import { Footprints, LogOut } from "lucide-react";
import { Component, Suspense, lazy, useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";

import { AuroraShell, GlassButton, GlassCard, GlassNav } from "./components/GlassPrimitives";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { trackPageView } from "./lib/analytics";
import LandingAuthPage from "./pages/LandingAuthPage";
import OnboardingPage from "./pages/OnboardingPage";
import PaceStudioPage from "./pages/PaceStudioPage";
import QuickMovesPage from "./pages/QuickMovesPage";
import TodayPage from "./pages/TodayPage";
import WeightForecastPage from "./pages/WeightForecastPage";

/** The arcade carries its own game engines and artwork, so it is only fetched when someone opens Play. */
const loadPlayPage = () => import("./pages/PlayPage");
// A lazy page remembers a failed download, so Try again swaps in a fresh one that fetches the page again.
let LazyPlayPage = lazy(loadPlayPage);

/** Opt in to the next router major's behaviour; shared so the app and its tests stay warning-free. */
export const ROUTER_FUTURE_FLAGS = { v7_startTransition: true, v7_relativeSplatPath: true } as const;

function SessionLoading() {
  return (
    <main className="page-container">
      <GlassCard className="stack" role="status" aria-live="polite">
        <p className="eyebrow">WalkWise</p>
        <p className="lead">Getting your day ready…</p>
      </GlassCard>
    </main>
  );
}

interface RouteErrorBoundaryProps {
  /** What the page is called, for the friendly message. */
  label: string;
  /** Runs before the page is shown again, for example to fetch a page that failed to download. */
  onRetry?: () => void;
  children: ReactNode;
}

/**
 * Keeps one page's failure (such as a lost connection while its code downloads) inside that page: the nav and the rest
 * of the signed-in app stay up, and a friendly card offers to try again.
 */
export class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  private readonly retry = () => {
    this.props.onRetry?.();
    this.setState({ failed: false });
  };

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page-container">
        <GlassCard className="stack" role="alert">
          <p className="eyebrow">WalkWise</p>
          <h1>{`We couldn't load ${this.props.label} right now.`}</h1>
          <p className="lead">Check your connection, then give it another go. The rest of WalkWise is still right here.</p>
          <div>
            <GlassButton onClick={this.retry}>Try again</GlassButton>
          </div>
        </GlassCard>
      </main>
    );
  }
}

function PlayRoute({ canSaveToLog = true }: { canSaveToLog?: boolean }) {
  const [, setAttempt] = useState(0);
  const retry = useCallback(() => {
    LazyPlayPage = lazy(loadPlayPage);
    setAttempt((attempt) => attempt + 1);
  }, []);

  return (
    <RouteErrorBoundary label="Play" onRetry={retry}>
      <Suspense fallback={<SessionLoading />}>
        <LazyPlayPage canSaveToLog={canSaveToLog} />
      </Suspense>
    </RouteErrorBoundary>
  );
}

/** Where a person belongs right now: sign in, finish setup, or their daily plan. */
function homePathFor(user: { has_profile: boolean } | null): string {
  if (!user) return "/auth";
  return user.has_profile ? "/today" : "/onboarding";
}

function HomeRedirect() {
  const { user, isLoading } = useAuth();
  if (isLoading) return <SessionLoading />;
  return <Navigate to={homePathFor(user)} replace />;
}

/** The sign-in page is only for visitors; members are sent on to where they left off. */
function GuestOnly({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <SessionLoading />;
  if (user) return <Navigate to={homePathFor(user)} replace />;
  return children;
}

/** Until a profile exists there is nowhere to go yet, so the bar shows only the brand and a way out. */
function SetupBar({ onSignOut }: { onSignOut: () => void }) {
  return (
    <header className="glass-pill-nav-wrap">
      <div className="glass-pill-nav">
        <Link to="/onboarding" className="glass-brand">
          <span className="glass-brand-mark" aria-hidden="true">
            <Footprints size={18} strokeWidth={2.4} />
          </span>
          <span className="glass-brand-word">WalkWise</span>
        </Link>
        <button type="button" className="glass-nav-signout" onClick={onSignOut}>
          <LogOut size={18} strokeWidth={2.2} aria-hidden="true" />
          <span>Sign Out</span>
        </button>
      </div>
    </header>
  );
}

/** Minimal bar for guests jumping straight into Play without signing in. */
function GuestPlayBar() {
  return (
    <header className="glass-pill-nav-wrap">
      <div className="glass-pill-nav">
        <Link to="/auth" className="glass-brand">
          <span className="glass-brand-mark" aria-hidden="true">
            <Footprints size={18} strokeWidth={2.4} />
          </span>
          <span className="glass-brand-word">WalkWise</span>
        </Link>
        <Link to="/auth" className="glass-nav-signout">
          <span>Sign In</span>
        </Link>
      </div>
    </header>
  );
}

/** Play is open to everyone without signing in; signed-in members with a profile can also save rounds to their log. */
function PublicPlayRoute() {
  const { user, isLoading, logout } = useAuth();
  if (isLoading) return <SessionLoading />;
  if (user?.has_profile) {
    return (
      <>
        <GlassNav email={user.email} onSignOut={logout} />
        <PlayRoute canSaveToLog />
      </>
    );
  }
  if (user) {
    return (
      <>
        <SetupBar onSignOut={logout} />
        <PlayRoute canSaveToLog={false} />
      </>
    );
  }
  return (
    <>
      <GuestPlayBar />
      <PlayRoute canSaveToLog={false} />
    </>
  );
}

/** Signed-in area: visitors go to /auth; the floating nav frames every page inside. */
function ProtectedRoute() {
  const { user, isLoading, logout } = useAuth();
  if (isLoading) return <SessionLoading />;
  if (!user) return <Navigate to="/auth" replace />;

  return (
    <>
      {user.has_profile ? <GlassNav email={user.email} onSignOut={logout} /> : <SetupBar onSignOut={logout} />}
      <Outlet />
    </>
  );
}

/** Pages that need a profile send new members to finish onboarding first. */
function OnboardedRoute() {
  const { user } = useAuth();
  if (!user?.has_profile) return <Navigate to="/onboarding" replace />;
  return <Outlet />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route
        path="/auth"
        element={
          <GuestOnly>
            <LandingAuthPage />
          </GuestOnly>
        }
      />
      <Route path="/play" element={<PublicPlayRoute />} />
      <Route element={<ProtectedRoute />}>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route element={<OnboardedRoute />}>
          <Route path="/today" element={<TodayPage />} />
          <Route path="/pace" element={<PaceStudioPage />} />
          <Route path="/moves" element={<QuickMovesPage />} />
          <Route path="/weight" element={<WeightForecastPage />} />
        </Route>
      </Route>
      <Route path="*" element={<HomeRedirect />} />
    </Routes>
  );
}

function AnalyticsPageTracker() {
  const { pathname } = useLocation();
  useEffect(() => {
    trackPageView(pathname);
  }, [pathname]);
  return null;
}

/** Expects to be rendered inside a router (BrowserRouter in main.tsx, MemoryRouter in tests). */
export default function App() {
  return (
    <AuthProvider>
      <AnalyticsPageTracker />
      <AuroraShell>
        <AppRoutes />
      </AuroraShell>
    </AuthProvider>
  );
}
