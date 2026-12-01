# infra/

Infrastructure as code and deployment packaging. No secrets committed here.

| Path | Contents |
|---|---|
| `compose/` | The local stack (`just up`) |
| `lambda/` | The dev console's API as one AWS Lambda container image: the Rust control plane, the Rust core and the NestJS API behind `supervisor.mjs` and the Lambda Web Adapter. Tests: `node --test infra/lambda/*.test.mjs` (part of `just test-web`). Deployments and the AWS resources live in the private `locksmith-cloud` repo; this repo has no deploy workflow |

AWS infrastructure (OpenTofu) lives in the private `locksmith-cloud` repository, never here.
