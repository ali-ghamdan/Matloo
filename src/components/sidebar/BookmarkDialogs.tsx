import { useState, type FormEvent } from "react";
import { BookmarkIcon, CheckIcon, LayersIcon } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { BookmarkType, BookmarkWithItems } from "@/lib/ipc";
import { cn } from "@/lib/utils";

const BOOKMARK_COLOR_PRESETS = [
  { hex: "#4BB58E", label: "زمردي" },
  { hex: "#D49553", label: "كهرماني" },
  { hex: "#5E9ED6", label: "أزرق سماوي" },
  { hex: "#C87D8F", label: "وردي هادئ" },
  { hex: "#9E84D6", label: "بنفسجي" },
  { hex: "#C4A35A", label: "ذهبي دافئ" },
] as const;

interface ColorSwatchesProps {
  value: string;
  onChange: (hex: string) => void;
}

function ColorSwatches({ value, onChange }: ColorSwatchesProps) {
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      role="radiogroup"
      aria-label="لون الفاصل"
    >
      {BOOKMARK_COLOR_PRESETS.map((preset) => {
        const selected = value.toLowerCase() === preset.hex.toLowerCase();
        return (
          <button
            key={preset.hex}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={preset.label}
            onClick={() => onChange(preset.hex)}
            className={cn(
              "flex size-7 cursor-pointer items-center justify-center rounded-full border-2 transition-transform duration-150 motion-reduce:transition-none",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
              selected ? "scale-105 border-foreground" : "border-transparent",
            )}
            style={{ backgroundColor: preset.hex }}
          >
            {selected && (
              <CheckIcon className="size-3.5 text-background" strokeWidth={2.5} />
            )}
          </button>
        );
      })}
    </div>
  );
}

export interface CreateBookmarkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: {
    name: string;
    bookmarkType: BookmarkType;
    color: string;
  }) => Promise<void>;
}

function CreateBookmarkForm({
  onCancel,
  onSubmit,
}: {
  onCancel: () => void;
  onSubmit: CreateBookmarkDialogProps["onSubmit"];
}) {
  const [name, setName] = useState("");
  const [bookmarkType, setBookmarkType] = useState<BookmarkType>("single");
  const [color, setColor] = useState<string>(BOOKMARK_COLOR_PRESETS[0].hex);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("يرجى إدخال اسم الفاصل.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit({ name: trimmed, bookmarkType, color });
    } catch {
      setError("تعذّر إنشاء الفاصل. حاول مرة أخرى.");
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="create-bookmark-name">اسم الفاصل</Label>
        <Input
          id="create-bookmark-name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (error) setError(null);
          }}
          placeholder="مثال: الورد اليومي، آيات للتدبر..."
          aria-invalid={Boolean(error)}
          autoFocus
        />
        {error && (
          <p className="text-[0.8125rem] leading-[1.45] text-destructive">
            {error}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <Label>نوع الفاصل</Label>
        <RadioGroup
          value={bookmarkType}
          onValueChange={(value) => {
            if (value === "single" || value === "multi") {
              setBookmarkType(value);
              setColor(
                value === "single"
                  ? BOOKMARK_COLOR_PRESETS[0].hex
                  : BOOKMARK_COLOR_PRESETS[1].hex,
              );
            }
          }}
          className="flex flex-col gap-2"
        >
          <Label
            htmlFor="bookmark-type-single"
            className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-background/40 p-2.5"
          >
            <RadioGroupItem
              id="bookmark-type-single"
              value="single"
              className="mt-0.5"
            />
            <div className="flex flex-col gap-0.5">
              <span className="flex items-center gap-1.5 text-[0.9375rem] leading-[1.6] font-medium text-foreground">
                <BookmarkIcon className="size-3.5 text-bookmark-single" />
                فاصل متحرك
              </span>
              <span className="text-[0.8125rem] leading-[1.45] font-normal text-muted-foreground">
                ينتقل إلى آية واحدة فقط لتتبع موضع القراءة أو الورد.
              </span>
            </div>
          </Label>

          <Label
            htmlFor="bookmark-type-multi"
            className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-background/40 p-2.5"
          >
            <RadioGroupItem
              id="bookmark-type-multi"
              value="multi"
              className="mt-0.5"
            />
            <div className="flex flex-col gap-0.5">
              <span className="flex items-center gap-1.5 text-[0.9375rem] leading-[1.6] font-medium text-foreground">
                <LayersIcon className="size-3.5 text-bookmark-multi" />
                فاصل متعدد
              </span>
              <span className="text-[0.8125rem] leading-[1.45] font-normal text-muted-foreground">
                يجمع عدة آيات تحت تصنيف واحد للمراجعة والتدبر.
              </span>
            </div>
          </Label>
        </RadioGroup>
      </div>

      <div className="flex flex-col gap-2">
        <Label>اللون</Label>
        <ColorSwatches value={color} onChange={setColor} />
      </div>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={isSubmitting}
        >
          إلغاء
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          إنشاء الفاصل
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CreateBookmarkDialog({
  open,
  onOpenChange,
  isMobile = false,
  onSubmit,
}: CreateBookmarkDialogProps & { isMobile?: boolean }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>فاصل جديد</DialogTitle>
          <DialogDescription>
            {isMobile
              ? "أنشئ فاصلاً متحركاً أو متعدداً ثم طبّقه بالضغط المطوّل على أي آية."
              : "أنشئ فاصلاً متحركاً أو متعدداً ثم طبّقه على أي آية من قائمة النقر بالزر الأيمن."}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <CreateBookmarkForm
            onCancel={() => onOpenChange(false)}
            onSubmit={onSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export interface RenameBookmarkDialogProps {
  bookmark: BookmarkWithItems | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: {
    id: number;
    name: string;
    color: string;
  }) => Promise<void>;
}

function RenameBookmarkForm({
  bookmark,
  onCancel,
  onSubmit,
}: {
  bookmark: BookmarkWithItems;
  onCancel: () => void;
  onSubmit: RenameBookmarkDialogProps["onSubmit"];
}) {
  const [name, setName] = useState(bookmark.name);
  const [color, setColor] = useState(bookmark.color);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("يرجى إدخال اسم الفاصل.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit({ id: bookmark.id, name: trimmed, color });
    } catch {
      setError("تعذّر تحديث الفاصل. حاول مرة أخرى.");
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="rename-bookmark-name">اسم الفاصل</Label>
        <Input
          id="rename-bookmark-name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (error) setError(null);
          }}
          aria-invalid={Boolean(error)}
          autoFocus
        />
        {error && (
          <p className="text-[0.8125rem] leading-[1.45] text-destructive">
            {error}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <Label>اللون</Label>
        <ColorSwatches value={color} onChange={setColor} />
      </div>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={isSubmitting}
        >
          إلغاء
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          حفظ التعديلات
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RenameBookmarkDialog({
  bookmark,
  onOpenChange,
  onSubmit,
}: RenameBookmarkDialogProps) {
  return (
    <Dialog open={bookmark !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>تعديل الفاصل</DialogTitle>
          <DialogDescription>
            يمكنك تغيير اسم الفاصل أو لونه دون فقدان الآيات المحفوظة.
          </DialogDescription>
        </DialogHeader>
        {bookmark && (
          <RenameBookmarkForm
            key={bookmark.id}
            bookmark={bookmark}
            onCancel={() => onOpenChange(false)}
            onSubmit={onSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export interface DeleteBookmarkDialogProps {
  bookmark: BookmarkWithItems | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (id: number) => Promise<void>;
}

export function DeleteBookmarkDialog({
  bookmark,
  onOpenChange,
  onConfirm,
}: DeleteBookmarkDialogProps) {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleConfirm = async () => {
    if (!bookmark) return;
    setIsDeleting(true);
    try {
      await onConfirm(bookmark.id);
      onOpenChange(false);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <AlertDialog open={bookmark !== null} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>حذف الفاصل</AlertDialogTitle>
          <AlertDialogDescription>
            {bookmark
              ? `سيتم حذف الفاصل «${bookmark.name}» وجميع المواضع المرتبطة به نهائياً.`
              : ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>إلغاء</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={handleConfirm}
            disabled={isDeleting}
          >
            حذف
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
