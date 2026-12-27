import assert from "node:assert/strict";
import test from "node:test";
import {
  mapTajweedCodeToArabic,
  mapUnknownTajweedErrorToArabic,
  parseNativeTajweedError,
} from "./tajweed-errors.ts";

test("parseNativeTajweedError extracts structured JSON from Tauri AppError::Validation string", () => {
  const raw =
    'validation error: {"code":"invalid_key","message":"مفتاح Quran Lab غير مُعدّ","fix":"أضف QURANLAB_KEY في ملف .env.quranlab.","docs":null,"needs":null}';
  const parsed = parseNativeTajweedError(raw);
  assert.deepEqual(parsed, {
    code: "invalid_key",
    message: "مفتاح Quran Lab غير مُعدّ",
    fix: "أضف QURANLAB_KEY في ملف .env.quranlab.",
    docs: null,
    needs: null,
  });
});

test("mapUnknownTajweedErrorToArabic maps native invalid_key even when web key is configured", () => {
  const raw =
    'validation error: {"code":"invalid_key","message":"مفتاح Quran Lab غير مُعدّ","fix":"أضف QURANLAB_KEY في ملف .env.quranlab.","docs":null,"needs":null}';
  const mapped = mapUnknownTajweedErrorToArabic(raw, { isWebConfigured: true });
  assert.equal(mapped.code, "invalid_key");
  assert.equal(mapped.titleAr, "مفتاح Quran Lab غير صالح");
  assert.match(mapped.messageAr, /QURANLAB_KEY/);
  assert.equal(mapped.retryable, false);
});

test("mapUnknownTajweedErrorToArabic maps native needs_connection lease error", () => {
  const raw =
    'validation error: {"code":"needs_connection","message":"offline","fix":null,"docs":"https://sdk.quranlab.ai/docs","needs":"lease"}';
  const mapped = mapUnknownTajweedErrorToArabic(raw, { isWebConfigured: true });
  assert.equal(mapped.code, "needs_connection");
  assert.equal(mapped.titleAr, "يلزم الاتصال بالإنترنت للتجديد");
  assert.equal(mapped.docsUrl, "https://sdk.quranlab.ai/docs");
  assert.equal(mapped.retryable, true);
});

test("maps native session_active model removal rejection to Arabic", () => {
  const raw =
    'validation error: {"code":"session_active","message":"active","fix":null,"docs":null,"needs":null}';
  const mapped = mapUnknownTajweedErrorToArabic(raw, {
    isWebConfigured: true,
  });
  assert.equal(mapped.code, "session_active");
  assert.match(mapped.titleAr, /جلسة تسميع نشطة/);
  assert.match(mapped.messageAr, /أوقف الجلسة/);
  assert.equal(mapped.retryable, true);
});

test("mapTajweedCodeToArabic includes diagnostic error code in fallback message", () => {
  const mapped = mapTajweedCodeToArabic({
    code: "backend_unavailable",
    message: "SharedArrayBuffer is not available",
    docs: null,
    needs: null,
    isNative: false,
  });
  assert.equal(mapped.code, "backend_unavailable");
  assert.equal(mapped.titleAr, "حدث خطأ في محرك التسميع");
  assert.equal(
    mapped.messageAr,
    "SharedArrayBuffer is not available (backend_unavailable)",
  );
  assert.equal(mapped.retryable, true);
});

test("mapUnknownTajweedErrorToArabic preserves unstructured Tauri IPC error strings", () => {
  const mapped = mapUnknownTajweedErrorToArabic("I/O error: access denied", {
    isWebConfigured: true,
  });
  assert.equal(mapped.code, "unknown");
  assert.equal(mapped.titleAr, "تعذّر تشغيل التسميع الذكي");
  assert.equal(mapped.messageAr, "I/O error: access denied");
});

test("mapUnknownTajweedErrorToArabic reports missing Web SDK key when unconfigured", () => {
  const mapped = mapUnknownTajweedErrorToArabic(
    new Error("Missing QURANLAB_KEY_WEB"),
    { isWebConfigured: false },
  );
  assert.equal(mapped.code, "missing_key");
  assert.equal(mapped.titleAr, "مفتاح التسميع غير مهيّأ");
  assert.equal(mapped.retryable, false);
});
