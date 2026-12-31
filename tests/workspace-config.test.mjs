import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const LEXICAL_VERSION = "0.54.0";

test("apps and packages share one exact Lexical release", async () => {
  const names = new Set();
  for (const folder of ["apps", "packages"]) {
    const root = new URL(`../${folder}/`, import.meta.url);
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const path = new URL(`${entry.name}/package.json`, root);
      const manifest = JSON.parse(await readFile(path, "utf8"));
      for (const field of [
        "dependencies",
        "devDependencies",
        "peerDependencies",
      ]) {
        for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
          if (name !== "lexical" && !name.startsWith("@lexical/")) continue;
          names.add(name);
          assert.equal(
            spec,
            LEXICAL_VERSION,
            `${manifest.name} ${field}.${name}`,
          );
        }
      }
    }
  }
  const lock = JSON.parse(
    await readFile(
      new URL("../third-party-lock.json", import.meta.url),
      "utf8",
    ),
  );
  const lexical = lock.dependencies.find(({ name }) => name === "Meta Lexical");
  assert.equal(lexical.version, LEXICAL_VERSION);
  assert.deepEqual(new Set(lexical.packages), names);
});

test("workspace package and task boundaries", async () => {
  const pkg = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  const workspace = await readFile(
    new URL("../pnpm-workspace.yaml", import.meta.url),
    "utf8",
  );
  const turbo = JSON.parse(
    await readFile(new URL("../turbo.json", import.meta.url), "utf8"),
  );

  assert.equal(pkg.private, true);
  assert.equal(pkg.packageManager, "pnpm@12.23.0");
  assert.match(
    workspace,
    /packages:\n  - ["']apps\/\*["']\n  - ["']packages\/\*["']/,
  );
  assert.deepEqual(Object.keys(turbo.tasks).sort(), [
    "build",
    "dev",
    "test",
    "test:browser",
    "typecheck",
  ]);
  assert.match(
    pkg.scripts["test:browser"],
    /^turbo run test:browser --concurrency=1$/,
  );
  assert.match(pkg.scripts.check, /check:artifacts/);
  assert.match(pkg.scripts.check, /test:browser/);
  assert.equal(pkg.scripts["check:production"], "pnpm check");
  assert.match(pkg.scripts["check:workspace"], /architecture-boundaries/);
  assert.match(pkg.scripts["check:artifacts"], /package-artifacts/);

  const devConcurrency = Number(
    pkg.scripts.dev.match(/--concurrency=(\d+)/)?.[1] ?? 0,
  );
  const persistentDevTaskCount = await workspaceDevTaskCount();
  assert.ok(
    devConcurrency > persistentDevTaskCount,
    `dev concurrency ${devConcurrency} must exceed ${persistentDevTaskCount} persistent tasks`,
  );
});

test("core is a Lexical + Surface lifecycle bridge package", async () => {
  const corePackage = JSON.parse(
    await readFile(
      new URL("../packages/soeditor-core/package.json", import.meta.url),
      "utf8",
    ),
  );
  const agents = await readFile(
    new URL("../packages/soeditor-core/AGENTS.md", import.meta.url),
    "utf8",
  );
  const readme = await readFile(
    new URL("../packages/soeditor-core/README.md", import.meta.url),
    "utf8",
  );
  const index = await readFile(
    new URL("../packages/soeditor-core/src/index.ts", import.meta.url),
    "utf8",
  );
  assert.equal(corePackage.name, "@soeditor/core");
  assert.equal(corePackage.private, true);
  assert.deepEqual(Object.keys(corePackage.exports), [".", "./surface"]);
  assert.equal(corePackage.peerDependencies.lexical, LEXICAL_VERSION);
  assert.match(agents, /Lexical/);
  assert.match(agents, /Canvas/);
  assert.match(agents, /DOM/);
  assert.match(readme, /Surface/);
  assert.match(index, /createEditor/);

  const srcRoot = new URL("../packages/soeditor-core/src/", import.meta.url);
  const entries = await readdir(srcRoot, { withFileTypes: true });
  const names = entries.map((entry) => entry.name).sort();
  assert.ok(names.includes("index.ts"));
  assert.ok(names.includes("surface.ts"));
  assert.ok(names.includes("editor"));
  assert.ok(names.includes("surface"));
  for (const forbidden of [
    "create-editor.ts",
    "types.ts",
    "extension.ts",
    "testing.ts",
    "canvas",
    "dom",
    "extension",
    "shared",
    "testing",
    "kernel",
    "document",
    "projection",
    "layout",
    "render",
    "surfaces",
  ]) {
    assert.equal(names.includes(forbidden), false, forbidden);
  }
});

test("workspace packages use dependency-aware build and watch scripts", async () => {
  for (const manifest of await workspacePackageManifests()) {
    assert.equal(
      manifest.private,
      true,
      `${manifest.name} must remain private`,
    );
    assert.match(manifest.scripts.dev, /watch-package\.mjs/);
    assert.match(manifest.scripts["dev:js"], /tsup/);
    assert.match(manifest.scripts["dev:types"], /tsc.*--watch/);
    assert.match(manifest.scripts.prepack, /turbo run build/);
    assert.ok(
      manifest.scripts.prepack.includes(`--filter=${manifest.name}`),
      `${manifest.name} prepack must build its dependency graph`,
    );
  }
});

test("discovered packages follow their declared workspace package policy", async () => {
  const manifests = await workspacePackageManifests();
  const packages = manifests.filter(
    (manifest) => manifest.name !== "@soeditor/core",
  );
  assert.ok(packages.length > 0, "packages/* must contain workspace packages");

  for (const manifest of packages) {
    const kind = manifest.soeditor?.kind ?? "product";
    assert.ok(
      ["kernel", "surface", "backend", "testing", "product", "host"].includes(
        kind,
      ),
      manifest.name,
    );
    if (kind === "product") {
      assert.equal(manifest.peerDependencies.lexical, LEXICAL_VERSION);
      if (manifest.name === "@soeditor/outline") {
        assert.deepEqual(
          Object.keys(manifest.dependencies).filter((name) =>
            name.startsWith("@soeditor/"),
          ),
          [],
        );
      } else
        assert.equal(
          manifest.dependencies["@soeditor/surface-canvas"],
          "workspace:*",
        );
      assert.ok(!manifest.dependencies["@soeditor/testing"]);
    } else if (kind === "host") {
      assert.equal(manifest.name, "@soeditor/toolbar");
      assert.deepEqual(Object.keys(manifest.dependencies), [
        "@floating-ui/dom",
      ]);
    } else if (kind === "kernel") {
      assert.deepEqual(
        Object.keys(manifest.dependencies ?? {}).filter((name) =>
          name.startsWith("@soeditor/"),
        ),
        [],
        `${manifest.name} kernel must not depend on another SoEditor runtime owner`,
      );
      assert.equal(manifest.peerDependencies?.lexical, undefined);
    } else if (kind === "surface") {
      assert.equal(manifest.peerDependencies?.lexical, LEXICAL_VERSION);
      assert.equal(manifest.dependencies?.["@soeditor/core"], "workspace:*");
    } else if (kind === "backend") {
      assert.equal(manifest.peerDependencies?.lexical, undefined);
      assert.equal(
        manifest.dependencies?.["@soeditor/render-kernel"],
        "workspace:*",
      );
    } else if (kind === "testing") {
      assert.equal(manifest.peerDependencies?.lexical, LEXICAL_VERSION);
      assert.equal(manifest.dependencies?.["@soeditor/core"], "workspace:*");
    }
    assert.doesNotMatch(manifest.scripts.test, /passWithNoTests/);
  }
});

async function workspacePackageManifests() {
  const packagesRoot = new URL("../packages/", import.meta.url);
  const entries = await readdir(packagesRoot, { withFileTypes: true });
  const manifests = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    try {
      manifests.push(
        JSON.parse(
          await readFile(
            new URL(`${entry.name}/package.json`, packagesRoot),
            "utf8",
          ),
        ),
      );
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw error;
      }
    }
  }
  const sorted = manifests.sort((left, right) =>
    left.name.localeCompare(right.name),
  );
  assert.equal(
    sorted.filter((manifest) => manifest.name === "@soeditor/core").length,
    1,
    "packages/* must contain exactly one @soeditor/core",
  );
  return sorted;
}

async function workspaceDevTaskCount() {
  let count = 0;
  for (const directory of ["apps", "packages"]) {
    const root = new URL(`../${directory}/`, import.meta.url);
    const entries = await readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifest = JSON.parse(
        await readFile(new URL(`${entry.name}/package.json`, root), "utf8"),
      );
      if (manifest.scripts?.dev) count += 1;
    }
  }
  return count;
}

test("the source preview contains only the approved library packages and one example app", async () => {
  const libraries = await workspacePackageManifests();
  const expected = [
    "canvaskit",
    "table",
    "pages",
    "ruler",
    "image",
    "outline",
    "core",
    "render-kernel",
    "surface-canvas",
    "surface-dom",
    "testing",
    "link",
    "list",
    "search",
    "text-format",
    "toolbar",
    "word-selection",
  ]
    .sort()
    .map((n) => "@soeditor/" + n);
  assert.deepEqual(
    libraries.map((p) => p.name),
    expected,
  );
  const apps = await readdir(new URL("../apps/", import.meta.url), {
    withFileTypes: true,
  });
  assert.deepEqual(
    apps.filter((e) => e.isDirectory()).map((e) => e.name),
    ["examples"],
  );
  const app = JSON.parse(
    await readFile(
      new URL("../apps/examples/package.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(app.name, "@soeditor/examples");
  assert.equal(app.private, true);
  for (const pkg of [...libraries, app]) {
    for (const field of [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ]) {
      for (const [name, version] of Object.entries(pkg[field] ?? {})) {
        if (name.startsWith("@soeditor/")) {
          assert.ok(expected.includes(name), name);
          assert.equal(version, "workspace:*");
        } else assert.doesNotMatch(version, /^(?:file|link|workspace):/);
      }
    }
  }
});

test("the workspace, examples and libraries declare Apache-2.0", async () => {
  const license = await readFile(
    new URL("../LICENSE", import.meta.url),
    "utf8",
  );
  assert.match(license, /Apache License\s+Version 2\.0, January 2004/);
  assert.match(license, /END OF TERMS AND CONDITIONS/);
  const manifests = await workspacePackageManifests();
  for (const file of ["../package.json", "../apps/examples/package.json"]) {
    manifests.push(
      JSON.parse(await readFile(new URL(file, import.meta.url), "utf8")),
    );
  }
  for (const manifest of manifests)
    assert.equal(manifest.license, "Apache-2.0", manifest.name);
});

test("project notice retains the personal attribution without contact details", async () => {
  const notice = await readFile("NOTICE", "utf8");
  assert.match(notice, /^Copyright 2026 dcomdjl$/m);
  assert.ok(!notice.includes("@"));
});

test("the public workspace applies only the reviewed Lexical Table patch", async () => {
  const workspace = await readFile("pnpm-workspace.yaml", "utf8");
  const patch = `@lexical__table@${LEXICAL_VERSION}.patch`;
  assert.ok(
    workspace.includes(`"@lexical/table@${LEXICAL_VERSION}": patches/${patch}`),
  );
  assert.deepEqual(
    (await readdir("patches")).filter((name) => name.endsWith(".patch")),
    [patch],
  );
  const paths = Array.from(
    (await readFile("patches/" + patch, "utf8")).matchAll(
      /^diff --git a\/(\S+) b\/(\S+)$/gm,
    ),
    ([, a, b]) => {
      assert.equal(a, b);
      return b;
    },
  );
  assert.deepEqual(paths, [
    "dist/LexicalTable.dev.js",
    "dist/LexicalTable.prod.js",
    "src/LexicalTablePluginHelpers.ts",
    "src/LexicalTableSelectionHelpers.ts",
  ]);
  const license = await readFile("patches/lexical-MIT.txt", "utf8");
  assert.equal(
    license,
    await readFile(
      "packages/soeditor-table/node_modules/@lexical/table/LICENSE",
      "utf8",
    ),
  );
  assert.ok(
    (await readFile("THIRD_PARTY_NOTICES.md", "utf8")).includes(license.trim()),
  );
});
