import {
  CanvasSurfaceExtension,
  type CanvasAtomInteractionStyle,
  type CanvasAtomResizeConfig,
  type CanvasAtomResizePayload,
  type CanvasAtomVisual,
  type CanvasBoxStyle,
  type CanvasChromeStyle,
  type CanvasDocumentComposerContribution,
  type CanvasFlowArtifact,
  type CanvasProjectionContext,
  type CanvasSurfaceExtensionOutput,
  type CanvasTextStyle,
  type CanvasVisualFragmentPlacement,
} from "@soeditor/surface-canvas/extension";
import { setDomInlineCaretPartBoundaryTarget } from "@soeditor/surface-dom/extension";

declare const publicInlineCaretPart: HTMLElement;
setDomInlineCaretPartBoundaryTarget(publicInlineCaretPart, {
  nodeKey: "public-attached-boundary",
});

interface PublicComposerSpec {
  readonly revisionSeed: number;
}

interface PublicComposerArtifact {
  readonly revision: number;
}

const publicTextStyle = {
  color: "#0f172a",
  fontWeight: 600,
  // A shaped text-run background remains a SkParagraph concern.
  backgroundColor: "#f8fafc",
} satisfies CanvasTextStyle;
const publicChromeStyle = {
  background: { kind: "solid", color: "#ffffff" },
  border: {
    paint: { kind: "solid", color: "#cbd5e1" },
    width: 1,
    style: "solid",
  },
  borderRadius: 4,
} satisfies CanvasChromeStyle;
const publicBoxStyle = {
  margin: { top: 4, right: 0, bottom: 4, left: 0 },
  padding: 6,
  border: {
    left: {
      paint: { kind: "solid", color: "#64748b" },
      width: 2,
    },
  },
  background: { kind: "solid", color: "#f8fafc" },
  borderRadius: 4,
  overflow: "visible",
} satisfies CanvasBoxStyle;
const publicAtomVisual = {
  kind: "text",
  text: "Public value",
  textStyle: publicTextStyle,
  paintStyle: publicChromeStyle,
} satisfies CanvasAtomVisual;
const invalidPublicTextStyle: CanvasTextStyle = {
  // @ts-expect-error Box borders belong exclusively to CanvasChromeStyle.
  borderColor: "#cbd5e1",
};
const invalidPublicChromeStyle: CanvasChromeStyle = {
  // @ts-expect-error Glyph color belongs exclusively to CanvasTextStyle.
  color: "#0f172a",
};
const invalidLegacyPublicChromeStyle: CanvasChromeStyle = {
  // @ts-expect-error Compact chrome color shorthands were removed; use CanvasPaint.
  backgroundColor: "#ffffff",
};
const invalidPublicBoxStyle: CanvasBoxStyle = {
  // @ts-expect-error backgroundColor is shaped-text style, not box layout paint.
  backgroundColor: "#f8fafc",
};
void [
  publicAtomVisual,
  publicBoxStyle,
  invalidPublicTextStyle,
  invalidPublicChromeStyle,
  invalidLegacyPublicChromeStyle,
  invalidPublicBoxStyle,
];

const publicDocumentComposer = {
  id: "public-contract/document-composer",
  // `never` lets this package-boundary fixture validate the complete
  // contribution shape without importing Core's Lexical peer directly.
  ownerNode: null as never,
  createDocumentSpec(_nodes, _context): PublicComposerSpec {
    return { revisionSeed: 1 };
  },
  compose(input, previous, context) {
    const revision =
      (previous?.revision ?? input.spec.revisionSeed) +
      (context.changedObjectKeys.size > 0 ? 1 : 0);
    return {
      placement: {
        width: context.viewportWidth,
        height: context.viewportHeight,
        targets: [],
      },
      artifact: { revision },
      diagnostics: [
        {
          outputIntegrity: "complete",
          code: "PUBLIC_CONTRACT_DIAGNOSTIC",
          message: `revision ${revision}`,
        },
      ],
    };
  },
} satisfies CanvasDocumentComposerContribution<
  never,
  PublicComposerSpec,
  PublicComposerArtifact
>;

type PublicComposeDiagnostic = ReturnType<
  CanvasDocumentComposerContribution<
    never,
    PublicComposerSpec,
    PublicComposerArtifact
  >["compose"]
>["diagnostics"][number];
// @ts-expect-error A composer must classify each diagnostic before publication.
const unclassifiedDiagnostic: PublicComposeDiagnostic = {
  code: "UNCLASSIFIED",
  message: "missing output classification",
};
void unclassifiedDiagnostic;

const publicDoubleClickPlacement = {
  id: "public-placement",
  flowId: "public-flow",
  fragmentId: "public-fragment",
  selectionActivation: "double-click",
  sourceRect: { x: 0, y: 0, width: 100, height: 20 },
  rect: { x: 0, y: 0, width: 100, height: 20 },
} satisfies CanvasVisualFragmentPlacement;
void publicDoubleClickPlacement;

declare const publicCanvasOutput: CanvasSurfaceExtensionOutput;
const unregisterPublicComposer = publicCanvasOutput.registerDocumentComposer(
  publicDocumentComposer,
);
unregisterPublicComposer();

void CanvasSurfaceExtension;

const publicAtomInteractionStyle: CanvasAtomInteractionStyle = {
  resizeOutlineColor: "#2563eb",
  resizeHandleColor: "#ffffff",
};
declare const publicAtomResizeCommand: CanvasAtomResizeConfig["command"];
const publicAtomResizeConfig: CanvasAtomResizeConfig = {
  command: publicAtomResizeCommand,
  minimumWidth: 24,
  minimumHeight: 24,
  maximumWidth: 4096,
  maximumHeight: 4096,
  preserveAspectRatio: true,
  handleSize: 10,
};
const publicAtomResizePayload: CanvasAtomResizePayload = {
  targetKey: "image-key",
  initialWidth: 320,
  initialHeight: 180,
  width: 640,
  height: 360,
};
void [
  publicAtomInteractionStyle,
  publicAtomResizeConfig,
  publicAtomResizePayload,
];

declare const publicFlow: CanvasFlowArtifact;
void publicFlow.metrics.inlineSize;
void publicFlow.metrics.blockSize;
void publicFlow.metrics.lineHeight;
// @ts-expect-error Raw Core layout is opaque to extension authors.
void publicFlow.layout;

declare const publicProjectionContext: CanvasProjectionContext;
void publicProjectionContext.atom;
void publicProjectionContext.block;
void publicProjectionContext.inline;

// Test-only raw projection contracts are intentionally excluded from the stable Canvas authoring SPI.
// @ts-expect-error Test-only raw atom contract belongs to @soeditor/testing.
import type { CanvasAtom } from "@soeditor/surface-canvas/extension";
// @ts-expect-error Runtime registry type erasure is not a public author API.
import type { AnyCanvasDocumentComposerContribution } from "@soeditor/surface-canvas/extension";
// @ts-expect-error Accepted composer state is Surface runtime internal state.
import type { CanvasAcceptedComposerArtifact } from "@soeditor/surface-canvas/extension";
// @ts-expect-error Raw layout belongs to Render Kernel/testing contracts, not Canvas authoring SPI.
import type { CanvasBlockLayout } from "@soeditor/surface-canvas/extension";
// @ts-expect-error Raw line layout belongs to Render Kernel/testing contracts, not Canvas authoring SPI.
import type { CanvasBlockLine } from "@soeditor/surface-canvas/extension";
// @ts-expect-error Raw document layout belongs to Render Kernel/testing contracts, not Canvas authoring SPI.
import type { CanvasDocumentLayout } from "@soeditor/surface-canvas/extension";
// @ts-expect-error Raw flow layout belongs to Render Kernel/testing contracts, not Canvas authoring SPI.
import type { CanvasFlowLayoutArtifact } from "@soeditor/surface-canvas/extension";
// @ts-expect-error Canvas attach targets belong to @soeditor/surface-canvas.
import type { CanvasAttachTarget } from "@soeditor/surface-canvas/extension";
// @ts-expect-error DOM attach targets belong to @soeditor/surface-dom.
import type { DomAttachTarget } from "@soeditor/surface-canvas/extension";
void (null as unknown as CanvasAtom);
void (null as unknown as AnyCanvasDocumentComposerContribution);
void (null as unknown as CanvasAcceptedComposerArtifact);
void (null as unknown as CanvasBlockLayout);
void (null as unknown as CanvasBlockLine);
void (null as unknown as CanvasDocumentLayout);
void (null as unknown as CanvasFlowLayoutArtifact);
void (null as unknown as CanvasAttachTarget);
void (null as unknown as DomAttachTarget);
