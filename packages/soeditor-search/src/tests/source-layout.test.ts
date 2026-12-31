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
  "headless",
  "model",
  "presentation",
  "tests",
  "ui",
]);
const sourceRootFiles = Object.freeze(["extension.ts", "index.ts"]);
const allowedDependencies = Object.freeze({
  headless: new Set(["headless", "model"]),
  model: new Set(["model"]),
  ui: new Set(["model", "ui"]),
  presentation: new Set(["model", "presentation"]),
});

describe("@soeditor/search source architecture", () => {
  it("declares the Canvas authoring SPI as its only Soeditor production dependency", () => {
    const manifest = JSON.parse(
      fileSystem.readFileSync(
        new URL("../../package.json", import.meta.url),
        "utf8",
      ),
    ) as Readonly<{
      dependencies?: Readonly<Record<string, string>>;
      devDependencies?: Readonly<Record<string, string>>;
    }>;
    expect(manifest.dependencies?.["@soeditor/surface-canvas"]).toBe(
      "workspace:*",
    );
    expect(manifest.dependencies).not.toHaveProperty("@soeditor/core");
    expect(manifest.devDependencies?.["@soeditor/core"]).toBe("workspace:*");
  });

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

  it("keeps responsibility dependencies directed toward model", () => {
    for (const [owner, dependencies] of Object.entries(allowedDependencies)) {
      for (const file of collectTypeScriptFiles(
        new URL(`../${owner}/`, import.meta.url),
      )) {
        if (file.name.endsWith(".test.ts")) {
          continue;
        }
        for (const specifier of relativeImportSpecifiers(file.url)) {
          const target = topLevelTarget(owner, file.relativePath, specifier);
          expect(dependencies.has(target), file.relativePath).toBe(true);
        }
      }
    }
  });

  it("keeps internal code off the public barrel", () => {
    for (const directory of responsibilityDirectories) {
      if (directory === "tests") {
        continue;
      }
      for (const file of collectTypeScriptFiles(
        new URL(`../${directory}/`, import.meta.url),
      )) {
        if (file.name.endsWith(".test.ts")) {
          continue;
        }
        expect(
          relativeImportSpecifiers(file.url).some((specifier) =>
            specifier.endsWith("/index.js"),
          ),
          file.relativePath,
        ).toBe(false);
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
  const files: { name: string; relativePath: string; url: URL }[] = [];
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
