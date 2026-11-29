// The Locksmith web console. This is the product's UI and where its work continues. Served by `vite` at /.
// With VITE_API_URL set it reads the control plane (./live.ts), as the person who signs in at VITE_OIDC_ISSUER
// (client VITE_OIDC_CLIENT_ID), or, with no issuer, as the organization in VITE_DEV_ORG (dev auth only).
// Without VITE_API_URL it runs on the sample data in ./data.ts.
// VITE_API_URL=/ means this origin: `vite` proxies /v1 to the API (vite.config.ts).
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@locksmith/control-plane-client";
import { Alert, AlertDescription, AlertTitle } from "@locksmith-hq/ui/alert";
import "../app.css";
import "./kit-compat.css";
import "./console.css";
import { signIn } from "./auth";
import { load } from "./live";

const root = createRoot(document.getElementById("root")!);
const url: string | undefined = import.meta.env.VITE_API_URL;
const org: string | undefined = import.meta.env.VITE_DEV_ORG;
const issuer: string | undefined = import.meta.env.VITE_OIDC_ISSUER;
const clientId: string | undefined = import.meta.env.VITE_OIDC_CLIENT_ID;

try {
  if (url !== undefined && issuer && clientId) {
    const who = await signIn(issuer, clientId, import.meta.env.VITE_OIDC_HOSTED_DOMAIN);
    const api = createClient("", url.replace(/\/$/, ""), who.token);
    await api.signIn();
    await load(api, "current", who);
  } else if (url !== undefined && org) await load(createClient(org, url.replace(/\/$/, "")), org);
  // Imported after the load: the console's stores copy ./data when their modules are first evaluated.
  const { Console } = await import("./Console");
  // Paid pages register themselves when a build has them. This folder is git-ignored and empty in the open build.
  await Promise.all(Object.values(import.meta.glob("./paid/*.tsx")).map((page) => page()));
  root.render(
    <StrictMode>
      <Console />
    </StrictMode>,
  );
} catch (e) {
  // Never fall back to sample data here: it would look like the organization's own.
  root.render(
    <Alert variant="destructive" className="m-6 w-auto">
      <AlertTitle>The console could not read the control plane</AlertTitle>
      <AlertDescription>{e instanceof Error ? e.message : String(e)}</AlertDescription>
    </Alert>,
  );
}
