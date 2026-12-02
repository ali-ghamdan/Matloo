import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { toArabicNumbers } from "@/lib/arabic-numbers";
import { MUSHAF_MAX_PAGE, MUSHAF_MIN_PAGE } from "@/lib/quran-engine";
import { cn } from "@/lib/utils";

export interface QuranicPageNumberProps {
  pageNumber: number;
  onPageJump: (targetPage: number) => void;
  className?: string;
}

function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .trim();
}

function parsePageInput(raw: string): number | null {
  const normalized = normalizeDigits(raw);
  if (!/^\d{1,3}$/.test(normalized)) {
    return null;
  }
  const parsed = Number.parseInt(normalized, 10);
  if (parsed < MUSHAF_MIN_PAGE || parsed > MUSHAF_MAX_PAGE) {
    return null;
  }
  return parsed;
}

function QuranicMedallionFrame({ invalid }: { invalid?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 112 36"
      fill="none"
      className={cn(
        "pointer-events-none absolute inset-0 size-full transition-colors duration-150 motion-reduce:transition-none",
        invalid ? "text-destructive" : "text-border group-hover:text-input",
      )}
    >
      {/* Outer scalloped cartouche */}
      <path
        d="M16 5.5H96C98.8 5.5 101 7.7 101.8 10.4L107.2 18L101.8 25.6C101 28.3 98.8 30.5 96 30.5H16C13.2 30.5 11 28.3 10.2 25.6L4.8 18L10.2 10.4C11 7.7 13.2 5.5 16 5.5Z"
        stroke="currentColor"
        strokeWidth="1.25"
      />
      {/* Inner fine hairline */}
      <path
        d="M19 8.5H93C95.1 8.5 96.8 10 97.5 12L102 18L97.5 24C96.8 26 95.1 27.5 93 27.5H19C16.9 27.5 15.2 26 14.5 24L10 18L14.5 12C15.2 10 16.9 8.5 19 8.5Z"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="0.9"
      />
      {/* Side ornamental finials */}
      <circle cx="15" cy="18" r="1.4" fill="currentColor" fillOpacity="0.65" />
      <circle cx="97" cy="18" r="1.4" fill="currentColor" fillOpacity="0.65" />
    </svg>
  );
}

export function QuranicPageNumber({
  pageNumber,
  onPageJump,
  className,
}: QuranicPageNumberProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(String(pageNumber));
  const [isInvalid, setIsInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const startEditing = () => {
    setDraft(String(pageNumber));
    setIsInvalid(false);
    setIsEditing(true);
  };

  const cancelEditing = () => {
    setIsEditing(false);
    setIsInvalid(false);
    setDraft(String(pageNumber));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = parsePageInput(draft);
    if (target === null) {
      setIsInvalid(true);
      return;
    }
    setIsEditing(false);
    setIsInvalid(false);
    if (target !== pageNumber) {
      onPageJump(target);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelEditing();
    }
  };

  return (
    <div className={cn("mt-3 flex justify-center", className)}>
      {isEditing ? (
        <form
          onSubmit={handleSubmit}
          className="group relative flex h-9 w-28 items-center justify-center"
        >
          <QuranicMedallionFrame invalid={isInvalid} />
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            dir="ltr"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (isInvalid) {
                setIsInvalid(false);
              }
            }}
            onBlur={cancelEditing}
            onKeyDown={handleKeyDown}
            maxLength={3}
            aria-label="أدخل رقم الصفحة من 1 إلى 604"
            aria-invalid={isInvalid}
            className={cn(
              "relative z-10 h-6 w-16 rounded-sm bg-popover/90 text-center text-[0.8125rem] leading-[1.45] font-medium tabular-nums text-foreground outline-none",
              "focus-visible:ring-2 focus-visible:ring-ring",
              isInvalid && "ring-2 ring-destructive focus-visible:ring-destructive",
            )}
          />
        </form>
      ) : (
        <button
          type="button"
          onClick={startEditing}
          aria-label={`الصفحة ${toArabicNumbers(pageNumber)}، اضغط للانتقال إلى صفحة أخرى`}
          className={cn(
            "group relative flex h-9 w-28 cursor-pointer items-center justify-center rounded-md",
            "text-[0.8125rem] leading-[1.45] font-medium tabular-nums text-muted-foreground",
            "transition-colors duration-150 hover:text-foreground motion-reduce:transition-none",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          )}
        >
          <QuranicMedallionFrame />
          <span className="relative z-10">{toArabicNumbers(pageNumber)}</span>
        </button>
      )}
    </div>
  );
}
