import { useCallback, useEffect, useState } from "react";

export function useFocusMode() {
  const [isFocusMode, setIsFocusMode] = useState<boolean>(false);
  const [isFocusChromeVisible, setIsFocusChromeVisible] =
    useState<boolean>(false);

  const toggleFocusMode = useCallback(() => {
    setIsFocusMode((prev) => !prev);
    setIsFocusChromeVisible(false);
  }, []);

  const exitFocusMode = useCallback(() => {
    setIsFocusMode(false);
    setIsFocusChromeVisible(false);
  }, []);

  useEffect(() => {
    if (!isFocusMode) {
      return;
    }
    const handleMouseMove = (event: MouseEvent) => {
      if (event.clientY <= 48) {
        setIsFocusChromeVisible(true);
        return;
      }
      if (event.clientY > 96) {
        const target = event.target as HTMLElement | null;
        if (
          target?.closest(
            '[data-radix-popper-content-wrapper], [role="dialog"], [role="listbox"], [role="menu"]',
          )
        ) {
          return;
        }
        setIsFocusChromeVisible(false);
      }
    };
    window.addEventListener("mousemove", handleMouseMove);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
    };
  }, [isFocusMode]);

  return {
    isFocusMode,
    isFocusChromeVisible,
    toggleFocusMode,
    exitFocusMode,
  };
}
