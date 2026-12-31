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

describe("@soeditor/outline source architecture", () => {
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
    ).toEqual(["editing", "headless", "model", "plugins", "tests", "ui"]);
  });

  it("keeps root and framework-agnostic controller free of DOM globals, UI imports, and Core imports", () => {
    const sourceRoot = new URL("../", import.meta.url);
    const neutralSources = [
      "index.ts",
      "extension.ts",
      "model/types.ts",
      "model/sources.ts",
      "model/tree.ts",
      "model/section.ts",
      "editing/commands.ts",
      "editing/operations.ts",
      "headless/snapshot.ts",
      "plugins/outline/index.ts",
      "plugins/outline/controller.ts",
      "plugins/outline/view-model.ts",
    ]
      .map((path) => fileSystem.readFileSync(new URL(path, sourceRoot), "utf8"))
      .join("\n");

    expect(neutralSources).not.toMatch(/\b(window|document|HTMLElement)\b/u);
    expect(neutralSources).not.toMatch(/from "\.\.\/\.\.\/ui\//u);
    expect(neutralSources).not.toMatch(/from "@soeditor\/core/u);
    expect(neutralSources).not.toMatch(/from "react"/u);
  });

  it("avoids unsafe innerHTML in the native DOM view", () => {
    const viewSource = fileSystem.readFileSync(
      new URL("../ui/dom/view.ts", import.meta.url),
      "utf8",
    );
    expect(viewSource).not.toMatch(/\binnerHTML\b/u);
  });
});
