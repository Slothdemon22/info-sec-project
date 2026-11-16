import { Navigate, Route, Routes } from "react-router-dom";
import { RequireAuth, RequirePermission } from "./components/guards";
import { Shell } from "./components/Shell";
import { Admin } from "./pages/Admin";
import { Login } from "./pages/Login";
import { ModelLayout } from "./pages/ModelLayout";
import { ModelOverview } from "./pages/ModelOverview";
import { Models } from "./pages/Models";

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Models />} />
      <Route path="/models/:modelId" element={<ModelLayout />}>
        <Route index element={<ModelOverview />} />
        <Route path="*" element={<Navigate to=".." relative="path" replace />} />
      </Route>
      {/* The permission check here is a convenience: the server enforces it on every request. */}
      <Route path="/admin" element={<RequirePermission permission="audit:read"><Admin /></RequirePermission>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        path="/*"
        element={
          <RequireAuth>
            <Shell>
              <AppRoutes />
            </Shell>
          </RequireAuth>
        }
      />
    </Routes>
  );
}
