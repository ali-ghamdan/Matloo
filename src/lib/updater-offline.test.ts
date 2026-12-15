import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const hookSource = readFileSync(
  new URL("../hooks/useAppUpdater.ts", import.meta.url),
  "utf8",
);

test("updater hook performs no launch-time network check", () => {
  assert.ok(
    !hookSource.includes("BACKGROUND_CHECK_DELAY_MS"),
    "startup background-check delay must not exist",
  );
  assert.ok(
    !hookSource.includes("setTimeout"),
    "updater hook must not schedule a startup check",
  );
  assert.ok(
    !hookSource.includes("Silent background check"),
    "silent startup check comment/effect must be removed",
  );
  const checkCalls = hookSource.match(/check\(\)/g) ?? [];
  assert.equal(
    checkCalls.length,
    1,
    "check() must only be called from the manual checkForUpdates path",
  );
  assert.ok(
    hookSource.includes("getVersion()"),
    "local version lookup must be retained",
  );
});
