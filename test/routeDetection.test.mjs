import { test } from "node:test";
import assert from "node:assert/strict";
import { isLikelyHttpRouteCall } from "../out/parser/routeDetection.js";

test("rejects cfg.get config access", () => {
  assert.equal(isLikelyHttpRouteCall("cfg", "GET", "memoryFolder", false), false);
});

test("accepts app.get with path", () => {
  assert.equal(isLikelyHttpRouteCall("app", "GET", "/api/users", true), true);
});

test("rejects app.get without slash path", () => {
  assert.equal(isLikelyHttpRouteCall("app", "GET", "memoryFolder", true), false);
});

test("accepts router.post", () => {
  assert.equal(isLikelyHttpRouteCall("router", "POST", "/claim", true), true);
});
