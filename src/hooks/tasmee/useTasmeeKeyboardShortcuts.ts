import { useEffect } from "react";

export function useTasmeeKeyboardShortcuts(options: {
  isActive: boolean;
  onPeekWord: () => void;
  onPeekNextAyah: () => void;
  onTempUnmaskActiveAyah: (unmask: boolean) => void;
}) {
  const { isActive, onPeekWord, onPeekNextAyah, onTempUnmaskActiveAyah } =
    options;

  useEffect(() => {
    if (!isActive) {
      return;
    }

    const isEditable = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target.isContentEditable
      );
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        isEditable(event.target)
      ) {
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        if (event.shiftKey) {
          onPeekNextAyah();
        } else {
          onPeekWord();
        }
      } else if (event.key === "Tab" && !event.repeat) {
        event.preventDefault();
        onTempUnmaskActiveAyah(true);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        onTempUnmaskActiveAyah(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [isActive, onPeekWord, onPeekNextAyah, onTempUnmaskActiveAyah]);
}
