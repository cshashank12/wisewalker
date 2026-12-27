import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import App, { ROUTER_FUTURE_FLAGS } from "./App";
import { initAnalytics } from "./lib/analytics";
import "./theme/glass.css";

initAnalytics();

const container = document.getElementById("root");
if (!container) throw new Error("The page is missing its root element.");

createRoot(container).render(
  <StrictMode>
    <BrowserRouter future={ROUTER_FUTURE_FLAGS}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
