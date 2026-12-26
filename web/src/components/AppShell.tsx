import { Link, NavLink, Outlet } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { ROLE_LABEL } from "../lib/labels";

// The frame around every signed-in page: the top bar, then the page itself.
export function AppShell() {
  const { user, signOut } = useAuth();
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
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
