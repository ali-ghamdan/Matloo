import assert from "node:assert/strict";
import test from "node:test";
import { parseTafsirHtml } from "./tafsir-format.ts";

test("parseTafsirHtml parses mukhtasar markers, ayah quotes, and strips tags", () => {
  const sample =
    'سورة الفاتحة<br />\rمَكيّة<br />\rzتحقيق التوجه لله.<br />\ry١ - <span class="book-ayah text-primary">﴿الر﴾</span> كتاب أنزلناه.<br />\rx• فائدة مهمة.';

  const blocks = parseTafsirHtml(sample);
  assert.equal(blocks.length, 5);
  assert.equal(blocks[0].kind, "heading");
  assert.equal(blocks[2].kind, "theme");
  assert.equal(blocks[2].segments[0].text, "تحقيق التوجه لله.");

  assert.equal(blocks[3].kind, "paragraph");
  assert.equal(blocks[3].segments[1].text, "﴿الر﴾");
  assert.equal(blocks[3].segments[1].isAyahQuote, true);

  assert.equal(blocks[4].kind, "benefit");
  assert.equal(blocks[4].segments[0].text, "فائدة مهمة.");
});
