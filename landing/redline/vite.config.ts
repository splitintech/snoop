import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defineConfig } from "vite";
import { SnoopLanding } from "./src/SnoopLanding";

// Render the same document as the public page without needing SplitIn's server.
export default defineConfig({
  plugins: [{
    name: "snoop-landing",
    transformIndexHtml(html) {
      const page = renderToStaticMarkup(createElement(SnoopLanding));
      return html.replace("<!--snoop-->", () => page);
    },
  }],
});
