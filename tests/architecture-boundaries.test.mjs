import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { kernelTestExports } from "./kernel-test-exports.mjs";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const appsRoot = path.join(repositoryRoot, "apps");
const packagesRoot = path.join(repositoryRoot, "packages");
const ignoredSourceDirectories = new Set([
  "coverage",
  "dist",
  "node_modules",
  ".turbo",
]);
const infrastructurePackageKinds = new Set([
  "kernel",
  "surface",
  "backend",
  "testing",
]);

test("render runtime infrastructure keeps the microkernel dependency direction", async () => {
  const { infrastructure, products } = await packageBoundaries();
  const byName = new Map(
    infrastructure.map((entry) => [entry.manifest.name, entry]),
  );
  assert.deepEqual(
    [...byName.keys()].sort(),
    [
      "@soeditor/canvaskit",
      "@soeditor/render-kernel",
      "@soeditor/surface-canvas",
      "@soeditor/surface-dom",
      "@soeditor/testing",
    ],
    "the extracted runtime owners must remain explicit infrastructure packages",
  );

  const productNames = new Set(products.map(({ manifest }) => manifest.name));
  const productionDependencyNames = (entry) =>
    new Set([
      ...Object.keys(entry.manifest.dependencies ?? {}),
      ...Object.keys(entry.manifest.peerDependencies ?? {}),
      ...Object.keys(entry.manifest.optionalDependencies ?? {}),
    ]);

  const renderKernel = byName.get("@soeditor/render-kernel");
  assert.ok(renderKernel);
  const kernelDependencies = productionDependencyNames(renderKernel);
  for (const forbidden of [
    "@soeditor/core",
    "@soeditor/surface-canvas",
    "@soeditor/surface-dom",
    "@soeditor/canvaskit",
    "lexical",
  ]) {
    assert.equal(
      kernelDependencies.has(forbidden),
      false,
      `Render Kernel must not depend on ${forbidden}`,
    );
  }
  for (const productName of productNames) {
    assert.equal(
      kernelDependencies.has(productName),
      false,
      `Render Kernel must not depend on product package ${productName}`,
    );
  }

  const kernelImportViolations = [];
  for (const file of await sourceFiles(
    path.join(renderKernel.directory, "src"),
  )) {
    if (isTestFile(file)) {
      continue;
    }
    const source = await readFile(file, "utf8");
    for (const specifier of await moduleSpecifiers(file)) {
      if (
        specifier === "lexical" ||
        specifier.startsWith("@lexical/") ||
        specifier === "@soeditor/core" ||
        specifier.startsWith("@soeditor/core/") ||
        specifier.startsWith("@soeditor/surface-") ||
        specifier === "@soeditor/canvaskit" ||
        productNames.has(specifier)
      ) {
        kernelImportViolations.push(`${relative(file)} -> ${specifier}`);
      }
    }
    for (const forbiddenGlobal of [
      "HTMLElement",
      "CanvasRenderingContext2D",
      "document.",
      "window.",
    ]) {
      if (source.includes(forbiddenGlobal)) {
        kernelImportViolations.push(
          `${relative(file)} contains ${forbiddenGlobal}`,
        );
      }
    }
  }
  assert.deepEqual(
    kernelImportViolations,
    [],
    "Render Kernel must remain Surface/backend/product neutral",
  );

  const canvasSurface = byName.get("@soeditor/surface-canvas");
  const domSurface = byName.get("@soeditor/surface-dom");
  const canvasKit = byName.get("@soeditor/canvaskit");
  const testing = byName.get("@soeditor/testing");
  assert.deepEqual(
    [...productionDependencyNames(canvasSurface)]
      .filter((name) => name.startsWith("@soeditor/"))
      .sort(),
    ["@soeditor/core", "@soeditor/render-kernel"],
    "Canvas Surface may depend only on Core and Render Kernel among SoEditor packages",
  );
  assert.deepEqual(
    [...productionDependencyNames(domSurface)]
      .filter((name) => name.startsWith("@soeditor/"))
      .sort(),
    ["@soeditor/core", "@soeditor/render-kernel"],
    "DOM Surface may depend only on Core and Render Kernel among SoEditor packages",
  );
  assert.deepEqual(
    [...productionDependencyNames(canvasKit)]
      .filter((name) => name.startsWith("@soeditor/"))
      .sort(),
    ["@soeditor/render-kernel"],
    "CanvasKit backend may depend only on Render Kernel among SoEditor packages",
  );
  assert.deepEqual(
    [...productionDependencyNames(testing)]
      .filter((name) => name.startsWith("@soeditor/"))
      .sort(),
    [
      "@soeditor/canvaskit",
      "@soeditor/core",
      "@soeditor/render-kernel",
      "@soeditor/surface-canvas",
    ],
    "Testing may compose runtime infrastructure without becoming a production dependency",
  );
});

test("Table pagination does not import Pages", async () => {
  const tableRoot = path.join(packagesRoot, "soeditor-table");
  const tableManifest = JSON.parse(
    await readFile(path.join(tableRoot, "package.json"), "utf8"),
  );
  for (const dependencyGroup of [
    "dependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    assert.equal(
      Object.hasOwn(tableManifest[dependencyGroup] ?? {}, "@soeditor/pages"),
      false,
      `@soeditor/table ${dependencyGroup} must not depend on @soeditor/pages`,
    );
  }
  const tablePagesImports = [];
  for (const file of await sourceFiles(path.join(tableRoot, "src"))) {
    if (isTestFile(file)) {
      continue;
    }
    for (const specifier of await moduleSpecifiers(file)) {
      if (
        specifier === "@soeditor/pages" ||
        specifier.startsWith("@soeditor/pages/")
      ) {
        tablePagesImports.push(`${relative(file)} -> ${specifier}`);
      }
    }
  }
  assert.deepEqual(
    tablePagesImports,
    [],
    "Table must express pagination only through the shared fragmentation contracts",
  );
});

test("core does not depend on product packages", async () => {
  const { core, products } = await packageBoundaries();
  const productImportNames = new Set(
    products.map(({ manifest }) => manifest.name),
  );
  for (const dependencyGroup of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    const dependencies = core.manifest[dependencyGroup] ?? {};
    for (const productName of productImportNames) {
      assert.equal(
        Object.hasOwn(dependencies, productName),
        false,
        `${dependencyGroup} must not contain ${productName}`,
      );
    }
  }

  const violations = [];
  for (const file of await sourceFiles(path.join(core.directory, "src"))) {
    for (const specifier of await moduleSpecifiers(file)) {
      const importsProductPackage =
        [...productImportNames].some(
          (productName) =>
            specifier === productName ||
            specifier.startsWith(`${productName}/`),
        ) ||
        (specifier.startsWith(".") &&
          products.some(({ directory: productRoot }) => {
            const resolved = path.resolve(path.dirname(file), specifier);
            return (
              resolved === productRoot ||
              resolved.startsWith(`${productRoot}${path.sep}`)
            );
          }));
      if (importsProductPackage) {
        violations.push(`${relative(file)} -> ${specifier}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("core production relative runtime imports remain acyclic", async () => {
  const { core } = await packageBoundaries();
  const sourceRoot = path.join(core.directory, "src");
  const files = (await sourceFiles(sourceRoot)).filter((file) =>
    isCoreProductionRuntimeFile(file, sourceRoot),
  );
  const fileSet = new Set(files);
  const graph = new Map(files.map((file) => [file, new Set()]));

  for (const file of files) {
    for (const specifier of await relativeStaticRuntimeSpecifiers(file)) {
      const dependency = resolveRelativeSourceModule(file, specifier, fileSet);
      if (dependency !== null) {
        graph.get(file).add(dependency);
      }
    }
  }

  const cycles = stronglyConnectedRuntimeComponents(graph)
    .filter(
      (component) =>
        component.length > 1 || graph.get(component[0]).has(component[0]),
    )
    .map((component) => component.map(relative).sort())
    .sort((left, right) => left[0].localeCompare(right[0]));

  assert.deepEqual(
    cycles,
    [],
    "Core production runtime modules must form a DAG; use import type for type-only ownership links",
  );
});

test("Canvas Surface production relative runtime imports remain acyclic", async () => {
  const { infrastructure } = await packageBoundaries();
  const surfaceCanvas = infrastructure.find(
    ({ manifest }) => manifest.name === "@soeditor/surface-canvas",
  );
  assert.ok(surfaceCanvas);
  const sourceRoot = path.join(surfaceCanvas.directory, "src", "runtime");
  const files = (await sourceFiles(sourceRoot)).filter(
    (file) => !isTestFile(file) && !isTestSupportFile(file),
  );
  const fileSet = new Set(files);
  const graph = new Map(files.map((file) => [file, new Set()]));

  for (const file of files) {
    for (const specifier of await relativeStaticRuntimeSpecifiers(file)) {
      const dependency = resolveRelativeSourceModule(file, specifier, fileSet);
      if (dependency !== null) {
        graph.get(file).add(dependency);
      }
    }
  }

  const cycles = stronglyConnectedRuntimeComponents(graph)
    .filter(
      (component) =>
        component.length > 1 || graph.get(component[0]).has(component[0]),
    )
    .map((component) => component.map(relative).sort())
    .sort((left, right) => left[0].localeCompare(right[0]));

  assert.deepEqual(
    cycles,
    [],
    "Canvas Surface production runtime modules must remain a DAG",
  );
});

test("remaining render infrastructure production imports remain acyclic", async () => {
  const { infrastructure } = await packageBoundaries();
  for (const packageName of [
    "@soeditor/render-kernel",
    "@soeditor/surface-dom",
    "@soeditor/canvaskit",
  ]) {
    const packageRecord = infrastructure.find(
      ({ manifest }) => manifest.name === packageName,
    );
    assert.ok(packageRecord, `${packageName} must exist`);
    const sourceRoot = path.join(packageRecord.directory, "src");
    const files = (await sourceFiles(sourceRoot)).filter(
      (file) => !isTestFile(file) && !isTestSupportFile(file),
    );
    const fileSet = new Set(files);
    const graph = new Map(files.map((file) => [file, new Set()]));
    for (const file of files) {
      for (const specifier of await relativeStaticRuntimeSpecifiers(file)) {
        const dependency = resolveRelativeSourceModule(
          file,
          specifier,
          fileSet,
        );
        if (dependency !== null) graph.get(file).add(dependency);
      }
    }
    const cycles = stronglyConnectedRuntimeComponents(graph)
      .filter(
        (component) =>
          component.length > 1 || graph.get(component[0]).has(component[0]),
      )
      .map((component) => component.map(relative).sort())
      .sort((left, right) => left[0].localeCompare(right[0]));
    assert.deepEqual(
      cycles,
      [],
      `${packageName} production modules must form a DAG`,
    );
  }
});

test("all workspace production modules are reachable from public entries", async () => {
  const violations = [];
  for (const packageRecord of await workspacePackages()) {
    const packageName = packageRecord.manifest.name;
    const sourceRoot = path.join(packageRecord.directory, "src");
    const files = (await sourceFiles(sourceRoot)).filter((file) =>
      isProductionSourceModule(file, sourceRoot),
    );
    const fileSet = new Set(files);
    const entries = sourceEntriesForPackageExports(packageRecord, fileSet);
    if (entries.length === 0) {
      violations.push(`${packageName} has no resolvable public source entry`);
      continue;
    }

    const reachable = new Set(entries);
    const pending = [...entries];
    while (pending.length > 0) {
      const importer = pending.pop();
      for (const specifier of await moduleSpecifiers(importer)) {
        if (!specifier.startsWith(".")) {
          continue;
        }
        const dependency = resolveRelativeSourceModule(
          importer,
          specifier,
          fileSet,
        );
        if (dependency !== null && !reachable.has(dependency)) {
          reachable.add(dependency);
          pending.push(dependency);
        }
      }
    }

    for (const file of files) {
      if (!reachable.has(file)) {
        violations.push(`${packageName}: ${relative(file)}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    "production modules must remain connected to an exported package entry; delete migration orphans instead of retaining parallel implementations",
  );
});

test("production reachability excludes non-production companions without hiding public testing entries", () => {
  const sourceRoot = path.join(repositoryRoot, "fixture", "src");
  for (const relativeFile of [
    "module.test.ts",
    "module.browser.ts",
    "module.integration.ts",
    "module.test-support.ts",
    "testing-assets.d.ts",
    path.join("tests", "fixture.ts"),
    path.join("browser", "fixture.ts"),
    path.join("integration", "fixture.ts"),
  ]) {
    assert.equal(
      isProductionSourceModule(path.join(sourceRoot, relativeFile), sourceRoot),
      false,
      relativeFile,
    );
  }
  for (const relativeFile of [
    "index.ts",
    "testing.ts",
    path.join("testing", "display-list.ts"),
  ]) {
    assert.equal(
      isProductionSourceModule(path.join(sourceRoot, relativeFile), sourceRoot),
      true,
      relativeFile,
    );
  }
});

test("Render Kernel public entries use explicit exports", async () => {
  const { infrastructure } = await packageBoundaries();
  const renderKernel = infrastructure.find(
    ({ manifest }) => manifest.name === "@soeditor/render-kernel",
  );
  assert.ok(renderKernel);
  for (const entry of ["index.ts"]) {
    const source = await readFile(
      path.join(renderKernel.directory, "src", entry),
      "utf8",
    );
    assert.doesNotMatch(
      source,
      /\bexport\s+(?:type\s+)?\*/u,
      `${entry} must not expose internal additions through export *`,
    );
  }
});

test("Render Kernel runtime exports have named consumers outside the kernel", async () => {
  const kernel = "@soeditor/render-kernel";
  const packages = await workspacePackages();
  const entry = path.join(
    packages.find(({ manifest }) => manifest.name === kernel).directory,
    "src/index.ts",
  );
  const source = stripSourceComments(await readFile(entry, "utf8"));
  const exported = new Set();
  for (const [, clause] of source.matchAll(/\bexport\s*\{([^}]+)\}/gu)) {
    for (const item of clause.split(",")) {
      const binding = item.trim();
      if (binding && !binding.startsWith("type "))
        exported.add(binding.split(/\s+as\s+/u).at(-1));
    }
  }
  const production = new Set();
  const tests = new Set();
  for (const { directory, manifest } of packages) {
    if (manifest.name === kernel) continue;
    const root = path.join(directory, "src");
    for (const file of await sourceFiles(root)) {
      const runtime =
        manifest.soeditor?.kind !== "testing" &&
        isProductionSourceModule(file, root) &&
        !/^testing(?:\.|[/\\])/u.test(path.relative(root, file));
      const consumers = runtime ? production : tests;
      for (const name of await importedBindings(file, kernel, true))
        consumers.add(name);
    }
  }
  const withoutRuntime = [...exported].filter((name) => !production.has(name));
  assert.deepEqual(
    withoutRuntime.filter((name) => !tests.has(name)),
    [],
    "Keep unconsumed Kernel algorithms private",
  );
  assert.deepEqual(
    withoutRuntime.sort(),
    [...kernelTestExports].sort(),
    "New Kernel exports require a production consumer. Remove test-only entries once adopted.",
  );
});

test("runtime import graph ignores type-only declarations without hiding mixed imports", () => {
  assert.deepEqual(
    staticRuntimeSpecifiers(`
      import type { TypeOnly } from "./type-only.js";
      import { type NamedType } from "./named-type-only.js";
      export type { ExportedType } from "./export-type-only.js";
      export { type NamedExportType } from "./named-export-type-only.js";
      import DefaultValue, { type CompanionType } from "./default-value.js";
      import { type MixedType, runtimeValue } from "./mixed.js";
      import "./side-effect.js";
      export * from "./star.js";
      // import { commented } from "./commented.js";
      const sample = \`template text
        import { alsoNotCode } from "./template.js";
      \`;
      const lazy = import("./dynamic.js");
    `),
    ["./default-value.js", "./mixed.js", "./side-effect.js", "./star.js"],
  );
});

test("core editor disposal compatibility patch is isolated", async () => {
  const { core } = await packageBoundaries();
  const sourceRoot = path.join(core.directory, "src");
  const allowed = path.join(
    core.directory,
    "src",
    "editor",
    "editor-dispose-bridge.ts",
  );
  const violations = [];

  for (const file of await sourceFiles(sourceRoot)) {
    if (isTestFile(file) || isTestSupportFile(file)) {
      continue;
    }
    const source = await readFile(file, "utf8");
    const patchesEditorDispose =
      /Object\.defineProperty\([^)]*,\s*["']dispose["']/u.test(source) ||
      /Object\.defineProperty\([^)]*,\s*Symbol\.dispose/u.test(source);
    if (patchesEditorDispose && file !== allowed) {
      violations.push(relative(file));
    }
  }

  assert.deepEqual(
    violations,
    [],
    "only editor/editor-dispose-bridge.ts may replace Lexical editor disposal",
  );

  const bridgeSource = await readFile(allowed, "utf8");
  assert.match(
    bridgeSource,
    /Object\.defineProperty\(disposableEditor,\s*["']dispose["']/u,
    "the compatibility bridge must remain explicit and reviewable",
  );
  assert.match(
    bridgeSource,
    /Object\.defineProperty\(disposableEditor,\s*Symbol\.dispose/u,
    "the compatibility bridge must cover Symbol.dispose as the same lifecycle entry",
  );

  const extensionFile = path.join(
    core.directory,
    "src",
    "editor",
    "soeditor-extension.ts",
  );
  const extensionSource = await readFile(extensionFile, "utf8");
  const extensionSpecifiers = await moduleSpecifiers(extensionFile);
  assert.ok(
    extensionSpecifiers.includes("./editor-dispose-bridge.js"),
    "SurfaceBridgeExtension must install the isolated disposal compatibility bridge",
  );
  assert.equal(
    extensionSource.includes("LexicalEditorWithDispose"),
    false,
    "feature assembly must not reacquire editor disposal patching",
  );
  assert.equal(
    extensionSource.includes("Object.defineProperty"),
    false,
    "feature assembly must not patch editor disposal inline",
  );
});

test("Core has no Canvas seam and Surface Canvas uniquely owns the authoring SPI", async () => {
  const { core, infrastructure, products } = await packageBoundaries();
  const surfaceCanvas = infrastructure.find(
    ({ manifest }) => manifest.name === "@soeditor/surface-canvas",
  );
  assert.ok(surfaceCanvas, "@soeditor/surface-canvas must own the Canvas SPI");
  const corePackage = JSON.parse(
    await readFile(path.join(core.directory, "package.json"), "utf8"),
  );
  assert.deepEqual(
    Object.keys(corePackage.exports),
    [".", "./surface"],
    "Core must expose only the microkernel and Surface lifecycle contracts",
  );
  const coreCanvasFiles = await sourceFiles(
    path.join(core.directory, "src", "canvas"),
  );
  assert.deepEqual(
    coreCanvasFiles,
    [],
    "Core must not retain Canvas runtime implementation files",
  );
  const coreSurfaceContract = [
    await readFile(
      path.join(core.directory, "src", "surface", "types.ts"),
      "utf8",
    ),
    await readFile(
      path.join(core.directory, "src", "surface", "failure.ts"),
      "utf8",
    ),
  ].join("\n");
  for (const forbidden of [
    "CANVAS_",
    "INVALID_CANVAS",
    "UNSUPPORTED_CANVAS",
    "adapterId",
    "composerId",
    "COMPOSER_DIAGNOSTIC",
  ]) {
    assert.equal(
      coreSurfaceContract.includes(forbidden),
      false,
      `Core Surface contracts must not retain Canvas-specific token ${forbidden}`,
    );
  }

  const canvasExtensionSource = await readFile(
    path.join(surfaceCanvas.directory, "src", "extension.ts"),
    "utf8",
  );
  assert.match(canvasExtensionSource, /CanvasSurfaceExtension/u);
  assert.equal(
    canvasExtensionSource.includes("@soeditor/core/extension"),
    false,
    "Canvas authoring SPI must not forward through Core",
  );

  const bypasses = [];
  const roots = [
    ...products.map(({ directory }) => path.join(directory, "src")),
    appsRoot,
  ];
  for (const root of roots) {
    for (const file of await sourceFiles(root)) {
      if (isTestFile(file) || isTestSupportFile(file)) continue;
      for (const specifier of await moduleSpecifiers(file)) {
        if (specifier === "@soeditor/core/extension") {
          bypasses.push(relative(file));
        }
      }
    }
  }
  assert.deepEqual(
    bypasses,
    [],
    "products must consume Canvas authoring contracts from @soeditor/surface-canvas/extension",
  );
});

test("workspace consumers use only public core entry points", async () => {
  const { core, products } = await packageBoundaries();
  const violations = [];
  const productConsumerRoots = new Set(
    products.flatMap(({ directory }) => [
      path.join(directory, "src"),
      path.join(directory, "tests"),
    ]),
  );
  const consumerRoots = [
    ...productConsumerRoots,
    ...(await workspaceApplicationDirectories()),
  ];
  for (const consumerRoot of consumerRoots) {
    for (const file of await sourceFiles(consumerRoot)) {
      for (const specifier of await moduleSpecifiers(file)) {
        if (
          specifier === "@soeditor/core" &&
          productConsumerRoots.has(consumerRoot) &&
          !isTestFile(file)
        ) {
          violations.push(
            `${relative(file)} -> ${specifier} (product source must use the owning Surface extension or @soeditor/core/surface primitive)`,
          );
        }

        if (specifier.startsWith("@soeditor/core/")) {
          const allowed = specifier === "@soeditor/core/surface";
          if (!allowed) {
            violations.push(`${relative(file)} -> ${specifier}`);
          }
        }

        if (specifier.startsWith(".")) {
          const resolved = path.resolve(path.dirname(file), specifier);
          if (
            resolved === core.directory ||
            resolved.startsWith(`${core.directory}${path.sep}`)
          ) {
            violations.push(`${relative(file)} -> ${specifier}`);
          }
        }
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("Core Surface runtime SPI is consumed only by Surface runtime packages", async () => {
  const { products } = await packageBoundaries();
  // Product primitives such as registerEditorRootCssVariables,
  // $applyInlineCaretAction and getSurfaceCompositionSource stay available
  // from @soeditor/core/surface; only runtime lease/lifecycle owners are gated.
  const runtimeOnlyBindings = new Set([
    "$resolveInlineCaretActionPoint",
    "$getAdjacentInlineCaretNode",
    "INLINE_CARET_BOUNDARY_UPDATE_TAG",
    "ManagedSurfaceFailure",
    "MountedEditorSurface",
    "SurfaceCompositionActivity",
    "SurfaceCompositionPublisher",
    "SurfaceFailureDiagnosticCode",
    "SurfaceFailureOptions",
    "SurfaceLifecycle",
    "SurfaceLifecycleOptions",
    "SurfaceLifecycleState",
    "SurfaceMountDescriptor",
    "SurfaceRuntimeFactory",
    "createManagedSurfaceFailure",
    "createSurfaceLifecycle",
    "installExceptionSafeEditorDisposeBridge",
    "managedSurfaceDiagnostic",
    "mountEditorSurface",
    "observeSurfaceOwnershipChain",
  ]);
  const consumerRoots = [
    ...products.map(({ directory }) => directory),
    ...(await workspaceApplicationDirectories()),
  ];
  const violations = [];
  for (const consumerRoot of consumerRoots) {
    for (const file of await sourceFiles(consumerRoot)) {
      for (const binding of await importedBindings(
        file,
        "@soeditor/core/surface",
      )) {
        if (runtimeOnlyBindings.has(binding)) {
          violations.push(`${relative(file)} -> ${binding}`);
        }
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    "Surface lease, lifecycle and failure owners belong to @soeditor/surface-dom and @soeditor/surface-canvas",
  );
});

test("Canvas testing internals are consumed through the @soeditor/testing facade", async () => {
  const packages = await workspacePackages();
  const allowedOwners = new Set([
    "@soeditor/surface-canvas",
    "@soeditor/testing",
  ]);
  const consumerRoots = [
    ...packages
      .filter(({ manifest }) => !allowedOwners.has(manifest.name))
      .map(({ directory }) => directory),
    ...(await workspaceApplicationDirectories()),
  ];
  const violations = [];
  for (const consumerRoot of consumerRoots) {
    for (const file of await sourceFiles(consumerRoot)) {
      if (
        (await moduleSpecifiers(file)).includes(
          "@soeditor/surface-canvas/testing",
        )
      ) {
        violations.push(relative(file));
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    "import Canvas test helpers from @soeditor/testing, which re-exports @soeditor/surface-canvas/testing",
  );
});

test("Canvas Surface production never measures or paints text through Canvas2D", async () => {
  const { infrastructure } = await packageBoundaries();
  const surfaceCanvas = infrastructure.find(
    ({ manifest }) => manifest.name === "@soeditor/surface-canvas",
  );
  assert.ok(surfaceCanvas);
  const canvasSourceRoot = path.join(surfaceCanvas.directory, "src", "runtime");
  const forbiddenCanvasTextCalls = [
    [/\.\s*measureText\s*\(/g, "measureText"],
    [/\.\s*fillText\s*\(/g, "fillText"],
    [/\.\s*strokeText\s*\(/g, "strokeText"],
  ];
  const violations = [];

  for (const file of await sourceFiles(canvasSourceRoot)) {
    if (isTestFile(file) || isTestSupportFile(file)) {
      continue;
    }
    const source = await readFile(file, "utf8");
    for (const [pattern, method] of forbiddenCanvasTextCalls) {
      if (pattern.test(source)) {
        violations.push(`${relative(file)} -> Canvas2D.${method}()`);
      }
      pattern.lastIndex = 0;
    }
  }

  assert.deepEqual(violations, []);
});

test("core does not integrate a render-tag runtime", async () => {
  const { core } = await packageBoundaries();
  const violations = [];

  for (const dependencyGroup of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    for (const dependencyName of Object.keys(
      core.manifest[dependencyGroup] ?? {},
    )) {
      if (hasRenderTagPathSegment(dependencyName)) {
        violations.push(
          `packages/soeditor-core/package.json -> ${dependencyGroup}.${dependencyName}`,
        );
      }
    }
  }

  const coreSourceRoot = path.join(core.directory, "src");
  for (const file of await sourceFiles(coreSourceRoot)) {
    if (isTestFile(file)) {
      continue;
    }
    for (const specifier of await moduleSpecifiers(file)) {
      if (hasRenderTagPathSegment(specifier)) {
        violations.push(`${relative(file)} -> ${specifier}`);
      }
    }
  }

  for (const directory of await namedDirectories(
    coreSourceRoot,
    "render-tag",
  )) {
    if (!isTestFile(directory)) {
      violations.push(`${relative(directory)}/ -> runtime source directory`);
    }
  }

  const packageExports = core.manifest.exports;
  if (
    packageExports !== null &&
    typeof packageExports === "object" &&
    !Array.isArray(packageExports)
  ) {
    for (const entry of Object.keys(packageExports)) {
      if (entry === "./render-tag" || entry.startsWith("./render-tag/")) {
        violations.push(
          `packages/soeditor-core/package.json -> exports.${entry}`,
        );
      }
    }
  }

  assert.deepEqual(violations, []);
});

async function workspaceApplicationDirectories() {
  const directories = [];
  let entries;
  try {
    entries = await readdir(appsRoot, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") {
      return directories;
    }
    throw error;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      directories.push(path.join(appsRoot, entry.name));
    }
  }
  return directories.sort();
}

async function packageBoundaries() {
  const packages = await workspacePackages();
  const cores = packages.filter(
    ({ manifest }) => manifest.name === "@soeditor/core",
  );
  assert.equal(
    cores.length,
    1,
    "packages/* must contain exactly one @soeditor/core",
  );
  const core = cores[0];
  const infrastructure = packages.filter(({ manifest }) =>
    infrastructurePackageKinds.has(manifest.soeditor?.kind),
  );
  return {
    core,
    infrastructure,
    products: packages.filter(
      ({ manifest }) =>
        manifest.name !== core.manifest.name &&
        !infrastructurePackageKinds.has(manifest.soeditor?.kind),
    ),
  };
}

async function workspacePackages() {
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
        manifest: await readJson(path.join(directory, "package.json")),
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

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

async function sourceFiles(directory) {
  const files = [];
  await collectSourceFiles(directory, files);
  return files.sort();
}

async function collectSourceFiles(directory, files) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") {
      return;
    }
    throw error;
  }

  for (const entry of entries) {
    if (entry.isDirectory() && ignoredSourceDirectories.has(entry.name)) {
      continue;
    }
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await collectSourceFiles(entryPath, files);
    } else if (/\.[cm]?[jt]sx?$/.test(entry.name)) {
      files.push(entryPath);
    }
  }
}

async function namedDirectories(directory, name) {
  const matches = [];
  await collectNamedDirectories(directory, name, matches);
  return matches.sort();
}

async function collectNamedDirectories(directory, name, matches) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") {
      return;
    }
    throw error;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || ignoredSourceDirectories.has(entry.name)) {
      continue;
    }
    const entryPath = path.join(directory, entry.name);
    if (entry.name.toLowerCase() === name) {
      matches.push(entryPath);
    }
    await collectNamedDirectories(entryPath, name, matches);
  }
}

async function moduleSpecifiers(file) {
  const source = stripSourceComments(await readFile(file, "utf8"));
  const specifiers = new Set();
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?[^;"']*?\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      specifiers.add(match[1]);
    }
  }
  return [...specifiers];
}

async function importedBindings(file, specifier, runtimeOnly = false) {
  const source = stripSourceComments(await readFile(file, "utf8"));
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const pattern = new RegExp(
    `\\b(?:import|export)\\s+(?:type\\s+)?\\{([^}]*)\\}\\s*from\\s*["']${escaped}["']`,
    "g",
  );
  const bindings = new Set();
  for (const match of source.matchAll(pattern)) {
    if (runtimeOnly && /^(?:import|export)\s+type\b/u.test(match[0])) continue;
    for (const binding of match[1].split(",")) {
      if (runtimeOnly && /^\s*type\s+/u.test(binding)) continue;
      const name = binding
        .trim()
        .replace(/^type\s+/u, "")
        .split(/\s+as\s+/u)[0]
        ?.trim();
      if (name) {
        bindings.add(name);
      }
    }
  }
  return [...bindings];
}

async function relativeStaticRuntimeSpecifiers(file) {
  return staticRuntimeSpecifiers(await readFile(file, "utf8")).filter(
    (specifier) => specifier.startsWith("."),
  );
}

function staticRuntimeSpecifiers(source) {
  const uncommented = stripSourceComments(source);
  const specifiers = [];
  const declarations = [
    {
      kind: "import",
      pattern:
        /(?:^|\n)\s*import\s+(?:(?<clause>[^;]*?)\s+from\s+)?["'](?<specifier>[^"']+)["'](?:\s+with\s+\{[^;]*\})?\s*;/gu,
    },
    {
      kind: "export",
      pattern:
        /(?:^|\n)\s*export\s+(?<clause>[^;]*?)\s+from\s+["'](?<specifier>[^"']+)["'](?:\s+with\s+\{[^;]*\})?\s*;/gu,
    },
  ];
  for (const { kind, pattern } of declarations) {
    for (const match of uncommented.matchAll(pattern)) {
      const clause = match.groups?.clause?.trim() ?? "";
      const specifier = match.groups?.specifier;
      if (specifier !== undefined && !isTypeOnlyStaticClause(kind, clause)) {
        specifiers.push(specifier);
      }
    }
  }
  return [...new Set(specifiers)].sort();
}

function isTypeOnlyStaticClause(kind, clause) {
  if (clause.startsWith("type ")) {
    return true;
  }
  if (!clause.startsWith("{") || !clause.endsWith("}")) {
    return false;
  }
  const bindings = clause
    .slice(1, -1)
    .split(",")
    .map((binding) => binding.trim())
    .filter(Boolean);
  return (
    bindings.length > 0 &&
    bindings.every((binding) => binding.startsWith("type ")) &&
    (kind === "import" || kind === "export")
  );
}

function stripSourceComments(source) {
  let result = "";
  let state = "code";
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (state === "line-comment") {
      if (character === "\n") {
        state = "code";
        result += "\n";
      } else {
        result += " ";
      }
      continue;
    }
    if (state === "block-comment") {
      if (character === "*" && next === "/") {
        result += "  ";
        index += 1;
        state = "code";
      } else {
        result += character === "\n" ? "\n" : " ";
      }
      continue;
    }
    if (state === "single-quote" || state === "double-quote") {
      result += character;
      if (character === "\\") {
        result += next ?? "";
        index += 1;
      } else if (
        (state === "single-quote" && character === "'") ||
        (state === "double-quote" && character === '"')
      ) {
        state = "code";
      }
      continue;
    }
    if (state === "template") {
      result += character === "\n" ? "\n" : " ";
      if (character === "\\") {
        result += next === "\n" ? "\n" : " ";
        index += 1;
      } else if (character === "`") {
        state = "code";
      }
      continue;
    }
    if (character === "/" && next === "/") {
      result += "  ";
      index += 1;
      state = "line-comment";
    } else if (character === "/" && next === "*") {
      result += "  ";
      index += 1;
      state = "block-comment";
    } else {
      result += character;
      if (character === "'") {
        state = "single-quote";
      } else if (character === '"') {
        state = "double-quote";
      } else if (character === "`") {
        state = "template";
      }
    }
  }
  return result;
}

function isCoreProductionRuntimeFile(file, sourceRoot) {
  if (isTestFile(file) || isTestSupportFile(file)) {
    return false;
  }
  const relativeSource = path.relative(sourceRoot, file);
  // `@soeditor/core/testing` is a separately built test-only entry, not part
  // of the editor/Surface production runtime graph guarded here.
  return (
    relativeSource !== "testing.ts" &&
    !relativeSource.startsWith(`testing${path.sep}`)
  );
}

function isProductionSourceModule(file, sourceRoot) {
  if (
    isTestFile(file) ||
    isTestSupportFile(file) ||
    /\.d\.[cm]?[jt]sx?$/u.test(file)
  ) {
    return false;
  }
  const relativeSource = path.relative(sourceRoot, file);
  const pathSegments = relativeSource.split(path.sep);
  if (
    pathSegments.includes("integration") ||
    pathSegments.includes("browser")
  ) {
    return false;
  }
  return !/\.(?:browser|integration)\.[cm]?[jt]sx?$/u.test(relativeSource);
}

function sourceEntriesForPackageExports(packageRecord, fileSet) {
  const exportTargets = [];
  collectPackageExportTargets(packageRecord.manifest.exports, exportTargets);
  const entries = new Set();
  for (const target of exportTargets) {
    const match = /^\.\/dist\/(.+?)(?:\.d)?\.[cm]?[jt]sx?$/u.exec(target);
    if (match === null) {
      continue;
    }
    const unresolved = path.join(packageRecord.directory, "src", match[1]);
    for (const candidate of [
      `${unresolved}.ts`,
      `${unresolved}.tsx`,
      `${unresolved}.mts`,
      `${unresolved}.cts`,
    ]) {
      if (fileSet.has(candidate)) {
        entries.add(candidate);
      }
    }
  }
  return [...entries].sort();
}

function collectPackageExportTargets(value, targets) {
  if (typeof value === "string") {
    targets.push(value);
    return;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return;
  }
  for (const nested of Object.values(value)) {
    collectPackageExportTargets(nested, targets);
  }
}

function resolveRelativeSourceModule(importer, specifier, fileSet) {
  const unresolved = path.resolve(path.dirname(importer), specifier);
  const extension = path.extname(unresolved);
  const candidates = [];
  if (extension === ".js") {
    candidates.push(
      `${unresolved.slice(0, -3)}.ts`,
      `${unresolved.slice(0, -3)}.tsx`,
    );
  } else if (extension === ".jsx") {
    candidates.push(`${unresolved.slice(0, -4)}.tsx`);
  } else if (extension === ".mjs") {
    candidates.push(`${unresolved.slice(0, -4)}.mts`);
  } else if (extension === ".cjs") {
    candidates.push(`${unresolved.slice(0, -4)}.cts`);
  } else if (extension === "") {
    candidates.push(
      `${unresolved}.ts`,
      `${unresolved}.tsx`,
      `${unresolved}.mts`,
      `${unresolved}.cts`,
      path.join(unresolved, "index.ts"),
      path.join(unresolved, "index.tsx"),
    );
  } else {
    candidates.push(unresolved);
  }
  return candidates.find((candidate) => fileSet.has(candidate)) ?? null;
}

function stronglyConnectedRuntimeComponents(graph) {
  let nextIndex = 0;
  const indexes = new Map();
  const lowLinks = new Map();
  const stack = [];
  const onStack = new Set();
  const components = [];

  const visit = (module) => {
    indexes.set(module, nextIndex);
    lowLinks.set(module, nextIndex);
    nextIndex += 1;
    stack.push(module);
    onStack.add(module);

    for (const dependency of graph.get(module) ?? []) {
      if (!indexes.has(dependency)) {
        visit(dependency);
        lowLinks.set(
          module,
          Math.min(lowLinks.get(module), lowLinks.get(dependency)),
        );
      } else if (onStack.has(dependency)) {
        lowLinks.set(
          module,
          Math.min(lowLinks.get(module), indexes.get(dependency)),
        );
      }
    }

    if (lowLinks.get(module) !== indexes.get(module)) {
      return;
    }
    const component = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      component.push(member);
    } while (member !== module);
    components.push(component);
  };

  for (const module of graph.keys()) {
    if (!indexes.has(module)) {
      visit(module);
    }
  }
  return components;
}

function isTestFile(file) {
  return /(?:^|[/\\])tests?(?:[/\\])|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
}

function isTestSupportFile(file) {
  return /\.test-support\.[cm]?[jt]sx?$/.test(file);
}

function hasRenderTagPathSegment(value) {
  return value.split(/[\\/]/u).some((segment) => {
    const withoutSourceExtension = segment.replace(/\.[cm]?[jt]sx?$/u, "");
    return withoutSourceExtension.toLowerCase() === "render-tag";
  });
}

function relative(file) {
  return path.relative(repositoryRoot, file);
}
