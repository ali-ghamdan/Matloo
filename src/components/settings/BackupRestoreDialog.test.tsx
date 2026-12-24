import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BackupRestoreDialog } from "./BackupRestoreDialog";

const exportBackupZip = vi.fn();
const restoreBackupZip = vi.fn();

vi.mock("@/lib/ipc", () => ({
  exportBackupZip: () => exportBackupZip(),
  restoreBackupZip: () => restoreBackupZip(),
}));

describe("BackupRestoreDialog", () => {
  beforeEach(() => {
    exportBackupZip.mockReset();
    restoreBackupZip.mockReset();
  });

  it("shows export success message and handles user cancel", async () => {
    const user = userEvent.setup();
    exportBackupZip.mockResolvedValueOnce("/tmp/matloo-backup.zip");

    render(<BackupRestoreDialog open onOpenChange={vi.fn()} />);

    await user.click(
      screen.getByRole("button", { name: "تصدير نسخة احتياطية (ZIP)" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "/tmp/matloo-backup.zip",
    );

    // Cancelled dialog returns null: no error or success status shown
    exportBackupZip.mockResolvedValueOnce(null);
    await user.click(
      screen.getByRole("button", { name: "تصدير نسخة احتياطية (ZIP)" }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows restore summary, reload action, and error state", async () => {
    const user = userEvent.setup();
    restoreBackupZip.mockResolvedValueOnce({
      bookmarks: 3,
      tasmeeSessions: 2,
      weakSpots: 1,
      filesRestored: 4,
    });

    render(<BackupRestoreDialog open onOpenChange={vi.fn()} />);

    await user.click(
      screen.getByRole("button", { name: "استعادة نسخة احتياطية (ZIP)" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("3 فاصل");
    expect(
      screen.getByRole("button", {
        name: "إعادة تحميل التطبيق لتطبيق التغييرات",
      }),
    ).toBeInTheDocument();

    // Error state displays alert banner
    restoreBackupZip.mockRejectedValueOnce(new Error("ملف النسخة تالف"));
    await user.click(
      screen.getByRole("button", { name: "استعادة نسخة احتياطية (ZIP)" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("ملف النسخة تالف");
  });
});
