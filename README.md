<div dir="rtl">

# متلو (Matloo)

**العربية** | [English](./README_EN.md)

[![الإصدار](https://img.shields.io/github/v/tag/ali-ghamdan/Matloo?label=version)](https://github.com/ali-ghamdan/Matloo/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/ali-ghamdan/Matloo/ci.yml?branch=main&label=CI)](https://github.com/ali-ghamdan/Matloo/actions/workflows/ci.yml)
[![الرخصة: وقف 2.0](https://img.shields.io/badge/license-Waqf--2.0-2d6a4f)](./LICENSE)

اقرأ مصحف حفص واختبر حفظك بالتسميع الذكي محلياً على جهازك — دون رفع صوتك للسحابة، أو اشتراكات، أو اتصال بالشبكة أثناء القراءة.

تطبيق بواجهة عربية **RTL** لأنظمة **Linux** و**Windows** و**macOS** و**Android**، مبني بـ **Tauri v2** و**React** و**SQLite** ومحرك [`@quran.ws/engine`](https://github.com/quran-ws/quran-engine). **الحالة:** إصدار تجريبي (**Beta** — `v0.5.0`) لسطح المكتب وAndroid.

![شعار متلو](./docs/assets/banner.jpg)

---

## المزايا الرئيسية (`v0.5.0`)

- **مصحف حفص المتجهي والمتجاوب:** عرض فائق الوضوح عبر `@quran.ws/engine` مع حفظ تلقائي لآخر صفحة (`1–604`) واستعادتها عند التشغيل. على سطح المكتب يعرض صفحة واحدة عمودية ثابتة (`100%`) للنوافذ `< 1024px` وصفحتين متقابلتين RTL للنوافذ `>= 1024px` مع رقم صفحة قابل للتعديل أسفل كل صفحة؛ وعلى Android واجهة لمس مخصصة بشريط علوي وسفلي يُخفى تلقائياً أثناء القراءة.
- **التسميع الذكي المحلي (`TajweedFormer v4`):** ثلاثة أوضاع (**حفظ مخفي**، **اختبار**، **متابعة**) مع التسميع الحر واكتشاف الآية تلقائياً، وتتبع الموضع، وشريط مراجعة جانبي يعرض الفروقات بين المتوقع والمسموع وإمكانية تجاهل التنبيهات الخاطئة وتصدير تقارير الأعطال اختيارياً وجدول مراجعة لكل آية. يُنزَّل النموذج مرة واحدة ويُخزَّن محلياً دون رفع صوتك للسحابة.
  > **تنبيه `NPL-1.3`:** نتائج التسميع الآلي أداة مساعدة للمراجعة وقد تخطئ — ليست حكماً شرعياً ولا بديلاً عن شيخ متقن.
- **التلاوات الصوتية والإذاعة:** بث أو تنزيل التلاوات للاستماع دون إنترنت مع توقيتات الآيات والكلمات/الحروف، وتكرار مع فاصل زمني، ومؤقّت نوم، وإذاعة متواصلة ٢٤/٧، وتحكم في الوسائط عبر `MediaSession` والخدمة الخلفية على Android وأيقونة صينية النظام على سطح المكتب.
- **إدارة الموارد والتفسير والنسخ الاحتياطي:** تنزيل المصاحف والروايات والتفاسير مع ملخص المساحة وتفضيل التنزيل عبر Wi-Fi فقط، وقارئ تفسير جانبي مدمج على سطح المكتب أو منبثق، ونسخ احتياطي واستعادة محمولة بصيغة `ZIP` (مع الفواصل والسجل والإعدادات).
- **المظاهر وأحكام التجويد:** دعم خمسة أوضاع للمظهر (**داكن**، **OLED أسود حقيقي**، **فاتح**، **ورقي/سيبيا**، **تلقائي حسب النظام**)، وتكبير الواجهة، ونظامَي تلوين للتجويد (**الكلاسيكي** و**دار المعرفة**) مع تخصيص الألوان وإشارات غير لونية، والتظليل الموضوعي للآيات، والفواصل المزدوجة (متحركة ومتعددة)، والبحث العربي دون تشكيل، ونسخ الآيات نصاً أو صورة.

---

## التحميل

تُنشر حزم الإصدار التجريبي (`v0.5.0`) عبر [GitHub Releases](https://github.com/ali-ghamdan/Matloo/releases):

| النظام | المعماريات والصيغ |
| :--- | :--- |
| **Linux** | `x86_64`, `ARM64` (`.deb`, `.rpm`, `.AppImage`) |
| **Windows** | `x86_64`, `ARM64` (`.exe` NSIS) |
| **macOS** | `aarch64`, `x86_64` (`.dmg`) |
| **Android** | `arm64-v8a`, `armeabi-v7a`, `x86_64` (`.apk`, `.aab`) |

---

## خارطة الطريق

- **متاح حالياً (`v0.5.0` Beta):** سطح المكتب (Linux/Windows/macOS) وAndroid.
- **خارج النطاق حالياً:** إصدار **iOS** مؤجل، ولا يشمل الإصدار الحالي الترجمات أو التكبير اليدوي لصفحة المصحف.

---

## البناء من المصدر

**سطح المكتب (Linux / Windows / macOS):** يتطلب `Node.js (LTS)` و`pnpm 10` و`Rust >= 1.92`. على Linux وWindows `x86_64` يتطلب البناء الأصلي للتسميع وجود مكتبات `tajweedformer-c 4.1.1` داخل `src-tauri/vendor/` ومفاتيح Quran Lab داخل `.env.quranlab` (مثال: `.env.quranlab.example`).

```bash
# 1) تثبيت الاعتماديات (مع تشغيل ./scripts/setup-native-tajweedformer.sh على Linux x86_64)
pnpm install --frozen-lockfile

# 2) فحص وبناء الواجهة
pnpm lint && pnpm test && pnpm test:ui && pnpm build

# 3) تشغيل نسخة التطوير (Dev)
pnpm tauri dev

# 4) بناء حزمة الإصدار (Release)
pnpm tauri build
```

**Android:** يتطلب `JDK 21` (Temurin) و`Android SDK platform 37.0` و`NDK 27.1.12297006` وأهداف Rust (`aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`) ومفتاح `QURANLAB_KEY_MOBILE` مع `QURANLAB_APP_ID=com.matloo.quran`. للتوقيع أضف `keystore.properties` (انظر `./scripts/setup-android-signing.sh`).

```bash
# ضبط بيئة Android
export ANDROID_HOME=/path/to/Android/sdk
export NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"
export QURANLAB_APP_ID=com.matloo.quran

# بناء نسخة التطوير (Debug APK)
pnpm tauri android build --debug --target aarch64 --apk

# بناء نسخة الإصدار (Release APK + AAB)
pnpm tauri android build --target aarch64 armv7 x86_64 --apk --aab --split-per-abi
```

---

## الترخيص والشكر

يُنشر **متلو** وقفاً لله تعالى بموجب **رخصة «وقف» العامة — الإصدار 2.0**:

- [`LICENSE`](./LICENSE) — النص العربي الرسمي لرخصة وقف 2.0.
- [`LICENSE-EN.txt`](./LICENSE-EN.txt) — الترجمة الإنجليزية غير الرسمية.
- [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) — إشعارات الطرف الثالث، بما يشمل نموذج `TajweedFormer v4` الخاضع لرخصة **`NPL-1.3`** (غير ربحي؛ أداة مساعدة للدراسة فقط وليست حكماً شرعياً).

شكر وتقدير لمشروع [`@quran.ws/engine`](https://github.com/quran-ws/quran-engine) (عرض المصحف المتجهي وبيانات التجويد)، و**Quran Lab** (حزمة `TajweedFormer v4` للتسميع الذكي المحلي).

</div>
