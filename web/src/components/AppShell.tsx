import { Link, NavLink, Outlet } from "react-router";
import { useLiveUpdates } from "../api/live";
import { useAuth } from "../auth/AuthContext";
import { useClock } from "../api/queries";
import { formatDateTime } from "../lib/format";
import { ROLE_LABEL } from "../lib/labels";

// The frame around every signed-in page: the top bar, then the page itself.
export function AppShell() {
  const { user, signOut } = useAuth();
  const clock = useClock();
  useLiveUpdates(!!user);
  if (!user) return null;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            Supplier Portal
          </Link>
          <nav className="nav" aria-label="Main">
            <NavLink to="/rfqs">{user.role === "supplier" ? "Invitations" : "RFQs"}</NavLink>
            {user.role !== "supplier" && <NavLink to="/suppliers">Suppliers</NavLink>}
            {user.role === "manager" && <NavLink to="/audit">Audit log</NavLink>}
            {user.role === "manager" && <NavLink to="/clock">Test clock</NavLink>}
          </nav>
          <div className="topbar-user">
            <div>
              <div className="user-name">{user.name}</div>
              <div className="user-role">{ROLE_LABEL[user.role]}</div>
            </div>
            <button type="button" className="btn" onClick={signOut}>
              Sign out
            </button>
          </div>
        </div>
      </header>
      {/* Shown to everyone while the test clock is moved, so a date that looks wrong is explained. */}
      {clock.data && clock.data.offsetMs !== 0 && (
        <div className="clock-banner" role="status">
          Test clock is on: the portal's time is {formatDateTime(clock.data.now)}.
        </div>
      )}
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
