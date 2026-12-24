import assert from "node:assert/strict";
import test from "node:test";
import { isNativeSessionFailure } from "./tasmee-session-recovery.ts";

test("native SDK error ends are not eligible for post-take scoring", () => {
  assert.equal(isNativeSessionFailure({ reason: "error" }), true);
  assert.equal(
    isNativeSessionFailure({ reason: "interrupted", code: "microphone_unavailable" }),
    true,
  );
  assert.equal(isNativeSessionFailure({ reason: "error", code: null }), true);
});

test("normal pause, silence, background and limit ends remain reviewable partial takes", () => {
  for (const reason of ["silence", "background", "hidden", "interrupted", "source_end", "limit"]) {
    assert.equal(isNativeSessionFailure({ reason }), false, reason);
  }
  assert.equal(isNativeSessionFailure(null), false);
  assert.equal(isNativeSessionFailure(undefined), false);
  assert.equal(isNativeSessionFailure({ reason: "interrupted", code: "  " }), false);
});
