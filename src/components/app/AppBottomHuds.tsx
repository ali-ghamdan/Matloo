import type { ComponentProps } from "react";
import { MobileAudioHud } from "@/components/audio/MobileAudioHud";
import { AudioPlayerHud } from "@/components/audio/AudioPlayerHud";

export function AppBottomHuds({
  isAndroid,
  isFocusMode,
  isFocusChromeVisible,
  mobileAudioHudProps,
  audioPlayerHudProps,
}: {
  isAndroid: boolean;
  isFocusMode: boolean;
  isFocusChromeVisible: boolean;
  mobileAudioHudProps: ComponentProps<typeof MobileAudioHud>;
  audioPlayerHudProps: ComponentProps<typeof AudioPlayerHud>;
}) {
  if (isAndroid) {
    return <MobileAudioHud {...mobileAudioHudProps} />;
  }
  if (isFocusMode && !isFocusChromeVisible) {
    return null;
  }
  return <AudioPlayerHud {...audioPlayerHudProps} />;
}
