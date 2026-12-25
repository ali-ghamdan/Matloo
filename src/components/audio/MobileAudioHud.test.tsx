import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MobileAudioHud } from "./MobileAudioHud";

describe("MobileAudioHud", () => {
  it("dispatches pause, next, previous, and stop once each", async () => {
    const user = userEvent.setup();
    const onPause = vi.fn();
    const onResume = vi.fn();
    const onStop = vi.fn();
    const onNextAyah = vi.fn();
    const onPrevAyah = vi.fn();

    render(
      <MobileAudioHud
        chromeVisible
        status="playing"
        isBuffering={false}
        recitation={{
          id: 1,
          reciterId: 1,
          reciterName: "القارئ التجريبي",
          moshafName: "حفص عن عاصم",
          server: "https://example.com/",
          surahTotal: 114,
          surahList: [1],
          riwayahCode: "hafs",
          hasTimings: false,
        } as never}
        range={{ startSurah: 1, startAyah: 1, endSurah: 1, endAyah: 7 }}
        errorMessage={null}
        onOpenSettings={vi.fn()}
        onPause={onPause}
        onResume={onResume}
        onStop={onStop}
        onNextAyah={onNextAyah}
        onPrevAyah={onPrevAyah}
        onDismissError={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "إيقاف مؤقت" }));
    expect(onPause).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "الآية التالية" }));
    expect(onNextAyah).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "الآية السابقة" }));
    expect(onPrevAyah).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "إيقاف التلاوة" }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("renders error banner and allows dismissing it", async () => {
    const user = userEvent.setup();
    const onDismissError = vi.fn();

    render(
      <MobileAudioHud
        chromeVisible
        status="paused"
        isBuffering={false}
        recitation={null}
        range={null}
        errorMessage="تعذر تشغيل التلاوة"
        onOpenSettings={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onDismissError={onDismissError}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("تعذر تشغيل التلاوة");
    await user.click(
      screen.getByRole("button", { name: "إغلاق رسالة الخطأ" }),
    );
    expect(onDismissError).toHaveBeenCalledTimes(1);
  });

  it("shows jump-back pill when reading a different page than playing ayah", async () => {
    const user = userEvent.setup();
    const onJumpToPlayingAyah = vi.fn();

    render(
      <MobileAudioHud
        chromeVisible
        status="playing"
        isBuffering={false}
        recitation={null}
        range={{ startSurah: 2, startAyah: 1, endSurah: 2, endAyah: 5 }}
        errorMessage={null}
        playingAyah={{ surah: 2, ayah: 3, page: 2 }}
        currentPage={15}
        onJumpToPlayingAyah={onJumpToPlayingAyah}
        onOpenSettings={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onDismissError={vi.fn()}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: /العودة إلى الآية قيد التشغيل/ }),
    );
    expect(onJumpToPlayingAyah).toHaveBeenCalledTimes(1);
  });
});
