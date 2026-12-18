import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BookmarkIcon,
  BookOpenTextIcon,
  CheckIcon,
  CopyIcon,
  HeadphonesIcon,
  ImageIcon,
  InfoIcon,
  LayersIcon,
  MicIcon,
  PlayIcon,
  PlusIcon,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  toAyahKey,
  type SelectedAyah,
} from "@/hooks/useAyahSelection";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { useAndroidBackHandler } from "@/lib/androidBack";
import type { BookmarkWithItems } from "@/lib/ipc";

export interface AyahContextMenuProps {
  children: ReactNode;
  selectedAyahs: readonly SelectedAyah[];
  bookmarks: readonly BookmarkWithItems[];
  onResolveContextAyah: (clientX: number, clientY: number) => SelectedAyah | null;
  onEnsureContextSelection: (ayah: SelectedAyah) => SelectedAyah[];
  onClearSelection: () => void;
  onCopyAyahs: (ayahs: readonly SelectedAyah[]) => void;
  onCopyAyahsAsImage: (ayahs: readonly SelectedAyah[]) => void;
  onAssignSingleBookmark: (bookmarkId: number, ayah: SelectedAyah) => void;
  onToggleMultiBookmark: (
    bookmarkId: number,
    ayahs: readonly SelectedAyah[],
  ) => void;
  onOpenBookmarksSidebar: () => void;
  onOpenTafsir?: (ayahs: readonly SelectedAyah[]) => void;
  showQiraatInspector?: boolean;
  onOpenQiraatInspector?: (ayahs: readonly SelectedAyah[]) => void;
  onPlaySingleAyah?: (ayah: SelectedAyah) => void;
  onPlayFromAyah?: (ayah: SelectedAyah) => void;
  onPlaySelectedRange?: (ayahs: readonly SelectedAyah[]) => void;
  onTasmeeFromAyah?: (ayah: SelectedAyah) => void;
  onTasmeeSelectedRange?: (ayahs: readonly SelectedAyah[]) => void;
}

export function AyahContextMenu({
  children,
  selectedAyahs,
  bookmarks,
  onResolveContextAyah,
  onEnsureContextSelection,
  onClearSelection,
  onCopyAyahs,
  onCopyAyahsAsImage,
  onAssignSingleBookmark,
  onToggleMultiBookmark,
  onOpenBookmarksSidebar,
  onOpenTafsir,
  showQiraatInspector = false,
  onOpenQiraatInspector,
  onPlaySingleAyah,
  onPlayFromAyah,
  onPlaySelectedRange,
  onTasmeeFromAyah,
  onTasmeeSelectedRange,
}: AyahContextMenuProps) {
  const [open, setOpen] = useState(false);
  const allowOpenRef = useRef(false);

  useAndroidBackHandler(open, () => {
    allowOpenRef.current = false;
    setOpen(false);
    return true;
  });

  const singleBookmarks = useMemo(
    () => bookmarks.filter((bookmark) => bookmark.type === "single"),
    [bookmarks],
  );

  const multiBookmarks = useMemo(
    () => bookmarks.filter((bookmark) => bookmark.type === "multi"),
    [bookmarks],
  );

  const isMultiSelected = selectedAyahs.length > 1;
  const activeSingleAyah =
    selectedAyahs.length === 1 ? selectedAyahs[0] : null;

  const handleContextMenuCapture = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const hitAyah = onResolveContextAyah(event.clientX, event.clientY);
      if (!hitAyah) {
        allowOpenRef.current = false;
        onClearSelection();
        return;
      }

      onEnsureContextSelection(hitAyah);
      allowOpenRef.current = true;
    },
    [onResolveContextAyah, onEnsureContextSelection, onClearSelection],
  );

  const handleOpenChange = useCallback(
    (
      nextOpen: boolean,
      eventDetails: { cancel: () => void },
    ) => {
      if (nextOpen && !allowOpenRef.current) {
        eventDetails.cancel();
        return;
      }
      if (!nextOpen) {
        allowOpenRef.current = false;
      }
      setOpen(nextOpen);
    },
    [],
  );

  const copyLabel =
    selectedAyahs.length > 1
      ? `نسخ الآيات (${toArabicNumbers(selectedAyahs.length)})`
      : "نسخ الآية";

  const tafsirLabel =
    selectedAyahs.length > 1
      ? `تفسير الآيات (${toArabicNumbers(selectedAyahs.length)})`
      : "تفسير الآية";

  return (
    <ContextMenu open={open} onOpenChange={handleOpenChange}>
      <ContextMenuTrigger
        onContextMenuCapture={handleContextMenuCapture}
        className="block size-full"
      >
        {children}
      </ContextMenuTrigger>

      <ContextMenuContent className="min-w-52">
        <ContextMenuGroup>
          <ContextMenuItem
            disabled={selectedAyahs.length === 0}
            onClick={() => {
              if (selectedAyahs.length > 0) {
                onCopyAyahs(selectedAyahs);
              }
            }}
          >
            <CopyIcon aria-hidden="true" />
            <span>{copyLabel}</span>
          </ContextMenuItem>
          <ContextMenuItem
            disabled={selectedAyahs.length === 0}
            onClick={() => {
              if (selectedAyahs.length > 0) {
                onCopyAyahsAsImage(selectedAyahs);
              }
            }}
          >
            <ImageIcon aria-hidden="true" />
            <span>نسخ كصورة...</span>
          </ContextMenuItem>
          <ContextMenuItem
            disabled={selectedAyahs.length === 0}
            onClick={() => {
              if (selectedAyahs.length > 0 && onOpenTafsir) {
                onOpenTafsir(selectedAyahs);
              }
            }}
          >
            <BookOpenTextIcon aria-hidden="true" />
            <span>{tafsirLabel}</span>
          </ContextMenuItem>
          {showQiraatInspector && onOpenQiraatInspector && (
            <ContextMenuItem
              disabled={selectedAyahs.length === 0}
              onClick={() => {
                if (selectedAyahs.length > 0) {
                  onOpenQiraatInspector(selectedAyahs);
                }
              }}
            >
              <InfoIcon aria-hidden="true" />
              <span>أحكام الرواية والخلاف...</span>
            </ContextMenuItem>
          )}
        </ContextMenuGroup>

        {(activeSingleAyah || selectedAyahs.length > 1) && (
          <ContextMenuGroup>
            {!isMultiSelected && activeSingleAyah && (
              <>
                <ContextMenuItem
                  onClick={() => {
                    if (activeSingleAyah) {
                      onPlaySingleAyah?.(activeSingleAyah);
                    }
                  }}
                >
                  <PlayIcon aria-hidden="true" />
                  <span>تشغيل هذه الآية</span>
                </ContextMenuItem>
                <ContextMenuItem
                  onClick={() => {
                    if (activeSingleAyah) {
                      onPlayFromAyah?.(activeSingleAyah);
                    }
                  }}
                >
                  <HeadphonesIcon aria-hidden="true" />
                  <span>تشغيل من هذه الآية</span>
                </ContextMenuItem>
                {onTasmeeFromAyah && (
                  <ContextMenuItem
                    onClick={() => onTasmeeFromAyah(activeSingleAyah)}
                  >
                    <MicIcon aria-hidden="true" />
                    <span>التسميع من هذه الآية</span>
                  </ContextMenuItem>
                )}
              </>
            )}
            {onTasmeeSelectedRange && selectedAyahs.length >= 1 && (
              <ContextMenuItem
                onClick={() => onTasmeeSelectedRange(selectedAyahs)}
              >
                <MicIcon aria-hidden="true" />
                <span>تسميع الآيات المحددة</span>
              </ContextMenuItem>
            )}
            {isMultiSelected && selectedAyahs.length > 1 && (
              <ContextMenuItem
                onClick={() => onPlaySelectedRange?.(selectedAyahs)}
              >
                <HeadphonesIcon aria-hidden="true" />
                <span>تشغيل النطاق المحدد</span>
              </ContextMenuItem>
            )}
          </ContextMenuGroup>
        )}

        <ContextMenuSeparator />

        <ContextMenuGroup>
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={isMultiSelected || !activeSingleAyah}>
              <BookmarkIcon
                aria-hidden="true"
                className="text-bookmark-single"
              />
              <span>فاصل متحرك</span>
            </ContextMenuSubTrigger>

            <ContextMenuSubContent className="min-w-48">
              <ContextMenuGroup>
                {singleBookmarks.length === 0 ? (
                  <ContextMenuItem onClick={onOpenBookmarksSidebar}>
                    <PlusIcon aria-hidden="true" />
                    <span>إنشاء فاصل متحرك...</span>
                  </ContextMenuItem>
                ) : (
                  singleBookmarks.map((bookmark) => {
                    const currentItem = bookmark.items[0] ?? null;
                    const isAssignedHere =
                      activeSingleAyah !== null &&
                      currentItem !== null &&
                      currentItem.surah === activeSingleAyah.surah &&
                      currentItem.ayah === activeSingleAyah.ayah;

                    return (
                      <ContextMenuItem
                        key={bookmark.id}
                        onClick={() => {
                          if (activeSingleAyah) {
                            onAssignSingleBookmark(
                              bookmark.id,
                              activeSingleAyah,
                            );
                          }
                        }}
                      >
                        <BookmarkIcon
                          aria-hidden="true"
                          style={{
                            color: bookmark.color,
                            fill: bookmark.color,
                          }}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {bookmark.name}
                        </span>
                        {isAssignedHere && (
                          <CheckIcon
                            aria-hidden="true"
                            className="ms-auto size-3.5 text-primary"
                          />
                        )}
                      </ContextMenuItem>
                    );
                  })
                )}
              </ContextMenuGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>

          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={selectedAyahs.length === 0}>
              <LayersIcon
                aria-hidden="true"
                className="text-bookmark-multi"
              />
              <span>فاصل متعدد</span>
            </ContextMenuSubTrigger>

            <ContextMenuSubContent className="min-w-48">
              <ContextMenuGroup>
                {multiBookmarks.length === 0 ? (
                  <ContextMenuItem onClick={onOpenBookmarksSidebar}>
                    <PlusIcon aria-hidden="true" />
                    <span>إنشاء فاصل متعدد...</span>
                  </ContextMenuItem>
                ) : (
                  multiBookmarks.map((bookmark) => {
                    const itemKeySet = new Set(
                      bookmark.items.map((item) =>
                        toAyahKey(item.surah, item.ayah),
                      ),
                    );
                    const matchedCount = selectedAyahs.filter((ayah) =>
                      itemKeySet.has(toAyahKey(ayah.surah, ayah.ayah)),
                    ).length;
                    const allChecked =
                      selectedAyahs.length > 0 &&
                      matchedCount === selectedAyahs.length;
                    const partiallyChecked =
                      matchedCount > 0 && matchedCount < selectedAyahs.length;

                    return (
                      <ContextMenuCheckboxItem
                        key={bookmark.id}
                        checked={allChecked}
                        closeOnClick={false}
                        onCheckedChange={() => {
                          if (selectedAyahs.length > 0) {
                            onToggleMultiBookmark(bookmark.id, selectedAyahs);
                          }
                        }}
                      >
                        <LayersIcon
                          aria-hidden="true"
                          style={{ color: bookmark.color }}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {bookmark.name}
                        </span>
                        {partiallyChecked && (
                          <span className="text-[0.75rem] tabular-nums text-muted-foreground">
                            ({toArabicNumbers(matchedCount)}/{toArabicNumbers(selectedAyahs.length)})
                          </span>
                        )}
                      </ContextMenuCheckboxItem>
                    );
                  })
                )}
              </ContextMenuGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  );
}
