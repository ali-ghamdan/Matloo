import { useState } from "react";
import {
  BookmarkIcon,
  LayersIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import {
  CreateBookmarkDialog,
  DeleteBookmarkDialog,
  RenameBookmarkDialog,
} from "@/components/sidebar/BookmarkDialogs";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SURAH_BY_NUMBER } from "@/data/quran-metadata";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import type {
  BookmarkItem,
  BookmarkType,
  BookmarkWithItems,
} from "@/lib/ipc";

export interface SidebarBookmarksTabProps {
  bookmarks: BookmarkWithItems[];
  isLoading: boolean;
  error: string | null;
  isMobile?: boolean;
  onJumpToAyah: (target: AyahTeleportTarget) => void;
  onCreateBookmark: (input: {
    name: string;
    bookmarkType: BookmarkType;
    color: string;
  }) => Promise<BookmarkWithItems>;
  onUpdateBookmark: (input: {
    id: number;
    name?: string;
    color?: string;
  }) => Promise<BookmarkWithItems>;
  onDeleteBookmark: (id: number) => Promise<void>;
}

function formatBookmarkLocation(item: BookmarkItem): string {
  const surah = SURAH_BY_NUMBER.get(item.surah);
  const surahLabel = surah ? surah.nameAr : `سورة ${toArabicNumbers(item.surah)}`;
  return `${surahLabel} · آية ${toArabicNumbers(item.ayah)}`;
}

export function SidebarBookmarksTab({
  bookmarks,
  isLoading,
  error,
  isMobile = false,
  onJumpToAyah,
  onCreateBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
}: SidebarBookmarksTabProps) {
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [renamingBookmark, setRenamingBookmark] =
    useState<BookmarkWithItems | null>(null);
  const [deletingBookmark, setDeletingBookmark] =
    useState<BookmarkWithItems | null>(null);

  const singleBookmarks = bookmarks.filter((b) => b.type === "single");
  const multiBookmarks = bookmarks.filter((b) => b.type === "multi");

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 items-center justify-between px-4">
        <span className="text-[0.8125rem] leading-[1.45] text-muted-foreground">
          إدارة الفواصل
        </span>
        <Button
          type="button"
          size="sm"
          onClick={() => setIsCreateOpen(true)}
        >
          <PlusIcon data-icon="inline-start" />
          فاصل جديد
        </Button>
      </div>

      {error && (
        <p
          role="alert"
          className="mx-4 rounded-md bg-destructive/10 px-3 py-2 text-[0.8125rem] leading-[1.45] text-destructive"
        >
          {error}
        </p>
      )}

      {isLoading ? (
        <div
          className="flex flex-1 items-center justify-center p-4 text-[0.8125rem] leading-[1.45] text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          جارٍ تحميل الفواصل...
        </div>
      ) : bookmarks.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-4 pb-6">
          <Empty className="border border-dashed border-border p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BookmarkIcon />
              </EmptyMedia>
              <EmptyTitle>لا توجد فواصل بعد</EmptyTitle>
              <EmptyDescription>
                {isMobile
                  ? "أنشئ فاصلاً متحركاً لتتبع موضع القراءة أو فاصلاً متعدداً لجمع الآيات، ثم طبّقه بالضغط المطوّل على أي آية."
                  : "أنشئ فاصلاً متحركاً لتتبع موضع القراءة أو فاصلاً متعدداً لجمع الآيات، ثم طبّقه بالنقر بالزر الأيمن على أي آية."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                type="button"
                size="sm"
                onClick={() => setIsCreateOpen(true)}
              >
                <PlusIcon data-icon="inline-start" />
                فاصل جديد
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-6 px-4 pb-4">
            {/* Single-Bookmarks (فواصل متحركة) */}
            <section aria-label="فواصل متحركة" className="flex flex-col gap-2">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-[0.8125rem] leading-[1.45] font-semibold text-muted-foreground">
                  فواصل متحركة
                </h2>
                <span className="text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                  {toArabicNumbers(singleBookmarks.length)}
                </span>
              </div>

              {singleBookmarks.length === 0 ? (
                <p className="rounded-md bg-muted/30 px-3 py-2.5 text-[0.8125rem] leading-[1.45] text-muted-foreground">
                  لا توجد فواصل متحركة.
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {singleBookmarks.map((bookmark) => {
                    const activeItem = bookmark.items[0] ?? null;
                    return (
                      <div
                        key={bookmark.id}
                        className="group flex items-center gap-1 rounded-lg border border-border/60 bg-background/40 p-1.5 transition-colors duration-150 hover:bg-sidebar-accent/70 motion-reduce:transition-none"
                      >
                        <button
                          type="button"
                          disabled={!activeItem}
                          onClick={() => {
                            if (activeItem) {
                              onJumpToAyah({
                                surah: activeItem.surah,
                                ayah: activeItem.ayah,
                                page: activeItem.page,
                              });
                            }
                          }}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring disabled:cursor-default disabled:opacity-75"
                        >
                          <BookmarkIcon
                            aria-hidden="true"
                            className="size-4 shrink-0"
                            style={{
                              color: bookmark.color,
                              fill: bookmark.color,
                            }}
                          />
                          <div className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-[0.9375rem] leading-[1.6] font-medium text-sidebar-foreground">
                              {bookmark.name}
                            </span>
                            <span className="truncate text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                              {activeItem
                                ? `${formatBookmarkLocation(activeItem)} · ص ${toArabicNumbers(activeItem.page)}`
                                : "غير معيّن على آية بعد"}
                            </span>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => setRenamingBookmark(bookmark)}
                            aria-label={`تعديل الفاصل ${bookmark.name}`}
                          >
                            <PencilIcon />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => setDeletingBookmark(bookmark)}
                            aria-label={`حذف الفاصل ${bookmark.name}`}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2Icon />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Multi-Bookmarks (فواصل متعددة) */}
            <section aria-label="فواصل متعددة" className="flex flex-col gap-2">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-[0.8125rem] leading-[1.45] font-semibold text-muted-foreground">
                  فواصل متعددة
                </h2>
                <span className="text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                  {toArabicNumbers(multiBookmarks.length)}
                </span>
              </div>

              {multiBookmarks.length === 0 ? (
                <p className="rounded-md bg-muted/30 px-3 py-2.5 text-[0.8125rem] leading-[1.45] text-muted-foreground">
                  لا توجد فواصل متعددة.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {multiBookmarks.map((bookmark) => (
                    <div
                      key={bookmark.id}
                      className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-background/40 p-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <LayersIcon
                            aria-hidden="true"
                            className="size-4 shrink-0"
                            style={{ color: bookmark.color }}
                          />
                          <span className="truncate text-[0.9375rem] leading-[1.6] font-medium text-sidebar-foreground">
                            {bookmark.name}
                          </span>
                          <span className="shrink-0 text-[0.8125rem] leading-[1.45] tabular-nums text-muted-foreground">
                            ({toArabicNumbers(bookmark.items.length)})
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => setRenamingBookmark(bookmark)}
                            aria-label={`تعديل الفاصل ${bookmark.name}`}
                          >
                            <PencilIcon />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => setDeletingBookmark(bookmark)}
                            aria-label={`حذف الفاصل ${bookmark.name}`}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2Icon />
                          </Button>
                        </div>
                      </div>

                      {bookmark.items.length === 0 ? (
                        <p className="px-1 text-[0.8125rem] leading-[1.45] text-muted-foreground">
                          لا توجد آيات محفوظة بعد.
                        </p>
                      ) : (
                        <div className="flex flex-col gap-1">
                          {bookmark.items.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() =>
                                onJumpToAyah({
                                  surah: item.surah,
                                  ayah: item.ayah,
                                  page: item.page,
                                })
                              }
                              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-[0.8125rem] leading-[1.45] transition-colors duration-150 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none"
                            >
                              <span className="truncate text-sidebar-foreground">
                                {formatBookmarkLocation(item)}
                              </span>
                              <span className="shrink-0 tabular-nums text-muted-foreground">
                                ص {toArabicNumbers(item.page)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </ScrollArea>
      )}

      <CreateBookmarkDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        isMobile={isMobile}
        onSubmit={async (input) => {
          await onCreateBookmark(input);
          setIsCreateOpen(false);
        }}
      />

      <RenameBookmarkDialog
        bookmark={renamingBookmark}
        onOpenChange={(open) => {
          if (!open) setRenamingBookmark(null);
        }}
        onSubmit={async (input) => {
          await onUpdateBookmark(input);
          setRenamingBookmark(null);
        }}
      />

      <DeleteBookmarkDialog
        bookmark={deletingBookmark}
        onOpenChange={(open) => {
          if (!open) setDeletingBookmark(null);
        }}
        onConfirm={onDeleteBookmark}
      />
    </div>
  );
}
