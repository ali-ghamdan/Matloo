import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MobileBookmarksDialog } from "./MobileBookmarksDialog";
import type { BookmarkWithItems } from "@/lib/ipc";

const SAMPLE_BOOKMARKS: BookmarkWithItems[] = [
  {
    id: 1,
    name: "ورد الحفظ",
    type: "single",
    resourceId: "hafs",
    color: "#38bdf8",
    createdAt: 1700000000,
    updatedAt: 1700000000,
    items: [
      {
        id: 10,
        bookmarkId: 1,
        surah: 2,
        ayah: 255,
        page: 42,
        createdAt: 1700000000,
      },
    ],
  },
  {
    id: 2,
    name: "مواضع متشابهة",
    type: "multi",
    resourceId: "hafs",
    color: "#f59e0b",
    createdAt: 1700000100,
    updatedAt: 1700000100,
    items: [
      {
        id: 20,
        bookmarkId: 2,
        surah: 1,
        ayah: 1,
        page: 1,
        createdAt: 1700000100,
      },
      {
        id: 21,
        bookmarkId: 2,
        surah: 18,
        ayah: 10,
        page: 294,
        createdAt: 1700000100,
      },
    ],
  },
];

describe("MobileBookmarksDialog", () => {
  it("renders single and multi bookmarks and jumps to an ayah then closes", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onJumpToAyah = vi.fn();

    render(
      <MobileBookmarksDialog
        open
        onOpenChange={onOpenChange}
        bookmarks={SAMPLE_BOOKMARKS}
        isLoading={false}
        error={null}
        onJumpToAyah={onJumpToAyah}
        onCreateBookmark={vi.fn()}
        onUpdateBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
      />,
    );

    expect(screen.getByText("ورد الحفظ")).toBeInTheDocument();
    expect(screen.getByText("مواضع متشابهة")).toBeInTheDocument();

    // Jump from single bookmark item (page 42, surah 2, ayah 255)
    await user.click(screen.getByText("ورد الحفظ"));
    expect(onJumpToAyah).toHaveBeenCalledWith({
      surah: 2,
      ayah: 255,
      page: 42,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes when close button is clicked and displays error banner", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();

    render(
      <MobileBookmarksDialog
        open
        onOpenChange={onOpenChange}
        bookmarks={[]}
        isLoading={false}
        error="تعذر تحميل الفواصل"
        onJumpToAyah={vi.fn()}
        onCreateBookmark={vi.fn()}
        onUpdateBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
      />,
    );

    expect(screen.getByText("تعذر تحميل الفواصل")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "إغلاق الفواصل" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("uses touch-aware long-press copy in empty state without desktop right-click text", () => {
    render(
      <MobileBookmarksDialog
        open
        onOpenChange={vi.fn()}
        bookmarks={[]}
        isLoading={false}
        error={null}
        onJumpToAyah={vi.fn()}
        onCreateBookmark={vi.fn()}
        onUpdateBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
      />,
    );

    expect(screen.getByText(/بالضغط المطوّل على أي آية/)).toBeInTheDocument();
    expect(screen.queryByText(/النقر بالزر الأيمن/)).not.toBeInTheDocument();
  });
});
