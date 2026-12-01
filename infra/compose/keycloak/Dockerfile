# Local dev Keycloak with the Locksmith login theme (apps/keycloak-theme) baked in. Build context: the repository root.
# `docker compose -f infra/compose/compose.yaml build keycloak`
ARG KEYCLOAK_IMAGE=keycloak/keycloak:26.8.2
FROM node:24-bookworm-slim AS theme
# Keycloakify packages the theme jar with Maven.
RUN apt-get update && apt-get install -y --no-install-recommends maven && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY . .
# Behind a TLS-intercepting proxy, `just up` passes its CA as the `extra_ca` BuildKit secret (never stored in a layer).
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    npm ci --ignore-scripts --no-audit --no-fund \
    && npm run build -w @locksmith-hq/ui \
    && npm run build-keycloak-theme -w @locksmith/keycloak-theme

FROM ${KEYCLOAK_IMAGE}
COPY --from=theme /src/apps/keycloak-theme/dist_keycloak/locksmith-keycloak-theme.jar /opt/keycloak/providers/
