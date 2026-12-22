import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import path from "node:path";

function pickFirstNonEmpty(...values: Array<string | undefined>): string {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return "";
}

function readQuranLabEnv(rootDir: string): {
  webKey: string;
  appId: string;
} {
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

  const webKey = pickFirstNonEmpty(
    process.env.QURANLAB_KEY_WEB,
    fileValues.QURANLAB_KEY_WEB,
  );
  const appId = pickFirstNonEmpty(
    process.env.QURANLAB_APP_ID,
    fileValues.QURANLAB_APP_ID,
  );

  return {
    webKey,
    appId,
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
  // QURANLAB_KEY_WEB is bundled into client artifacts because the Web SDK
  // requires it in the browser. Treat it as a public client identifier;
  // see docs/DEVELOPMENT.md §3 (Client-bundled key threat boundary).
  define: {
    __QURANLAB_KEY_WEB__: JSON.stringify(quranLabEnv.webKey),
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
