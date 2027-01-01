import { LAYER, Sel, type QvpPage, type QvpTajweed } from "@quran.ws/engine";
import darAlMaarifaQtdUrl from "@quran.ws/tajweed-schemes/draws/dar-al-maarifa?url";
import { clampMushafPage, getQuranEngine } from "@/lib/quran-engine";
import {
  getQiraatLegend,
  getQiraatRiwayahForMushaf,
  getQiraatWordRules,
  mapBaseLetterRangeToCodePoints,
} from "@/lib/qiraat-tajweed";
import {
  readResourcePageLetters,
  readResourcePageWords,
} from "@/lib/ipc";
import { computeTajweedWordStarts, detectSilentJoiningSpans } from "@/lib/quran-tajweed-offsets";
import type { TajweedSchemeId } from "@/lib/tajweed-settings";

export { computeTajweedWordStarts };

interface TajweedAnnotationsFile {
  readonly ruleIds: readonly string[];
  readonly spans: Readonly<
    Record<string, ReadonlyArray<readonly [number, number, number, number?, number?]>>
  >;
}

export interface TajweedFamilyDef {
  readonly id: string;
  readonly labelAr: string;
  readonly descriptionAr: string;
  readonly lightColor: string;
  readonly darkColor: string;
  readonly sepiaColor?: string;
  readonly prefixes: readonly string[];
  readonly verbosityTier: 1 | 2 | 3;
  /** Unique non-color visual cue rendered alongside the family color swatch. */
  readonly cueSymbol: string;
  /** Accessible Arabic label describing the non-color cue. */
  readonly cueLabelAr: string;
}

/**
 * Official `quran-ws/quran-tajweed` + `quranpedia.net` rule families and colors,
 * with brightened dark-theme variants and verbosity tiers (1 = essential,
 * 2 = intermediate, 3 = full).
 */
export const TAJWEED_FAMILIES: readonly TajweedFamilyDef[] = [
  {
    id: "ghn",
    labelAr: "غنّة",
    descriptionAr: "صوت أنفي يخرج من الخيشوم بمقدار حركتين في النون والميم المشددتين",
    lightColor: "#FF7E1E",
    darkColor: "#FF9442",
    sepiaColor: "#09611A",
    prefixes: ["noon-mushaddadah", "meem-mushaddadah"],
    verbosityTier: 1,
    cueSymbol: "●",
    cueLabelAr: "علامة: نقطة ممتلئة",
  },
  {
    id: "qlq",
    labelAr: "قلقلة",
    descriptionAr: "اضطراب الحرف الساكن عند النطق به في حروف (قطب جد)",
    lightColor: "#DD0008",
    darkColor: "#F85149",
    sepiaColor: "#165C76",
    prefixes: ["qalqalah-"],
    verbosityTier: 1,
    cueSymbol: "▲",
    cueLabelAr: "علامة: مثلث",
  },
  {
    id: "idgh_ghn",
    labelAr: "إدغام بغنّة",
    descriptionAr: "إدخال النون الساكنة أو التنوين في حروف (ينمو) مع غنّة حركتين",
    lightColor: "#169200",
    darkColor: "#3FB950",
    sepiaColor: "#09611A",
    prefixes: ["idgham-bi-ghunnah"],
    verbosityTier: 2,
    cueSymbol: "◆",
    cueLabelAr: "علامة: معيّن ممتلئ",
  },
  {
    id: "idgh_w_ghn",
    labelAr: "إدغام بغير غنّة",
    descriptionAr: "إدخال النون الساكنة أو التنوين في اللام والراء دون غنّة",
    lightColor: "#0E6B00",
    darkColor: "#2EA043",
    sepiaColor: "#09611A",
    prefixes: ["idgham-bila-ghunnah"],
    verbosityTier: 2,
    cueSymbol: "◇",
    cueLabelAr: "علامة: معيّن مفرغ",
  },
  {
    id: "iqlb",
    labelAr: "إقلاب",
    descriptionAr: "قلب النون الساكنة أو التنوين ميمًا مخفاة بغنّة عند الباء",
    lightColor: "#26BFFD",
    darkColor: "#38BDF8",
    sepiaColor: "#165C76",
    prefixes: ["iqlab-"],
    verbosityTier: 2,
    cueSymbol: "↻",
    cueLabelAr: "علامة: سهم دائري",
  },
  {
    id: "ikhf",
    labelAr: "إخفاء",
    descriptionAr: "نطق النون الساكنة أو التنوين بحالة وسط بين الإظهار والإدغام مع غنّة",
    lightColor: "#9400A8",
    darkColor: "#D946EF",
    sepiaColor: "#09611A",
    prefixes: ["ikhfa-haqiqi", "ikhfa-ghunnah"],
    verbosityTier: 2,
    cueSymbol: "◐",
    cueLabelAr: "علامة: نصف دائرة",
  },
  {
    id: "ikhf_shfw",
    labelAr: "إخفاء شفوي",
    descriptionAr: "إخفاء الميم الساكنة بغنّة عند لقائها بالباء",
    lightColor: "#D500B7",
    darkColor: "#F472B6",
    sepiaColor: "#09611A",
    prefixes: ["ikhfa-shafawi", "mutajanisain-ikhfa-shafawi"],
    verbosityTier: 3,
    cueSymbol: "◑",
    cueLabelAr: "علامة: نصف دائرة مقابل",
  },
  {
    id: "idghm_shfw",
    labelAr: "إدغام شفوي",
    descriptionAr: "إدغام الميم الساكنة في الميم المتحركة بعدها مع غنّة",
    lightColor: "#58B800",
    darkColor: "#84CC16",
    sepiaColor: "#09611A",
    prefixes: ["idgham-shafawi"],
    verbosityTier: 3,
    cueSymbol: "■",
    cueLabelAr: "علامة: مربع",
  },
  {
    id: "madda_necessary",
    labelAr: "مدّ لازم",
    descriptionAr: "مدّ بمقدار ست حركات لزومًا لوقوع سكون أصلي بعد حرف المدّ",
    lightColor: "#000EBC",
    darkColor: "#6366F1",
    sepiaColor: "#7E0C17",
    prefixes: ["madd-lazim"],
    verbosityTier: 1,
    cueSymbol: "═",
    cueLabelAr: "علامة: خطان متوازيان",
  },
  {
    id: "madda_obligatory",
    labelAr: "مدّ واجب متّصل",
    descriptionAr: "مدّ بمقدار أربع أو خمس حركات لاجتماع حرف المدّ والهمزة في كلمة واحدة",
    lightColor: "#2144C1",
    darkColor: "#60A5FA",
    sepiaColor: "#921B1A",
    prefixes: ["madd-muttasil"],
    verbosityTier: 1,
    cueSymbol: "≈",
    cueLabelAr: "علامة: موجتان",
  },
  {
    id: "madda_permissible",
    labelAr: "مدّ جائز",
    descriptionAr: "مدّ جائز بمقدار حركتين أو أربع أو خمس كالمنفصل والعارض للسكون",
    lightColor: "#4050FF",
    darkColor: "#818CF8",
    sepiaColor: "#933606",
    prefixes: ["madd-munfasil", "madd-arid", "madd-silah-kubra"],
    verbosityTier: 2,
    cueSymbol: "~",
    cueLabelAr: "علامة: موجة",
  },
  {
    id: "madda_normal",
    labelAr: "مدّ طبيعي",
    descriptionAr: "مدّ أصلي بمقدار حركتين لا يتوقف على همز أو سكون",
    lightColor: "#537FFF",
    darkColor: "#93C5FD",
    sepiaColor: "#825318",
    prefixes: ["madd-tabee"],
    verbosityTier: 3,
    cueSymbol: "─",
    cueLabelAr: "علامة: خط مستقيم",
  },
  {
    id: "idgh_mus",
    labelAr: "إدغام متماثلين ومتجانسين",
    descriptionAr: "إدغام حرفين متماثلين أو متجانسين في المخرج عند التقائهما",
    lightColor: "#A1A1A1",
    darkColor: "#9CA3AF",
    sepiaColor: "#71675B",
    prefixes: ["mutamathilain-idgham", "mutajanisain-idgham"],
    verbosityTier: 3,
    cueSymbol: "∷",
    cueLabelAr: "علامة: أربع نقاط",
  },
  {
    id: "tfk",
    labelAr: "تفخيم",
    descriptionAr: "تغليظ الصوت عند النطق بحروف الاستعلاء (خص ضغط قظ) والراء المفخّمة",
    lightColor: "#3B85C2",
    darkColor: "#4EA1E0",
    sepiaColor: "#0A3D80",
    prefixes: ["tafkheem-rank-", "raa-tafkheem"],
    verbosityTier: 2,
    cueSymbol: "▼",
    cueLabelAr: "علامة: مثلث مقلوب",
  },
  {
    id: "slnt",
    labelAr: "حرف يُكتب ولا يُنطق",
    descriptionAr: "همزة الوصل في درج الكلام واللام ا��شمسية المدغمة في الحرف التالي",
    lightColor: "#8B949E",
    darkColor: "#9CA3AF",
    sepiaColor: "#71675B",
    prefixes: [],
    verbosityTier: 3,
    cueSymbol: "○",
    cueLabelAr: "علامة: دائرة مفرغة",
  },
];

export interface DarAlMaarifaLegendFamily extends TajweedFamilyDef {
  readonly classIndices: readonly number[];
}

/**
 * Audited Dar Al-Ma'rifah printed mushaf legend groups mapped to the 21 class
 * indices inside `@quran.ws/tajweed-schemes/draws/dar-al-maarifa.qtd`.
 */
export const DAR_AL_MAARIFA_FAMILIES: readonly DarAlMaarifaLegendFamily[] = [
  {
    id: "madd-lazim",
    labelAr: "مدّ ٦ حركات لزوماً",
    descriptionAr: "مدّ لازم بمقدار ست حركات لزوماً",
    lightColor: "#9A1040",
    darkColor: "#F43F5E",
    sepiaColor: "#7E0C17",
    prefixes: [],
    verbosityTier: 1,
    cueSymbol: "═",
    cueLabelAr: "علامة: خطان متوازيان",
    classIndices: [0],
  },
  {
    id: "madd-wajib",
    labelAr: "مدّ واجب ٤ أو ٥ حركات",
    descriptionAr: "مدّ متصل أو منفصل أو صلة كبرى بمقدار ٤ أو ٥ حركات",
    lightColor: "#FF1F3A",
    darkColor: "#FB7185",
    sepiaColor: "#921B1A",
    prefixes: [],
    verbosityTier: 1,
    cueSymbol: "≈",
    cueLabelAr: "علامة: موجتان",
    classIndices: [1],
  },
  {
    id: "madd-jaiz",
    labelAr: "مدّ ٢ أو ٤ أو ٦ جوازاً",
    descriptionAr: "مدّ عارض للسكون يجوز فيه القصر والتوسط والطول",
    lightColor: "#FF7A1A",
    darkColor: "#FB923C",
    sepiaColor: "#933606",
    prefixes: [],
    verbosityTier: 2,
    cueSymbol: "~",
    cueLabelAr: "علامة: موجة",
    classIndices: [2],
  },
  {
    id: "madd-2",
    labelAr: "مدّ حركتان",
    descriptionAr: "مدّ طبيعي أو صلة صغرى بمقدار حركتين",
    lightColor: "#E8B830",
    darkColor: "#FACC15",
    sepiaColor: "#825318",
    prefixes: [],
    verbosityTier: 3,
    cueSymbol: "─",
    cueLabelAr: "علامة: خط مستقيم",
    classIndices: [3, 4, 6],
  },
  {
    id: "idgham-silent",
    labelAr: "إدغام، وما لا يُلفَظ",
    descriptionAr: "الحروف المدغمة أو المكتوبة التي لا تُلفظ عند الوصل",
    lightColor: "#A5A3A4",
    darkColor: "#9CA3AF",
    sepiaColor: "#71675B",
    prefixes: [],
    verbosityTier: 2,
    cueSymbol: "○",
    cueLabelAr: "علامة: دائرة مفرغة",
    classIndices: [5, 7, 8, 9, 15, 10, 11, 12],
  },
  {
    id: "ghunnah-ikhfa",
    labelAr: "إخفاء، ومواقع الغُنَّة (حركتان)",
    descriptionAr: "الإخفاء ومواقع الغنّة بمقدار حركتين",
    lightColor: "#5E996E",
    darkColor: "#4ADE80",
    sepiaColor: "#09611A",
    prefixes: [],
    verbosityTier: 1,
    cueSymbol: "●",
    cueLabelAr: "علامة: نقطة ممتلئة",
    classIndices: [13, 14, 16, 19, 20],
  },
  {
    id: "raa-tafkheem",
    labelAr: "تفخيم الراء",
    descriptionAr: "الراء المفخّمة",
    lightColor: "#264F86",
    darkColor: "#60A5FA",
    sepiaColor: "#0A3D80",
    prefixes: [],
    verbosityTier: 2,
    cueSymbol: "▼",
    cueLabelAr: "علامة: مثلث مقلوب",
    classIndices: [17],
  },
  {
    id: "qalqalah",
    labelAr: "قلقلة",
    descriptionAr: "اضطراب الحرف الساكن في حروف (قطب جد)",
    lightColor: "#12A8F0",
    darkColor: "#38BDF8",
    sepiaColor: "#165C76",
    prefixes: [],
    verbosityTier: 1,
    cueSymbol: "▲",
    cueLabelAr: "علامة: مثلث",
    classIndices: [18],
  },
];

const DAR_AL_MAARIFA_CLASS_TO_FAMILY = new Map<number, DarAlMaarifaLegendFamily>(
  DAR_AL_MAARIFA_FAMILIES.flatMap((fam) =>
    fam.classIndices.map((idx) => [idx, fam] as const),
  ),
);

export function getHafsTajweedFamilies(
  scheme: TajweedSchemeId = "dar-al-maarifa",
): readonly TajweedFamilyDef[] {
  return scheme === "dar-al-maarifa" ? DAR_AL_MAARIFA_FAMILIES : TAJWEED_FAMILIES;
}

export function findDarAlMaarifaFamilyByClassIndex(
  classIndex: number,
): DarAlMaarifaLegendFamily | null {
  return DAR_AL_MAARIFA_CLASS_TO_FAMILY.get(classIndex) ?? null;
}

let darAlMaarifaSchemePromise: Promise<QvpTajweed> | null = null;
let darAlMaarifaSchemeLoaded: QvpTajweed | null = null;

export function getLoadedDarAlMaarifaScheme(): QvpTajweed | null {
  return darAlMaarifaSchemeLoaded;
}

async function loadDarAlMaarifaScheme(): Promise<QvpTajweed> {
  if (!darAlMaarifaSchemePromise) {
    darAlMaarifaSchemePromise = (async () => {
      const [engine, res] = await Promise.all([
        getQuranEngine(),
        fetch(darAlMaarifaQtdUrl),
      ]);
      if (!res.ok) {
        throw new Error(`Failed to load dar-al-maarifa.qtd (${res.status})`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const scheme = engine.loadTajweed(bytes);
      darAlMaarifaSchemeLoaded = scheme;
      return scheme;
    })().catch((error: unknown) => {
      darAlMaarifaSchemePromise = null;
      throw error;
    });
  }
  return darAlMaarifaSchemePromise;
}

function isTajweedClassUsedInWords(
  page: QvpPage,
  scheme: QvpTajweed,
  classIndex: number,
  wordIndices: ReadonlySet<number>,
): boolean {
  for (const w of page.words) {
    if (!wordIndices.has(w.index)) {
      continue;
    }
    const qpc = page.wordForm(w.index, "qpc");
    if (!qpc) {
      continue;
    }
    for (let at = 0; at < qpc.length; at += 1) {
      if (page.tajweedClassAt(scheme, w.index, at) === classIndex) {
        return true;
      }
    }
  }
  return false;
}

export async function applyDarAlMaarifaTajweedToPage(
  page: QvpPage,
  pageNumber: number,
  isDarkBackground: boolean,
  options?: ApplyTajweedOptions,
): Promise<ApplyTajweedResult> {
  const scheme = await loadDarAlMaarifaScheme();
  if (!(await ensurePageLettersAttached(page, pageNumber, "hafs"))) {
    return { applied: false, handles: [], usedFamilyIds: [], spansByWord: new Map() };
  }

  const disabledFamilies = options?.disabledFamilies;
  const selectedWordIndices = options?.selectedWordIndices;
  const handles: number[] = [];
  const usedFamilyIds: string[] = [];

  for (const fam of DAR_AL_MAARIFA_FAMILIES) {
    if (disabledFamilies?.has(fam.id)) {
      continue;
    }
    const color =
      options?.colorOverrides?.[fam.id] ??
      (isDarkBackground
        ? fam.darkColor
        : options?.isSepiaTheme && fam.sepiaColor
          ? fam.sepiaColor
          : fam.lightColor);
    let appliedAny = false;
    let usedInSelection = selectedWordIndices === undefined;
    for (const classIndex of fam.classIndices) {
      const handle = page.styleTajweed(scheme, {
        classIndex,
        color,
        ms: 0,
        layer: LAYER.THEME,
      });
      if (handle > 0) {
        handles.push(handle);
        appliedAny = true;
        if (
          !usedInSelection &&
          selectedWordIndices &&
          isTajweedClassUsedInWords(page, scheme, classIndex, selectedWordIndices)
        ) {
          usedInSelection = true;
        }
      }
    }
    if (appliedAny && usedInSelection) {
      usedFamilyIds.push(fam.id);
    }
  }

  return { applied: true, handles, usedFamilyIds, spansByWord: new Map() };
}

export function getActiveTajweedFamilyCues(
  disabledFamilies: ReadonlySet<string>,
): readonly TajweedFamilyDef[] {
  return TAJWEED_FAMILIES.filter((family) => !disabledFamilies.has(family.id));
}

export const TAJWEED_FAMILY_BY_ID: ReadonlyMap<string, TajweedFamilyDef> =
  new Map(TAJWEED_FAMILIES.map((f) => [f.id, f]));

/** Legend/selector entry shared by Ḥafṣ families and Qiraat legend rules. */
export interface MushafTajweedFamily {
  readonly id: string;
  readonly labelAr: string;
  readonly descriptionAr: string;
  readonly lightColor: string;
  readonly darkColor: string;
}

export function getTajweedFamiliesForMushaf(
  mushafId = "hafs",
): readonly MushafTajweedFamily[] {
  if (mushafId === "hafs") {
    return TAJWEED_FAMILIES;
  }
  return getQiraatLegend(mushafId).map((item) => ({
    id: item.rule,
    labelAr: item.arabic,
    descriptionAr: item.short,
    lightColor: item.lightColor,
    darkColor: item.darkColor,
  }));
}

export function getTajweedFamilyMapForMushaf(
  mushafId = "hafs",
): ReadonlyMap<string, MushafTajweedFamily> {
  return new Map(
    getTajweedFamiliesForMushaf(mushafId).map((fam) => [fam.id, fam]),
  );
}

/**
 * Resolves the disabled Tajweed family ID set for image export:
 * - `hideAll`: all families disabled
 * - `customRules.length === 0`: inherit Mushaf's currently disabled families
 * - `customRules.length > 0`: enable only the selected custom families
 */
export function resolveExportDisabledTajweedFamilies(
  customRules: readonly string[],
  hideAll: boolean,
  mushafDisabledFamilies?: ReadonlySet<string>,
  mushafId = "hafs",
): Set<string> {
  const allIds = getTajweedFamiliesForMushaf(mushafId).map((f) => f.id);

  if (hideAll) {
    return new Set(allIds);
  }
  if (customRules.length === 0) {
    return new Set(mushafDisabledFamilies ?? []);
  }
  const enabledSet = new Set(customRules);
  const disabled = new Set<string>();
  for (const id of allIds) {
    if (!enabledSet.has(id)) {
      disabled.add(id);
    }
  }
  return disabled;
}

let annotationsPromise: Promise<TajweedAnnotationsFile> | null = null;
let ruleIdToFamilyCache: number[] | null = null;

async function loadTajweedAnnotations(): Promise<{
  annotations: TajweedAnnotationsFile;
  ruleToFamily: readonly number[];
}> {
  if (!annotationsPromise) {
    annotationsPromise = fetch("/mushaf/tajweed.json").then(async (res) => {
      if (!res.ok) {
        throw new Error(`Failed to load local tajweed.json (${res.status})`);
      }
      return (await res.json()) as TajweedAnnotationsFile;
    });
  }

  const annotations = await annotationsPromise;
  if (!ruleIdToFamilyCache) {
    ruleIdToFamilyCache = annotations.ruleIds.map((ruleId) =>
      TAJWEED_FAMILIES.findIndex((fam) =>
        fam.prefixes.some((prefix) => ruleId.startsWith(prefix)),
      ),
    );
  }
  return { annotations, ruleToFamily: ruleIdToFamilyCache };
}

function isArabicNumberOnly(text: string): boolean {
  return /^[\u0660-\u0669\u06F0-\u06F9\d\s]+$/.test(text);
}

export interface ApplyTajweedOptions {
  readonly disabledFamilies?: ReadonlySet<string>;
  readonly selectedWordIndices?: ReadonlySet<number>;
  colorOverrides?: Readonly<Record<string, string>>;
  readonly isSepiaTheme?: boolean;
}

export interface AppliedTajweedSpan {
  readonly wordIndex: number;
  readonly from: number;
  readonly to: number;
  readonly familyId: string;
}

export interface ApplyTajweedResult {
  readonly applied: boolean;
  readonly handles: number[];
  readonly usedFamilyIds: string[];
  readonly spansByWord: Map<number, AppliedTajweedSpan[]>;
}

export function findTajweedFamilyAtLetter(
  spansByWord: ReadonlyMap<number, readonly AppliedTajweedSpan[]>,
  wordIndex: number,
  charOffset: number,
  mushafId = "hafs",
): TajweedFamilyDef | null {
  const spans = spansByWord.get(wordIndex);
  if (!spans || spans.length === 0) {
    return null;
  }
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const span = spans[i];
    if (charOffset >= span.from && charOffset <= span.to) {
      const family = TAJWEED_FAMILY_BY_ID.get(span.familyId);
      if (family) {
        return family;
      }
      if (mushafId !== "hafs") {
        const item = getQiraatLegend(mushafId).find(
          (entry) => entry.rule === span.familyId,
        );
        if (item) {
          return {
            id: item.rule,
            labelAr: item.arabic,
            descriptionAr: item.short,
            lightColor: item.lightColor,
            darkColor: item.darkColor,
            prefixes: [],
            verbosityTier: 2,
            cueSymbol: "•",
            cueLabelAr: "علامة: حكم رواية",
          };
        }
      }
      return null;
    }
  }
  return null;
}

/**
 * Attaches `.words.json` + `.qvl` letter layer (if not already attached) and
 * styles letter-level Tajweed spans via `Sel.wordChars`.
 * Returns the applied style handles (for clean removal on toggle) and the
 * ordered list of Tajweed family IDs actually used (scoped to
 * `selectedWordIndices` when provided).
 */
export async function ensurePageLettersAttached(
  page: QvpPage,
  pageNumber: number,
  mushafId = "hafs",
): Promise<boolean> {
  if (page.hasLetters()) {
    return true;
  }
  const safe = clampMushafPage(pageNumber);
  const padded = String(safe).padStart(3, "0");
  try {
    let wordsJson: Record<string, unknown> | null = null;
    let lettersBytes: Uint8Array | null = null;

    if (mushafId === "hafs") {
      const [wordsRes, lettersRes] = await Promise.all([
        fetch(`/mushaf/words/${padded}.words.json`),
        fetch(`/mushaf/letters/${padded}.qvl`),
      ]);
      if (!wordsRes.ok || !lettersRes.ok) {
        return false;
      }
      const [parsedWords, lettersBuf] = await Promise.all([
        wordsRes.json() as Promise<Record<string, unknown>>,
        lettersRes.arrayBuffer(),
      ]);
      wordsJson = parsedWords;
      lettersBytes = new Uint8Array(lettersBuf);
    } else {
      [wordsJson, lettersBytes] = await Promise.all([
        readResourcePageWords(mushafId, safe),
        readResourcePageLetters(mushafId, safe),
      ]);
      if (!wordsJson || !lettersBytes || lettersBytes.byteLength === 0) {
        return false;
      }
    }

    page.attachWords(wordsJson);
    const attached = page.attachLetters(lettersBytes);
    if (!attached) {
      return false;
    }
    page.buildPaths();
    return page.hasLetters();
  } catch {
    return false;
  }
}

export async function applyTajweedToPage(
  page: QvpPage,
  pageNumber: number,
  isDarkBackground: boolean,
  options?: ApplyTajweedOptions,
): Promise<ApplyTajweedResult> {
  const tajweedData = await loadTajweedAnnotations();

  if (!(await ensurePageLettersAttached(page, pageNumber))) {
    return { applied: false, handles: [], usedFamilyIds: [], spansByWord: new Map() };
  }

  const { annotations, ruleToFamily } = tajweedData;
  const disabledFamilies = options?.disabledFamilies;
  const selectedWordIndices = options?.selectedWordIndices;

  const ayahs = new Map<
    string,
    Array<{ index: number; surah: number; ayah: number; qpc: string }>
  >();

  for (const w of page.words) {
    const qpc = page.wordForm(w.index, "qpc");
    if (!qpc || isArabicNumberOnly(qpc)) {
      continue;
    }
    const key = `${w.surah}:${w.ayah}`;
    let list = ayahs.get(key);
    if (!list) {
      list = [];
      ayahs.set(key, list);
    }
    list.push({ index: w.index, surah: w.surah, ayah: w.ayah, qpc });
  }

  interface MarkSpan {
    word: number;
    from: number;
    to: number;
    rule: number;
    fam: number;
  }

  const rubuAyahSet = new Set<string>();
  for (const frag of page.ayahs) {
    if (frag.rubuAlHizb > 0 && frag.ayah > 1) {
      rubuAyahSet.add(`${frag.surah}:${frag.ayah}`);
    }
  }

  let marks: MarkSpan[] = [];
  for (const [key, ws] of ayahs.entries()) {
    const [surah, ayah] = key.split(":").map(Number);
    const ayahSpans = annotations.spans[key];
    if (!ayahSpans || !page.ayahWordCount(surah, ayah).isComplete) {
      continue;
    }

    const starts = computeTajweedWordStarts(
      surah,
      ayah,
      ws,
      rubuAyahSet.has(key),
    );

    for (const span of ayahSpans) {
      const start = span[0];
      const end = span[1];
      const rule = span[2];
      const fs = span[3] ?? start;
      const fe = span[4] ?? end;
      const fam = ruleToFamily[rule] ?? -1;
      if (fam < 0) {
        continue;
      }

      for (let i = 0; i < ws.length; i += 1) {
        const wordLen = [...ws[i].qpc].length;
        const from = Math.max(fs, starts[i]) - starts[i];
        const to = Math.min(fe, starts[i] + wordLen) - 1 - starts[i];
        if (from <= to) {
          marks.push({ word: ws[i].index, from, to, rule, fam });
        }
      }
    }
  }

  const slntFamIdx = TAJWEED_FAMILIES.findIndex((f) => f.id === "slnt");
  if (slntFamIdx >= 0) {
    for (const [, ws] of ayahs.entries()) {
      const silentSpans = detectSilentJoiningSpans(ws);
      for (const s of silentSpans) {
        const wordIndex = ws[s.wordIdx]?.index;
        if (wordIndex === undefined) continue;
        const hasOverlap = marks.some(
          (m) => m.word === wordIndex && m.from <= s.to && m.to >= s.from,
        );
        if (!hasOverlap) {
          marks.push({
            word: wordIndex,
            from: s.from,
            to: s.to,
            rule: -1,
            fam: slntFamIdx,
          });
        }
      }
    }
  }

  // Suppress natural madd (`madd-tabee`) wherever another madd ruling applies
  // to the same character range.
  const isMadd = (m: MarkSpan) =>
    annotations.ruleIds[m.rule]?.startsWith("madd-") ?? false;
  const isNaturalMadd = (m: MarkSpan) =>
    annotations.ruleIds[m.rule]?.startsWith("madd-tabee") ?? false;
  const strongerMadds = marks.filter((m) => isMadd(m) && !isNaturalMadd(m));

  marks = marks.filter(
    (m) =>
      !(
        isNaturalMadd(m) &&
        strongerMadds.some(
          (o) => o.word === m.word && o.from <= m.to && o.to >= m.from,
        )
      ),
  );

  const handles: number[] = [];
  const usedFamilySet = new Set<string>();
  const spansByWord = new Map<number, AppliedTajweedSpan[]>();

  for (const m of marks) {
    const fam = TAJWEED_FAMILIES[m.fam];
    if (!fam) continue;
    if (disabledFamilies?.has(fam.id)) continue;

    const color =
      options?.colorOverrides?.[fam.id] ??
      (isDarkBackground
        ? fam.darkColor
        : options?.isSepiaTheme && fam.sepiaColor
          ? fam.sepiaColor
          : fam.lightColor);
    const handle = page.style(Sel.wordChars(m.word, m.from, m.to), color, {
      ms: 0,
      layer: LAYER.THEME,
    });
    handles.push(handle);

    if (handle >= 0) {
      let list = spansByWord.get(m.word);
      if (!list) {
        list = [];
        spansByWord.set(m.word, list);
      }
      list.push({ wordIndex: m.word, from: m.from, to: m.to, familyId: fam.id });
    }

    if (!selectedWordIndices || selectedWordIndices.has(m.word)) {
      usedFamilySet.add(fam.id);
    }
  }

  const usedFamilyIds = TAJWEED_FAMILIES.filter((f) =>
    usedFamilySet.has(f.id),
  ).map((f) => f.id);

  return { applied: true, handles, usedFamilyIds, spansByWord };
}

export async function applyQiraatTajweedToPage(
  page: QvpPage,
  pageNumber: number,
  mushafId: string,
  isDarkBackground: boolean,
  options?: ApplyTajweedOptions,
): Promise<ApplyTajweedResult> {
  if (!getQiraatRiwayahForMushaf(mushafId)) {
    return { applied: false, handles: [], usedFamilyIds: [], spansByWord: new Map() };
  }

  if (!(await ensurePageLettersAttached(page, pageNumber, mushafId))) {
    return { applied: false, handles: [], usedFamilyIds: [], spansByWord: new Map() };
  }

  const legend = getQiraatLegend(mushafId);
  const legendByRule = new Map(legend.map((item) => [item.rule, item]));
  const disabledFamilies = options?.disabledFamilies;
  const selectedWordIndices = options?.selectedWordIndices;

  const ayahs = new Map<
    string,
    Array<{ index: number; surah: number; ayah: number; qpc: string }>
  >();

  for (const w of page.words) {
    const qpc = page.wordForm(w.index, "qpc");
    if (!qpc || isArabicNumberOnly(qpc)) {
      continue;
    }
    const key = `${w.surah}:${w.ayah}`;
    let list = ayahs.get(key);
    if (!list) {
      list = [];
      ayahs.set(key, list);
    }
    list.push({ index: w.index, surah: w.surah, ayah: w.ayah, qpc });
  }

  const handles: number[] = [];
  const usedRuleSet = new Set<string>();
  const spansByWord = new Map<number, AppliedTajweedSpan[]>();

  for (const [key, ws] of ayahs.entries()) {
    const [surah, ayah] = key.split(":").map(Number);
    if (!page.ayahWordCount(surah, ayah).isComplete) {
      continue;
    }
    const wordRules = getQiraatWordRules(mushafId, surah, ayah);
    if (wordRules.length === 0) {
      continue;
    }

    for (const ruleItem of wordRules) {
      if (disabledFamilies?.has(ruleItem.rule)) continue;
      const targetWord = ws[ruleItem.word - 1];
      if (!targetWord) continue;

      const range = mapBaseLetterRangeToCodePoints(
        targetWord.qpc,
        ruleItem.firstLetter,
        ruleItem.lastLetter,
      );
      if (!range) continue;

      const legendEntry = legendByRule.get(ruleItem.rule);
      const color =
        options?.colorOverrides?.[ruleItem.rule] ??
        (isDarkBackground
          ? (legendEntry?.darkColor ?? "#38BDF8")
          : (legendEntry?.lightColor ?? "#0284C7"));

      const handle = page.style(
        Sel.wordChars(targetWord.index, range.from, range.to),
        color,
        { ms: 0, layer: LAYER.THEME },
      );
      handles.push(handle);

      if (handle >= 0) {
        let list = spansByWord.get(targetWord.index);
        if (!list) {
          list = [];
          spansByWord.set(targetWord.index, list);
        }
        list.push({
          wordIndex: targetWord.index,
          from: range.from,
          to: range.to,
          familyId: ruleItem.rule,
        });
      }

      if (!selectedWordIndices || selectedWordIndices.has(targetWord.index)) {
        usedRuleSet.add(ruleItem.rule);
      }
    }
  }

  const usedFamilyIds = legend
    .filter((item) => usedRuleSet.has(item.rule))
    .map((item) => item.rule);

  return { applied: true, handles, usedFamilyIds, spansByWord };
}
