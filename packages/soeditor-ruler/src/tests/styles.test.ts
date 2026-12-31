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
  throw new Error("Node process is required for the ruler CSS contract test");
}
const fileSystem = nodeProcess.getBuiltinModule("node:fs") as FileSystem;
const styles = fileSystem.readFileSync(
  new URL("../ui/styles.css", import.meta.url),
  "utf8",
);

describe("@soeditor/ruler UI styles", () => {
  it("defines Google Docs-style layout tokens, 3-tier ticks, segments and all 5 horizontal handles", () => {
    expect(styles).toContain("--soeditor-ruler-horizontal-size: 24px");
    expect(styles).toContain("--soeditor-ruler-vertical-size: 24px");
    expect(styles).toContain("--soeditor-ruler-chrome-bg:");
    expect(styles).toContain("--soeditor-ruler-margin:");
    expect(styles).toContain("--soeditor-ruler-gutter:");
    expect(styles).toContain("--soeditor-ruler-z-index:");
    expect(styles).toContain(".soeditor-ruler-segment-gutter");
    expect(styles).toContain('.soeditor-ruler-tick[data-level="half"]');
    expect(styles).toContain('.soeditor-ruler-tick[data-level="major"]');
    expect(styles).toContain('[data-ruler-region="top"]');
    expect(styles).toContain('[data-ruler-region="bottom"]');
    expect(styles).toContain('[data-ruler-handle="page-margin-left"]');
    expect(styles).toContain('[data-ruler-handle="page-margin-right"]');
    expect(styles).toContain('[data-ruler-handle="paragraph-first-line"]');
    expect(styles).toContain('[data-ruler-handle="paragraph-start"]');
    expect(styles).toContain('[data-ruler-handle="paragraph-end"]');
    expect(styles).toContain('[data-unsupported="true"]');
    expect(styles).toContain(".soeditor-ruler-drag-guide-vertical");
    expect(styles).toContain(".soeditor-ruler-drag-guide-horizontal");
    expect(styles).toContain(".soeditor-ruler-drag-value");
    expect(styles).not.toContain("repeating-linear-gradient(");
  });
});
