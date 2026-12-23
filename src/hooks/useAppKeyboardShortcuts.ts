import { useEffect } from "react";

export function useAppKeyboardShortcuts(options: {
  isFocusMode: boolean;
  isSidebarOpen: boolean;
  stepUiZoom: (direction: 1 | -1) => void;
  resetUiZoom: () => void;
  toggleFocusMode: () => void;
  exitFocusMode: () => void;
  toggleSidebar: () => void;
}) {
  const {
    isFocusMode,
    isSidebarOpen,
    stepUiZoom,
    resetUiZoom,
    toggleFocusMode,
    exitFocusMode,
    toggleSidebar,
  } = options;

  // Wire Ctrl/Cmd+B to toggle the floating sidebar.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "b"
      ) {
        event.preventDefault();
        toggleSidebar();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [toggleSidebar]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const isEditable =
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      const isDialogOpen =
        document.querySelector('[role="dialog"]') !== null;

      if ((event.ctrlKey || event.metaKey) && !isEditable) {
        if (
          event.key === "+" ||
          event.key === "=" ||
          event.code === "NumpadAdd"
        ) {
          event.preventDefault();
          stepUiZoom(1);
          return;
        }
        if (
          event.key === "-" ||
          event.key === "_" ||
          event.code === "NumpadSubtract"
        ) {
          event.preventDefault();
          stepUiZoom(-1);
          return;
        }
        if (event.key === "0" || event.code === "Numpad0") {
          event.preventDefault();
          resetUiZoom();
          return;
        }
      }

      if (event.key === "F11") {
        event.preventDefault();
        toggleFocusMode();
        return;
      }

      if (
        event.key === "Escape" &&
        isFocusMode &&
        !isSidebarOpen &&
        !isDialogOpen
      ) {
        exitFocusMode();
        return;
      }

      if (
        event.key === "f" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        !isEditable &&
        !isDialogOpen
      ) {
        event.preventDefault();
        toggleFocusMode();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    exitFocusMode,
    isFocusMode,
    isSidebarOpen,
    resetUiZoom,
    stepUiZoom,
    toggleFocusMode,
  ]);
}
