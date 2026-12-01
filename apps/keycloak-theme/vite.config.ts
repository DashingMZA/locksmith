import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { keycloakify } from "keycloakify/vite-plugin";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    keycloakify({
      themeName: "locksmith",
      accountThemeImplementation: "none",
      // Keycloak 26 only (infra/compose); one jar, picked up from /opt/keycloak/providers.
      keycloakVersionTargets: { "22-to-25": false, "all-other-versions": "locksmith-keycloak-theme.jar" },
    }),
  ],
});
