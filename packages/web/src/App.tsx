import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Loader } from "@mantine/core";
import { RequireAuth, RequirePermission } from "./components/guards";
import { Shell } from "./components/Shell";
import { Login } from "./pages/Login";
import { Overview } from "./pages/Overview";
// Cytoscape is large, so the diagram page loads on demand.
const Diagram = lazy(() => import("./pages/Diagram").then((m) => ({ default: m.Diagram })));
import { Threats } from "./pages/Threats";
import { Risk } from "./pages/Risk";
import { Controls } from "./pages/Controls";
import { Review } from "./pages/Review";
import { Reports } from "./pages/Reports";
import { Admin } from "./pages/Admin";

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Overview />} />
      <Route path="/diagram" element={<Suspense fallback={<Loader />}><Diagram /></Suspense>} />
      <Route path="/threats" element={<Threats />} />
      <Route path="/risk" element={<Risk />} />
      <Route path="/controls" element={<Controls />} />
      <Route path="/review" element={<Review />} />
      <Route path="/reports" element={<Reports />} />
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
