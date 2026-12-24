import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/search/VersesSearchTab", () => ({
  VersesSearchTab: ({
    query,
    onSelectChapter,
  }: {
    query: string;
    onSelectChapter: (c: { surah: number; nameAr: string; startPage: number }) => void;
  }) => (
    <div>
      <span>query:{query}</span>
      <button
        type="button"
        onClick={() => onSelectChapter({ surah: 41, nameAr: "فصلت", startPage: 477 })}
      >
        سورة فصلت
      </button>
    </div>
  ),
}));

import { MobileSearchDialog } from "./MobileSearchDialog";

describe("MobileSearchDialog", () => {
  it("updates query, clears query, and jumps when a chapter is selected", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onQueryChange = vi.fn();
    const onJumpToAyah = vi.fn();

    const { rerender } = render(
      <MobileSearchDialog
        open
        onOpenChange={onOpenChange}
        query=""
        onQueryChange={onQueryChange}
        onSelectVerse={vi.fn()}
        onJumpToAyah={onJumpToAyah}
      />,
    );

    const input = screen.getByRole("searchbox", { name: "ابحث في الآيات أو الأحزاب" });
    await user.type(input, "ف");
    expect(onQueryChange).toHaveBeenCalledWith("ف");

    rerender(
      <MobileSearchDialog
        open
        onOpenChange={onOpenChange}
        query="فصلت"
        onQueryChange={onQueryChange}
        onSelectVerse={vi.fn()}
        onJumpToAyah={onJumpToAyah}
      />,
    );

    await user.click(screen.getByRole("button", { name: "مسح نص البحث" }));
    expect(onQueryChange).toHaveBeenCalledWith("");

    await user.click(screen.getByRole("button", { name: "سورة فصلت" }));
    expect(onJumpToAyah).toHaveBeenCalledWith({
      surah: 41,
      ayah: 1,
      page: 477,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
