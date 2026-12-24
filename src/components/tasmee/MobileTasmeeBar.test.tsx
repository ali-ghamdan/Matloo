import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MobileTasmeeBar } from "./MobileTasmeeBar";

describe("MobileTasmeeBar", () => {
  it("renders Arabic error and pause reason banners and dismisses error", async () => {
    const user = userEvent.setup();
    const onDismissError = vi.fn();
    const onResume = vi.fn();

    render(
      <MobileTasmeeBar
        chromeVisible
        isStarting={false}
        isListening={false}
        isPaused
        speechDetected={false}
        wordsRecited={3}
        totalWords={7}
        mistakesCount={0}
        pauseReason="لم يُرصد صوت لمدة ١٥ ثانية"
        error={{
          code: "permission_denied",
          titleAr: "تم رفض إذن الميكروفون",
          detailAr: "",
          isFatal: true,
        } as never}
        onPause={vi.fn()}
        onResume={onResume}
        onStopAndSave={vi.fn()}
        onCancel={vi.fn()}
        onDismissError={onDismissError}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("تم رفض إذن الميكروفون");
    expect(screen.getByRole("status")).toHaveTextContent("١٥ ثانية");

    await user.click(
      screen.getByRole("button", { name: "إغلاق رسالة الخطأ" }),
    );
    expect(onDismissError).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "استئناف التسميع" }));
    expect(onResume).toHaveBeenCalledTimes(1);
  });
});
