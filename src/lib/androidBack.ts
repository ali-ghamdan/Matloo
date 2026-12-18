import { useEffect, useRef } from "react";

type AndroidBackHandler = () => boolean;

declare global {
  interface Window {
    __matlooHandleAndroidBack?: () => boolean;
  }
}

const handlers: AndroidBackHandler[] = [];

export function registerAndroidBackHandler(
  handler: AndroidBackHandler,
): () => void {
  handlers.push(handler);
  return () => {
    const index = handlers.lastIndexOf(handler);
    if (index >= 0) {
      handlers.splice(index, 1);
    }
  };
}

export function dispatchAndroidBack(): boolean {
  for (let index = handlers.length - 1; index >= 0; index -= 1) {
    try {
      if (handlers[index]?.()) {
        return true;
      }
    } catch {
      // Keep checking lower handlers if one throws.
    }
  }
  return false;
}

export function installAndroidBackBridge(): () => void {
  window.__matlooHandleAndroidBack = dispatchAndroidBack;
  return () => {
    if (window.__matlooHandleAndroidBack === dispatchAndroidBack) {
      delete window.__matlooHandleAndroidBack;
    }
  };
}

/**
 * Registers a LIFO handler while `active` is true. Returning true means the
 * handler dismissed something and the Android activity should stay open.
 */
export function useAndroidBackHandler(
  active: boolean,
  handler: AndroidBackHandler,
): void {
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!active) {
      return;
    }
    return registerAndroidBackHandler(() => handlerRef.current());
  }, [active]);
}
