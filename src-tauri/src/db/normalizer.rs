/// Normalizes Arabic text for diacritic-insensitive search indexing and querying.
///
/// Rules:
/// - Strips tashkeel (`U+064B..=U+065F`, `U+0670`, `U+06D6..=U+06ED`),
///   KFGQPC open tanween marks (`U+08F0..=U+08F2`), and tatweel (`U+0640`).
/// - Maps `أ`, `إ`, `آ`, `ٱ` -> `ا`.
/// - Maps `ة` -> `ه`.
/// - Maps `ى` -> `ي`.
/// - Collapses consecutive whitespace into a single space and trims ends.
pub fn normalize_arabic(input: &str) -> String {
    let mut output = String::with_capacity(input.len());
    let mut prev_was_space = true;

    for ch in input.chars() {
        if is_stripped_mark(ch) {
            continue;
        }

        if ch.is_whitespace() {
            if !prev_was_space {
                output.push(' ');
                prev_was_space = true;
            }
            continue;
        }

        let mapped = match ch {
            'أ' | 'إ' | 'آ' | 'ٱ' => 'ا',
            'ة' => 'ه',
            'ى' => 'ي',
            other => other,
        };
        output.push(mapped);
        prev_was_space = false;
    }

    if output.ends_with(' ') {
        output.pop();
    }

    output
}

#[inline]
fn is_stripped_mark(ch: char) -> bool {
    matches!(
        ch as u32,
        0x0640          // Tatweel (ـ)
        | 0x064B..=0x065F // Standard Arabic tashkeel / harakat
        | 0x0670          // Superscript Alef (dagger alef)
        | 0x06D6..=0x06ED // Quranic annotation signs
        | 0x08F0..=0x08F2 // Arabic Extended-A open tanween (KFGQPC UthmanicHafs)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_basmalah_with_tashkeel_and_alef_wasla() {
        let raw = "بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ";
        assert_eq!(normalize_arabic(raw), "بسم الله الرحمن الرحيم");
    }

    #[test]
    fn normalizes_alef_variants_teh_marbuta_alef_maksura_and_tatweel() {
        let raw = "إِنَّمَا أَعْمَالُ الآخِرَةِ هُدًى لِلْمُتَّقِينَ وَصَـلَاةٌ";
        assert_eq!(normalize_arabic(raw), "انما اعمال الاخره هدي للمتقين وصلاه");
    }

    #[test]
    fn strips_quranic_annotations_and_kfgqpc_open_tanween() {
        let raw = "هُدࣰى لِّلۡمُتَّقِينَ ۖ سِنَةࣱ وَلَا نَوۡمࣱ";
        assert_eq!(normalize_arabic(raw), "هدي للمتقين سنه ولا نوم");
    }

    #[test]
    fn collapses_whitespace_and_handles_empty_input() {
        assert_eq!(normalize_arabic("   "), "");
        assert_eq!(normalize_arabic("  الْحَمْدُ   لِلَّهِ  "), "الحمد لله");
    }
}
