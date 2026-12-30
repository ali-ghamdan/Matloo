import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TajweedSettingsDialog } from "./TajweedSettingsDialog";

describe("TajweedSettingsDialog", () => {
  it("toggles a family, edits its color, and resets overrides", async () => {
    const user = userEvent.setup();
    const onToggleTajweed = vi.fn();
    const onToggleTajweedFamily = vi.fn();
    const onChangeFamilyColor = vi.fn();
    const onResetFamilyColor = vi.fn();
    const onResetAllColors = vi.fn();

    render(
      <TajweedSettingsDialog
        open
        onOpenChange={vi.fn()}
        isTajweedEnabled
        disabledTajweedFamilies={new Set()}
        onToggleTajweed={onToggleTajweed}
        onToggleTajweedFamily={onToggleTajweedFamily}
        isDarkTheme
        colorOverrides={{ ghn: "#ABCDEF" }}
        onChangeFamilyColor={onChangeFamilyColor}
        onResetFamilyColor={onResetFamilyColor}
        onResetAllColors={onResetAllColors}
        tajweedScheme="classic"
      />,
    );

    expect(screen.getByText("إدارة أحكام التجويد")).toBeInTheDocument();

    // Toggle a single family row
    await user.click(screen.getByRole("button", { name: /^قلقلة/ }));
    expect(onToggleTajweedFamily).toHaveBeenCalledWith("qlq");

    // Color picker dispatches uppercase/lowercase hex value
    const colorInput = screen.getByLabelText("تغيير لون غنّة");
    expect(colorInput).toHaveValue("#abcdef");
    fireEvent.change(colorInput, { target: { value: "#123456" } });
    expect(onChangeFamilyColor).toHaveBeenCalledWith("ghn", "#123456");

    // Per-family reset enabled only for overridden family
    const resetGhn = screen.getByRole("button", {
      name: "إعادة اللون الافتراضي لـ غنّة",
    });
    expect(resetGhn).toBeEnabled();
    await user.click(resetGhn);
    expect(onResetFamilyColor).toHaveBeenCalledWith("ghn");

    const resetQlq = screen.getByRole("button", {
      name: "إعادة اللون الافتراضي لـ قلقلة",
    });
    expect(resetQlq).toBeDisabled();

    // Global reset enabled because at least one override exists
    await user.click(
      screen.getByRole("button", { name: "إعادة جميع الألوان الافتراضية" }),
    );
    expect(onResetAllColors).toHaveBeenCalledTimes(1);
  });

  it("disables global reset when no color overrides exist", () => {
    render(
      <TajweedSettingsDialog
        open
        onOpenChange={vi.fn()}
        isTajweedEnabled
        disabledTajweedFamilies={new Set()}
        onToggleTajweed={vi.fn()}
        onToggleTajweedFamily={vi.fn()}
        isDarkTheme
        colorOverrides={{}}
        onChangeFamilyColor={vi.fn()}
        onResetFamilyColor={vi.fn()}
        onResetAllColors={vi.fn()}
        tajweedScheme="classic"
      />,
    );

    expect(
      screen.getByRole("button", { name: "إعادة جميع الألوان الافتراضية" }),
    ).toBeDisabled();
  });

  it("uses sepia Tajweed palette colors when sepia theme is active", () => {
    render(
      <TajweedSettingsDialog
        open
        onOpenChange={vi.fn()}
        isTajweedEnabled
        disabledTajweedFamilies={new Set()}
        onToggleTajweed={vi.fn()}
        onToggleTajweedFamily={vi.fn()}
        isDarkTheme={false}
        isSepiaTheme
        colorOverrides={{}}
        onChangeFamilyColor={vi.fn()}
        onResetFamilyColor={vi.fn()}
        onResetAllColors={vi.fn()}
        tajweedScheme="classic"
      />,
    );

    expect(screen.getByLabelText("تغيير لون غنّة")).toHaveValue("#0e6e47");
  });

  it("switches to Dar Al-Ma'rifah preset and renders its legend rows", async () => {
    const user = userEvent.setup();
    const onChangeTajweedScheme = vi.fn();
    const { rerender } = render(
      <TajweedSettingsDialog
        open
        onOpenChange={vi.fn()}
        isTajweedEnabled
        disabledTajweedFamilies={new Set()}
        onToggleTajweed={vi.fn()}
        onToggleTajweedFamily={vi.fn()}
        isDarkTheme={false}
        colorOverrides={{}}
        onChangeFamilyColor={vi.fn()}
        onResetFamilyColor={vi.fn()}
        onResetAllColors={vi.fn()}
        tajweedScheme="classic"
        onChangeTajweedScheme={onChangeTajweedScheme}
      />,
    );

    await user.click(screen.getByRole("button", { name: "دار المعرفة (مطبوع)" }));
    expect(onChangeTajweedScheme).toHaveBeenCalledWith("dar-al-maarifa");

    rerender(
      <TajweedSettingsDialog
        open
        onOpenChange={vi.fn()}
        isTajweedEnabled
        disabledTajweedFamilies={new Set()}
        onToggleTajweed={vi.fn()}
        onToggleTajweedFamily={vi.fn()}
        isDarkTheme={false}
        colorOverrides={{}}
        onChangeFamilyColor={vi.fn()}
        onResetFamilyColor={vi.fn()}
        onResetAllColors={vi.fn()}
        tajweedScheme="dar-al-maarifa"
        onChangeTajweedScheme={onChangeTajweedScheme}
      />,
    );

    expect(screen.getByText("مدّ ٦ حركات لزوماً")).toBeInTheDocument();
    expect(screen.getByText("تفخيم الراء")).toBeInTheDocument();
  });
});
