import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { TAJWEED_SETTINGS_STORAGE_KEY } from "@/lib/tajweed-settings";
import { useTajweedSettings } from "./useTajweedSettings";

describe("useTajweedSettings", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("starts with dar-al-maarifa and persists user scheme changes to v2", () => {
    const { result, unmount } = renderHook(() => useTajweedSettings());
    expect(result.current.settings.scheme).toBe("dar-al-maarifa");
    expect(result.current.settings.schemeSource).toBe("default");

    act(() => {
      result.current.setScheme("classic");
    });

    expect(result.current.settings.scheme).toBe("classic");
    expect(
      JSON.parse(
        window.localStorage.getItem(TAJWEED_SETTINGS_STORAGE_KEY) ?? "{}",
      ),
    ).toEqual({
      colorOverrides: {},
      scheme: "classic",
      schemeSource: "user",
    });

    unmount();

    const remounted = renderHook(() => useTajweedSettings());
    expect(remounted.result.current.settings.scheme).toBe("classic");
  });

  it("migrates legacy v1 classic into v2 without overwriting it", () => {
    window.localStorage.setItem(
      "matloo.tajweedSettings.v1",
      JSON.stringify({ colorOverrides: {}, scheme: "classic" }),
    );
    const { result } = renderHook(() => useTajweedSettings());
    expect(result.current.settings.scheme).toBe("classic");
    expect(result.current.settings.schemeSource).toBe("migrated-v1");
    expect(
      JSON.parse(
        window.localStorage.getItem(TAJWEED_SETTINGS_STORAGE_KEY) ?? "{}",
      ),
    ).toMatchObject({ scheme: "classic", schemeSource: "migrated-v1" });
  });

  it("syncs scheme changes from another window via the storage event", () => {
    const { result } = renderHook(() => useTajweedSettings());
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: TAJWEED_SETTINGS_STORAGE_KEY,
          newValue: JSON.stringify({
            colorOverrides: {},
            scheme: "classic",
            schemeSource: "user",
          }),
        }),
      );
    });
    expect(result.current.settings.scheme).toBe("classic");
    expect(result.current.settings.schemeSource).toBe("user");
  });
});
