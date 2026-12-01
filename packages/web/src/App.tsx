import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Loader } from "@mantine/core";
import { FullPageLoader, RequireAuth, RequirePermission } from "./components/guards";
import { useAuth } from "./auth";
import { Shell } from "./components/Shell";
import { Admin } from "./pages/Admin";
import { Catalogue } from "./pages/Catalogue";
import { Controls } from "./pages/Controls";
import { Landing } from "./pages/Landing";
import { Login } from "./pages/Login";
import { NotFound } from "./pages/NotFound";
import { Register } from "./pages/Register";
import { ModelLayout } from "./pages/ModelLayout";
import { ModelOverview } from "./pages/ModelOverview";
import { ModelReports } from "./pages/ModelReports";
import { ModelReview } from "./pages/ModelReview";
import { Models } from "./pages/Models";
import { Reviews } from "./pages/Reviews";
import { Risk } from "./pages/Risk";
import { Threats } from "./pages/Threats";
// Cytoscape is large, so the diagram page loads on demand.
const Diagram = lazy(() => import("./pages/Diagram").then((m) => ({ default: m.Diagram })));

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Models />} />
      <Route path="/models/:modelId" element={<ModelLayout />}>
        <Route index element={<ModelOverview />} />
        <Route path="diagram" element={<Suspense fallback={<Loader />}><Diagram /></Suspense>} />
        <Route path="catalogue" element={<Catalogue />} />
        <Route path="threats" element={<Threats />} />
        <Route path="risk" element={<Risk />} />
        <Route path="controls" element={<Controls />} />
        <Route path="review" element={<ModelReview />} />
        <Route path="reports" element={<ModelReports />} />
        <Route path="*" element={<Navigate to=".." relative="path" replace />} />
      </Route>
      <Route path="/reviews" element={<Reviews />} />
      {/* The permission check here is a convenience: the server enforces it on every request. */}
      <Route path="/admin" element={<RequirePermission permission="audit:read"><Admin /></RequirePermission>} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

/** The front page for visitors who are not signed in; everyone else gets the app as before. */
function AppGate() {
  const { status } = useAuth();
  const { pathname } = useLocation();
  if (pathname === "/" && status === "loading") return <FullPageLoader />;
  if (pathname === "/" && status === "signedOut") return <Landing />;
  return (
    <RequireAuth>
      <Shell>
        <AppRoutes />
      </Shell>
    </RequireAuth>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/welcome" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/*" element={<AppGate />} />
    </Routes>
  );
}
