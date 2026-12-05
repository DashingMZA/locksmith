# The dev console's API as one AWS Lambda container image (arm64): the Rust API and the Rust core behind
# infra/lambda/supervisor.mjs, served through the Lambda Web Adapter. Build context: the repository root.
#   docker buildx build --platform linux/arm64 -f infra/lambda/Dockerfile -t locksmith-console-api .
# Nothing secret is in the image: the supervisor reads its secrets from SSM at start.
# The same image is the deploy-time migration function with CONSOLE_MODE=migrate (see supervisor.mjs).

# Lambda Web Adapter: turns each invocation into an HTTP request to the supervisor's port.
ARG LWA_IMAGE=public.ecr.aws/awsguru/aws-lambda-adapter:0.9.1
FROM ${LWA_IMAGE} AS lwa

FROM rust:1.100.0-slim-bookworm AS rust
ENV RUSTUP_TOOLCHAIN=1.100.0
WORKDIR /src
COPY . .
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then \
      export SSL_CERT_FILE=/run/secrets/extra_ca CARGO_HTTP_CAINFO=/run/secrets/extra_ca CURL_CA_BUNDLE=/run/secrets/extra_ca; \
    fi; \
    cargo build --release --locked -p ls-control-plane --bin locksmith-api --bin locksmith-migrate -p ls-core-service --bin locksmith-core

FROM node:24.12.0-bookworm-slim
COPY --from=lwa /lambda-adapter /opt/extensions/lambda-adapter
COPY --from=rust /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=rust /src/target/release/locksmith-api /usr/local/bin/locksmith-api
COPY --from=rust /src/target/release/locksmith-core /usr/local/bin/locksmith-core
# Run only by the deploy-time migrate mode (CONSOLE_MODE=migrate in supervisor.mjs), never by the serving function.
COPY --from=rust /src/target/release/locksmith-migrate /usr/local/bin/locksmith-migrate
# psql: the migrate mode sets the database roles' passwords with it. Node runs the supervisor, which needs no package.
RUN apt-get update -q && apt-get install -y -q --no-install-recommends postgresql-client && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY infra/lambda/supervisor.mjs infra/lambda/supervisor.mjs
# The CA for Aurora's TLS certificates (not in the public trust stores): every database URL verifies against it.
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/certs/rds-global-bundle.pem
ENV AWS_LWA_PORT=8000 \
    AWS_LWA_READINESS_CHECK_PATH=/_lambda/ready \
    AWS_LWA_ASYNC_INIT=true
USER node
CMD ["node", "infra/lambda/supervisor.mjs"]
