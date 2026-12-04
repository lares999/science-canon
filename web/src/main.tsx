import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { reloadForStaleChunk } from "./components/ErrorBoundary";
import "./styles.css";

// a lazy chunk (or its CSS) vanished because a new deployment replaced the hashed files while this tab was open:
// reload once into the current version instead of breaking the page (the ErrorBoundary catches the rest)
window.addEventListener("vite:preloadError", (e) => {
  if (reloadForStaleChunk()) e.preventDefault();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
