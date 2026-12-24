import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/search/QvpSearchVerseCanvas", () => ({
  QvpSearchVerseCanvas: ({ fallbackText }: { fallbackText?: string }) => (
    <span>{fallbackText ?? "verse"}</span>
  ),
}));

vi.mock("@/lib/quran-engine", () => ({
  getEngineActiveMushaf: () => "hafs",
  findAyahPageInActiveMushaf: (surah: number, ayah: number) =>
    surah === 2 && ayah === 1 ? 2 : 1,
}));

vi.mock("@/lib/qiraat-map", () => ({
  mapHafsAyahToRiwayah: (surah: number, ayah: number) => ({ surah, ayah }),
}));

import { HizbRubuTab } from "./HizbRubuTab";

describe("HizbRubuTab", () => {
  it("filters by surah name and jumps to the selected Rub target", async () => {
    const user = userEvent.setup();
    const onJumpToAyah = vi.fn();

    render(<HizbRubuTab query="البقرة" onJumpToAyah={onJumpToAyah} />);

    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBeGreaterThan(0);

    await user.click(buttons[0]);
    expect(onJumpToAyah).toHaveBeenCalledTimes(1);
    expect(onJumpToAyah.mock.calls[0][0]).toMatchObject({
      surah: 2,
      page: expect.any(Number),
    });
  });

  it("shows empty state when query matches no Rub'", () => {
    render(<HizbRubuTab query="كلمة-غير-موجودة-12345" onJumpToAyah={vi.fn()} />);
    expect(screen.getByText(/لا توجد|لم يتم العثور|لا نتائج/)).toBeInTheDocument();
  });
});
