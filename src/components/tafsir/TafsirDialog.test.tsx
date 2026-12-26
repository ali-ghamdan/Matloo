// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TafsirDialog } from "@/components/tafsir/TafsirDialog";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
}));

afterEach(() => {
  cleanup();
});

const baseProps = {
  open: true,
  activeMushafId: "hafs",
  targetAyahs: [{ surah: 1, ayah: 1, page: 1 }],
  refreshToken: 0,
  onOpenChange: vi.fn(),
  onSelectAyahs: vi.fn(),
  onJumpToAyah: vi.fn(),
};

describe("TafsirDialog docked mode", () => {
  it("renders RTL docked side panel without a modal dialog when docked and canDock are true", () => {
    const onToggleDocked = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <TooltipProvider>
        <TafsirDialog
          {...baseProps}
          docked={true}
          canDock={true}
          onToggleDocked={onToggleDocked}
          onOpenChange={onOpenChange}
        />
      </TooltipProvider>,
    );

    const panel = screen.getByTestId("tafsir-docked-panel");
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveAttribute("dir", "rtl");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "فتح التفسير في نافذة" }));
    expect(onToggleDocked).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "إغلاق التفسير" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("renders modal dialog with dock toggle when canDock is true and docked is false", () => {
    const onToggleDocked = vi.fn();

    render(
      <TooltipProvider>
        <TafsirDialog
          {...baseProps}
          docked={false}
          canDock={true}
          onToggleDocked={onToggleDocked}
        />
      </TooltipProvider>,
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("tafsir-docked-panel")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "عرض التفسير جانبياً" }));
    expect(onToggleDocked).toHaveBeenCalledTimes(1);
  });
});
