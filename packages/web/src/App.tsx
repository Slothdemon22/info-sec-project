import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Loader } from "@mantine/core";
import { can } from "@policytwin/shared";
import { useAuth } from "./auth";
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

export function App() {
  const { user } = useAuth();
  if (!user) return <Login />;

  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Overview />} />
        <Route path="/diagram" element={<Suspense fallback={<Loader />}><Diagram /></Suspense>} />
        <Route path="/threats" element={<Threats />} />
        <Route path="/risk" element={<Risk />} />
        <Route path="/controls" element={<Controls />} />
        <Route path="/review" element={<Review />} />
        <Route path="/reports" element={<Reports />} />
        {/* UI gating is cosmetic: the server enforces every permission. */}
        <Route path="/admin" element={can(user.role, "audit:read") ? <Admin /> : <Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
