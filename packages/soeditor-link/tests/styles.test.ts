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
  new URL("../src/presentation/styles.css", import.meta.url),
  "utf8",
);

describe("@soeditor/link DOM styles", () => {
  it("uses host-overridable blue/slate visual tokens with low specificity", () => {
    expect(styles).toMatch(/:where\(\.soeditor-link\)\s*\{/u);
    expect(styles).not.toMatch(/--soeditor-link-color\s*:/u);
    expect(styles).toContain("var(--soeditor-link-color, #2563eb)");
    expect(styles).toContain(
      "text-decoration-color: var(--soeditor-link-color, #2563eb)",
    );
    expect(styles).toContain(
      "var(--soeditor-link-focus-ring, rgb(37 99 235 / 20%))",
    );
    expect(styles).toContain(
      "var(--soeditor-link-hover-surface, rgba(37, 99, 235, 0.08))",
    );
    expect(styles).toContain(
      "var(--soeditor-link-pressed-surface, rgba(37, 99, 235, 0.14))",
    );
    expect(styles).toContain("var(--soeditor-link-focus-surface, #eff6ff)");
  });

  it("keeps resting decoration inside the shared DOM and SkParagraph contract", () => {
    expect(styles).toContain("text-decoration-skip-ink: none");
    expect(styles).toContain("text-decoration-thickness: from-font");
    expect(styles).toContain("text-underline-position: from-font");
    expect(styles).not.toContain("color-mix(");
    expect(styles).not.toContain("text-decoration-skip-ink: auto");
    expect(styles).not.toMatch(
      /text-decoration-thickness:\s*(?:[\d.]+(?:px|em|rem)|auto)/u,
    );
    expect(styles).not.toContain("text-underline-offset");
    expect(styles).not.toMatch(
      /text-underline-position:\s*(?:under|left|right)/u,
    );
  });

  it("covers pointer, keyboard focus and reduced-motion states", () => {
    expect(styles).toMatch(/:where\(\.soeditor-link:hover\)/u);
    expect(styles).toMatch(/:where\(\.soeditor-link:active\)/u);
    expect(styles).toMatch(
      /:where\(\.soeditor-link:focus-visible\)[\s\S]*?box-shadow:/u,
    );
    expect(styles).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?transition: none;/u,
    );
  });

  it("uses system colors and a visible outline in forced-colors mode", () => {
    expect(styles).toMatch(
      /@media \(forced-colors: active\)[\s\S]*?color: LinkText;[\s\S]*?text-decoration-color: LinkText;/u,
    );
    expect(styles).toMatch(
      /@media \(forced-colors: active\)[\s\S]*?:focus-visible[\s\S]*?outline: 2px solid Highlight;[\s\S]*?outline-offset: 2px;/u,
    );
  });
});
