import test from "node:test";
import assert from "node:assert/strict";
import {
  mapRiwayahCodeToMushafId,
  resolveRiwayahCompatibility,
} from "./audio-riwayah-core.ts";

test("mapRiwayahCodeToMushafId maps known riwayat and returns null for unknown", () => {
  assert.equal(mapRiwayahCodeToMushafId("hafs_an_asim"), "hafs");
  assert.equal(mapRiwayahCodeToMushafId("warsh_an_nafi"), "warsh_madani");
  assert.equal(mapRiwayahCodeToMushafId("qaloon_an_nafi"), "qalon_madani");
  assert.equal(mapRiwayahCodeToMushafId("qalun_an_nafi"), "qalon_madani");
  assert.equal(mapRiwayahCodeToMushafId("duri_an_abu_amr"), "douri_madani");
  assert.equal(mapRiwayahCodeToMushafId("shubah_an_asim"), "shubah_madani");
  assert.equal(mapRiwayahCodeToMushafId("ad_douri_an_abi_amr"), "douri_madani");
  assert.equal(mapRiwayahCodeToMushafId("khalaf_an_hamzah"), null);
});

test("resolveRiwayahCompatibility handles already_matching, auto_switch, prompt_download, and stay_unsupported", () => {
  assert.equal(
    resolveRiwayahCompatibility("hafs_an_asim", "hafs", ["hafs"], ["hafs"]).action,
    "already_matching",
  );
  assert.equal(
    resolveRiwayahCompatibility(
      "warsh_an_nafi",
      "hafs",
      ["hafs", "warsh_madani"],
      ["hafs", "warsh_madani"],
    ).action,
    "auto_switch",
  );
  assert.equal(
    resolveRiwayahCompatibility(
      "warsh_an_nafi",
      "hafs",
      ["hafs"],
      ["hafs", "warsh_madani"],
    ).action,
    "prompt_download",
  );
  assert.equal(
    resolveRiwayahCompatibility("khalaf_an_hamzah", "hafs", ["hafs"], ["hafs"])
      .action,
    "stay_unsupported",
  );
});
