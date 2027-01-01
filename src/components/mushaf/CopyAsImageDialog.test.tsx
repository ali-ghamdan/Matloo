import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getDefaultQuranImageThemePreset,
  QURAN_IMAGE_THEME_PRESETS,
  type QuranImageExportTheme,
} from "@/lib/quran-image-export";
import { CopyAsImageDialog } from "./CopyAsImageDialog";

const { resolveUsedTajweedMock } = vi.hoisted(() => ({
  resolveUsedTajweedMock: vi.fn(),
}));

vi.mock("@/lib/quran-image-export", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/quran-image-export")>();
  return {
    ...actual,
    renderAyahRangeToCanvas: vi.fn(
      async () =>
        ({
          toDataURL: () => "data:image/png;base64,AAAA",
        }) as HTMLCanvasElement,
    ),
    resolveUsedTajweedFamilyIdsForAyahs: resolveUsedTajweedMock,
  };
});

const defaultAyahs = [{ surah: 1, ayah: 1, page: 1 }];

function renderDialog(theme: QuranImageExportTheme = "dark") {
  return render(
    <CopyAsImageDialog
      ayahs={defaultAyahs}
      activeMushafId="hafs"
      mushafDisabledTajweedFamilies={new Set()}
      onClose={vi.fn()}
      tajweedScheme="dar-al-maarifa"
      theme={theme}
    />,
  );
}

beforeEach(() => {
  resolveUsedTajweedMock.mockReset();
  resolveUsedTajweedMock.mockResolvedValue(["madd-lazim", "qalqalah"]);
});

describe("CopyAsImageDialog", () => {
  it("replaces emerald-night with raw-black and maps app themes to defaults", () => {
    expect(QURAN_IMAGE_THEME_PRESETS.some((p) => p.id === "emerald-night")).toBe(
      false,
    );
    expect(
      QURAN_IMAGE_THEME_PRESETS.find((p) => p.id === "raw-black"),
    ).toMatchObject({
      nameAr: "أسود خام",
      backgroundColor: "#000000",
    });

    expect(getDefaultQuranImageThemePreset("dark").nameAr).toBe("متلو الداكن");
    expect(getDefaultQuranImageThemePreset("sepia").nameAr).toBe("ورقي دافئ");
    expect(getDefaultQuranImageThemePreset("light").nameAr).toBe("أبيض نقي");
    expect(getDefaultQuranImageThemePreset("oled").nameAr).toBe("أسود خام");
  });

  it("selects the preset matching the active theme by default", () => {
    renderDialog("oled");
    expect(
      screen.getByRole("button", { name: "أسود خام" }).className,
    ).toContain("border-primary");
    expect(
      screen.getByRole("button", { name: "متلو الداكن" }).className,
    ).not.toContain("border-primary");
  });

  it("lists only used rules for all, clears the input for none, and omits the legend list", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(
      screen.getByRole("checkbox", { name: "تلوين التجويد" }),
    );
    expect(resolveUsedTajweedMock).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("list", { name: "دليل أحكام التجويد" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "الكل" }));
    expect(resolveUsedTajweedMock).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("مدّ ٦ حركات لزوماً")).toBeInTheDocument();
    expect(screen.getByText("قلقلة")).toBeInTheDocument();
    expect(screen.queryByText("تفخيم الراء")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "إخفاء الكل" }));
    expect(screen.queryByText("مدّ ٦ حركات لزوماً")).not.toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(
        "تم إخفاء جميع الأحكام — ابحث لإضافة حكم...",
      ),
    ).toBeInTheDocument();
  });
});
