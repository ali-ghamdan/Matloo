import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { TAJWEED_SETTINGS_STORAGE_KEY } from "@/lib/tajweed-settings";
import { useTajweedSettings } from "./useTajweedSettings";

describe("useTajweedSettings", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("persists and restores tajweed scheme changes", () => {
    const { result, unmount } = renderHook(() => useTajweedSettings());
    expect(result.current.settings.scheme).toBeUndefined();

    act(() => {
      result.current.setScheme("dar-al-maarifa");
    });

    expect(result.current.settings.scheme).toBe("dar-al-maarifa");
    expect(
      JSON.parse(window.localStorage.getItem(TAJWEED_SETTINGS_STORAGE_KEY) ?? "{}"),
    ).toEqual({
      colorOverrides: {},
      scheme: "dar-al-maarifa",
    });

    unmount();

    const remounted = renderHook(() => useTajweedSettings());
    expect(remounted.result.current.settings.scheme).toBe("dar-al-maarifa");

    act(() => {
      remounted.result.current.setScheme("classic");
    });
    expect(remounted.result.current.settings.scheme).toBe("classic");
  });
});
