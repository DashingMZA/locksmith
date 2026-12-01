// Keycloak serves this bundle on its login pages and sets window.kcContext; outside Keycloak there is nothing to show.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";
import { KcPage } from "./kc.gen";

createRoot(document.getElementById("root")!).render(
  <StrictMode>{window.kcContext ? <KcPage kcContext={window.kcContext} /> : <p>No Keycloak context.</p>}</StrictMode>,
);
