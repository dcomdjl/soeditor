import { describe, expect, it } from "vitest";

interface FileSystem {
  readFileSync(path: URL, encoding: "utf8"): string;
}

interface NodeProcess {
  getBuiltinModule(id: "node:fs"): unknown;
}

const nodeProcess = (
  globalThis as typeof globalThis & { readonly process?: NodeProcess }
).process;
if (nodeProcess === undefined) {
  throw new Error("Node process is required for the CSS contract test");
}
const fileSystem = nodeProcess.getBuiltinModule("node:fs") as FileSystem;
const styles = fileSystem.readFileSync(
  new URL("../presentation/styles.css", import.meta.url),
  "utf8",
);

describe("@soeditor/image DOM styles", () => {
  it("covers image layout, alignment, resize, readonly, and platform states", () => {
    expect(styles).toContain("display: inline-block");
    expect(styles).toContain("aspect-ratio: var(--soeditor-image-ratio)");
    expect(styles).toContain(".soeditor-image-figure");
    expect(styles).toContain(".soeditor-image-caption");
    for (const alignment of ["center", "end"])
      expect(styles).toContain(`[data-image-alignment="${alignment}"]`);
    expect(styles).toContain('[data-image-placement="wrap-text"]');
    expect(styles).toContain("float: inline-start");
    expect(styles).toContain("float: inline-end");
    expect(styles).toContain("--soeditor-image-wrap-margin");
    expect(styles).toContain("--soeditor-image-item-border");
    expect(styles).toContain('[data-image-caption-visible="false"]');
    expect(styles).toContain("--soeditor-image-focus-color");
    expect(styles).toContain("--soeditor-image-border-width");
    expect(styles).not.toContain("data-soeditor-image-resize-handle");
    expect(styles).toContain("@media (forced-colors: active)");
    expect(styles).not.toContain(":focus-within");
    expect(styles).not.toContain("--soeditor-image-fit");
    expect(styles).not.toContain("prefers-reduced-motion");
    expect(styles).not.toMatch(
      /--soeditor-image-(?:surface|border|hover-border|resize-outline|resize-handle|radius)\s*:/u,
    );
  });
});
