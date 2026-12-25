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

  it("shows inline bookmark pills and assigns on a single tap", async () => {
    const user = userEvent.setup();
    const onAssignBookmark = vi.fn();
    const onClose = vi.fn();

    render(
      <MobileVerseSheet
        ayah={{ surah: 1, ayah: 1, page: 1 }}
        bookmarks={[
          {
            id: 1,
            name: "مراجعة",
            type: "single",
            resourceId: "hafs",
            color: "#10B981",
            createdAt: 1700000000,
            updatedAt: 1700000000,
            items: [
              {
                id: 10,
                bookmarkId: 1,
                surah: 1,
                ayah: 1,
                page: 1,
                createdAt: 1700000000,
              },
            ],
          },
          {
            id: 2,
            name: "تدبر",
            type: "single",
            resourceId: "hafs",
            color: "#3B82F6",
            createdAt: 1700000100,
            updatedAt: 1700000100,
            items: [],
          },
        ]}
        onClose={onClose}
        onCopy={vi.fn()}
        onCopyAsImage={vi.fn()}
        onOpenTafsir={vi.fn()}
        onPlay={vi.fn()}
        onPlayFromHere={vi.fn()}
        onTasmeeFromHere={vi.fn()}
        onAssignBookmark={onAssignBookmark}
        onOpenBookmarksSidebar={vi.fn()}
      />,
    );

    const assignedPill = screen.getByRole("button", { name: "مراجعة" });
    expect(assignedPill).toHaveAttribute("aria-pressed", "true");

    const unassignedPill = screen.getByRole("button", { name: "تدبر" });
    expect(unassignedPill).toHaveAttribute("aria-pressed", "false");
    await user.click(unassignedPill);
    expect(onAssignBookmark).toHaveBeenCalledWith(2, {
      surah: 1,
      ayah: 1,
      page: 1,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("replaces main view with in-place share sub-view and avoids stacking dialogs", async () => {
    const user = userEvent.setup();
    const callOrder: string[] = [];
    const onClose = vi.fn(() => callOrder.push("close"));
    const onCopyAsImage = vi.fn(() => callOrder.push("copyAsImage"));
    const onShareText = vi.fn();

    render(
      <MobileVerseSheet
        ayah={{ surah: 2, ayah: 255, page: 42 }}
        bookmarks={[]}
        onClose={onClose}
        onCopy={vi.fn()}
        onCopyAsImage={onCopyAsImage}
        onShareText={onShareText}
        onOpenTafsir={vi.fn()}
        onPlay={vi.fn()}
        onPlayFromHere={vi.fn()}
        onTasmeeFromHere={vi.fn()}
        onAssignBookmark={vi.fn()}
        onOpenBookmarksSidebar={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "مشاركة" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByText("مشاركة الآية")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "العودة إلى خيارات الآية" }),
    );
    expect(screen.getByText(/البَقَرَة/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "مشاركة" }));
    await user.click(screen.getByRole("button", { name: "مشاركة النص" }));
    expect(onShareText).toHaveBeenCalledWith({ surah: 2, ayah: 255, page: 42 });
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "مشاركة" }));
    await user.click(screen.getByRole("button", { name: "مشاركة كصورة" }));
    expect(onCopyAsImage).toHaveBeenCalledWith({ surah: 2, ayah: 255, page: 42 });
    expect(callOrder.slice(-2)).toEqual(["close", "copyAsImage"]);
  });

  it("falls back to onCopy when onShareText and navigator.share are absent", async () => {
    const user = userEvent.setup();
    const onCopy = vi.fn();
    const onClose = vi.fn();
    const originalShare = navigator.share;
    Object.defineProperty(navigator, "share", {
      value: undefined,
      configurable: true,
    });

    try {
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

      await user.click(screen.getByRole("button", { name: "مشاركة" }));
      await user.click(screen.getByRole("button", { name: "مشاركة النص" }));
      expect(onCopy).toHaveBeenCalledWith({ surah: 1, ayah: 1, page: 1 });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(navigator, "share", {
        value: originalShare,
        configurable: true,
      });
    }
  });
});
