/* @vitest-environment node */
/// <reference types="node" />

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createCanvasKitGraphicsProvider } from "@soeditor/canvaskit";
import {
  createParagraphIntrinsicLayoutFromArtifact,
  layoutAtomVisualIntrinsic,
  prepareParagraphIntrinsicLayout,
  stackBlocks,
} from "@soeditor/render-kernel";
import type {
  CanvasGraphicsProvider,
  CanvasAtomVisual,
  BlockAtomRun,
  DocumentLayout,
} from "@soeditor/render-kernel";

import { applyCompositionDraft } from "./draft-layout.js";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "./layout.test-support.js";

const require = createRequire(import.meta.url);
const wasmPath = require.resolve("canvaskit-wasm/bin/canvaskit.wasm");
const robotoPath =
  require.resolve("@fontsource/roboto/files/roboto-latin-400-normal.woff");
const notoSansScPath =
  require.resolve("@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff");

const BASE_STYLE = Object.freeze({
  fontFamilies: Object.freeze(["Roboto", "Noto Sans SC"]),
  fontSize: 16,
  fontWeight: 400,
  heightMultiplier: 1.65,
  halfLeading: true,
});

let provider: CanvasGraphicsProvider;

beforeAll(async () => {
  provider = await createCanvasKitGraphicsProvider({
    locateFile: () => wasmPath,
    fonts: [
      {
        id: "roboto-latin-400",
        family: "Roboto",
        bytes: readFileSync(robotoPath),
      },
      {
        id: "noto-sans-sc-400",
        family: "Noto Sans SC",
        bytes: readFileSync(notoSansScPath),
      },
    ],
  });
}, 120_000);

afterAll(() => {
  provider?.dispose();
});

function measure(
  text: string,
  options: {
    readonly inlineSize: number;
    readonly stabilize: boolean;
    readonly heightMultiplier?: number;
  },
) {
  const prepared = prepareParagraphIntrinsicLayout({
    id: text,
    sourceText: text,
    inlineSize: options.inlineSize,
    baseStyle: {
      ...BASE_STYLE,
      heightMultiplier: options.heightMultiplier ?? BASE_STYLE.heightMultiplier,
    },
    ...(options.stabilize ? { stabilizeLineMetrics: true as const } : {}),
  });
  const artifact = provider.createParagraph(prepared.paragraphInput);
  const intrinsic = createParagraphIntrinsicLayoutFromArtifact(
    provider,
    prepared,
    artifact,
  );
  return {
    recipe: prepared.paragraphInput.lineMetricStyle,
    intrinsic,
    artifact,
    lineGeometry: intrinsic.lines.map((line) =>
      Object.freeze({
        y: line.rect.y,
        height: line.rect.height,
        ascent: line.ascent,
        descent: line.descent,
        baseline: line.baseline,
      }),
    ),
  };
}

function dispose(measured: ReturnType<typeof measure>): void {
  measured.intrinsic.dispose();
  measured.artifact.dispose();
}

describe("CanvasKit stable line metrics across scripts", () => {
  it.each([1.25, 1.35, 1.65])(
    "keeps a long paragraph's structural lines anchored to the actual backend advance at %s line height",
    (heightMultiplier) => {
      const measured = measure("abcdefghijklmno".repeat(50), {
        inlineSize: 90,
        stabilize: true,
        heightMultiplier,
      });
      try {
        const { intrinsic } = measured;
        expect(intrinsic.lines.length).toBeGreaterThan(50);
        expect(intrinsic.lineMetricMode).toBe("stable-primary");
        intrinsic.lines.forEach((native, index) => {
          const flow = intrinsic.flowLines[index]!;
          expect(flow.lineIndex).toBe(native.lineIndex);
          expect(flow.rect.y).toBeCloseTo(
            intrinsic.nativeOriginY + native.rect.y,
            5,
          );
          const nextNative = intrinsic.lines[index + 1];
          const structuralEnd =
            nextNative === undefined
              ? native.rect.y + native.rect.height
              : nextNative.rect.y;
          expect(flow.rect.y + flow.rect.height).toBeCloseTo(
            intrinsic.nativeOriginY + structuralEnd,
            5,
          );
          expect(flow.rect.height).toBeGreaterThan(0);
        });
        const last = intrinsic.lines.at(-1)!;
        expect(intrinsic.flowHeight).toBeCloseTo(
          intrinsic.nativeOriginY + last.rect.y + last.rect.height,
          5,
        );
      } finally {
        dispose(measured);
      }
    },
  );

  it("keeps native line boxes identical for Latin-only, mixed and CJK text", () => {
    const english = measure("English 123 test", {
      inlineSize: 400,
      stabilize: true,
    });
    const mixed = measure("English 中文 test", {
      inlineSize: 400,
      stabilize: true,
    });
    const cjk = measure("中文测试 123", { inlineSize: 400, stabilize: true });

    expect(english.recipe).toBeDefined();
    expect(mixed.recipe).toEqual(english.recipe);
    expect(cjk.recipe).toEqual(english.recipe);
    expect(english.intrinsic.unresolvedCodepoints).toEqual([]);
    expect(mixed.intrinsic.unresolvedCodepoints).toEqual([]);
    expect(cjk.intrinsic.unresolvedCodepoints).toEqual([]);

    // The backend-neutral recipe contract: eligible line boxes have exactly
    // `round(fontSize * heightMultiplier)` height (the whole-pixel native
    // line), independent of the glyph scripts.
    expect(english.lineGeometry[0]!.height).toBeCloseTo(
      Math.round(16 * 1.65),
      4,
    );

    expect(mixed.lineGeometry).toEqual(english.lineGeometry);
    expect(cjk.lineGeometry).toEqual(english.lineGeometry);
    expect(mixed.intrinsic.flowHeight).toBe(english.intrinsic.flowHeight);
    expect(cjk.intrinsic.flowHeight).toBe(english.intrinsic.flowHeight);

    dispose(english);
    dispose(mixed);
    dispose(cjk);
  });

  it("keeps wrapped-line advances and per-line boxes identical when CJK enters one line", () => {
    const latin = measure("English test words here", {
      inlineSize: 140,
      stabilize: true,
    });
    const mixed = measure("English 中文 test words here", {
      inlineSize: 140,
      stabilize: true,
    });

    expect(latin.intrinsic.lines.length).toBeGreaterThan(1);
    expect(mixed.intrinsic.lines.length).toBe(latin.intrinsic.lines.length);
    expect(mixed.lineGeometry).toEqual(latin.lineGeometry);

    dispose(latin);
    dispose(mixed);
  });

  it("uses a later source-backed line when a leading hard break has no strut rect", () => {
    const latin = measure("\nEnglish test", {
      inlineSize: 400,
      stabilize: true,
    });
    const mixed = measure("\nEnglish 中文 test", {
      inlineSize: 400,
      stabilize: true,
    });
    const cjk = measure("\n中文测试", {
      inlineSize: 400,
      stabilize: true,
    });

    expect(latin.intrinsic.lines).toHaveLength(2);
    expect(mixed.intrinsic.lines).toHaveLength(2);
    expect(cjk.intrinsic.lines).toHaveLength(2);
    expect(mixed.lineGeometry).toEqual(latin.lineGeometry);
    expect(cjk.lineGeometry).toEqual(latin.lineGeometry);
    expect(mixed.intrinsic.flowHeight).toBe(latin.intrinsic.flowHeight);
    expect(cjk.intrinsic.flowHeight).toBe(latin.intrinsic.flowHeight);

    dispose(latin);
    dispose(mixed);
    dispose(cjk);
  });

  it("keeps natural per-line metrics without the stable recipe", () => {
    const native = measure("English 中文 test", {
      inlineSize: 400,
      stabilize: false,
    });
    const stable = measure("English 中文 test", {
      inlineSize: 400,
      stabilize: true,
    });

    expect(native.recipe).toBeUndefined();
    // The natural path is deliberately untouched: it still derives boxes from
    // the tallest covering font and must not adopt strut geometry.
    expect(native.lineGeometry).not.toEqual(stable.lineGeometry);
    expect(native.intrinsic.flowHeight).not.toBe(stable.intrinsic.flowHeight);

    dispose(native);
    dispose(stable);
  });

  it("keeps a safe sole baseline-placeholder line stable for adjacent CJK preedit", () => {
    const fixture = createBaselinePlaceholderDraftFixture();
    try {
      const formalBlock = fixture.formal.blocks[0]!;
      const draftBlock = fixture.draft.blocks[0]!;
      const formalNext = fixture.formal.blocks[1]!;
      const draftNext = fixture.draft.blocks[1]!;

      expect(draftBlock.text).toBe(`${fixture.atomText}中文`);
      expect(draftBlock.atomRuns).toHaveLength(1);
      expect(draftBlock.atomRuns?.[0]?.key).toBe(fixture.atomKey);
      expect(formalBlock.paragraph?.lineMetricMode).toBe("stable-placeholder");
      expect(draftBlock.paragraph?.lineMetricMode).toBe("stable-placeholder");

      expectParagraphGeometryStable(formalBlock, draftBlock);
      expectAtomGeometryStable(formalBlock, draftBlock, fixture.atomKey);
      expect(draftNext.box.marginBox.y).toBeCloseTo(
        formalNext.box.marginBox.y,
        4,
      );
    } finally {
      disposeDraftFixture(fixture);
    }
  });

  it("keeps a composite baseline atom stable through Latin preedit and CJK commit geometry", () => {
    const atomText = "吸烟史:[☐请选择吸烟史]";
    const visual = createCompositeBaselineAtomVisual();
    const pinyin = createBaselinePlaceholderDraftFixture(
      undefined,
      "nihao",
      480,
      atomText,
      visual,
    );
    const committed = createBaselinePlaceholderDraftFixture(
      undefined,
      "你好",
      480,
      atomText,
      visual,
    );
    try {
      const formalBlock = pinyin.formal.blocks[0]!;
      const pinyinBlock = pinyin.draft.blocks[0]!;
      const committedBlock = committed.draft.blocks[0]!;
      const formalNext = pinyin.formal.blocks[1]!;
      const pinyinNext = pinyin.draft.blocks[1]!;
      const committedNext = committed.draft.blocks[1]!;
      const formalAtom = formalBlock.atomRuns?.[0];
      const prefix = formalAtom?.visualLayout.parts[0];

      expect(formalBlock.paragraph?.lineMetricMode).toBe("stable-placeholder");
      expect(pinyinBlock.paragraph?.lineMetricMode).toBe("stable-placeholder");
      expect(committedBlock.paragraph?.lineMetricMode).toBe(
        "stable-placeholder",
      );
      expect(formalAtom?.visualLayout.height).toBeCloseTo(
        Math.round(BASE_STYLE.fontSize * BASE_STYLE.heightMultiplier),
        4,
      );
      if (prefix?.kind !== "text") {
        throw new Error("expected composite atom prefix text");
      }
      expect(prefix.paragraph.lineMetricMode).toBe("stable-primary");
      // The canonical strut box is the whole-pixel native line, so the stable
      // flow end and the native paragraph extent coincide.
      expect(prefix.paragraph.height).toBeCloseTo(
        prefix.paragraph.flowHeight,
        4,
      );
      expect(prefix.rect.height).toBeCloseTo(prefix.paragraph.flowHeight, 4);

      expectParagraphGeometryStable(formalBlock, pinyinBlock);
      expectParagraphGeometryStable(formalBlock, committedBlock);
      expectAtomGeometryStable(formalBlock, pinyinBlock, pinyin.atomKey);
      expectAtomGeometryStable(
        committed.formal.blocks[0]!,
        committedBlock,
        committed.atomKey,
      );
      expect(pinyinNext.box.marginBox.y).toBeCloseTo(
        formalNext.box.marginBox.y,
        4,
      );
      expect(committedNext.box.marginBox.y).toBeCloseTo(
        formalNext.box.marginBox.y,
        4,
      );
    } finally {
      disposeDraftFixture(pinyin);
      disposeDraftFixture(committed);
    }
  });

  it("keeps an oversized baseline placeholder on the natural fail-closed path", () => {
    const externalHeight = 64;
    const fixture = createBaselinePlaceholderDraftFixture(externalHeight);
    try {
      const formalBlock = fixture.formal.blocks[0]!;
      const draftBlock = fixture.draft.blocks[0]!;
      const baseLineHeight = BASE_STYLE.fontSize * BASE_STYLE.heightMultiplier;

      expect(formalBlock.paragraph?.lineMetricMode).toBe("natural");
      expect(formalBlock.paragraph!.height).toBeGreaterThan(baseLineHeight);
      expect(formalBlock.lines[0]!.height).toBeGreaterThan(baseLineHeight);
      expect(formalBlock.atomRuns?.[0]?.rect.height).toBe(externalHeight);
      expect(draftBlock.atomRuns?.[0]?.rect.height).toBe(externalHeight);
      expectPlaceholderContained(formalBlock, fixture.atomKey);
      expectPlaceholderContained(draftBlock, fixture.atomKey);
    } finally {
      disposeDraftFixture(fixture);
    }
  });

  it("keeps the atom baseline stable while wrapped preedit adds only real lines", () => {
    const preedit = "中文".repeat(8);
    const fixture = createBaselinePlaceholderDraftFixture(
      undefined,
      preedit,
      96,
    );
    try {
      const formalBlock = fixture.formal.blocks[0]!;
      const draftBlock = fixture.draft.blocks[0]!;
      const formalNext = fixture.formal.blocks[1]!;
      const draftNext = fixture.draft.blocks[1]!;
      expect(draftBlock.lines.length).toBeGreaterThan(1);
      expect(draftBlock.paragraph?.lineMetricMode).toBe("stable-placeholder");
      expect(draftBlock.lines[0]!.baseline).toBeCloseTo(
        formalBlock.lines[0]!.baseline,
        4,
      );
      expectAtomGeometryStable(formalBlock, draftBlock, fixture.atomKey);
      expect(
        draftNext.box.marginBox.y - formalNext.box.marginBox.y,
      ).toBeCloseTo(
        draftBlock.paragraph!.lines.at(-1)!.baseline -
          formalBlock.paragraph!.lines.at(-1)!.baseline,
        4,
      );
    } finally {
      disposeDraftFixture(fixture);
    }
  });
});

function createBaselinePlaceholderDraftFixture(
  externalHeight?: number,
  preedit = "中文",
  contentWidth = 320,
  atomText = "atom",
  visual: readonly CanvasAtomVisual[] = Object.freeze([
    Object.freeze({
      kind: "text" as const,
      text: "atom",
      baselineAnchor: true as const,
    }),
  ]),
) {
  const options = createDeterministicLayoutOptions({
    graphicsProvider: provider,
    contentWidth,
    lineHeight: BASE_STYLE.fontSize * BASE_STYLE.heightMultiplier,
    blockGap: 9.24,
    textStyle: BASE_STYLE,
  });
  const atomKey = `baseline-placeholder-${externalHeight ?? "safe"}`;
  const visualLayout = layoutAtomVisualIntrinsic(atomKey, visual, options);
  const atom = Object.freeze({
    key: atomKey,
    start: 0,
    end: atomText.length,
    ...(externalHeight === undefined ? {} : { height: externalHeight }),
    visual,
    visualLayout,
    flowStyle: Object.freeze({
      textWrap: "inline" as const,
      verticalAlignment: "text-baseline" as const,
    }),
    flowDirection: "ltr" as const,
  }) satisfies BlockAtomRun;
  const formal = stackBlocks(
    [
      createDeterministicUnpositionedBlock({
        key: "atom-block",
        text: atomText,
        atomRuns: Object.freeze([atom]),
        options,
      }),
      createDeterministicUnpositionedBlock({
        key: "next-block",
        text: "next",
        options,
      }),
    ],
    options,
  );
  const draft = applyCompositionDraft(
    formal,
    {
      blockKey: "atom-block",
      startOffset: atomText.length,
      endOffset: atomText.length,
      preedit,
    },
    options,
  );
  return { atomKey, atomText, draft, formal, options, visualLayout };
}

function createCompositeBaselineAtomVisual(): readonly CanvasAtomVisual[] {
  const spacer = () =>
    Object.freeze({
      kind: "text" as const,
      text: "\u00a0",
      fallbackText: "",
      width: 4,
    });
  return Object.freeze([
    Object.freeze({ kind: "text" as const, text: "吸烟史:" }),
    Object.freeze({ kind: "text" as const, text: "[" }),
    spacer(),
    Object.freeze({
      kind: "vector" as const,
      fallbackText: "☐",
      width: 14,
      height: 14,
      primitives: Object.freeze([]),
    }),
    spacer(),
    Object.freeze({
      kind: "text" as const,
      text: "请选择吸烟史",
      baselineAnchor: true as const,
    }),
    spacer(),
    Object.freeze({ kind: "text" as const, text: "]" }),
  ]);
}

type BaselinePlaceholderDraftFixture = ReturnType<
  typeof createBaselinePlaceholderDraftFixture
>;

function expectParagraphGeometryStable(
  formal: DocumentLayout["blocks"][number],
  draft: DocumentLayout["blocks"][number],
): void {
  // Native paragraph paint extent may grow for fallback glyph ink. Stable
  // metrics keep that overflow out of structural flow and baseline authority.
  expect(draft.paragraph!.height).toBeGreaterThanOrEqual(
    formal.paragraph!.height,
  );
  expect(draft.paragraph!.nativeOriginY).toBeCloseTo(0, 6);
  expect(formal.paragraph!.nativeOriginY).toBeCloseTo(0, 6);
  expect(draft.paragraph!.flowHeight).toBeCloseTo(
    formal.paragraph!.flowHeight,
    4,
  );
  expect(draft.paragraph!.lines[0]!.rect.y).toBeCloseTo(
    formal.paragraph!.lines[0]!.rect.y,
    4,
  );
  expect(draft.paragraph!.lines[0]!.rect.height).toBeCloseTo(
    formal.paragraph!.lines[0]!.rect.height,
    4,
  );
  expect(draft.paragraph!.lines[0]!.ascent).toBeCloseTo(
    formal.paragraph!.lines[0]!.ascent,
    4,
  );
  expect(draft.paragraph!.lines[0]!.descent).toBeCloseTo(
    formal.paragraph!.lines[0]!.descent,
    4,
  );
  expect(draft.paragraph!.lines[0]!.baseline).toBeCloseTo(
    formal.paragraph!.lines[0]!.baseline,
    4,
  );
  expect(draft.lines[0]!.y).toBeCloseTo(formal.lines[0]!.y, 4);
  expect(draft.lines[0]!.height).toBeCloseTo(formal.lines[0]!.height, 4);
  expect(draft.lines[0]!.baseline).toBeCloseTo(formal.lines[0]!.baseline, 4);
  expect(draft.box.marginBox.height).toBeCloseTo(
    formal.box.marginBox.height,
    4,
  );
}

function expectAtomGeometryStable(
  formal: DocumentLayout["blocks"][number],
  draft: DocumentLayout["blocks"][number],
  atomKey: string,
): void {
  const formalPlaceholder = formal.paragraph!.placeholders.find(
    (candidate) => candidate.id === atomKey,
  )!;
  const draftPlaceholder = draft.paragraph!.placeholders.find(
    (candidate) => candidate.id === atomKey,
  )!;
  expect(draftPlaceholder.rect).toEqual(formalPlaceholder.rect);
  expect(draftPlaceholder.baselineOffset).toBe(
    formalPlaceholder.baselineOffset,
  );

  const formalAtom = formal.atomRuns?.find(
    (candidate) => candidate.key === atomKey,
  )!;
  const draftAtom = draft.atomRuns?.find(
    (candidate) => candidate.key === atomKey,
  )!;
  expect(draftAtom.rect).toEqual(formalAtom.rect);
  expect(draftAtom.visualOrigin).toEqual(formalAtom.visualOrigin);
  expect(draftAtom.visualLayout).toBe(formalAtom.visualLayout);
  const anchor = draftAtom.visualLayout.parts.find(
    (part) => part.kind === "text" && part.source.baselineAnchor === true,
  );
  if (anchor?.kind !== "text") {
    throw new Error("expected baseline-placeholder anchor text");
  }
  expect(
    draftAtom.visualOrigin.y +
      anchor.paragraphOrigin.y +
      anchor.paragraph.lines[0]!.baseline,
  ).toBeCloseTo(draft.lines[0]!.baseline, 4);
}

function expectPlaceholderContained(
  block: DocumentLayout["blocks"][number],
  atomKey: string,
): void {
  const placeholder = block.paragraph!.placeholders.find(
    (candidate) => candidate.id === atomKey,
  );
  if (placeholder === undefined) {
    throw new Error(`missing placeholder ${atomKey}`);
  }
  expect(placeholder.rect.y).toBeGreaterThanOrEqual(-0.5);
  expect(placeholder.rect.y + placeholder.rect.height).toBeLessThanOrEqual(
    block.paragraph!.height + 0.5,
  );
}

function disposeDraftFixture(fixture: BaselinePlaceholderDraftFixture): void {
  const paragraphs = new Set([
    ...fixture.formal.blocks.flatMap((block) => [
      block.paragraph,
      ...(block.atomRuns ?? []).flatMap((atom) =>
        atom.visualLayout.parts.flatMap((part) =>
          part.kind === "text" ? [part.paragraph] : [],
        ),
      ),
    ]),
    ...fixture.draft.blocks.map((block) => block.paragraph),
  ]);
  for (const paragraph of paragraphs) paragraph?.dispose();
}
