import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./design-system/theme/tokens.css";
import { App } from "./app/App.tsx";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Missing #root mount container");
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
