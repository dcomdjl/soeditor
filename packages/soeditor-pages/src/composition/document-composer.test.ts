import { $createTextNode, $getRoot, $isElementNode } from "lexical";
import { describe, expect, it } from "vitest";

import { createEditor } from "@soeditor/core";
import type { CanvasDocumentSpecContext } from "@soeditor/surface-canvas/extension";
import {
  validateCanvasPlacementPlanForTest,
  type CanvasFlowRequest,
  createCanvasSceneModelForTest,
} from "@soeditor/testing";

import {
  $setBlockPaginationPolicy,
  normalizeBlockPaginationPolicy,
  toCanvasFragmentBreakPolicy,
} from "../pagination/block-pagination-policy.js";
import {
  createPagesDocumentComposer,
  type PageDocumentSpec,
} from "./document-composer.js";
import { PagesExtension } from "../extension.js";
import { $createPageBreakNode } from "../pagination/page-break-node.js";
import { normalizePageFormat } from "../model/page-format.js";
import {
  $createPageSectionNode,
  $isPageSectionNode,
} from "../document/page-section-node.js";
import { DEFAULT_PAGES_VISUAL_THEME } from "../presentation/visual-theme.js";
import {
  adjustFixtureBlockBox,
  composePagesDocumentForTest as composePagesDocument,
  changeSingleLineBlockHeight,
  createAtomFlow,
  createDocumentComposeContext,
  createFlow,
  createFlowWithBreak,
  createTableFlow,
  flowLayout,
  flowWithBlocks,
  formatWithBodyHeight,
  widenSingleLineFlow,
  widenStructuralFlow,
  withNestedStructuralSource,
} from "../tests/support/pages-composition-fixtures.js";

describe("Pages document composer", () => {
  it("publishes runtime-readonly body policy snapshots in its document spec", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    try {
      editor.update(
        () => {
          const page = $createPageSectionNode({
            format: {
              size: { width: 260, height: 300 },
              margins: { top: 20, right: 20, bottom: 20, left: 20 },
              headerDistance: 4,
              footerDistance: 4,
            },
            columns: { count: 2, gap: 20 },
          });
          const paragraph = page.getFirstChild();
          if (!$isElementNode(paragraph)) {
            throw new Error("expected canonical page body paragraph");
          }
          $setBlockPaginationPolicy(paragraph, {
            keepTogether: true,
          });
          paragraph.append($createTextNode("before"), $createPageBreakNode());
          $getRoot().clear().append(page);
        },
        { discrete: true },
      );

      const requestedFlows: CanvasFlowRequest[] = [];
      const requestedFlow = createFlow(
        "request-fixture",
        "request-fixture",
        [""],
        100,
      );
      let spec: PageDocumentSpec | undefined;
      editor.getEditorState().read(() => {
        const page = $getRoot().getFirstChild();
        if (!$isPageSectionNode(page)) {
          throw new Error("expected PageSectionNode");
        }
        const context: CanvasDocumentSpecContext = Object.freeze({
          requestFlow(request: CanvasFlowRequest) {
            requestedFlows.push(request);
            return requestedFlow;
          },
        });
        spec = createPagesDocumentComposer({
          pageGap: 24,
          surfaceEdgeGap: 18,
          visualTheme: DEFAULT_PAGES_VISUAL_THEME,
        }).createDocumentSpec([page], context);
      });

      const section = spec?.sections[0];
      expect(requestedFlows.map((flow) => flow.inlineSize)).toEqual([
        100, 220, 220,
      ]);
      expect(section?.columns).toEqual({ count: 2, gap: 20 });
      expect(section?.breakPolicies?.size).toBe(1);
      expect(section?.forcedBreakSourceKeys?.size).toBe(1);
      expect(
        (
          section?.breakPolicies as
            (ReadonlyMap<string, unknown> & { set?: unknown }) | undefined
        )?.set,
      ).toBeUndefined();
      expect(
        (
          section?.forcedBreakSourceKeys as
            (ReadonlySet<string> & { add?: unknown }) | undefined
        )?.add,
      ).toBeUndefined();
      expect(Object.isFrozen(section?.breakPolicies)).toBe(true);
      expect(Object.isFrozen(section?.forcedBreakSourceKeys)).toBe(true);
      expect(spec?.activeEditingRegion).toEqual({ kind: "body" });
      expect(spec?.surfaceEdgeGap).toBe(18);
    } finally {
      editor.dispose();
    }
  });

  it("publishes a plain placement snapshot while retaining its opaque artifact identity", () => {
    const body = createFlow("plain-plan-body", "body-story", ["body"], 100);
    const header = createFlow(
      "plain-plan-header",
      "header-story",
      ["header"],
      100,
    );
    const footer = createFlow(
      "plain-plan-footer",
      "footer-story",
      ["footer"],
      100,
    );
    const composer = createPagesDocumentComposer({
      pageGap: 24,
      visualTheme: DEFAULT_PAGES_VISUAL_THEME,
    });
    const candidate = composer.compose(
      Object.freeze({
        spec: Object.freeze({
          sections: Object.freeze([
            Object.freeze({
              key: "plain-plan-section",
              format: formatWithBodyHeight(80, 140),
              bodyFlowId: body.id,
              templates: new Map([
                [
                  "default",
                  { headerFlowId: header.id, footerFlowId: footer.id },
                ],
              ]),
            }),
          ]),
          pageGap: 24,
          visualTheme: DEFAULT_PAGES_VISUAL_THEME,
          activeEditingRegion: Object.freeze({ kind: "body" as const }),
        }),
        flows: Object.freeze([body, header, footer]),
      }),
      null,
      createDocumentComposeContext(),
    );

    expect(candidate.placement).not.toBe(candidate.artifact);
    expect(Object.keys(candidate.placement).sort()).toEqual([
      "height",
      "targets",
      "width",
    ]);
    expect(candidate.placement).not.toHaveProperty("sectionArtifacts");
    expect(candidate.placement.targets).toBe(candidate.artifact.targets);
    expect(Object.isFrozen(candidate.placement)).toBe(true);
    expect(Object.isFrozen(candidate.placement.targets[0])).toBe(true);
    expect(candidate.artifact.sectionArtifacts.size).toBe(1);
  });

  it("marks only the selection-owned page story for single-click editing", () => {
    const body = createFlow("active-body", "body-story", ["body"], 100);
    const header = createFlow("active-header", "header-story", ["header"], 100);
    const footer = createFlow("active-footer", "footer-story", ["footer"], 100);
    const section = {
      key: "active-section",
      format: formatWithBodyHeight(80, 140),
      bodyFlowId: body.id,
      templates: new Map([
        ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
      ]),
    };
    const flows = [body, header, footer];

    const bodyActive = composePagesDocument([section], flows, {
      viewportWidth: 220,
    });
    expect(
      Object.fromEntries(
        bodyActive.targets[0]!.placements.map((placement) => [
          placement.flowId,
          placement.selectionActivation,
        ]),
      ),
    ).toEqual({
      [body.id]: undefined,
      [header.id]: "double-click",
      [footer.id]: "double-click",
    });

    const headerActive = composePagesDocument([section], flows, {
      viewportWidth: 220,
      activeEditingRegion: {
        kind: "header",
        sectionKey: section.key,
        templateId: "default",
      },
    });
    expect(
      Object.fromEntries(
        headerActive.targets[0]!.placements.map((placement) => [
          placement.flowId,
          placement.selectionActivation,
        ]),
      ),
    ).toEqual({
      [body.id]: "double-click",
      [header.id]: undefined,
      [footer.id]: "double-click",
    });

    const otherTemplateHeaderActive = composePagesDocument([section], flows, {
      viewportWidth: 220,
      activeEditingRegion: {
        kind: "header",
        sectionKey: section.key,
        templateId: "first",
      },
    });
    expect(
      Object.fromEntries(
        otherTemplateHeaderActive.targets[0]!.placements.map((placement) => [
          placement.flowId,
          placement.selectionActivation,
        ]),
      ),
    ).toEqual({
      [body.id]: "double-click",
      [header.id]: "double-click",
      [footer.id]: "double-click",
    });
  });

  it("splits a long paragraph only between complete visual lines", () => {
    const body = createFlow(
      "body",
      "body-story",
      ["abcdefghijklmnopqrstuvwxyz0123456789"],
      80,
    );
    const header = createFlow("header", "header-story", ["header"], 80);
    const footer = createFlow("footer", "footer-story", ["footer"], 80);
    const format = normalizePageFormat({
      size: { width: 120, height: 90 },
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
      headerDistance: 4,
      footerDistance: 4,
    });

    const plan = composePagesDocument(
      [
        {
          key: "section-a",
          format,
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
        },
      ],
      [body, header, footer],
      {
        viewportWidth: 140,
        pageGap: 12,
        surfaceEdgeGap: 16,
        visualTheme: {
          ...DEFAULT_PAGES_VISUAL_THEME,
          pageSurface: "#fffbeb",
          pageShadow: {
            color: "rgba(120, 53, 15, 0.2)",
            offsetX: 0,
            offsetY: 2,
            blurRadius: 8,
          },
        },
      },
    );

    expect(plan.pages.length).toBeGreaterThan(1);
    expect(plan.targets).toHaveLength(plan.pages.length);
    expect(plan.targets.every((target) => target.placements.length === 3)).toBe(
      true,
    );
    expect(
      plan.targets.every(
        (target) =>
          target.appearance?.background === "#fffbeb" &&
          target.appearance.boxShadows?.[0]?.color ===
            "rgba(120, 53, 15, 0.2)" &&
          target.appearance.boxShadows[0]?.offsetY === 2 &&
          target.appearance.boxShadows[0]?.blurRadius === 8,
      ),
    ).toBe(true);
    const bodyFragments = plan.targets.map((target) =>
      target.placements.find((placement) => placement.flowId === body.id)!,
    );
    for (const line of flowLayout(body).blocks.flatMap(
      (block) => block.lines,
    )) {
      const owners = bodyFragments.filter(
        (fragment) =>
          line.y >= fragment.sourceRect.y - 0.001 &&
          line.y + line.height <=
            fragment.sourceRect.y + fragment.sourceRect.height + 0.001,
      );
      expect(owners).toHaveLength(1);
    }
    expect(plan.pages.map((page) => page.pageNumber)).toEqual(
      plan.pages.map((_, index) => index + 1),
    );
    expect(plan.width).toBe(152);
    expect(plan.targets[0]?.rect).toMatchObject({ x: 16, y: 16 });
    expect(plan.targets.at(-1)!.rect.y + plan.targets.at(-1)!.rect.height).toBe(
      plan.height - 16,
    );
    expect(plan.height).toBe(
      plan.pages.length * format.size.height +
        (plan.pages.length - 1) * 12 +
        32,
    );
  });

  it("clips forced body and repeated region overflow to exact page regions", () => {
    const body = changeSingleLineBlockHeight(
      createFlow("overflow-body", "body-story", ["body"], 100),
      0,
      30,
    );
    const header = changeSingleLineBlockHeight(
      createFlow("overflow-header", "header-story", ["header"], 100),
      0,
      30,
    );
    const footer = changeSingleLineBlockHeight(
      createFlow("overflow-footer", "footer-story", ["footer"], 100),
      0,
      30,
    );
    const format = formatWithBodyHeight(20, 140);
    const headerHeight = Math.max(
      flowLayout(header).lineHeight,
      flowLayout(header).height,
    );
    const footerHeight = Math.max(
      flowLayout(footer).lineHeight,
      flowLayout(footer).height,
    );

    const plan = composePagesDocument(
      [
        {
          key: "overflow-section",
          format,
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    expect(plan.pages).toHaveLength(1);
    expect(plan.diagnostics).toMatchObject([
      { code: "PAGE_LINE_OVERFLOW", blockKey: flowLayout(body).blocks[0]!.key },
      { code: "PAGE_HEADER_OVERFLOW" },
      { code: "PAGE_FOOTER_OVERFLOW" },
    ]);
    const placements = new Map(
      plan.pages[0]!.target.placements.map((placement) => [
        placement.flowId,
        placement,
      ]),
    );
    expect(placements.get(body.id)).toMatchObject({
      rect: { x: 20, y: 20, width: 100, height: 50 },
      clip: { x: 0, y: 0, width: 100, height: 20 },
      overflow: "clip",
    });
    expect(placements.get(header.id)).toMatchObject({
      rect: { x: 20, y: 4, width: 100, height: headerHeight },
      clip: { x: 0, y: 0, width: 100, height: 16 },
      overflow: "clip",
    });
    expect(placements.get(footer.id)).toMatchObject({
      rect: {
        x: 20,
        y: format.size.height - format.footerDistance - footerHeight,
        width: 100,
        height: footerHeight,
      },
      clip: {
        x: 0,
        y: footerHeight - 16,
        width: 100,
        height: 16,
      },
      overflow: "clip",
    });
  });

  it("places complete overwide flows and combines inline and block clips", () => {
    const body = widenSingleLineFlow(
      changeSingleLineBlockHeight(
        createFlow("wide-body", "body-story", ["body"], 100),
        0,
        30,
      ),
      180,
    );
    const header = widenSingleLineFlow(
      changeSingleLineBlockHeight(
        createAtomFlow(
          "wide-header",
          "header-story",
          [{ key: "wide-atom", length: 6 }],
          100,
        ),
        0,
        30,
      ),
      160,
    );
    const footer = widenStructuralFlow(
      createTableFlow("wide-footer", "footer-story", 1, 100),
      140,
    );
    const format = formatWithBodyHeight(20, 140);

    const plan = composePagesDocument(
      [
        {
          key: "wide-section",
          format,
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    expect(plan.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "PAGE_LINE_OVERFLOW",
      "PAGE_BODY_INLINE_OVERFLOW",
      "PAGE_HEADER_OVERFLOW",
      "PAGE_HEADER_INLINE_OVERFLOW",
      "PAGE_FOOTER_OVERFLOW",
      "PAGE_FOOTER_INLINE_OVERFLOW",
    ]);
    const placements = new Map(
      plan.pages[0]!.target.placements.map((placement) => [
        placement.flowId,
        placement,
      ]),
    );
    expect(placements.get(body.id)).toMatchObject({
      sourceRect: { x: 0, width: 180 },
      rect: { x: 20, width: 180 },
      clip: { x: 0, y: 0, width: 100, height: 20 },
      overflow: "clip",
    });
    expect(placements.get(header.id)).toMatchObject({
      sourceRect: { x: 0, width: 160 },
      rect: { x: 20, width: 160 },
      clip: { x: 0, y: 0, width: 100, height: 16 },
      overflow: "clip",
    });
    expect(placements.get(footer.id)).toMatchObject({
      sourceRect: { x: 0, width: 140 },
      rect: { x: 20, width: 140 },
      clip: {
        x: 0,
        y:
          Math.max(flowLayout(footer).lineHeight, flowLayout(footer).height) -
          16,
        width: 100,
        height: 16,
      },
      overflow: "clip",
    });
    expect(() =>
      validateCanvasPlacementPlanForTest([body, header, footer], plan),
    ).not.toThrow();
  });

  it("owns runtime-readonly section artifact policy collections", () => {
    const { flow: body, breakKey } = createFlowWithBreak(
      "readonly-body",
      "body-story",
      "before",
      "after",
      100,
    );
    const header = createFlow(
      "readonly-header",
      "header-story",
      ["header"],
      100,
    );
    const footer = createFlow(
      "readonly-footer",
      "footer-story",
      ["footer"],
      100,
    );
    const blockKey = flowLayout(body).blocks[0]!.key;
    const mutablePolicy = {
      ...toCanvasFragmentBreakPolicy(
        normalizeBlockPaginationPolicy({ keepTogether: true }),
      ),
    };
    const breakPolicies = new Map([[blockKey, mutablePolicy]]);
    const forcedBreakSourceKeys = new Set([breakKey]);

    const plan = composePagesDocument(
      [
        {
          key: "readonly-section",
          format: formatWithBodyHeight(100, 140),
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          breakPolicies,
          forcedBreakSourceKeys,
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );
    const artifact = plan.sectionArtifacts.get("readonly-section");
    if (artifact === undefined) {
      throw new Error("expected readonly section artifact");
    }

    expect(
      (
        plan.sectionArtifacts as ReadonlyMap<string, unknown> & {
          set?: unknown;
        }
      ).set,
    ).toBeUndefined();
    expect(
      (
        artifact.bodyFragmentation.breakPolicies as ReadonlyMap<
          string,
          unknown
        > & {
          set?: unknown;
        }
      ).set,
    ).toBeUndefined();
    expect(
      (
        artifact.bodyFragmentation
          .forcedBreakSourceKeys as ReadonlySet<string> & {
          add?: unknown;
        }
      ).add,
    ).toBeUndefined();
    expect(Object.isFrozen(plan.sectionArtifacts)).toBe(true);
    expect(Object.isFrozen(artifact.bodyFragmentation.breakPolicies)).toBe(
      true,
    );
    expect(
      Object.isFrozen(artifact.bodyFragmentation.forcedBreakSourceKeys),
    ).toBe(true);
    expect(
      ["set", "delete", "clear"].some(
        (method) => method in plan.sectionArtifacts,
      ),
    ).toBe(false);
    expect(
      ["set", "delete", "clear"].some(
        (method) => method in artifact.bodyFragmentation.breakPolicies,
      ),
    ).toBe(false);
    expect(
      ["add", "delete", "clear"].some(
        (method) => method in artifact.bodyFragmentation.forcedBreakSourceKeys,
      ),
    ).toBe(false);

    breakPolicies.clear();
    forcedBreakSourceKeys.clear();
    mutablePolicy.keepWithNext = true;
    expect(artifact.bodyFragmentation.breakPolicies.has(blockKey)).toBe(true);
    expect(
      artifact.bodyFragmentation.breakPolicies.get(blockKey)?.keepWithNext,
    ).toBe(false);
    expect(artifact.bodyFragmentation.forcedBreakSourceKeys.has(breakKey)).toBe(
      true,
    );
  });

  it("keeps an empty section page without publishing a zero-size body placement", () => {
    const emptyBody = createFlow("empty-body", "body-story", [], 100);
    const body = flowWithBlocks(emptyBody, [], 0);
    const header = createFlow("empty-header", "header-story", ["header"], 100);
    const footer = createFlow("empty-footer", "footer-story", ["footer"], 100);

    const plan = composePagesDocument(
      [
        {
          key: "empty-section",
          format: formatWithBodyHeight(100, 140),
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    expect(plan.pages).toHaveLength(1);
    expect(plan.pages[0]).toMatchObject({
      isBlank: false,
      bodySourceStart: 0,
      bodySourceEnd: 0,
    });
    expect(
      plan.pages[0]!.target.placements.map((placement) => placement.flowId),
    ).toEqual([header.id, footer.id]);
    expect(
      plan.pages[0]!.target.placements.every(
        (placement) =>
          placement.sourceRect.width > 0 &&
          placement.sourceRect.height > 0 &&
          placement.rect.width > 0 &&
          placement.rect.height > 0,
      ),
    ).toBe(true);
  });

  it("omits only an empty forced-boundary body fragment and maps the following visible source", () => {
    const base = createFlow(
      "forced-after-hidden-body",
      "body-story",
      ["hidden", "visible"],
      100,
    );
    const hidden = flowLayout(base).blocks[0]!;
    const visible = flowLayout(base).blocks[1]!;
    const body = flowWithBlocks(
      base,
      [
        Object.freeze({
          ...hidden,
          lines: Object.freeze([]),
          box: adjustFixtureBlockBox(hidden.box, {
            heightDelta: -hidden.box.marginBox.height,
          }),
        }),
        visible,
      ],
      flowLayout(base).height - hidden.box.marginBox.height,
    );
    const header = createFlow(
      "forced-hidden-header",
      "header-story",
      ["header"],
      100,
    );
    const footer = createFlow(
      "forced-hidden-footer",
      "footer-story",
      ["footer"],
      100,
    );

    const plan = composePagesDocument(
      [
        {
          key: "forced-after-hidden-section",
          format: formatWithBodyHeight(100, 140),
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          breakPolicies: new Map([
            [
              visible.key,
              toCanvasFragmentBreakPolicy(
                normalizeBlockPaginationPolicy({ breakBefore: true }),
              ),
            ],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    expect(plan.pages).toHaveLength(2);
    expect(
      plan.pages[0]!.target.placements.some(
        (placement) => placement.flowId === body.id,
      ),
    ).toBe(false);
    const visiblePlacement = plan.pages[1]!.target.placements.find(
      (placement) => placement.flowId === body.id,
    );
    expect(visiblePlacement?.sourceRect).toEqual({
      x: 0,
      y: visible.box.marginBox.y,
      width: 100,
      height: visible.box.marginBox.height,
    });
  });

  it("keeps a forced trailing empty page without publishing a tail body placement", () => {
    const base = createFlow(
      "forced-tail-body",
      "body-story",
      ["visible", "hidden"],
      100,
    );
    const visible = flowLayout(base).blocks[0]!;
    const hidden = flowLayout(base).blocks[1]!;
    const body = flowWithBlocks(
      base,
      [
        visible,
        Object.freeze({
          ...hidden,
          lines: Object.freeze([]),
          box: adjustFixtureBlockBox(hidden.box, {
            heightDelta: -hidden.box.marginBox.height,
          }),
        }),
      ],
      flowLayout(base).height - hidden.box.marginBox.height,
    );
    const header = createFlow(
      "forced-tail-header",
      "header-story",
      ["header"],
      100,
    );
    const footer = createFlow(
      "forced-tail-footer",
      "footer-story",
      ["footer"],
      100,
    );

    const plan = composePagesDocument(
      [
        {
          key: "forced-tail-section",
          format: formatWithBodyHeight(100, 140),
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          breakPolicies: new Map([
            [
              hidden.key,
              toCanvasFragmentBreakPolicy(
                normalizeBlockPaginationPolicy({ breakBefore: true }),
              ),
            ],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    expect(plan.pages).toHaveLength(2);
    expect(
      plan.pages[0]!.target.placements.some(
        (placement) => placement.flowId === body.id,
      ),
    ).toBe(true);
    expect(plan.pages[1]).toMatchObject({
      bodySourceStart: hidden.box.marginBox.y,
      bodySourceEnd: hidden.box.marginBox.y,
    });
    expect(
      plan.pages[1]!.target.placements.some(
        (placement) => placement.flowId === body.id,
      ),
    ).toBe(false);
  });

  it("splits a table between complete row groups instead of moving it whole", () => {
    const body = createTableFlow("body", "body-story", 5, 120);
    const header = createFlow("header", "header-story", ["header"], 120);
    const footer = createFlow("footer", "footer-story", ["footer"], 120);
    const format = formatWithBodyHeight(90, 160);

    const plan = composePagesDocument(
      [
        {
          key: "table-section",
          format,
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    const table = flowLayout(body).blocks[0]!;
    const bodyFragments = plan.targets.map((target) =>
      target.placements.find((placement) => placement.flowId === body.id)!,
    );
    const tableArtifact = plan.sectionArtifacts.get("table-section");
    if (tableArtifact === undefined) {
      throw new Error("expected the table section artifact");
    }
    expect(table.lines).toHaveLength(0);
    expect(plan.pages).toHaveLength(3);
    expect(bodyFragments.map((fragment) => fragment.sourceRect.height)).toEqual(
      [
        table.grid!.rowOffsets[2],
        table.grid!.rowOffsets[4]! - table.grid!.rowOffsets[2]!,
        table.grid!.rowOffsets[5]! - table.grid!.rowOffsets[4]!,
      ],
    );
    const scene = createCanvasSceneModelForTest([body, header, footer], plan);
    expect(bodyFragments.map((placement) => placement.fragment)).toEqual(
      tableArtifact.bodyFragmentation.fragments.map(
        (fragment) => fragment.layoutFragment,
      ),
    );
    for (const cell of table.grid!.cells) {
      for (const block of cell.blocks) {
        const receipts = scene.sourceOccurrencesByBlockKey.get(block.key) ?? [];
        expect(
          receipts.filter(({ role }) => role === "canonical"),
        ).toHaveLength(block.lines.length);
      }
    }
    expect(
      scene.targets.flatMap((target) =>
        target.placements
          .filter((placement) => placement.flow.id === body.id)
          .flatMap((placement) =>
            placement.layout.blocks.flatMap(
              (block) => block.grid?.cells.map((cell) => cell.source.row) ?? [],
            ),
          ),
      ),
    ).toEqual([0, 1, 2, 3, 4]);
  });

  it("maps a nested forced-break identity to the next row-safe structural boundary", () => {
    const nestedBreakKey = "nested-page-break";
    const body = withNestedStructuralSource(
      createTableFlow("nested-body", "body-story", 3, 120),
      nestedBreakKey,
    );
    const header = createFlow("header", "header-story", ["header"], 120);
    const footer = createFlow("footer", "footer-story", ["footer"], 120);
    const format = formatWithBodyHeight(200, 160);

    const plan = composePagesDocument(
      [
        {
          key: "nested-table-section",
          format,
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
          forcedBreakSourceKeys: new Set([nestedBreakKey]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 220 },
    );

    const table = flowLayout(body).blocks[0]!;
    const firstRowEnd = table.box.marginBox.y + table.grid!.rowOffsets[1]!;
    const bodyFragments = plan.targets.map((target) =>
      target.placements.find((placement) => placement.flowId === body.id)!,
    );
    expect(plan.pages).toHaveLength(2);
    expect(bodyFragments[0]?.sourceRect.y).toBe(table.box.marginBox.y);
    expect(
      bodyFragments[0]!.sourceRect.y + bodyFragments[0]!.sourceRect.height,
    ).toBe(firstRowEnd);
    expect(bodyFragments[1]?.sourceRect.y).toBe(0);
    expect(bodyFragments[1]?.sourceRect.height).toBe(
      table.box.marginBox.height - firstRowEnd,
    );
    const scene = createCanvasSceneModelForTest([body, header, footer], plan);
    const nextBody = scene.targets[1]!.placements.find(
      (placement) => placement.flow.id === body.id,
    )!;
    expect(
      nextBody.layout.blocks[0]?.grid?.cells.map((cell) => cell.source.row),
    ).toEqual([1, 2]);
  });

  it("repeats one section header/footer flow without duplicating source state", () => {
    const body = createFlow(
      "body",
      "body-story",
      Array.from({ length: 12 }, (_, index) => `block-${index}`),
      140,
    );
    const header = createFlow("header", "header-story", ["same header"], 140);
    const footer = createFlow("footer", "footer-story", ["same footer"], 140);
    const format = normalizePageFormat({
      size: { width: 180, height: 150 },
      margins: { top: 25, right: 20, bottom: 25, left: 20 },
      headerDistance: 6,
      footerDistance: 6,
    });
    const plan = composePagesDocument(
      [
        {
          key: "section",
          format,
          bodyFlowId: body.id,
          templates: new Map([
            ["default", { headerFlowId: header.id, footerFlowId: footer.id }],
          ]),
        },
      ],
      [body, header, footer],
      { viewportWidth: 260 },
    );

    expect(plan.pages.length).toBeGreaterThan(2);
    const headerFragments = plan.targets.flatMap((target) =>
      target.placements.filter((placement) => placement.flowId === header.id),
    );
    const footerFragments = plan.targets.flatMap((target) =>
      target.placements.filter((placement) => placement.flowId === footer.id),
    );
    expect(headerFragments).toHaveLength(plan.pages.length);
    expect(footerFragments).toHaveLength(plan.pages.length);
    expect(
      new Set(headerFragments.map((fragment) => fragment.sourceRect.y)),
    ).toEqual(new Set([0]));
    expect(
      new Set(footerFragments.map((fragment) => fragment.sourceRect.y)),
    ).toEqual(new Set([0]));
  });
});
