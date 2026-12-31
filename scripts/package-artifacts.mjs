import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { printers } from "prettier/plugins/estree";
import { parsers } from "prettier/plugins/typescript";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const packagesRoot = path.join(repositoryRoot, "packages");

export async function workspacePackages() {
  const packages = [];
  const entries = await readdir(packagesRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const directory = path.join(packagesRoot, entry.name);
    try {
      packages.push({
        directory,
        manifest: JSON.parse(
          await readFile(path.join(directory, "package.json"), "utf8"),
        ),
      });
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw error;
      }
    }
  }
  return packages.sort((left, right) =>
    left.manifest.name.localeCompare(right.manifest.name),
  );
}

export function exportTargets(exportsField) {
  const targets = [];

  const visit = (value, subpath, conditions) => {
    if (typeof value === "string") {
      targets.push({ conditions, subpath, target: value });
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item, subpath, conditions);
      }
      return;
    }
    if (value === null || typeof value !== "object") {
      return;
    }

    for (const [key, item] of Object.entries(value)) {
      if (key.startsWith(".")) {
        visit(item, key, []);
      } else {
        visit(item, subpath, [...conditions, key]);
      }
    }
  };

  visit(exportsField, ".", []);
  return targets;
}

export function moduleSpecifiers(source) {
  const specifiers = new Set();
  // The TypeScript ESTree parser handles both emitted ESM and declarations.
  // Static imports, re-exports, import expressions and TSImportType all
  // carry a source node. A string elsewhere in the tree is never an import.
  function visit(node) {
    if (!node) return;
    if (typeof node.source?.value === "string") {
      specifiers.add(node.source.value);
    } else if (
      node.source?.type === "TemplateLiteral" &&
      !node.source.expressions.length
    ) {
      specifiers.add(node.source.quasis[0].value.cooked);
    }
    for (const key of printers.estree.getVisitorKeys(node)) {
      const child = node[key];
      if (Array.isArray(child)) child.forEach(visit);
      else visit(child);
    }
  }
  visit(parsers.typescript.parse(source, {}));
  return specifiers;
}
