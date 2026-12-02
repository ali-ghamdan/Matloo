/**
 * Converts ASCII digits (`0-9`) in a number or string into Arabic-Indic
 * numerals (`٠-٩`) for consistent Arabic UI typography across Matloo.
 */
export function toArabicNumbers(value: number | string): string {
  return String(value).replace(/\d/g, (digit) =>
    String.fromCharCode(0x0660 + Number(digit)),
  );
}
