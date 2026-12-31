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
  "composition",
  "document",
  "editing",
  "fields",
  "headless",
  "model",
  "pagination",
  "plugins",
  "presentation",
  "surface",
  "tests",
  "ui",
]);
const sourceRootFiles = Object.freeze([
  "commands.ts",
  "extension.ts",
  "index.ts",
  "styles.css",
]);
const allowedDependencies = Object.freeze({
  composition: new Set([
    "composition",
    "document",
    "editing",
    "fields",
    "model",
    "pagination",
    "presentation",
  ]),
  document: new Set(["document", "model"]),
  editing: new Set(["document", "editing", "fields", "model", "pagination"]),
  fields: new Set(["document", "fields", "model"]),
  headless: new Set(["composition", "headless", "model"]),
  model: new Set(["model"]),
  pagination: new Set(["document", "model", "pagination"]),
  plugins: new Set([
    "commands.js",
    "composition",
    "document",
    "editing",
    "fields",
    "headless",
    "model",
    "pagination",
    "plugins",
    "presentation",
  ]),
  // View geometry may read pure page metrics; live document state stays outside.
  presentation: new Set(["presentation", "model", "fields"]),
  surface: new Set([
    "document",
    "editing",
    "fields",
    "model",
    "pagination",
    "presentation",
    "surface",
  ]),
  ui: new Set([
    "document",
    "headless",
    "model",
    "plugins",
    "presentation",
    "ui",
  ]),
});

describe("@soeditor/pages Page Domain Adapter source architecture", () => {
  it("keeps the source root limited to stable package entry points", () => {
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

  it("keeps responsibility dependencies directed toward page semantics", () => {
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
        }
      }
    }
  });

  it("keeps the composer as orchestration instead of reacquiring source traversal", () => {
    const composer = fileSystem.readFileSync(
      new URL("../composition/document-composer.ts", import.meta.url),
      "utf8",
    );

    expect(composer).toContain('from "./document-spec.js"');
    expect(composer).toContain("targets: artifact.targets");
    expect(composer).not.toMatch(/from\s+["']lexical["']/u);
    expect(composer).not.toContain("getChildren(");
    expect(composer).not.toContain("snapshotPagesReadonlyMap");
    expect(composer).not.toContain("snapshotPagesReadonlySet");
  });

  it("keeps Pages artifact publication separate from fragmentation and page materialization", () => {
    const artifact = fileSystem.readFileSync(
      new URL("../composition/pages-compose-artifact.ts", import.meta.url),
      "utf8",
    );
    const fragmentation = fileSystem.readFileSync(
      new URL("../composition/section-fragmentation.ts", import.meta.url),
      "utf8",
    );
    const physicalPages = fileSystem.readFileSync(
      new URL("../composition/physical-pages.ts", import.meta.url),
      "utf8",
    );
    const pageTarget = fileSystem.readFileSync(
      new URL("../composition/page-target.ts", import.meta.url),
      "utf8",
    );
    const storyPlacement = fileSystem.readFileSync(
      new URL("../composition/story-placement.ts", import.meta.url),
      "utf8",
    );
    const sectionOverflow = fileSystem.readFileSync(
      new URL("../composition/section-overflow.ts", import.meta.url),
      "utf8",
    );

    expect(artifact).toContain('from "./section-fragmentation.js"');
    expect(artifact).toContain('from "./physical-pages.js"');
    expect(artifact).toContain('from "./page-field-evaluation.js"');
    expect(artifact).toContain('from "./visual-page-reuse.js"');
    expect(artifact).not.toContain("fragmentainerAt(");
    expect(artifact).not.toContain("leadingSourceReplicas");
    expect(artifact).not.toContain("createPlacement({");
    expect(artifact).not.toContain("textReplacements");

    expect(fragmentation).toContain("fragmentainerAt(index)");
    expect(fragmentation).not.toContain("CanvasVisualTarget");
    expect(fragmentation).not.toContain("createPlacement(");
    expect(physicalPages).not.toContain("fragmentCanvasLinearFlow");
    expect(physicalPages).not.toContain("fragmentainerAt(");
    expect(physicalPages).toContain('from "./page-target.js"');
    expect(physicalPages).toContain('from "./story-placement.js"');
    expect(physicalPages).toContain('from "./section-overflow.js"');
    expect(physicalPages).not.toContain("createBodyPlacement(");
    expect(physicalPages).not.toContain("createPlacement({");
    expect(physicalPages).not.toContain("boxShadows:");
    expect(physicalPages).not.toContain("PAGE_HEADER_OVERFLOW");

    expect(pageTarget).toContain("boxShadows:");
    expect(pageTarget).not.toContain("bodyFragmentation");
    expect(pageTarget).not.toContain("sourceStart");
    expect(storyPlacement).toContain("createBodyPlacement({");
    expect(storyPlacement).toContain("createPlacement({");
    expect(storyPlacement).not.toContain("boxShadows:");
    expect(sectionOverflow).toContain("PAGE_HEADER_OVERFLOW");
    expect(sectionOverflow).not.toContain("createPlacement(");
  });

  it("keeps page story topology and field schema single-owned", () => {
    const storyAddress = fileSystem.readFileSync(
      new URL("../document/page-story-address.ts", import.meta.url),
      "utf8",
    );
    const activeRegion = fileSystem.readFileSync(
      new URL("../editing/active-region.ts", import.meta.url),
      "utf8",
    );
    const pageBreakEditing = fileSystem.readFileSync(
      new URL("../editing/page-break-editing.ts", import.meta.url),
      "utf8",
    );
    const fieldEditing = fileSystem.readFileSync(
      new URL("../fields/page-field-editing.ts", import.meta.url),
      "utf8",
    );
    const composeTypes = fileSystem.readFileSync(
      new URL("../composition/pages-compose-types.ts", import.meta.url),
      "utf8",
    );
    const pageRegionNode = fileSystem.readFileSync(
      new URL("../document/page-region-node.ts", import.meta.url),
      "utf8",
    );
    const fieldModel = fileSystem.readFileSync(
      new URL("../fields/page-field-model.ts", import.meta.url),
      "utf8",
    );
    const fieldNode = fileSystem.readFileSync(
      new URL("../fields/page-field-node.ts", import.meta.url),
      "utf8",
    );

    expect(storyAddress).toContain("$getSlotFrame");
    expect(storyAddress).toContain("$getSlotHost");
    expect(storyAddress).toContain("$getSlotNameWithinHost");
    for (const source of [activeRegion, pageBreakEditing, fieldEditing]) {
      expect(source).toContain("page-story-address.js");
      expect(source).not.toContain("$getSlotFrame");
      expect(source).not.toContain("$getSlotHost");
      expect(source).not.toContain("$getSlotNameWithinHost");
    }
    expect(activeRegion).not.toContain("regionKey");
    expect(composeTypes).toContain("../fields/page-field-model.js");
    expect(composeTypes).not.toContain("../fields/page-field-node.js");
    expect(pageRegionNode).not.toContain("createState(");
    expect(fieldModel).not.toMatch(/from\s+["']lexical["']/u);
    expect(fieldNode).toContain("__definition");
    expect(fieldNode).not.toContain("__kind");
    expect(fieldNode).not.toContain("__reservedDigits");
    expect(fieldNode).not.toContain("__alignment");

    const publicEntry = fileSystem.readFileSync(
      new URL("../index.ts", import.meta.url),
      "utf8",
    );
    expect(publicEntry).not.toContain("PageRegionNode");
    expect(publicEntry).not.toContain("$createPageRegionNode");
    expect(publicEntry).not.toContain("$isPageRegionNode");
    for (const implementationExport of [
      "PAGE_DOM_ATTRIBUTES",
      "SOEDITOR_PAGE_DOM_CLASS_NAMES",
      "PageBreakCanvasNodeAdapter",
      "PageFieldCanvasNodeAdapter",
      "PAGE_BREAK_DOM_ATTRIBUTE",
      "SOEDITOR_PAGE_BREAK_DOM_CLASS_NAME",
      "PAGE_FIELD_ALIGNMENT_DOM_ATTRIBUTE",
      "PAGE_FIELD_DOM_ATTRIBUTE",
      "PAGE_FIELD_RESERVED_DIGITS_DOM_ATTRIBUTE",
      "SOEDITOR_PAGE_FIELD_DOM_CLASS_NAME",
      "PAGE_SLOT_NAMES",
      "DEFAULT_PAGE_GAP",
      "normalizePagesVisualTheme",
      "toPagesDomCssVariables",
    ]) {
      expect(publicEntry, implementationExport).not.toContain(
        implementationExport,
      );
    }

    const pageSectionNode = fileSystem.readFileSync(
      new URL("../document/page-section-node.ts", import.meta.url),
      "utf8",
    );
    expect(pageSectionNode).not.toMatch(
      /export function \$getPage(?:Header|Footer)\([^)]*\): PageRegionNode/u,
    );
    expect(pageSectionNode).not.toContain(
      "PageSectionNodeInput extends PageFormatInput",
    );
    expect(pageSectionNode).toContain("readonly format?: PageFormatInput");
    expect(pageSectionNode).toContain("readonly columns?: PageColumnsInput");
    expect(pageSectionNode).toContain("format = {},");

    const pageFormat = fileSystem.readFileSync(
      new URL("../model/page-format.ts", import.meta.url),
      "utf8",
    );
    expect(pageFormat).not.toMatch(/readonly\s+columns\??:/u);
    expect(pageFormat).not.toMatch(/readonly\s+(?:footnote|endnote)\w*\??:/u);
  });

  it("keeps section columns as one product policy over Core fragmentainers", () => {
    const pageColumns = fileSystem.readFileSync(
      new URL("../model/page-columns.ts", import.meta.url),
      "utf8",
    );
    const documentSpec = fileSystem.readFileSync(
      new URL("../composition/document-spec.ts", import.meta.url),
      "utf8",
    );
    const fragmentation = fileSystem.readFileSync(
      new URL("../composition/section-fragmentation.ts", import.meta.url),
      "utf8",
    );
    const columnPages = fileSystem.readFileSync(
      new URL("../composition/column-pages.ts", import.meta.url),
      "utf8",
    );
    const physicalPages = fileSystem.readFileSync(
      new URL("../composition/physical-pages.ts", import.meta.url),
      "utf8",
    );
    const composeTypes = fileSystem.readFileSync(
      new URL("../composition/pages-compose-types.ts", import.meta.url),
      "utf8",
    );

    expect(pageColumns).not.toMatch(/from\s+["']lexical["']/u);
    expect(pageColumns).not.toContain("@soeditor/core");
    expect(documentSpec).toContain("page.getPageColumns()");
    expect(documentSpec).toContain("pageColumnWidth(format, columns)");
    expect(fragmentation).toContain("bodyColumnWidth");
    expect(fragmentation).toContain("previousAcceptedArtifact:");
    expect(fragmentation).not.toContain("pageFormatsEqual");
    expect(fragmentation).not.toContain("PageBreakNode");
    expect(columnPages).toContain('fragment.breakCause === "forced"');
    expect(columnPages).not.toContain("fragmentCanvasLinearFlow");
    expect(physicalPages).toContain("groupBodyFragmentsIntoPhysicalPages");
    expect(composeTypes).toContain("totalFragmentainers");
    expect(composeTypes).toContain("recomputedFragmentainers");
  });

  it("keeps section template selection and story-flow ownership single-owned", () => {
    const template = fileSystem.readFileSync(
      new URL("../composition/page-template.ts", import.meta.url),
      "utf8",
    );
    const physicalPages = fileSystem.readFileSync(
      new URL("../composition/physical-pages.ts", import.meta.url),
      "utf8",
    );
    const fieldEvaluation = fileSystem.readFileSync(
      new URL("../composition/page-field-evaluation.ts", import.meta.url),
      "utf8",
    );
    const storyPlacement = fileSystem.readFileSync(
      new URL("../composition/story-placement.ts", import.meta.url),
      "utf8",
    );
    const pagePlacement = fileSystem.readFileSync(
      new URL("../composition/page-placement.ts", import.meta.url),
      "utf8",
    );

    expect(template).toContain("selectPageTemplate");
    expect(template).toContain("pageTemplateForId");
    expect(physicalPages).toContain("selectPageTemplate(section");
    expect(fieldEvaluation).toContain("pageTemplateForId");
    expect(storyPlacement).toContain("readonly templateId: string");
    for (const source of [
      physicalPages,
      fieldEvaluation,
      storyPlacement,
      pagePlacement,
    ]) {
      expect(source).not.toContain("DEFAULT_PAGE_TEMPLATE_ID");
    }
    expect(fieldEvaluation).not.toContain("flowId === section.headerFlowId");
    expect(fieldEvaluation).not.toContain("flowId === section.footerFlowId");
  });

  it("keeps composer behavior tests split by responsibility", () => {
    const testFiles = [
      "document-composer.test.ts",
      "document-composer.fields-parity.test.ts",
      "document-composer.columns.test.ts",
      "document-composer.pagination-policy.test.ts",
      "document-composer.incremental.test.ts",
    ];
    for (const file of testFiles) {
      const source = fileSystem.readFileSync(
        new URL(`../composition/${file}`, import.meta.url),
        "utf8",
      );
      expect(
        source.split("\n").length,
        `${file} should stay below the composer test mega-file threshold`,
      ).toBeLessThanOrEqual(1_000);
    }
  });

  it("keeps internal owners off the public barrel", () => {
    for (const directory of responsibilityDirectories) {
      if (
        directory === "tests" ||
        directory === "plugins" ||
        directory === "ui"
      ) {
        continue;
      }
      for (const file of collectTypeScriptFiles(
        new URL(`../${directory}/`, import.meta.url),
      )) {
        if (file.name.endsWith(".test.ts")) {
          continue;
        }
        expect(
          relativeImportSpecifiers(file.url).some(
            (specifier) =>
              specifier === "../index.js" ||
              specifier === "./index.js" ||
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
