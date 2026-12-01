import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import path from "node:path";

function readQuranLabEnv(rootDir: string): { key: string; appId: string } {
  const fileValues: Record<string, string> = {};
  const envFilePath = path.resolve(rootDir, ".env.quranlab");

  if (fs.existsSync(envFilePath)) {
    const raw = fs.readFileSync(envFilePath, "utf-8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        continue;
      }
      const eqIndex = trimmed.indexOf("=");
      if (eqIndex === -1) {
        continue;
      }
      const name = trimmed.slice(0, eqIndex).trim();
      let value = trimmed.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      fileValues[name] = value;
    }
  }

  return {
    key: process.env.QURANLAB_KEY ?? fileValues.QURANLAB_KEY ?? "",
    appId: process.env.QURANLAB_APP_ID ?? fileValues.QURANLAB_APP_ID ?? "",
  };
}

function readAppVersion(rootDir: string): string {
  const pkgPath = path.resolve(rootDir, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8")) as {
    version?: string;
  };
  return pkg.version ?? "0.1.0";
}

const rootDir = import.meta.dirname;
const quranLabEnv = readQuranLabEnv(rootDir);
const appVersion = readAppVersion(rootDir);

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: "serve",
  },
  plugins: [react(), tailwindcss()],
  define: {
    __QURANLAB_KEY__: JSON.stringify(quranLabEnv.key),
    __QURANLAB_APP_ID__: JSON.stringify(quranLabEnv.appId),
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  optimizeDeps: {
    exclude: ["@quran.ws/engine"],
  },
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "./src"),
    },
  },
  server: {
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
