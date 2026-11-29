# Local dev image for the core service (build context: the repository root).
# `docker compose -f infra/compose/compose.yaml build core`
FROM rust:1.100.0-slim-bookworm AS build
ENV RUSTUP_TOOLCHAIN=1.100.0
WORKDIR /src
COPY . .
# Behind a TLS-intercepting proxy, `just up` passes its CA as the `extra_ca` BuildKit secret (never stored in a layer).
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then \
      export SSL_CERT_FILE=/run/secrets/extra_ca CARGO_HTTP_CAINFO=/run/secrets/extra_ca CURL_CA_BUNDLE=/run/secrets/extra_ca; \
    fi; \
    cargo build --release -p ls-core-service --bin locksmith-core

FROM debian:bookworm-slim
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN useradd --system --uid 10001 core
COPY --from=build /src/target/release/locksmith-core /usr/local/bin/locksmith-core
USER core
ENTRYPOINT ["/usr/local/bin/locksmith-core"]
