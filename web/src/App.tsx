import { Navigate, Outlet, Route, Routes } from "react-router";
import { useAuth } from "./auth/AuthContext";
import { AppShell } from "./components/AppShell";
import { AuditPage } from "./pages/AuditPage";
import { ClockPage } from "./pages/ClockPage";
import { NewRfqPage } from "./pages/NewRfqPage";
import { RfqListPage } from "./pages/RfqListPage";
import { RfqPage } from "./pages/RfqPage";
import { SignInPage } from "./pages/SignInPage";
import { SuppliersPage } from "./pages/SuppliersPage";

// Pages inside this route need a signed-in user. Anyone else goes to sign-in.
// This only decides what the browser shows: the real access rules are in the API.
function RequireSignIn() {
  const { user } = useAuth();
  return user ? <Outlet /> : <Navigate to="/sign-in" replace />;
}

// Pages for the buyer and the manager. A supplier who types the address is
// sent back to its invitations; the API would refuse the data anyway.
function StaffOnly() {
  const { user } = useAuth();
  return user && user.role !== "supplier" ? <Outlet /> : <Navigate to="/rfqs" replace />;
}

function ManagerOnly() {
  const { user } = useAuth();
  return user?.role === "manager" ? <Outlet /> : <Navigate to="/rfqs" replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route element={<RequireSignIn />}>
        <Route element={<AppShell />}>
          <Route path="/rfqs" element={<RfqListPage />} />
          <Route path="/rfqs/new" element={<NewRfqPage />} />
          <Route path="/rfqs/:id" element={<RfqPage />} />
          <Route element={<StaffOnly />}>
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Route>
          <Route element={<ManagerOnly />}>
            <Route path="/audit" element={<AuditPage />} />
            <Route path="/clock" element={<ClockPage />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/rfqs" replace />} />
    </Routes>
  );
}
