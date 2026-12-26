import { useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { useAuth } from "../auth/AuthContext";

// The seeded accounts of this demo build, listed so a reviewer can sign in as
// any role in one click. They are the same accounts as in the README.
const DEMO_PASSWORD = "portal-demo-1";
const DEMO_ACCOUNTS = [
  { email: "buyer@portal.test", label: "Buyer" },
  { email: "manager@portal.test", label: "Manager" },
  { email: "aster@supplier.test", label: "Supplier, Aster Castings" },
  { email: "borealis@supplier.test", label: "Supplier, Borealis Forge" },
  { email: "cobalt@supplier.test", label: "Supplier, Cobalt Precision" },
  { email: "delta@supplier.test", label: "Supplier, Delta Stampings" },
];

export function SignInPage() {
  const { user, signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/rfqs" replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
      setBusy(false);
    }
  }

  return (
    <div className="signin">
      <div className="signin-box">
        <div className="signin-brand">Supplier Portal</div>
        <div className="panel">
          <form className="panel-body" onSubmit={submit}>
            <h1 className="signin-title">Sign in</h1>
            {error && (
              <div className="alert alert-danger" role="alert">
                {error}
              </div>
            )}
            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                className="input"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                className="input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
              {busy ? "Signing in" : "Sign in"}
            </button>
          </form>
        </div>

        <div className="demo-accounts">
          <h2>Demo accounts</h2>
          <p>Select an account to fill in the form.</p>
          <div className="panel">
            {DEMO_ACCOUNTS.map((account) => (
              <button
                key={account.email}
                type="button"
                className="demo-row"
                onClick={() => {
                  setEmail(account.email);
                  setPassword(DEMO_PASSWORD);
                  setError(null);
                }}
              >
                <span>{account.email}</span>
                <span>{account.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
