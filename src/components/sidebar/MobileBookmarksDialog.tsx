import { XIcon } from "lucide-react";
import type { AyahTeleportTarget } from "@/components/search/HizbRubuTab";
import { SidebarBookmarksTab } from "@/components/sidebar/SidebarBookmarksTab";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { BookmarkType, BookmarkWithItems } from "@/lib/ipc";

export interface MobileBookmarksDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookmarks: BookmarkWithItems[];
  isLoading: boolean;
  error: string | null;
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

export function MobileBookmarksDialog({
  open,
  onOpenChange,
  bookmarks,
  isLoading,
  error,
  onJumpToAyah,
  onCreateBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
}: MobileBookmarksDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        showCloseButton={false}
        placement="side-start"
        className="pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-sidebar-border px-4 py-2.5">
          <DialogTitle className="text-base font-semibold">الفواصل</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onOpenChange(false)}
            aria-label="إغلاق الفواصل"
            className="size-10 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <SidebarBookmarksTab
            bookmarks={bookmarks}
            isLoading={isLoading}
            error={error}
            isMobile
            onJumpToAyah={(target) => {
              onJumpToAyah(target);
              onOpenChange(false);
            }}
            onCreateBookmark={onCreateBookmark}
            onUpdateBookmark={onUpdateBookmark}
            onDeleteBookmark={onDeleteBookmark}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
