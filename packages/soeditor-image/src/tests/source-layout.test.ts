import { describe, expect, it } from "vitest";

interface DirectoryEntry {
  readonly name: string;
  isDirectory(): boolean;
  isFile(): boolean;
}

interface FileSystem {
  readFileSync(path: URL, encoding: "utf8"): string;
  readdirSync(
    path: URL,
    options: { readonly withFileTypes: true },
  ): readonly DirectoryEntry[];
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
const sourceDirectory = new URL("../", import.meta.url);
const responsibilityDirectories = Object.freeze([
  "canvas",
  "document",
  "editing",
  "interaction",
  "model",
  "plugins",
  "presentation",
  "tests",
  "ui",
]);
const sourceRootFiles = Object.freeze(["extension.ts", "index.ts"]);
const allowedDependencies = Object.freeze({
  canvas: new Set(["canvas", "document", "editing", "model", "presentation"]),
  document: new Set(["document", "model"]),
  editing: new Set(["document", "editing", "model"]),
  interaction: new Set(["document", "editing", "interaction", "model"]),
  model: new Set(["model"]),
  presentation: new Set([
    "document",
    "editing",
    "interaction",
    "model",
    "presentation",
  ]),
  plugins: new Set([
    "presentation",
    "document",
    "editing",
    "extension.js",
    "interaction",
    "model",
    "plugins",
  ]),
  ui: new Set(["plugins", "ui"]),
});

describe("@soeditor/image source architecture", () => {
  it("keeps the source root limited to stable composition entry points", () => {
    const entries = fileSystem.readdirSync(sourceDirectory, {
      withFileTypes: true,
    });
    expect(
      entries
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort(),
    ).toEqual(sourceRootFiles);
    expect(
      entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort(),
    ).toEqual(responsibilityDirectories);
  });

  it("keeps owner dependencies directed and off the public barrel", () => {
    for (const [owner, dependencies] of Object.entries(allowedDependencies)) {
      for (const file of collectTypeScriptFiles(
        new URL(`../${owner}/`, import.meta.url),
      )) {
        if (file.name.endsWith(".test.ts")) {
          continue;
        }
        for (const specifier of relativeImportSpecifiers(file.url)) {
          const target = topLevelTarget(owner, file.relativePath, specifier);
          expect(
            dependencies.has(target),
            `${file.relativePath} must not depend on ${target}`,
          ).toBe(true);
          expect(
            specifier === "../index.js" ||
              specifier === "./index.js" ||
              (specifier.endsWith("/index.js") &&
                !["ui", "plugins"].includes(owner)),
            file.relativePath,
          ).toBe(false);
        }
      }
    }
  });
});

function collectTypeScriptFiles(
  directory: URL,
  relativePrefix = "",
): readonly {
  readonly name: string;
  readonly relativePath: string;
  readonly url: URL;
}[] {
  const files: {
    readonly name: string;
    readonly relativePath: string;
    readonly url: URL;
  }[] = [];
  for (const entry of fileSystem.readdirSync(directory, {
    withFileTypes: true,
  })) {
    const relativePath = `${relativePrefix}${entry.name}`;
    const url = new URL(
      `${entry.name}${entry.isDirectory() ? "/" : ""}`,
      directory,
    );
    if (entry.isDirectory()) {
      files.push(...collectTypeScriptFiles(url, `${relativePath}/`));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push({ name: entry.name, relativePath, url });
    }
  }
  return files;
}

function relativeImportSpecifiers(file: URL): readonly string[] {
  const source = fileSystem.readFileSync(file, "utf8");
  return [...source.matchAll(/from\s+["'](\.\.?\/[^"']+)["']/gu)].map(
    (match) => match[1]!,
  );
}

function topLevelTarget(
  owner: string,
  relativePath: string,
  specifier: string,
): string {
  const resolved = [owner, ...relativePath.split("/").slice(0, -1)];
  for (const segment of specifier.split("/")) {
    if (segment === "." || segment === "") {
      continue;
    }
    if (segment === "..") {
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }
  return resolved[0] ?? owner;
}
