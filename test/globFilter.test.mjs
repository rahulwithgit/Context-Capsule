import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesScanScope, compileGlobs } from "../out/utils/globFilter.js";

const root = "/workspace";

test("exclude bench paths", () => {
  assert.equal(
    matchesScanScope("/workspace/bun/bench/foo.js", root, [], ["**/bench/**"]),
    false,
  );
});

test("include allow-list", () => {
  assert.equal(
    matchesScanScope("/workspace/contextCapsule/src/a.ts", root, ["contextCapsule/**"], []),
    true,
  );
  assert.equal(matchesScanScope("/workspace/bun/foo.js", root, ["contextCapsule/**"], []), false);
});

test("compileGlobs matches nested", () => {
  const p = compileGlobs(["src/**"]);
  assert.ok(p.some((r) => r.test("src/foo/bar.ts")));
});
