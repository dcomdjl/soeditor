import { encodeStableIdentity } from "../shared/stable-identity.js";
import type { CanvasBlock } from "../projection/types.js";
import {
  normalizeParagraphLineHeight,
  paragraphResourceFingerprint,
  resolveInlineTextStyle,
} from "./graphics-text-style.js";
import { createInlineFormattingGeometry } from "./inline-formatting-geometry.js";
import {
  createParagraphIntrinsicLayoutFromArtifact,
  prepareParagraphIntrinsicLayout,
  type ParagraphIntrinsicLayout,
  type ParagraphIntrinsicPlaceholderInput,
  type ParagraphInlineFormattingContext,
  type PreparedParagraphIntrinsicLayout,
} from "./paragraph-intrinsic-layout.js";
import type {
  BlockAtomRun,
  BlockInlineFormattingRun,
  BlockTextRun,
  LayoutOptions,
  ParagraphLayoutResource,
} from "./types.js";

interface BuiltParagraph {
  readonly paragraph: ParagraphIntrinsicLayout;
  readonly resource: ParagraphLayoutResource;
}
interface FormattingNode {
  readonly run: BlockInlineFormattingRun;
  readonly children: FormattingNode[];
}

/** Shape real source text, with independent inline contexts retained as native paragraphs. */
export function layoutBlockParagraph(
  id: string,
  text: string,
  textRuns: readonly BlockTextRun[],
  atomRuns: readonly BlockAtomRun[],
  options: LayoutOptions,
  inlineSize: number,
  paragraphStyleOverride?: CanvasBlock["paragraphStyle"],
  stabilizeLineMetrics = true,
  formattingRuns: readonly BlockInlineFormattingRun[] = [],
): BuiltParagraph {
  for (const run of [...textRuns, ...atomRuns, ...formattingRuns]) {
    if (
      !Number.isSafeInteger(run.start) ||
      !Number.isSafeInteger(run.end) ||
      run.start < 0 ||
      run.end < run.start ||
      run.end > text.length
    ) {
      throw new RangeError(
        `Paragraph source range ${run.key} is outside its source text`,
      );
    }
  }
  const defaults = normalizeParagraphLineHeight(
    options.textStyle,
    options.paragraphStyle === undefined && paragraphStyleOverride === undefined
      ? undefined
      : Object.freeze({ ...options.paragraphStyle, ...paragraphStyleOverride }),
  );
  const roots = formattingTree(formattingRuns);
  const intrinsic = new Map<
    FormattingNode,
    Readonly<{ readonly min: number; readonly max: number }>
  >();

  const prepare = (
    paragraphId: string,
    start: number,
    end: number,
    width: number,
    children: readonly FormattingNode[],
    placeholders: readonly ParagraphIntrinsicPlaceholderInput[],
  ): PreparedParagraphIntrinsicLayout => {
    const runs = textRuns.flatMap((run, runIndex) =>
      subtractRanges(
        Math.max(start, run.start),
        Math.min(end, run.end),
        children.map((child) => child.run),
      ).map((range, index) =>
        Object.freeze({
          sourceKey: `${run.key}:${runIndex.toString()}${index === 0 ? "" : `:${index.toString()}`}`,
          start: range.start - start,
          end: range.end - start,
          style: resolveInlineTextStyle(
            defaults.textStyle,
            run.textStyleLayers,
          ),
        }),
      ),
    );
    return prepareParagraphIntrinsicLayout({
      id: paragraphId,
      sourceText: text.slice(start, end),
      inlineSize: width,
      baseStyle: defaults.textStyle,
      ...(defaults.paragraphStyle === undefined
        ? {}
        : { paragraphStyle: defaults.paragraphStyle }),
      ...(stabilizeLineMetrics ? { stabilizeLineMetrics: true as const } : {}),
      textRuns: Object.freeze(runs),
      placeholders,
    });
  };

  const atomPlaceholders = (
    start: number,
    end: number,
    children: readonly FormattingNode[],
    width: number,
  ): ParagraphIntrinsicPlaceholderInput[] =>
    atomRuns
      .filter(
        (atom) =>
          atom.start >= start &&
          atom.end <= end &&
          !children.some(
            (child) =>
              atom.start >= child.run.start && atom.end <= child.run.end,
          ),
      )
      .map((atom) => atomPlaceholder(atom, start, width));

  const probe = (
    node: FormattingNode,
    choice: "min" | "max",
  ): Readonly<{ readonly min: number; readonly max: number }> => {
    const { run, children } = node;
    const placeholders = [
      ...atomPlaceholders(run.start, run.end, children, inlineSize),
      ...children.map((child) =>
        Object.freeze({
          id: child.run.key,
          sourceKey: child.run.key,
          sourceBoundary: "formatting-context" as const,
          start: child.run.start - run.start,
          end: child.run.end - run.start,
          width: measure(child)[choice],
          height: 0,
          ...(child.run.start === child.run.end
            ? { sourceAnchor: true as const }
            : {}),
        }),
      ),
    ];
    const prepared = prepare(
      encodeStableIdentity([id, "inline-intrinsic", run.key, choice]),
      run.start,
      run.end,
      inlineSize,
      children,
      placeholders,
    );
    const artifact = options.graphicsProvider.createParagraph(
      prepared.paragraphInput,
    );
    try {
      const widths = artifact.intrinsicWidths;
      if (
        widths === undefined ||
        !Number.isFinite(widths.min) ||
        !Number.isFinite(widths.max) ||
        widths.min < 0 ||
        widths.max < widths.min
      ) {
        throw new Error(
          "Canvas inline formatting requires valid backend intrinsic inline sizes",
        );
      }
      return Object.freeze({ min: widths.min, max: widths.max });
    } finally {
      artifact.dispose();
    }
  };

  const measure = (
    node: FormattingNode,
  ): Readonly<{ readonly min: number; readonly max: number }> => {
    const cached = intrinsic.get(node);
    if (cached !== undefined) return cached;
    const width = node.run.width;
    const widths =
      width !== undefined
        ? Object.freeze({ min: width, max: width })
        : (() => {
            const min = probe(node, "min");
            const varyingChildren = node.children.some(
              (child) => measure(child).min !== measure(child).max,
            );
            return varyingChildren
              ? Object.freeze({ min: min.min, max: probe(node, "max").max })
              : min;
          })();
    intrinsic.set(node, widths);
    return widths;
  };

  const build = (
    paragraphId: string,
    start: number,
    end: number,
    width: number,
    children: readonly FormattingNode[],
  ): BuiltParagraph => {
    const nested = children.map((node) => {
      const widths = measure(node);
      const childWidth =
        node.run.width ?? Math.min(widths.max, Math.max(widths.min, width));
      const built = build(
        encodeStableIdentity([id, "inline-formatting", node.run.key]),
        node.run.start,
        node.run.end,
        childWidth,
        node.children,
      );
      const height = node.run.height ?? built.paragraph.flowHeight;
      const lastFlowLine = built.paragraph.flowLines.at(-1);
      const lastLine =
        lastFlowLine === undefined
          ? undefined
          : built.paragraph.lines[lastFlowLine.lineIndex];
      const naturalBaseline =
        built.paragraph.nativeOriginY +
        (lastLine?.baseline ?? built.paragraph.height);
      const shift =
        node.run.verticalAlign === "super"
          ? defaults.textStyle.fontSize * 0.35
          : node.run.verticalAlign === "sub"
            ? -defaults.textStyle.fontSize * 0.2
            : 0;
      const baseline = naturalBaseline + shift;
      return { node, built, width: childWidth, height, baseline };
    });
    const placeholders = [
      ...atomPlaceholders(start, end, children, width),
      ...nested.map(({ node, width: childWidth, height, baseline }) =>
        Object.freeze({
          id: node.run.key,
          sourceKey: node.run.key,
          sourceBoundary: "formatting-context" as const,
          start: node.run.start - start,
          end: node.run.end - start,
          width: childWidth,
          height,
          alignment: "baseline" as const,
          baseline: "alphabetic" as const,
          baselineOffset: baseline,
          ...(node.run.start === node.run.end
            ? { sourceAnchor: true as const }
            : {}),
        }),
      ),
    ];
    const prepared = prepare(
      paragraphId,
      start,
      end,
      width,
      children,
      placeholders,
    );
    const resourceKey = `paragraph:${paragraphId}`;
    const fingerprint = paragraphResourceFingerprint(
      options.graphicsProvider,
      prepared.paragraphInput,
    );
    const artifact =
      options.paragraphArtifacts.reuse(resourceKey, fingerprint) ??
      options.paragraphArtifacts.create(resourceKey, fingerprint, () =>
        options.graphicsProvider.createParagraph(prepared.paragraphInput),
      );
    const outer = createParagraphIntrinsicLayoutFromArtifact(
      options.graphicsProvider,
      prepared,
      artifact,
    );
    const contexts = nested.map(
      ({
        node,
        built,
        width: childWidth,
        height,
      }): ParagraphInlineFormattingContext => {
        const placeholder = outer.placeholders.find(
          (candidate) => candidate.id === node.run.key,
        );
        if (placeholder === undefined)
          throw new Error(
            `Inline context ${node.run.key} has no native placeholder geometry`,
          );
        return Object.freeze({
          key: node.run.key,
          start: node.run.start - start,
          end: node.run.end - start,
          rect: Object.freeze({
            x: placeholder.rect.x,
            y: placeholder.rect.y,
            width: childWidth,
            height,
          }),
          paragraphOrigin: Object.freeze({
            x: placeholder.rect.x,
            y: placeholder.rect.y + built.paragraph.nativeOriginY,
          }),
          paragraph: built.paragraph,
          paragraphResource: built.resource,
        });
      },
    );
    return Object.freeze({
      paragraph: createInlineFormattingGeometry(outer, contexts),
      resource: Object.freeze({ key: resourceKey, fingerprint, artifact }),
    });
  };
  return build(id, 0, text.length, inlineSize, roots);
}

function formattingTree(
  runs: readonly BlockInlineFormattingRun[],
): readonly FormattingNode[] {
  const nodes = new Map(
    runs.map((run) => [run.key, { run, children: [] as FormattingNode[] }]),
  );
  const roots: FormattingNode[] = [];
  for (const run of runs) {
    const node = nodes.get(run.key)!;
    const parent =
      run.parentKey === undefined ? undefined : nodes.get(run.parentKey);
    if (run.parentKey !== undefined && parent === undefined)
      throw new Error(`Inline formatting parent ${run.parentKey} is absent`);
    (parent?.children ?? roots).push(node);
  }
  const sort = (items: FormattingNode[]): void => {
    items.sort((a, b) => a.run.start - b.run.start);
    items.forEach((node) => sort(node.children));
  };
  sort(roots);
  return roots;
}

function subtractRanges(
  start: number,
  end: number,
  ranges: readonly Readonly<{ start: number; end: number }>[],
): readonly Readonly<{ start: number; end: number }>[] {
  if (start >= end) return [];
  const result: Array<{ start: number; end: number }> = [];
  let cursor = start;
  for (const range of ranges) {
    if (range.end <= cursor || range.start >= end) continue;
    if (cursor < range.start)
      result.push({ start: cursor, end: Math.min(end, range.start) });
    cursor = Math.max(cursor, range.end);
  }
  if (cursor < end) result.push({ start: cursor, end });
  return result;
}

function atomPlaceholder(
  atom: BlockAtomRun,
  start: number,
  inlineSize: number,
): ParagraphIntrinsicPlaceholderInput {
  const width = atom.width ?? atom.visualLayout.width;
  const height = atom.height ?? atom.visualLayout.height;
  const usesBaseline = atom.flowStyle?.verticalAlignment === "text-baseline";
  const baseline = atom.visualLayout.baseline;
  if (usesBaseline && baseline === undefined)
    throw new Error(
      `Canvas text-baseline atom ${atom.key} has no intrinsic baseline`,
    );
  return Object.freeze({
    id: atom.key,
    sourceKey: atom.key,
    start: atom.start - start,
    end: atom.end - start,
    width:
      atom.flowStyle?.textWrap === "break-text"
        ? Math.max(inlineSize, width)
        : width,
    height,
    alignment: usesBaseline ? "baseline" : "middle",
    ...(usesBaseline
      ? {
          baseline: "alphabetic" as const,
          baselineOffset: (height - atom.visualLayout.height) / 2 + baseline!,
        }
      : {}),
  });
}
