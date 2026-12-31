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
const baseStyles = fileSystem.readFileSync(
  new URL("../src/styles.css", import.meta.url),
  "utf8",
);
const editingStyles = fileSystem.readFileSync(
  new URL("../src/plugins/editing/styles.css", import.meta.url),
  "utf8",
);
const controlsStyles = fileSystem.readFileSync(
  new URL("../src/plugins/controls/styles.css", import.meta.url),
  "utf8",
);
const resizeStyles = fileSystem.readFileSync(
  new URL("../src/plugins/resize/styles.css", import.meta.url),
  "utf8",
);

describe("@soeditor/table DOM styles", () => {
  it("maps the shared geometry contract onto official table DOM", () => {
    expect(baseStyles).toMatch(
      /\.soeditor-table-scrollable-wrapper\s*\{[\s\S]*?overflow-x:\s*auto;/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table\s*\{[\s\S]*?position:\s*relative;[\s\S]*?inline-size:\s*max-content;[\s\S]*?min-inline-size:\s*0;[\s\S]*?border-collapse:\s*separate;[\s\S]*?border-spacing:\s*0;[\s\S]*?line-height:\s*inherit;[\s\S]*?table-layout:\s*fixed;/u,
    );
    // Grid lines come only from the compiled per-cell edge plan.
    expect(baseStyles).not.toContain(".soeditor-table::after");
    expect(baseStyles).toMatch(
      /\.soeditor-table > colgroup > col\s*\{[\s\S]*?width:\s*var\(--soeditor-table-default-column-width, 120px\);/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-cell\s*\{[\s\S]*?box-sizing:\s*border-box;[\s\S]*?min-inline-size:\s*var\(--soeditor-table-minimum-column-width, 40px\);[\s\S]*?block-size:\s*var\(--soeditor-table-minimum-row-height, 40px\);[\s\S]*?padding:\s*var\(--soeditor-table-cell-padding, 8px\);[\s\S]*?line-height:\s*inherit;[\s\S]*?overflow-wrap:\s*anywhere;[\s\S]*?word-break:\s*normal;/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-cell\s*\{[\s\S]*?border:\s*0;[\s\S]*?box-shadow:\s*var\(--soeditor-table-cell-edges, none\);/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-cell-header,[\s\S]*?font-weight:\s*var\(--soeditor-table-header-font-weight, 600\);/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-cell > :where\(p\)\s*\{[\s\S]*?min-block-size:\s*var\(--soeditor-table-minimum-line-height, 20px\);/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-cell\.soeditor-table-cell-selected\s*\{[\s\S]*?background-image:\s*linear-gradient/u,
    );
  });

  it("maps row striping without overriding explicit inline backgrounds", () => {
    expect(baseStyles).toMatch(
      /\.soeditor-table-row-striping[\s\S]*?nth-of-type\(even\)[\s\S]*?> \.soeditor-table-cell,[\s\S]*?background:/u,
    );
    expect(baseStyles).not.toMatch(/!important/u);
  });

  it("keeps resting paint shared while preserving non-layout focus feedback", () => {
    expect(baseStyles).not.toMatch(
      /--soeditor-table-(?:accent|border|surface|radius|shadow)\s*:/u,
    );
    expect(baseStyles).not.toContain("min-inline-size: 100%");
    expect(baseStyles).not.toContain("@media (max-width: 40rem)");
    expect(baseStyles).not.toContain(
      ".soeditor-table-scrollable-wrapper:focus-visible",
    );
    expect(baseStyles).not.toContain(
      ".soeditor-table-scrollable-wrapper:focus-within",
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-cell:focus-within\s*\{[\s\S]*?outline:\s*2px solid var\(--soeditor-table-accent, #2563eb\);[\s\S]*?outline-offset:\s*-2px;/u,
    );
    expect(baseStyles).not.toContain(".soeditor-table-cell:hover");
    expect(baseStyles).not.toMatch(
      /\.soeditor-table-scrollable-wrapper\s*\{[^}]*(?:border-radius|box-shadow|background):/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-selected\s*\{[\s\S]*?outline:\s*2px solid var\(--soeditor-table-accent, #2563eb\);[\s\S]*?outline-offset:\s*-2px;/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-cell > :where\(p\)\s*\{[\s\S]*?margin-block:\s*0;[\s\S]*?min-block-size:\s*var\(--soeditor-table-minimum-line-height, 20px\);/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-cell > \* \+ \*\s*\{[\s\S]*?margin-block-start:\s*var\(--soeditor-flow-block-gap, 0\.35lh\);/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-cell\.soeditor-table-cell-selected\s*\{[\s\S]*?var\(--soeditor-table-selection-tint,/u,
    );
    expect(baseStyles).not.toMatch(
      /\.soeditor-table-cell-selected\s*\{[^}]*?(?:border-color|box-shadow):/u,
    );
    expect(baseStyles).not.toContain(".soeditor-table-cell-selected::after");
    expect(baseStyles).toMatch(
      /\.soeditor-table-selection \*::selection\s*\{[\s\S]*?background-color:\s*transparent;[\s\S]*?color:\s*inherit;/u,
    );
    expect(baseStyles).not.toMatch(
      /\.soeditor-table-selection\s*\{[^}]*user-select:\s*none;/u,
    );
    expect(baseStyles).toMatch(
      /\.soeditor-table-cell > \.soeditor-table-scrollable-wrapper\s*\{[\s\S]*?max-inline-size:\s*none;[\s\S]*?overflow:\s*visible;/u,
    );
  });

  it("keeps readonly states and forced-colors fallback without frozen tracks", () => {
    expect(baseStyles).not.toContain("frozen");
    expect(baseStyles).toMatch(
      /:where\(\s*\[contenteditable="false"\],[\s\S]*?\)\s*\.soeditor-table-cell/u,
    );
    expect(baseStyles).not.toContain("@media (prefers-reduced-motion: reduce)");
    expect(baseStyles).not.toContain("@media (prefers-contrast: more)");
    expect(baseStyles).toContain("@media (forced-colors: active)");
    expect(baseStyles).toMatch(
      /@media \(forced-colors: active\)[\s\S]*?\.soeditor-table\s*\{[\s\S]*?border-collapse:\s*collapse;[\s\S]*?\.soeditor-table-cell\s*\{[\s\S]*?border:\s*1px solid CanvasText;/u,
    );
  });

  it("keeps optional editing, controls, and resize chrome out of the base stylesheet", () => {
    expect(baseStyles).not.toMatch(
      /\.soeditor-table-(?:cell-resizer|cell-action-button|add-columns|add-rows|controls)/u,
    );
    expect(editingStyles).toMatch(
      /\.soeditor-table-cell-action-button\s*,[\s\S]*?cursor:\s*pointer;/u,
    );
    expect(editingStyles).toMatch(
      /:where\(\s*\[contenteditable="false"\],[\s\S]*?\.soeditor-table-cell-action-button-container,[\s\S]*?display:\s*none;/u,
    );
    expect(resizeStyles).toMatch(
      /\.soeditor-table-resize-overlay\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?pointer-events:\s*none;/u,
    );
    expect(resizeStyles).toMatch(
      /\.soeditor-table-resize-handle\s*\{[\s\S]*?pointer-events:\s*auto;[\s\S]*?touch-action:\s*none;/u,
    );
    expect(resizeStyles).toMatch(
      /\.soeditor-table-resize-handle\[data-resize-axis="column"\]\s*\{[\s\S]*?cursor:\s*col-resize;/u,
    );
    expect(resizeStyles).toMatch(
      /\.soeditor-table-resize-handle\[data-resize-axis="row"\]\s*\{[\s\S]*?cursor:\s*row-resize;/u,
    );
    expect(resizeStyles).toMatch(
      /\.soeditor-table-resize-guide\s*\{[\s\S]*?background:\s*var\(--soeditor-table-resize-guide-color, #2563eb\);[\s\S]*?pointer-events:\s*none;/u,
    );
    expect(controlsStyles).toMatch(
      /\.soeditor-table-controls-column-rail,[\s\S]*?position:\s*fixed;/u,
    );
    expect(controlsStyles).toContain(".soeditor-block-grid-controls-segment");
    expect(controlsStyles).toContain('[data-active="true"]');
    expect(controlsStyles).toContain(
      "--soeditor-block-grid-controls-active-border",
    );
    expect(controlsStyles).toMatch(
      /\.soeditor-block-grid-controls-column-rail,[\s\S]*?position:\s*absolute;/u,
    );
    expect(controlsStyles).toContain(
      "--soeditor-block-grid-controls-button-background",
    );
    expect(controlsStyles).toContain("var(--soeditor-table-hover-tint");
    expect(controlsStyles).toContain("var(--soeditor-table-selection-tint");
    expect(controlsStyles).toContain("var(--soeditor-table-border-strong");
    expect(controlsStyles).not.toContain("color-mix(");
    expect(controlsStyles).toContain(
      ".soeditor-block-grid-controls-add-button",
    );
    expect(controlsStyles).toContain("pointer-events: auto");
    expect(editingStyles).toContain("@media (prefers-reduced-motion: reduce)");
    expect(controlsStyles).toContain("@media (forced-colors: active)");
    expect(resizeStyles).toContain("@media (forced-colors: active)");
  });
});
