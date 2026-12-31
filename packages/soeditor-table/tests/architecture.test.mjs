import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SRC_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src",
);

/**
 * Owner layers and the import targets each may not depend on. Targets are
 * source directories (resolved relative imports) or package prefixes.
 */
const FORBIDDEN_DEPENDENCIES = {
  config: ["canvas", "interaction", "ui", "plugins", "@soeditor/surface-"],
  document: [
    "canvas",
    "editing",
    "interaction",
    "presentation",
    "ui",
    "plugins",
    "@soeditor/surface-",
  ],
  layout: [
    "canvas",
    "interaction",
    "ui",
    "@soeditor/surface-",
    "@soeditor/render-kernel",
  ],
  fragmentation: [
    "canvas",
    "interaction",
    "ui",
    "@soeditor/surface-",
    "@soeditor/render-kernel",
  ],
  presentation: ["canvas", "interaction", "ui", "plugins"],
  editing: ["canvas", "ui", "plugins"],
  clipboard: ["canvas", "interaction", "ui", "plugins"],
  interaction: [
    "canvas",
    "ui",
    "plugins",
    "@soeditor/surface-canvas",
    "@soeditor/render-kernel",
  ],
  canvas: ["ui", "plugins"],
  ui: ["canvas", "plugins"],
};

describe("@soeditor/table dependency boundaries", () => {
  it("keeps each owner layer off the layers above it", async () => {
    const violations = [];
    for (const file of await productionTypeScriptFiles()) {
      const owner = relativePath(file).split("/")[0];
      const forbidden = FORBIDDEN_DEPENDENCIES[owner] ?? [];
      for (const target of await importTargets(file)) {
        if (forbidden.some((prefix) => target.startsWith(prefix)))
          violations.push(`${relativePath(file)} -> ${target}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps Canvas block-grid DTOs inside the Canvas compiler", async () => {
    const violations = [];
    for (const file of await productionTypeScriptFiles()) {
      if (relativePath(file).startsWith("canvas/")) continue;
      if (/\bCanvasBlockGrid[A-Za-z0-9_]*/u.test(await readFile(file, "utf8")))
        violations.push(relativePath(file));
    }
    expect(violations).toEqual([]);
  });

  it("keeps plugin entries as outward-only facades", async () => {
    const violations = [];
    for (const file of await productionTypeScriptFiles()) {
      if (relativePath(file).startsWith("plugins/")) continue;
      if (
        (await importTargets(file)).some((target) =>
          target.startsWith("plugins"),
        )
      )
        violations.push(relativePath(file));
    }
    expect(violations).toEqual([]);
  });

  it("compiles DOM table presentation without measuring layout", async () => {
    for (const name of ["borders.ts", "cell-edges.ts", "column-sizing.ts"]) {
      const source = await readFile(
        path.join(SRC_ROOT, "presentation", "dom", name),
        "utf8",
      );
      expect(source, name).not.toMatch(
        /getBoundingClientRect|clientWidth|clientHeight|offsetWidth/u,
      );
    }
  });

  it("keeps clipboard HTML encoding platform-neutral", async () => {
    for (const file of await productionTypeScriptFiles(
      path.join(SRC_ROOT, "clipboard"),
    )) {
      expect(await readFile(file, "utf8"), relativePath(file)).not.toMatch(
        /\bdocument\.createElement\b|\btypeof\s+document\b/u,
      );
    }
  });
});

/** Resolved import targets: `src`-relative directories or package names. */
async function importTargets(file) {
  const source = await readFile(file, "utf8");
  const targets = [];
  for (const [, specifier] of source.matchAll(
    /(?:import|export)[^"']*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/gu,
  )) {
    if (specifier === undefined) continue;
    targets.push(
      specifier.startsWith(".")
        ? path
            .relative(SRC_ROOT, path.resolve(path.dirname(file), specifier))
            .split(path.sep)
            .join("/")
        : specifier,
    );
  }
  return targets;
}

async function productionTypeScriptFiles(root = SRC_ROOT) {
  const entries = await readdir(root, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === "tests" || entry.name.startsWith("._")) continue;
    const absolute = path.join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await productionTypeScriptFiles(absolute)));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(absolute);
    }
  }
  return files;
}

function relativePath(file) {
  return path.relative(SRC_ROOT, file).split(path.sep).join("/");
}
