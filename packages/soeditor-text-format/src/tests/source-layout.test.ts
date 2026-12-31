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

interface SourceFile {
  readonly relativePath: string;
  readonly url: URL;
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
  "editing",
  "plugins",
  "tests",
  "ui",
]);
// Owners may depend on lower layers only; the composition root (extension.ts)
// and the public barrel (index.ts) are never importable from inside the package.
const allowedOwners = Object.freeze({
  editing: new Set(["editing"]),
  plugins: new Set(["editing", "plugins"]),
  ui: new Set(["editing", "plugins", "ui"]),
});
const forbiddenRootEntries = new Set(["extension.js", "index.js"]);

describe("@soeditor/text-format source architecture", () => {
  it("keeps the source root limited to public composition entries", () => {
    const entries = fileSystem.readdirSync(sourceDirectory, {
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
    ).toEqual(responsibilityDirectories);
  });

  it("keeps owner dependencies directed and off the composition root", () => {
    for (const [owner, dependencies] of Object.entries(allowedOwners)) {
      for (const file of collectTypeScriptFiles(
        new URL(`../${owner}/`, import.meta.url),
      )) {
        if (file.relativePath.endsWith(".test.ts")) {
          continue;
        }
        const source = fileSystem.readFileSync(file.url, "utf8");
        for (const specifier of relativeImportSpecifiers(source)) {
          const resolved = resolveFromOwner(
            owner,
            file.relativePath,
            specifier,
          );
          const label = `${owner}/${file.relativePath} -> ${specifier}`;
          expect(
            resolved.length === 1 && forbiddenRootEntries.has(resolved[0]!),
            label,
          ).toBe(false);
          expect(dependencies.has(resolved[0]!), label).toBe(true);
        }
      }
    }
  });

  it("avoids dumping-ground responsibility directories", () => {
    for (const name of ["common", "components", "services", "utils"]) {
      expect(responsibilityDirectories).not.toContain(name);
    }
  });
});

function collectTypeScriptFiles(
  directory: URL,
  relativePrefix = "",
): readonly SourceFile[] {
  const files: SourceFile[] = [];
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
      files.push({ relativePath, url });
    }
  }
  return files;
}

function relativeImportSpecifiers(source: string): readonly string[] {
  return [...source.matchAll(/from\s+["'](\.\.?\/[^"']+)["']/gu)].map(
    (match) => match[1]!,
  );
}

/** Resolves a relative import into segments below the source root. */
function resolveFromOwner(
  owner: string,
  relativePath: string,
  specifier: string,
): readonly string[] {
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
  return resolved;
}
