import { defineConfig } from "vite";
export default defineConfig({
  base: "./",
  // Discover Canvas dependencies up front so the first switch cannot reload the edited page.
  optimizeDeps: {
    include: [
      "lexical",
      "canvaskit-wasm",
      "@soeditor/surface-canvas > @lexical/clipboard",
    ],
  },
  build: { license: { fileName: "browser-licenses.md" } },
});
