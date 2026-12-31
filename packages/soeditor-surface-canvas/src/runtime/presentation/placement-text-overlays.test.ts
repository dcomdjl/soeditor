import { describe, expect, it } from "vitest";

import {
  createParagraphArtifactStore,
  canvasScenePlacementAddressKey,
} from "@soeditor/render-kernel";
import type {
  TextStyleSpec,
  BlockAtomLayout,
  BlockLayout,
  CanvasSceneModel,
} from "@soeditor/render-kernel";
import {
  createCanvasFlowArtifactForTest,
  createDeterministicCanvasGraphicsProvider,
} from "../../testing.js";
import { derivePlacementTextOverlayFrame } from "./placement-text-overlays.js";

const textStyle: TextStyleSpec = Object.freeze({
  fontFamilies: Object.freeze(["Overlay Test"]),
  fontSize: 12,
});

describe("placement text overlays", () => {
  it("derives one formal SkParagraph identity from placement, atom, text and style", () => {
    const provider = createDeterministicCanvasGraphicsProvider({
      unitWidth: 6,
    });
    const store = createParagraphArtifactStore(provider.fontRevision);
    const scene = sceneWithReplacement(textAtom(), "7");
    let frame: ReturnType<typeof derivePlacementTextOverlayFrame> | undefined;
    const candidate = store.derive(
      provider.fontRevision,
      "formal",
      (context) => {
        frame = derivePlacementTextOverlayFrame(scene, provider, context);
      },
    );
    expect(frame).toBeDefined();
    const resource = candidate.resources[0]!;
    expect(resource.key).toContain("page-1");
    expect(resource.key).toContain("page-field");
    expect(resource.key).toContain("7");
    expect(resource.key).toContain("Overlay Test");
    expect(resource.key).toContain('\\"textDirection\\":\\"rtl\\"');
    expect(resource.key).toContain('\\"textAlign\\":\\"end\\"');

    const placement = scene.targets[0]!.placements[0]!;
    const overlays = frame!.byPlacementAddressKey.get(
      canvasScenePlacementAddressKey(placement.address),
    );
    expect(overlays).toHaveLength(1);
    expect(overlays?.[0]).toMatchObject({
      atomKey: "page-field",
      x: 12,
      bounds: { x: 12, y: 20, width: 40, height: 20 },
    });
    expect(overlays?.[0]?.paragraph.sourceText).toBe("7");
    expect(store.accept(candidate)).toBe(true);

    const paragraph = overlays![0]!.paragraph;
    frame!.dispose();
    expect(paragraph.disposed).toBe(true);
    store.dispose();
    provider.dispose();
  });

  it("fails before paint when a placement replacement targets a non-text visual", () => {
    const provider = createDeterministicCanvasGraphicsProvider();
    const store = createParagraphArtifactStore(provider.fontRevision);
    expect(() =>
      store.derive(provider.fontRevision, "formal", (context) => {
        derivePlacementTextOverlayFrame(
          sceneWithReplacement(imageAtom(), "invalid"),
          provider,
          context,
        );
      }),
    ).toThrow(/exactly one text visual/i);
    store.dispose();
    provider.dispose();
  });
});

function textAtom(): BlockAtomLayout {
  return {
    key: "page-field",
    start: 0,
    end: 4,
    rect: { x: 12, y: 20, width: 40, height: 20 },
    visualOrigin: { x: 12, y: 20 },
    visualLayout: {
      width: 40,
      height: 20,
      parts: [
        {
          kind: "text",
          source: {
            kind: "text",
            text: "8888",
            width: 40,
            height: 20,
          },
          rect: { x: 0, y: 0, width: 40, height: 20 },
          textStyle,
          paragraphStyle: {
            textAlign: "start",
            textDirection: "rtl",
            maxLines: 1,
          },
        },
      ],
    },
  } as unknown as BlockAtomLayout;
}

function imageAtom(): BlockAtomLayout {
  return {
    ...textAtom(),
    visualLayout: {
      width: 40,
      height: 20,
      parts: [
        {
          kind: "image",
          source: {
            kind: "image",
            src: "/image.png",
            alt: "image",
            width: 40,
            height: 20,
          },
          rect: { x: 0, y: 0, width: 40, height: 20 },
        },
      ],
    },
  } as unknown as BlockAtomLayout;
}

function sceneWithReplacement(
  atom: BlockAtomLayout,
  text: string,
): CanvasSceneModel {
  const block = {
    key: "block",
    atomRuns: [atom],
  } as unknown as BlockLayout;
  const layout = {
    width: 100,
    height: 100,
    lineHeight: 20,
    blocks: [block],
  } as unknown as import("@soeditor/render-kernel").FlowLayoutArtifact;
  return {
    targets: [
      {
        placements: [
          {
            address: {
              targetId: "page-target",
              placementId: "page-1",
              fragmentId: "fragment-1",
              flowId: "body",
              sourceRect: { x: 0, y: 0, width: 100, height: 100 },
            },
            placement: {
              id: "page-1",
              flowId: "body",
              fragmentId: "fragment-1",
              sourceRect: { x: 0, y: 0, width: 100, height: 100 },
              rect: { x: 0, y: 0, width: 100, height: 100 },
              textReplacements: [
                { atomKey: "page-field", text, alignment: "end" },
              ],
            },
            layout,
            flow: createCanvasFlowArtifactForTest({
              id: "body",
              layout,
            }),
          },
        ],
      },
    ],
  } as unknown as CanvasSceneModel;
}
