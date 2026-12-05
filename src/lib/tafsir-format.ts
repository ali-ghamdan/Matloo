export interface TafsirInlineSegment {
  text: string;
  isAyahQuote: boolean;
}

export type TafsirBlockKind = "heading" | "theme" | "paragraph" | "benefit";

export interface TafsirBlock {
  kind: TafsirBlockKind;
  segments: TafsirInlineSegment[];
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function splitInlineAyahQuotes(text: string): TafsirInlineSegment[] {
  const segments: TafsirInlineSegment[] = [];
  const pattern = /(﴿[^﴿﴾]+﴾)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const before = text.slice(lastIndex, match.index);
      if (before.length > 0) {
        segments.push({ text: before, isAyahQuote: false });
      }
    }
    segments.push({ text: match[1], isAyahQuote: true });
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    const rest = text.slice(lastIndex);
    if (rest.length > 0) {
      segments.push({ text: rest, isAyahQuote: false });
    }
  }

  return segments.length > 0 ? segments : [{ text, isAyahQuote: false }];
}

/**
 * Safely parses raw HTML tafsir text (e.g., from quranpedia SQLite resources)
 * into structured, XSS-safe blocks and inline segments without `innerHTML`.
 */
export function parseTafsirHtml(rawHtml: string): TafsirBlock[] {
  if (!rawHtml || rawHtml.trim().length === 0) {
    return [];
  }

  const rawLines = rawHtml
    .replace(/<\/p>/gi, "\n")
    .replace(/<p[^>]*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .split(/\r\n|\r|\n/);

  const blocks: TafsirBlock[] = [];

  for (const rawLine of rawLines) {
    let line = stripHtmlTags(rawLine).trim();
    if (!line) {
      continue;
    }

    let kind: TafsirBlockKind = "paragraph";

    // Handle al_mukhtasar / quranpedia section markers
    if (/^z[^\w\s]?/.test(line) && line.startsWith("z")) {
      kind = "theme";
      line = line.slice(1).trim();
    } else if (line.startsWith("y")) {
      line = line.slice(1).trim();
    } else if (line.startsWith("x•") || line.startsWith("x•".trim())) {
      kind = "benefit";
      line = line.slice(2).trim();
    } else if (line.startsWith("x")) {
      kind = "benefit";
      line = line.slice(1).replace(/^[•\-–]\s*/, "").trim();
    } else if (line.startsWith("•")) {
      kind = "benefit";
      line = line.slice(1).trim();
    } else if (/^سورة\s+\S+/.test(line) && line.length < 40) {
      kind = "heading";
    }

    if (!line) {
      continue;
    }

    blocks.push({
      kind,
      segments: splitInlineAyahQuotes(line),
    });
  }

  return blocks;
}
