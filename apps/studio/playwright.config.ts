import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";

const baseURL = "http://127.0.0.1:4187";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  reporter: "list",
  use: { baseURL, viewport: { width: 1260, height: 826 } },
  webServer: {
    command:
      "npm run studio:build && node_modules/.bin/vite preview apps/studio --host 127.0.0.1 --port 4187 --strictPort",
    url: baseURL,
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
  },
});
