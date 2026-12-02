import { LAYER, Sel, type QvpPage } from "@quran.ws/engine";
import { clampMushafPage } from "@/lib/quran-engine";

interface TajweedAnnotationsFile {
  readonly ruleIds: readonly string[];
  readonly spans: Readonly<
    Record<string, ReadonlyArray<readonly [number, number, number, number?, number?]>>
  >;
}

interface TajweedFamilyDef {
  readonly id: string;
  readonly lightColor: string;
  readonly darkColor: string;
  readonly prefixes: readonly string[];
}

/**
 * Official `quran-ws/quran-tajweed` + `quranpedia.net` rule families and colors,
 * with brightened dark-theme variants so deep blues remain legible on dark cards.
 */
const TAJWEED_FAMILIES: readonly TajweedFamilyDef[] = [
  {
    id: "ghn",
    lightColor: "#FF7E1E",
    darkColor: "#FF9442",
    prefixes: ["noon-mushaddadah", "meem-mushaddadah"],
  },
  {
    id: "qlq",
    lightColor: "#DD0008",
    darkColor: "#F85149",
    prefixes: ["qalqalah-"],
  },
  {
    id: "idgh_ghn",
    lightColor: "#169200",
    darkColor: "#3FB950",
    prefixes: ["idgham-bi-ghunnah"],
  },
  {
    id: "idgh_w_ghn",
    lightColor: "#0E6B00",
    darkColor: "#2EA043",
    prefixes: ["idgham-bila-ghunnah"],
  },
  {
    id: "iqlb",
    lightColor: "#26BFFD",
    darkColor: "#38BDF8",
    prefixes: ["iqlab-"],
  },
  {
    id: "ikhf",
    lightColor: "#9400A8",
    darkColor: "#D946EF",
    prefixes: ["ikhfa-haqiqi", "ikhfa-ghunnah"],
  },
  {
    id: "ikhf_shfw",
    lightColor: "#D500B7",
    darkColor: "#F472B6",
    prefixes: ["ikhfa-shafawi", "mutajanisain-ikhfa-shafawi"],
  },
  {
    id: "idghm_shfw",
    lightColor: "#58B800",
    darkColor: "#84CC16",
    prefixes: ["idgham-shafawi"],
  },
  {
    id: "madda_necessary",
    lightColor: "#000EBC",
    darkColor: "#6366F1",
    prefixes: ["madd-lazim"],
  },
  {
    id: "madda_obligatory",
    lightColor: "#2144C1",
    darkColor: "#60A5FA",
    prefixes: ["madd-muttasil"],
  },
  {
    id: "madda_permissible",
    lightColor: "#4050FF",
    darkColor: "#818CF8",
    prefixes: ["madd-munfasil", "madd-arid", "madd-silah-kubra"],
  },
  {
    id: "madda_normal",
    lightColor: "#537FFF",
    darkColor: "#93C5FD",
    prefixes: ["madd-tabee"],
  },
  {
    id: "idgh_mus",
    lightColor: "#A1A1A1",
    darkColor: "#9CA3AF",
    prefixes: ["mutamathilain-idgham", "mutajanisain-idgham"],
  },
];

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

/**
 * Attaches the page's `.words.json` sidecar and `.qvl` letter layer and applies
 * letter-level Tajweed coloring from `quran-ws/quran-tajweed` via `Sel.wordChars`.
 * Returns `true` when letter-level Tajweed rules were attached and styled.
 */
export async function applyTajweedToPage(
  page: QvpPage,
  pageNumber: number,
  isDarkBackground: boolean,
): Promise<boolean> {
  const safe = clampMushafPage(pageNumber);
  const padded = String(safe).padStart(3, "0");

  const [wordsRes, lettersRes, tajweedData] = await Promise.all([
    fetch(`/mushaf/words/${padded}.words.json`),
    fetch(`/mushaf/letters/${padded}.qvl`),
    loadTajweedAnnotations(),
  ]);

  if (!wordsRes.ok || !lettersRes.ok) {
    return false;
  }

  const [wordsJson, lettersBuf] = await Promise.all([
    wordsRes.json() as Promise<Record<string, unknown>>,
    lettersRes.arrayBuffer(),
  ]);

  page.attachWords(wordsJson);
  const attached = page.attachLetters(new Uint8Array(lettersBuf));
  if (!attached) {
    return false;
  }
  page.buildPaths();

  const { annotations, ruleToFamily } = tajweedData;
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

  let marks: MarkSpan[] = [];
  for (const [key, ws] of ayahs.entries()) {
    const [surah, ayah] = key.split(":").map(Number);
    const ayahSpans = annotations.spans[key];
    if (!ayahSpans || !page.ayahWordCount(surah, ayah).isComplete) {
      continue;
    }

    let offset = 0;
    const starts = ws.map((w) => {
      const from = offset;
      offset += [...w.qpc].length + 1;
      return from;
    });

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

  // Suppress natural madd (`madd-tabee`) wherever another madd ruling applies
  // to the same character range (mirrors `quran-ws/quran-engine/web/demo/demo.js`).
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

  for (const m of marks) {
    const fam = TAJWEED_FAMILIES[m.fam];
    if (!fam) continue;
    const color = isDarkBackground ? fam.darkColor : fam.lightColor;
    page.style(Sel.wordChars(m.word, m.from, m.to), color, {
      ms: 0,
      layer: LAYER.THEME,
    });
  }

  return true;
}
