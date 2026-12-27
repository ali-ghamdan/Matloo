export interface TajweedUserError {
  code: string;
  titleAr: string;
  messageAr: string;
  retryable: boolean;
  docsUrl: string | null;
}

export interface ParsedNativeTajweedError {
  code: string;
  message: string;
  fix: string | null;
  docs: string | null;
  needs: string | null;
}

export interface TajweedCodeErrorInput {
  code: string;
  message?: string | null;
  fix?: string | null;
  docs?: string | null;
  needs?: string | null;
  isNative: boolean;
}

function asNullableNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Extracts a structured `NativeTajweedError` JSON payload from a Tauri IPC
 * rejection string (e.g. `validation error: {"code":"invalid_key",...}`).
 */
export function parseNativeTajweedError(
  error: unknown,
): ParsedNativeTajweedError | null {
  const raw =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : null;
  if (!raw) {
    return null;
  }

  const trimmed = raw.trim();
  const jsonStart = trimmed.indexOf("{");
  const jsonEnd = trimmed.lastIndexOf("}");
  if (jsonStart === -1 || jsonEnd <= jsonStart) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1)) as Record<
      string,
      unknown
    >;
    const code = asNullableNonEmptyString(parsed.code);
    if (!code) {
      return null;
    }
    return {
      code,
      message: asNullableNonEmptyString(parsed.message) ?? "",
      fix: asNullableNonEmptyString(parsed.fix),
      docs: asNullableNonEmptyString(parsed.docs),
      needs: asNullableNonEmptyString(parsed.needs),
    };
  } catch {
    return null;
  }
}

/** Maps a known or unknown TajweedFormer error code (Web SDK or native C SDK) to Arabic UI copy. */
export function mapTajweedCodeToArabic(
  input: TajweedCodeErrorInput,
): TajweedUserError {
  const docsUrl = input.docs ?? null;
  switch (input.code) {
    case "needs_connection":
      return {
        code: input.code,
        titleAr:
          input.needs === "lease"
            ? "يلزم الاتصال بالإنترنت للتجديد"
            : "يلزم الاتصال بالإنترنت للتنزيل الأول",
        messageAr:
          input.needs === "lease"
            ? "النموذج محفوظ محلياً لكنه يحتاج اتصالاً مؤقتاً للتحقق من الصلاحية ثم يعود للعمل دون إنترنت."
            : "يتطلب التسميع الذكي تنزيل نموذج TajweedFormer v4 (~55.5 ميجابايت) لمرة واحدة، وبعدها يعمل دون إنترنت.",
        retryable: true,
        docsUrl,
      };
    case "invalid_key":
      return {
        code: input.code,
        titleAr: "مفتاح Quran Lab غير صالح",
        messageAr: input.isNative
          ? input.fix ||
            "تعذّر التحقق من مفتاح التشغيل (QURANLAB_KEY). تأكد من صلاحية المفتاح في ملف .env.quranlab."
          : "تعذّر التحقق من مفتاح التشغيل (QURANLAB_KEY_WEB). تأكد من صلاحية المفتاح في ملف .env.quranlab.",
        retryable: false,
        docsUrl,
      };
    case "server_rejected":
      return {
        code: input.code,
        titleAr: "تم رفض صلاحية التطبيق",
        messageAr:
          "رفض خادم Quran Lab هذا الأصل أو التطبيق. تأكد من إعدادات المفتاح والأصول المسموح بها في البوابة.",
        retryable: false,
        docsUrl,
      };
    case "microphone_denied":
      return {
        code: input.code,
        titleAr: "تم رفض إذن الميكروفون",
        messageAr:
          "امنح تطبيق متلو إذن الوصول إلى الميكروفون من إعدادات النظام لبدء التسميع.",
        retryable: true,
        docsUrl,
      };
    case "microphone_unavailable":
      return {
        code: input.code,
        titleAr: "لا يوجد ميكروفون متاح",
        messageAr:
          input.message && input.isNative
            ? input.message
            : "لم يتم العثور على جهاز إدخال صوتي متصل. وصّل ميكروفوناً ثم حاول مرة أخرى.",
        retryable: true,
        docsUrl,
      };
    case "storage_full":
      return {
        code: input.code,
        titleAr: "مساحة التخزين غير كافية",
        messageAr:
          "لا توجد مساحة كافية لحفظ نموذج التسميع (~70 ميجابايت). حرّر بعض المساحة ثم أعد المحاولة.",
        retryable: true,
        docsUrl,
      };
    case "download_failed":
      return {
        code: input.code,
        titleAr: "تعذّر إكمال التنزيل",
        messageAr:
          "انقطع تنزيل نموذج التسميع. يمكنك إعادة المحاولة وسيستكمل التنزيل من حيث توقف.",
        retryable: true,
        docsUrl,
      };
    case "sdk_too_old":
      return {
        code: input.code,
        titleAr: "يتطلب تحديث التطبيق",
        messageAr:
          "إصدار حزمة التسميع قديم ولم يعد مدعوماً. يرجى تحديث متلو إلى أحدث إصدار.",
        retryable: false,
        docsUrl,
      };
    case "session_active":
      return {
        code: input.code,
        titleAr: "لا يمكن حذف النموذج أثناء جلسة تسميع نشطة",
        messageAr: "أوقف الجلسة أو ألغها ثم أعد المحاولة.",
        retryable: true,
        docsUrl,
      };
    case "reference_missing":
      return {
        code: input.code,
        titleAr: "تعذّر تحميل مرجع الآيات",
        messageAr:
          "بيانات مرجع الآيات غير متوفرة على هذا الجهاز. أعد المحاولة بعد الاتصال بالإنترنت لتنزيل حزمة المرجع مرة واحدة.",
        retryable: true,
        docsUrl,
      };
    default: {
      const base =
        asNullableNonEmptyString(input.message) ??
        "تعذّر تشغيل محرك التسميع الذكي. أعد المحاولة لاحقاً.";
      const withFix = input.fix && !base.includes(input.fix)
        ? `${base} ${input.fix}`
        : base;
      const messageAr =
        input.code && !withFix.includes(input.code)
          ? `${withFix} (${input.code})`
          : withFix;
      return {
        code: input.code,
        titleAr: "حدث خطأ في محرك التسميع",
        messageAr,
        retryable: true,
        docsUrl,
      };
    }
  }
}

/**
 * Fallback mapper for non-`TajweedError` rejections (native Tauri IPC strings,
 * missing Web SDK key, or unexpected Error instances).
 */
export function mapUnknownTajweedErrorToArabic(
  error: unknown,
  options: { isWebConfigured: boolean },
): TajweedUserError {
  const nativeError = parseNativeTajweedError(error);
  if (nativeError) {
    return mapTajweedCodeToArabic({
      code: nativeError.code,
      message: nativeError.message,
      fix: nativeError.fix,
      docs: nativeError.docs,
      needs: nativeError.needs,
      isNative: true,
    });
  }

  if (typeof error === "string" && error.trim().length > 0) {
    return {
      code: "unknown",
      titleAr: "تعذّر تشغيل التسميع الذكي",
      messageAr: error.trim(),
      retryable: true,
      docsUrl: null,
    };
  }

  if (!options.isWebConfigured) {
    return {
      code: "missing_key",
      titleAr: "مفتاح التسميع غير مهيّأ",
      messageAr:
        "أضف QURANLAB_KEY_WEB إلى ملف .env.quranlab في جذر المشروع لتفعيل التسميع الذكي.",
      retryable: false,
      docsUrl: "https://sdk.quranlab.ai/docs/quickstart/web",
    };
  }

  const fallbackMessage =
    error instanceof Error && error.message.trim().length > 0
      ? error.message
      : "حدث خطأ غير متوقع في محرك التسميع.";
  return {
    code: "unknown",
    titleAr: "تعذّر تشغيل التسميع الذكي",
    messageAr: fallbackMessage,
    retryable: true,
    docsUrl: null,
  };
}
