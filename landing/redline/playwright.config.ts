import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";

const baseURL = "http://127.0.0.1:4188";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  reporter: "list",
  use: { baseURL },
  webServer: {
    command: "npm run landing:preview",
    stdout: "pipe",
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    url: baseURL,
  },
});
