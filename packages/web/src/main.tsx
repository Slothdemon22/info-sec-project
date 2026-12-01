import "@carrot-kpi/switzer-font/latin-400.css";
import "@carrot-kpi/switzer-font/latin-500.css";
import "@carrot-kpi/switzer-font/latin-600.css";
import "@carrot-kpi/switzer-font/latin-700.css";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "./site/site.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { App } from "./App";
import { AuthProvider } from "./auth";
import { cssVariablesResolver, theme } from "./theme";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="light" forceColorScheme="light">
      <Notifications position="top-right" />
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </MantineProvider>
  </StrictMode>,
);
