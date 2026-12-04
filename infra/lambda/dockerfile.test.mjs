// The API image must hold every workspace package the API imports at run time, or it crashes on start with
// ERR_MODULE_NOT_FOUND (npm links node_modules/@locksmith/* to packages/* that the runtime stage must copy).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const json = (rel) => JSON.parse(readFileSync(new URL(rel, root), "utf8"));

/** Workspace package name -> its folder under the repo root. */
const workspaces = new Map(
  readdirSync(new URL("packages/", root), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => {
      try {
        return [[json(`packages/${d.name}/package.json`).name, `packages/${d.name}`]];
      } catch {
        return [];
      }
    }),
);

/** The workspace packages `pkg` needs at run time, transitively. */
function runtimeWorkspaces(pkg, seen = new Set()) {
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    const dir = workspaces.get(dep);
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    runtimeWorkspaces(json(`${dir}/package.json`), seen);
  }
  return seen;
}

test("the API image copies every workspace package the API depends on", () => {
  const dockerfile = readFileSync(new URL("infra/lambda/Dockerfile", root), "utf8");
  const needed = [...runtimeWorkspaces(json("apps/api/package.json"))].sort();
  assert.ok(needed.length > 0);
  for (const dir of needed) {
    assert.ok(
      dockerfile.includes(`COPY --from=node /app/${dir} /app/${dir}`),
      `infra/lambda/Dockerfile must copy ${dir} into the runtime stage`,
    );
  }
});
