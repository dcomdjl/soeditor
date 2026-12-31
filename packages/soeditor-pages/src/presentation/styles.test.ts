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
  new URL("../styles.css", import.meta.url),
  "utf8",
);

describe("@soeditor/pages DOM styles", () => {
  it("inherits public theme variables with standalone fallbacks", () => {
    expect(styles).not.toMatch(
      /--soeditor-page-(?:surface|shadow|field|break)[\w-]*\s*:/u,
    );
    expect(styles).toContain("var(--soeditor-page-surface, #fff)");
    expect(styles).toContain("var(--soeditor-page-field-foreground, #334155)");
    expect(styles).toContain("var(--soeditor-page-field-surface, #f1f5f9)");
    expect(styles).toContain("var(--soeditor-page-field-radius, 2px)");
    expect(styles).toContain("var(--soeditor-page-break-color, #94a3b8)");
  });

  it("renders sections as a paper-faithful continuous view without physical page height", () => {
    expect(styles).toContain("inline-size: var(--soeditor-page-text-width)");
    expect(styles).toContain("box-shadow: var(--soeditor-page-shadow, none)");
    expect(styles).toContain("var(--soeditor-page-inset-left, 0px)");
    expect(styles).toContain("var(--soeditor-page-margin-top, 0px)");
    expect(styles).toContain("var(--soeditor-page-header-distance, 0px)");
    expect(styles).toContain(
      "column-count: var(--soeditor-page-column-count, 1)",
    );
    expect(styles).not.toMatch(/--soeditor-page-height/u);
  });

  it("paints field labels from configurable CSS strings", () => {
    expect(styles).toContain(
      'content: var(--soeditor-page-label-field-page-number, "页码")',
    );
  });
});
