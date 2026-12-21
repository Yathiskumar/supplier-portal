import { Navigate, Outlet, Route, Routes } from "react-router";
import { useAuth } from "./auth/AuthContext";
import { AppShell } from "./components/AppShell";
import { NewRfqPage } from "./pages/NewRfqPage";
import { RfqListPage } from "./pages/RfqListPage";
import { RfqPage } from "./pages/RfqPage";
import { SignInPage } from "./pages/SignInPage";

// Pages inside this route need a signed-in user. Anyone else goes to sign-in.
// This only decides what the browser shows: the real access rules are in the API.
function RequireSignIn() {
  const { user } = useAuth();
  return user ? <Outlet /> : <Navigate to="/sign-in" replace />;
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
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/rfqs" replace />} />
    </Routes>
  );
}
