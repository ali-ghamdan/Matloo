import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RESOURCE_PREFERENCES_STORAGE_KEY } from "@/lib/resource-preferences";
import { fetchResourcesManifest } from "@/lib/ipc";
import { ResourcesDialog, classifyManifestError } from "./ResourcesDialog";

const mockResources = vi.hoisted(() => [
  {
    id: "hafs",
    type: "mushaf",
    name: "مصحف حفص",
    description: "",
    version: 1,
    installedVersion: 1,
    upgradeNote: null,
    metadata: null,
    totalSize: 2048,
    bytesOnDisk: 2048,
    status: "verified" as const,
    hasTajweedSidecars: false,
    files: [],
  },
  {
    id: "muyassar",
    type: "tafsir",
    name: "التفسير الميسر",
    description: "تفسير موجز",
    version: 1,
    installedVersion: 1,
    upgradeNote: null,
    metadata: null,
    totalSize: 1024,
    bytesOnDisk: 1024,
    status: "verified" as const,
    hasTajweedSidecars: false,
    files: [],
  },
]);

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock("@/lib/ipc", () => ({
  fetchResourcesManifest: vi.fn().mockResolvedValue(mockResources),
  inspectLocalResources: vi.fn().mockResolvedValue(mockResources),
  downloadResource: vi.fn(),
  pauseResourceDownload: vi.fn(),
  cancelResourceDownload: vi.fn(),
  deleteResource: vi.fn(),
}));

describe("ResourcesDialog storage summary & Wi-Fi preference", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(fetchResourcesManifest).mockResolvedValue(mockResources);
  });

  it("renders storage summary total and persists Wi-Fi-only toggle", async () => {
    const user = userEvent.setup();

    render(
      <ResourcesDialog
        open
        initialTab="tafsir"
        activeMushafId="hafs"
        tasmeeModelStatus="ready"
        tasmeeDownloadProgress={null}
        tasmeeStorage={{
          models: [{ version: "4", build: "1", bytes: 1024 }],
          sharingQueueBytes: 0,
          hasCachedModel: true,
          totalModelBytes: 1024,
        }}
        onOpenChange={vi.fn()}
        onActivateMushaf={vi.fn()}
        onDownloadTasmeeModel={vi.fn()}
        onRemoveTasmeeModel={vi.fn()}
        onCheckTasmeeModel={vi.fn()}
      />,
    );

    expect(await screen.findByText(/المساحة المستخدمة:/)).toHaveTextContent(
      "٤.٠ ك.ب",
    );
    expect(screen.getByText(/المصاحف:/)).toHaveTextContent("٢.٠ ك.ب");
    expect(screen.getByText(/التفسير:/)).toHaveTextContent("١.٠ ك.ب");
    expect(screen.getByText(/التسميع:/)).toHaveTextContent("١.٠ ك.ب");

    const toggle = screen.getByRole("switch", {
      name: "التنزيل عبر Wi-Fi فقط",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem(RESOURCE_PREFERENCES_STORAGE_KEY)).toBe(
      JSON.stringify({ wifiOnlyDownloads: true }),
    );
  });

  it("classifies manifest refresh errors accurately", () => {
    expect(
      classifyManifestError(
        new Error("network error: error sending request for url (https://huggingface.co/...)"),
      ).isOffline,
    ).toBe(true);
    expect(
      classifyManifestError(
        new Error("network error: HTTP status client error (404 Not Found)"),
      ),
    ).toEqual({
      isOffline: false,
      message:
        "تعذّر العثور على قائمة الموارد أو ملف التوقيع على الخادم (٤٠٤) — تُعرض الموارد المثبتة محلياً فقط.",
    });
    expect(
      classifyManifestError(
        new Error("validation error: resource manifest signature verification failed"),
      ),
    ).toEqual({
      isOffline: false,
      message:
        "تعذّر التحقق من توقيع قائمة الموارد من الخادم — تُعرض الموارد المثبتة محلياً فقط.",
    });
  });

  it("shows a 404 server error instead of offline banner when manifest signature is missing", async () => {
    vi.mocked(fetchResourcesManifest).mockRejectedValueOnce(
      new Error(
        "network error: HTTP status client error (404 Not Found) for url (https://huggingface.co/datasets/ali-ghamdan/matloo-resources/resolve/main/resources/manifest.json.minisig)",
      ),
    );

    render(
      <ResourcesDialog
        open
        initialTab="tafsir"
        activeMushafId="hafs"
        tasmeeModelStatus="ready"
        tasmeeDownloadProgress={null}
        tasmeeStorage={null}
        onOpenChange={vi.fn()}
        onActivateMushaf={vi.fn()}
        onDownloadTasmeeModel={vi.fn()}
        onRemoveTasmeeModel={vi.fn()}
        onCheckTasmeeModel={vi.fn()}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("٤٠٤");
    expect(
      screen.queryByText(/أنت غير متصل بالإنترنت/),
    ).not.toBeInTheDocument();
    expect(await screen.findByText("التفسير الميسر")).toBeInTheDocument();
  });

  it("shows the offline banner on genuine connectivity errors", async () => {
    vi.mocked(fetchResourcesManifest).mockRejectedValueOnce(
      new Error("network error: error sending request for url (https://huggingface.co/...)"),
    );

    render(
      <ResourcesDialog
        open
        initialTab="tafsir"
        activeMushafId="hafs"
        tasmeeModelStatus="ready"
        tasmeeDownloadProgress={null}
        tasmeeStorage={null}
        onOpenChange={vi.fn()}
        onActivateMushaf={vi.fn()}
        onDownloadTasmeeModel={vi.fn()}
        onRemoveTasmeeModel={vi.fn()}
        onCheckTasmeeModel={vi.fn()}
      />,
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "أنت غير متصل بالإنترنت",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(await screen.findByText("التفسير الميسر")).toBeInTheDocument();
  });
});
