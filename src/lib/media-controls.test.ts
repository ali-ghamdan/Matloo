import assert from "node:assert/strict";
import test from "node:test";
import {
  MEDIA_CONTROL_ACTIONS,
  MEDIA_CONTROL_EVENT,
  dispatchMediaControlAction,
  parseMediaControlAction,
  shouldHandleMediaControlAction,
} from "./media-controls.ts";

test("media control event and actions match the native bridge contract", () => {
  assert.equal(MEDIA_CONTROL_EVENT, "audio-media-control");
  assert.deepEqual(MEDIA_CONTROL_ACTIONS, [
    "play",
    "pause",
    "toggle",
    "stop",
    "next",
    "previous",
  ]);
  for (const action of MEDIA_CONTROL_ACTIONS) {
    assert.equal(parseMediaControlAction(action), action);
  }
});

test("media control parser rejects malformed and unknown actions", () => {
  for (const value of [null, undefined, 1, {}, "", "PLAY", "seek", "skip"]) {
    assert.equal(parseMediaControlAction(value), null);
  }
});

test("dispatch invokes exactly one mapped handler once", () => {
  const calls: string[] = [];
  const handlers = Object.fromEntries(
    MEDIA_CONTROL_ACTIONS.map((action) => [action, () => calls.push(action)]),
  );

  for (const action of MEDIA_CONTROL_ACTIONS) {
    assert.equal(dispatchMediaControlAction(action, handlers), true);
    assert.deepEqual(calls, MEDIA_CONTROL_ACTIONS.slice(0, calls.length));
  }
  assert.equal(calls.length, MEDIA_CONTROL_ACTIONS.length);
});

test("dispatch ignores unsupported actions and handlers absent from the active player", () => {
  let calls = 0;
  assert.equal(
    dispatchMediaControlAction("next", { play: () => calls++ }),
    false,
  );
  assert.equal(dispatchMediaControlAction("seek", { play: () => calls++ }), false);
  assert.equal(calls, 0);
});


test("only the active player handles transport actions, with Stop allowed while loading", () => {
  for (const status of ["closed", "off", "idle", "error"]) {
    for (const action of MEDIA_CONTROL_ACTIONS) {
      assert.equal(shouldHandleMediaControlAction(status, action), false);
    }
  }
  for (const status of ["playing", "paused"]) {
    for (const action of MEDIA_CONTROL_ACTIONS) {
      assert.equal(shouldHandleMediaControlAction(status, action), true);
    }
  }
  assert.equal(shouldHandleMediaControlAction("loading", "stop"), true);
  for (const action of MEDIA_CONTROL_ACTIONS.filter((item) => item !== "stop")) {
    assert.equal(shouldHandleMediaControlAction("loading", action), false);
  }
  assert.equal(shouldHandleMediaControlAction("playing", "seek"), false);
});
