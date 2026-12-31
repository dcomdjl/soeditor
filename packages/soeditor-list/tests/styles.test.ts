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

describe("@soeditor/list DOM styles", () => {
  it("uses root-owned public variables through low-specificity fallback aliases", () => {
    expect(styles).toMatch(
      /:where\(\.soeditor-list-ul, \.soeditor-list-ol, \.soeditor-list-check\)/u,
    );
    expect(styles).toMatch(
      /--_soeditor-list-accent-color:\s*var\(\s*--soeditor-list-accent-color,\s*#2563eb\s*\)/u,
    );
    expect(styles).toMatch(
      /--_soeditor-list-marker-color:\s*var\(\s*--soeditor-list-marker-color,\s*#64748b\s*\)/u,
    );
    expect(styles).toMatch(
      /--_soeditor-list-ordered-marker-weight:\s*var\(\s*--soeditor-list-ordered-marker-weight,\s*600\s*\)/u,
    );
    expect(styles).toMatch(
      /--_soeditor-list-accent-foreground-color:\s*var\(\s*--soeditor-list-accent-foreground-color,\s*#fff\s*\)/u,
    );
    expect(styles).not.toMatch(
      /(?<!_)--soeditor-list-(?:accent|marker|border|surface|muted|focus)[a-z-]*:\s*(?!var\()/u,
    );
    expect(styles).not.toContain("--soeditor-list-accent-hover-color");
  });

  it("mirrors Canvas list depth, marker geometry and block rhythm", () => {
    expect(styles).toMatch(
      /--_soeditor-list-marker-inline-size:\s*var\(\s*--soeditor-list-marker-inline-size,\s*24px\s*\);[\s\S]*?--_soeditor-list-marker-gap:\s*var\(--soeditor-list-marker-gap,\s*8px\);[\s\S]*?--_soeditor-list-checklist-size:\s*var\(\s*--soeditor-list-checklist-size,\s*20px\s*\);[\s\S]*?--_soeditor-list-checklist-border-width:\s*var\(\s*--soeditor-list-checklist-border-width,\s*1px\s*\);[\s\S]*?--_soeditor-list-checklist-border-radius:\s*var\(\s*--soeditor-list-checklist-border-radius,\s*4px\s*\);/u,
    );
    expect(styles).toMatch(
      /display:\s*flex;[\s\S]*?padding-inline-start:\s*1\.25lh;[\s\S]*?gap:\s*var\(--soeditor-flow-block-gap,\s*0\.35lh\);[\s\S]*?list-style:\s*none;/u,
    );
    expect(styles).toMatch(
      /:where\(\.soeditor-list-item\)\s*\{[\s\S]*?padding-inline-start:\s*calc\([\s\S]*?--_soeditor-list-marker-inline-size[\s\S]*?--_soeditor-list-marker-gap[\s\S]*?\);/u,
    );
    expect(styles).toMatch(
      /\.soeditor-list-item-unchecked:not\(\.soeditor-list-nested-item\)[\s\S]*?\)::before\s*\{[\s\S]*?inset-block-start:\s*0\.875em;[\s\S]*?inset-inline-start:\s*0;[\s\S]*?inline-size:\s*var\(--_soeditor-list-checklist-size\);[\s\S]*?block-size:\s*var\(--_soeditor-list-checklist-size\);[\s\S]*?border:\s*var\(--_soeditor-list-checklist-border-width\)\s+solid[\s\S]*?border-radius:\s*var\(--_soeditor-list-checklist-border-radius\);/u,
    );
    expect(styles).not.toMatch(/inset-inline-start:\s*-/u);
    expect(styles).not.toMatch(
      /\.soeditor-list-(?:item-checked|item-unchecked)[\s\S]*?::(?:before|after)\s*\{[\s\S]*?inset-block-start:\s*50%;/u,
    );
  });

  it("covers checked, hover, keyboard focus, readonly and reduced-motion states", () => {
    expect(styles).toMatch(
      /\.soeditor-list-item-checked:not\(\.soeditor-list-nested-item\)[\s\S]*?text-decoration:\s*line-through;/u,
    );
    expect(styles).toMatch(
      /\[contenteditable="true"\][\s\S]*?\[role="checkbox"\][\s\S]*?:hover/u,
    );
    expect(styles).toMatch(
      /\.soeditor-list-item-checked:not\(\.soeditor-list-nested-item\):hover,[\s\S]*?\.soeditor-list-item-unchecked:not\(\.soeditor-list-nested-item\):hover[\s\S]*?box-shadow:\s*0 0 0 3px var\(--_soeditor-list-hover-shadow-color\);/u,
    );
    expect(styles).toMatch(
      /\.soeditor-list-item-unchecked:not\(\.soeditor-list-nested-item\):hover[\s\S]*?background:\s*var\(--_soeditor-list-hover-surface-color\);/u,
    );
    expect(styles).toMatch(
      /\[role="checkbox"\][\s\S]*?:focus-visible[\s\S]*?\)::before\s*\{[\s\S]*?background:\s*var\(--_soeditor-list-focus-surface-color\);[\s\S]*?box-shadow:/u,
    );
    expect(styles).toMatch(
      /\[contenteditable="false"\][\s\S]*?\[role="checkbox"\][\s\S]*?cursor:\s*default;/u,
    );
    expect(styles).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?transition:\s*none;/u,
    );
  });

  it("suppresses pseudo-elements on canonical nested wrapper items", () => {
    expect(styles).toMatch(
      /\.soeditor-list-nested-item\)::before,[\s\S]*?\.soeditor-list-nested-item\)::after\s*\{\s*content:\s*none;\s*\}/u,
    );
  });

  it("uses system checkbox colors and a visible outline in forced-colors mode", () => {
    expect(styles).toMatch(
      /@media \(forced-colors: active\)[\s\S]*?border-color: ButtonText;[\s\S]*?background: Canvas;[\s\S]*?forced-color-adjust: none;/u,
    );
    expect(styles).toMatch(
      /@media \(forced-colors: active\)[\s\S]*?border-color: Highlight;[\s\S]*?background: Highlight;[\s\S]*?background: HighlightText;/u,
    );
    expect(styles).toMatch(
      /@media \(forced-colors: active\)[\s\S]*?:focus-visible[\s\S]*?outline: 2px solid Highlight;[\s\S]*?outline-offset: 2px;/u,
    );
  });
});
