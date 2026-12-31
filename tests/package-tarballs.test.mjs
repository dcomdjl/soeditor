import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const libraryPackages = Object.freeze([
  ["@soeditor/table", "soeditor-table"],
  ["@soeditor/pages", "soeditor-pages"],
  ["@soeditor/ruler", "soeditor-ruler"],
  ["@soeditor/image", "soeditor-image"],
  ["@soeditor/outline", "soeditor-outline"],
  ["@soeditor/core", "soeditor-core"],
  ["@soeditor/link", "soeditor-link"],
  ["@soeditor/list", "soeditor-list"],
  ["@soeditor/search", "soeditor-search"],
  ["@soeditor/text-format", "soeditor-text-format"],
  ["@soeditor/toolbar", "soeditor-toolbar"],
  ["@soeditor/word-selection", "soeditor-word-selection"],

  ["@soeditor/render-kernel", "soeditor-render-kernel"],
  ["@soeditor/surface-canvas", "soeditor-surface-canvas"],
  ["@soeditor/surface-dom", "soeditor-surface-dom"],
  ["@soeditor/canvaskit", "soeditor-canvaskit"],
  ["@soeditor/testing", "soeditor-testing"],
]);

test("packed public packages install and execute without workspace state", async () => {
  const temporaryRoot = await mkdtemp(
    path.join(tmpdir(), "soeditor-packed-consumer-"),
  );
  const tarballRoot = path.join(temporaryRoot, "tarballs");
  const consumerRoot = path.join(temporaryRoot, "consumer");
  try {
    await mkdir(tarballRoot, { recursive: true });
    await mkdir(consumerRoot, { recursive: true });
    const coreManifest = JSON.parse(
      await readFile(
        path.join(repositoryRoot, "packages/soeditor-core/package.json"),
        "utf8",
      ),
    );
    const version = coreManifest.peerDependencies.lexical;
    const dependencies = { lexical: version, "@lexical/table": version };
    const patch = `patches/@lexical__table@${version}.patch`;
    await mkdir(path.join(temporaryRoot, "patches"));
    for (const file of [patch, "patches/lexical-MIT.txt"]) {
      await copyFile(
        path.join(repositoryRoot, file),
        path.join(temporaryRoot, file),
      );
    }
    for (const [packageName, directoryName] of libraryPackages) {
      const packageDirectory = path.join(
        repositoryRoot,
        "packages",
        directoryName,
      );
      const { stdout } = await execFileAsync(
        "pnpm",
        [
          "--config.ignore-scripts=true",
          "pack",
          "--pack-destination",
          tarballRoot,
          "--json",
        ],
        { cwd: packageDirectory, maxBuffer: 10 * 1024 * 1024 },
      );
      const packed = JSON.parse(stdout);
      assert.equal(packed.name, packageName);
      const manifest = JSON.parse(
        await readFile(path.join(packageDirectory, "package.json"), "utf8"),
      );
      const packedPaths = packed.files.map(({ path: file }) => file);
      assert.ok(
        packedPaths.includes("dist/THIRD_PARTY_NOTICES.md"),
        `${packageName} must carry third-party notices`,
      );
      assert.deepEqual(
        packedPaths.filter(
          (file) =>
            file.startsWith("dist/") &&
            file.endsWith(".js") &&
            file.split("/").length > 2 &&
            !Object.values(manifest.exports).some(
              (entry) => entry.import === "./" + file,
            ),
        ),
        [],
        `${packageName} must not publish tsc-duplicated internal runtime modules`,
      );
      const tarballPath = path.resolve(packed.filename);
      assert.ok(
        (await readdir(tarballRoot)).includes(path.basename(tarballPath)),
        `${packageName} tarball must exist`,
      );
      dependencies[packageName] = `file:${tarballPath}`;
    }

    await writeFile(
      path.join(temporaryRoot, "package.json"),
      `${JSON.stringify(
        {
          private: true,
        },
        null,
        2,
      )}\n`,
    );
    await writeFile(
      path.join(temporaryRoot, "pnpm-workspace.yaml"),
      [
        "packages:",
        '  - "consumer"',
        "patchedDependencies:",
        `  "@lexical/table@${version}": ${patch}`,
        "overrides:",
        ...libraryPackages.map(
          ([packageName]) =>
            `  ${JSON.stringify(`${packageName}@0.0.0`)}: ${JSON.stringify(
              dependencies[packageName],
            )}`,
        ),
        "",
      ].join("\n"),
    );
    await writeFile(
      path.join(consumerRoot, "package.json"),
      `${JSON.stringify(
        { private: true, type: "module", dependencies },
        null,
        2,
      )}\n`,
    );
    await writeFile(
      path.join(consumerRoot, "smoke.mjs"),
      packedConsumerSource(),
    );

    await installWithExistingCache(temporaryRoot);
    for (const variant of ["dev", "prod"]) {
      const entry = `node_modules/@lexical/table/dist/LexicalTable.${variant}.js`;
      assert.deepEqual(
        await readFile(path.join(consumerRoot, entry)),
        await readFile(
          path.join(repositoryRoot, "packages/soeditor-table", entry),
        ),
        `consumer uses the same patched ${variant} entry`,
      );
    }
    for (const [name] of libraryPackages) {
      const packageRoot = path.join(consumerRoot, "node_modules", name);
      const manifest = JSON.parse(
        await readFile(path.join(packageRoot, "package.json"), "utf8"),
      );
      assert.equal(manifest.license, "Apache-2.0", name);
      assert.doesNotMatch(JSON.stringify(manifest), /workspace:/u, name);
      for (const target of Object.values(manifest.exports)) {
        if (typeof target !== "string" || !target.endsWith(".css")) continue;
        assert.ok(manifest.sideEffects.includes(target), name);
        assert.ok(
          (await readFile(path.join(packageRoot, target))).length,
          name,
        );
      }
      for (const filename of [
        "LICENSE",
        "NOTICE",
        "THIRD_PARTY_NOTICES.md",
        "third-party-lock.json",
      ]) {
        assert.deepEqual(
          await readFile(path.join(packageRoot, "dist", filename)),
          await readFile(path.join(repositoryRoot, filename)),
          name + " must ship the complete " + filename,
        );
      }
    }
    await execFileAsync(process.execPath, ["smoke.mjs"], {
      cwd: consumerRoot,
      maxBuffer: 10 * 1024 * 1024,
    });

    const packedCanvasKitManifest = JSON.parse(
      await readFile(
        path.join(
          consumerRoot,
          "node_modules",
          "@soeditor",
          "canvaskit",
          "package.json",
        ),
        "utf8",
      ),
    );
    assert.equal(
      packedCanvasKitManifest.dependencies["@fontsource/roboto"],
      "5.3.0",
    );
    assert.equal(
      packedCanvasKitManifest.dependencies["@fontsource/noto-sans-sc"],
      "5.3.1",
    );
    assert.doesNotMatch(JSON.stringify(packedCanvasKitManifest), /workspace:/u);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});

function packedConsumerSource() {
  return `
const entries = [
  "@soeditor/table/ui/dom",
  "@soeditor/table",
  "@soeditor/table/plugins/canvas",
  "@soeditor/table/plugins/toolbar",
  "@soeditor/table/plugins/editing",
  "@soeditor/table/plugins/controls",
  "@soeditor/table/plugins/resize",
  "@soeditor/table/plugins/nested",
  "@soeditor/image",
  "@soeditor/image/plugins/toolbar",
  "@soeditor/image/plugins/caption",
  "@soeditor/image/plugins/interaction",
  "@soeditor/image/plugins/resize",
  "@soeditor/image/ui/dom",
  "@soeditor/pages",
  "@soeditor/pages/plugins/pages",
  "@soeditor/pages/ui/dom",
  "@soeditor/ruler",
  "@soeditor/ruler/plugins/ruler",
  "@soeditor/ruler/ui/dom",
  "@soeditor/outline",
  "@soeditor/outline/plugins/outline",
  "@soeditor/outline/ui/dom",
  "@soeditor/toolbar",
  "@soeditor/word-selection",
  "@soeditor/toolbar/ui/dom",
  "@soeditor/text-format",
  "@soeditor/text-format/plugins/selection-toolbar",
  "@soeditor/text-format/ui/dom",
  "@soeditor/link",
  "@soeditor/list",
  "@soeditor/search",
  "@soeditor/search/ui/dom",
  "@soeditor/core",
  "@soeditor/core/surface",
  "@soeditor/render-kernel",
  "@soeditor/surface-canvas",
  "@soeditor/surface-canvas/extension",
  "@soeditor/surface-canvas/testing",
  "@soeditor/surface-dom",
  "@soeditor/surface-dom/extension",
  "@soeditor/canvaskit",
  "@soeditor/canvaskit/testing",
  "@soeditor/testing",
];
for (const entry of entries) await import(entry);
const fixtures = await import("@soeditor/canvaskit/testing");
const latin = await fixtures.loadDeterministicTestFont();
if (!(latin instanceof Uint8Array) || latin.byteLength === 0) {
  throw new Error("packed CanvasKit testing font fixture is unavailable");
}

const mixed = await fixtures.loadDeterministicMixedTextFonts();
if (mixed.length < 2 || mixed.some((font) => font.bytes.byteLength === 0)) {
  throw new Error("packed CanvasKit mixed-script fixtures are unavailable");
}
`;
}

function installPackedConsumer(temporaryRoot, cachePolicy) {
  return execFileAsync(
    "pnpm",
    ["install", cachePolicy, "--ignore-scripts", "--no-frozen-lockfile"],
    { cwd: temporaryRoot, maxBuffer: 20 * 1024 * 1024 },
  );
}

async function installWithExistingCache(root) {
  try {
    await installPackedConsumer(root, "--offline");
  } catch (error) {
    // pnpm can write the cache-miss diagnostic to stderr on a clean runner.
    const missingMetadata = [error?.stderr, error?.stdout].some((output) =>
      String(output).includes("ERR_PNPM_NO_OFFLINE_META"),
    );
    if (!missingMetadata) throw error;
    await installPackedConsumer(root, "--prefer-offline");
  }
}

test("the example distributes font and native notices with the reviewed assets", async () => {
  const dist = path.join(repositoryRoot, "apps/examples/dist");
  for (const file of [
    "LICENSE",
    "NOTICE",
    "THIRD_PARTY_NOTICES.md",
    "third-party-lock.json",
    "third-party/canvaskit.txt",
    "third-party/noto-sans-sc-OFL.txt",
    "third-party/roboto-OFL.txt",
    "third-party/noto-sans-symbols-2-OFL.txt",
  ]) {
    assert.deepEqual(
      await readFile(path.join(dist, file)),
      await readFile(path.join(repositoryRoot, file)),
      file,
    );
  }
  const web = await readFile(path.join(dist, "browser-licenses.md"), "utf8");
  assert.match(web, /Copyright 2014-2021 Adobe .*Reserved Font Name 'Source'/);
  for (const name of [
    "@lexical/table",
    "@lexical/link",
    "@lexical/list",
    "@floating-ui/dom",
    "@floating-ui/core",
    "@floating-ui/utils",
    "@fontsource/noto-sans-symbols-2",
  ]) {
    assert.ok(
      web.includes("## " + name + " - "),
      name + " missing from example notices",
    );
  }
  const native = await readFile(
    path.join(dist, "third-party/canvaskit.txt"),
    "utf8",
  );
  for (const credit of [
    "Independent JPEG Group",
    "The FreeType Project",
    "UNICODE LICENSE V3",
    "The Wuffs Authors",
    "HarfBuzz",
    "PNG Reference Library License",
    "libwebp",
    "brotli",
    "zlib",
    "Emscripten",
  ]) {
    assert.ok(native.includes(credit), credit);
  }
  const inventory = JSON.parse(
    await readFile(path.join(dist, "third-party-lock.json"), "utf8"),
  );
  const app = JSON.parse(
    await readFile(
      path.join(repositoryRoot, "apps/examples/package.json"),
      "utf8",
    ),
  );
  for (const item of inventory.dependencies) {
    for (const name of item.packages ?? [item.name]) {
      if (name in app.dependencies)
        assert.equal(app.dependencies[name], item.version, name);
    }
  }
});
