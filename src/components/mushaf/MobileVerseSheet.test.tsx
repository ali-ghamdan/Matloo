import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MobileVerseSheet } from "./MobileVerseSheet";

describe("MobileVerseSheet", () => {
  it("opens for a selected ayah and triggers copy and close", async () => {
    const user = userEvent.setup();
    const onCopy = vi.fn();
    const onClose = vi.fn();

    render(
      <MobileVerseSheet
        ayah={{ surah: 1, ayah: 1, page: 1 }}
        bookmarks={[]}
        onClose={onClose}
        onCopy={onCopy}
        onCopyAsImage={vi.fn()}
        onOpenTafsir={vi.fn()}
        onPlay={vi.fn()}
        onPlayFromHere={vi.fn()}
        onTasmeeFromHere={vi.fn()}
        onAssignBookmark={vi.fn()}
        onOpenBookmarksSidebar={vi.fn()}
      />,
    );

    expect(screen.getByText(/الفَاتِحة/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /نسخ النص|نسخ/ }));
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(
      screen.getByRole("button", { name: "إغلاق نافذة الآية" }),
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
