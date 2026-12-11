export type RiwayahSwitchAction =
  | "already_matching"
  | "auto_switch"
  | "prompt_download"
  | "stay_unsupported";

export interface RiwayahCompatibilityResult {
  readonly targetMushafId: string | null;
  readonly action: RiwayahSwitchAction;
}

const RIWAYAH_CODE_TO_MUSHAF_ID: Readonly<Record<string, string>> = {
  hafs_an_asim: "hafs",
  hafs: "hafs",
  warsh_an_nafi: "warsh_madani",
  warsh: "warsh_madani",
  qaloon_an_nafi: "qalon_madani",
  qalun_an_nafi: "qalon_madani",
  qalon_an_nafi: "qalon_madani",
  qaloon: "qalon_madani",
  qalun: "qalon_madani",
  shubah_an_asim: "shubah_madani",
  shubah: "shubah_madani",
  ad_douri_an_abi_amr: "douri_madani",
  douri_an_abi_amr: "douri_madani",
  duri_an_abu_amr: "douri_madani",
  douri_an_abu_amr: "douri_madani",
  douri: "douri_madani",
  duri: "douri_madani",
};

export function mapRiwayahCodeToMushafId(riwayahCode: string): string | null {
  const normalized = riwayahCode.trim().toLowerCase().replace(/-/g, "_");
  if (normalized in RIWAYAH_CODE_TO_MUSHAF_ID) {
    return RIWAYAH_CODE_TO_MUSHAF_ID[normalized];
  }
  if (normalized.startsWith("hafs")) return "hafs";
  if (normalized.startsWith("warsh")) return "warsh_madani";
  if (normalized.startsWith("qaloon") || normalized.startsWith("qalun") || normalized.startsWith("qalon")) {
    return "qalon_madani";
  }
  if (normalized.startsWith("shubah")) return "shubah_madani";
  if (
    normalized.includes("douri_an_abi_amr") ||
    normalized.includes("duri_an_abi_amr") ||
    normalized.includes("duri_an_abu_amr") ||
    normalized.includes("douri_an_abu_amr")
  ) {
    return "douri_madani";
  }
  return null;
}

export function isHafsRiwayahCode(riwayahCode: string): boolean {
  return mapRiwayahCodeToMushafId(riwayahCode) === "hafs";
}

export function resolveRiwayahCompatibility(
  recitationRiwayahCode: string,
  activeMushafId: string,
  installedMushafIds: readonly string[],
  availableManifestMushafIds: readonly string[],
): RiwayahCompatibilityResult {
  const targetMushafId = mapRiwayahCodeToMushafId(recitationRiwayahCode);
  if (!targetMushafId) {
    return { targetMushafId: null, action: "stay_unsupported" };
  }
  if (targetMushafId === activeMushafId) {
    return { targetMushafId, action: "already_matching" };
  }
  if (installedMushafIds.includes(targetMushafId)) {
    return { targetMushafId, action: "auto_switch" };
  }
  if (availableManifestMushafIds.includes(targetMushafId)) {
    return { targetMushafId, action: "prompt_download" };
  }
  return { targetMushafId, action: "stay_unsupported" };
}
