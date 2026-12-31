import type { ComponentProps } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DesktopPageHeader } from "./DesktopPageHeader";

function renderHeader(
  props: Partial<ComponentProps<typeof DesktopPageHeader>> = {},
) {
  return render(
    <TooltipProvider>
      <DesktopPageHeader pageNumber={1} width={552} {...props} />
    </TooltipProvider>,
  );
}

describe("DesktopPageHeader", () => {
  it("renders an LTR physical layout with a 32px block and no divider rule", () => {
    const { container } = renderHeader();
    const header = container.querySelector("header");

    expect(header).toBeInTheDocument();
    expect(header).toHaveAttribute("dir", "ltr");
    expect(header).toHaveStyle({ width: "552px", height: "32px" });
    expect(header?.className).toContain("pb-3");
    expect(container.querySelector("hr")).toBeNull();
    expect(container.querySelector(".border-b")).toBeNull();
  });

  it("shows the Rub' pill on page 42 and hides it on page 604", () => {
    const { unmount } = renderHeader({ pageNumber: 42 });
    expect(screen.getByTestId("rubu-pill")).toHaveTextContent("بداية الحزب");
    expect(screen.getByTestId("rubu-pill").className).toContain("bg-primary/10");
    expect(screen.getByTestId("rubu-pill").className).toContain("rounded-full");
    unmount();

    renderHeader({ pageNumber: 604 });
    expect(screen.queryByTestId("rubu-pill")).not.toBeInTheDocument();
    expect(screen.getByText("الإخلَاص، الفَلَق، النَّاس")).toBeInTheDocument();
  });

  it("hides the Rub' pill for non-Hafs Magharibah riwayat", () => {
    renderHeader({ pageNumber: 1, activeMushafId: "warsh_madani" });
    expect(screen.queryByTestId("rubu-pill")).not.toBeInTheDocument();
  });

  it("becomes transparent and non-interactive in focus mode without collapsing height", () => {
    renderHeader({ pageNumber: 42, hidden: true });
    const header = screen.getByRole("banner");
    expect(header.className).toContain("opacity-0");
    expect(header.className).toContain("pointer-events-none");
    expect(header).toHaveStyle({ height: "32px" });
  });
});
