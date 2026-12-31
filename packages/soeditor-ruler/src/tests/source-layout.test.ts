import { describe, expect, it } from "vitest";

interface DirectoryEntry {
  readonly name: string;
  isDirectory(): boolean;
  isFile(): boolean;
}

interface FileSystem {
  readdirSync(
    path: URL,
    options: { readonly withFileTypes: true },
  ): readonly DirectoryEntry[];
  readFileSync(path: URL, encoding: "utf8"): string;
}

interface NodeProcess {
  getBuiltinModule(id: "node:fs"): unknown;
}

const nodeProcess = (
  globalThis as typeof globalThis & { readonly process?: NodeProcess }
).process;
if (nodeProcess === undefined) {
  throw new Error("Node process is required for the source layout test");
}
const fileSystem = nodeProcess.getBuiltinModule("node:fs") as FileSystem;

describe("@soeditor/ruler source architecture", () => {
  it("keeps implementation out of the source root with clean owner layers", () => {
    const entries = fileSystem.readdirSync(new URL("../", import.meta.url), {
      withFileTypes: true,
    });
    expect(
      entries
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort(),
    ).toEqual(["extension.ts", "index.ts"]);
    expect(
      entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort(),
    ).toEqual([
      "canvas",
      "editing",
      "headless",
      "model",
      "plugins",
      "presentation",
      "tests",
      "ui",
    ]);
  });

  it("keeps the framework-agnostic controller free of DOM globals and UI imports", () => {
    const sourceRoot = new URL("../", import.meta.url);
    const controllerSources = [
      "plugins/ruler/controller.ts",
      "plugins/ruler/view-model.ts",
      "plugins/ruler/index.ts",
    ]
      .map((path) => fileSystem.readFileSync(new URL(path, sourceRoot), "utf8"))
      .join("\n");

    expect(controllerSources).not.toMatch(/\b(window|document|HTMLElement)\b/u);
    expect(controllerSources).not.toMatch(/from "\.\.\/\.\.\/ui\//u);
  });

  it("uses only public Pages and Canvas authoring boundaries", () => {
    const sourceRoot = new URL("../", import.meta.url);
    const production = [
      "canvas/block-box-style.ts",
      "editing/commands.ts",
      "editing/selection.ts",
      "headless/snapshot.ts",
      "plugins/ruler/controller.ts",
      "plugins/ruler/view-model.ts",
      "ui/dom/view.ts",
    ]
      .map((path) => fileSystem.readFileSync(new URL(path, sourceRoot), "utf8"))
      .join("\n");

    expect(production).not.toMatch(/from "@soeditor\/pages\//u);
    expect(production).not.toMatch(
      /from "@soeditor\/surface-canvas\/(?!extension")/u,
    );
    expect(production).not.toMatch(
      /data-soeditor-(?:page|canvas-target-kind)/u,
    );
    expect(production).not.toMatch(
      /(?:PageRegionNode|PAGE_DOM_ATTRIBUTES|CanvasAccepted|AcceptedScene)/u,
    );
  });
});
