import type { ComponentProps } from "react";
import { MobileChrome } from "@/components/chrome/MobileChrome";
import { Titlebar } from "@/components/chrome/Titlebar";

export function AppTopChrome({
  isAndroid,
  mobileChromeProps,
  titlebarProps,
}: {
  isAndroid: boolean;
  mobileChromeProps: ComponentProps<typeof MobileChrome>;
  titlebarProps: ComponentProps<typeof Titlebar>;
}) {
  if (isAndroid) {
    return <MobileChrome {...mobileChromeProps} />;
  }
  return <Titlebar {...titlebarProps} />;
}
