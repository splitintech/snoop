import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defineConfig, type PreviewServer, type ViteDevServer } from "vite";
import { SnoopLanding } from "./src/SnoopLanding";
import { downloadPath, snoopDownload } from "./src/download";

// Serve the same release redirect as the SplitIn site when previewing locally.
function installDownload(server: ViteDevServer | PreviewServer) {
  server.middlewares.use(async (req, res, next) => {
    const path = req.url?.split("?")[0];
    if (path !== downloadPath && path !== downloadPath + "/") return next();
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      res.end();
      return;
    }
    const response = await snoopDownload();
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end();
  });
}

export default defineConfig({
  plugins: [{
    name: "snoop-landing",
    configureServer: installDownload,
    configurePreviewServer: installDownload,
    transformIndexHtml(html) {
      const page = renderToStaticMarkup(createElement(SnoopLanding));
      return html.replace("<!--snoop-->", () => page);
    },
  }],
});
