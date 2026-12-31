import { createEditor } from "@soeditor/core";
import { describe, expect, it } from "vitest";

import type { CanvasFrameGeometry } from "../frame.js";
import type { CanvasViewportAuthority } from "./canvas-viewport-authority.js";
import { createCanvasPresentationCandidateReceipt } from "./canvas-presentation-candidate.js";

const GEOMETRY = Object.freeze({
  viewportWidth: 320,
  viewportHeight: 200,
  canvasWidth: 320,
  canvasHeight: 200,
  contentWidth: 280,
  zoom: 1,
  dpr: 1,
  padding: 20,
  lineHeight: 24,
}) satisfies CanvasFrameGeometry;

const PLAN = Object.freeze({
  width: 320,
  height: 200,
  targets: Object.freeze([]),
});

describe("Canvas presentation candidate receipt", () => {
  it("freezes inputs and rejects changed editor or revision authority", () => {
    const editor = createEditor();
    const other = createEditor();
    let revision = 4;
    const viewportAuthority = createViewportAuthority(() => revision);
    const compositionAuthority = Object.freeze({
      sessionId: 0,
      revision: 0,
    });
    const dirtyNodeKeys = new Set(["first"]);
    const receipt = createCanvasPresentationCandidateReceipt({
      editorState: editor.getEditorState(),
      viewportAuthority,
      updateRevision: 8,
      imageRevision: 3,
      fontRevision: 1,
      compositionAuthority,
      dirtyNodeKeys,
      forceFullFlowLayout: false,
    });

    dirtyNodeKeys.add("late");
    expect([...receipt.dirtyNodeKeys]).toEqual(["first"]);
    expect(receipt).toMatchObject({
      geometryRevision: 4,
      updateRevision: 8,
      imageRevision: 3,
      fontRevision: 1,
      forceFullFlowLayout: false,
    });
    expect(
      receipt.isCurrent({
        editorState: editor.getEditorState(),
        updateRevision: 8,
        imageRevision: 3,
        fontRevision: 1,
        compositionAuthority,
        geometry: GEOMETRY,
        plan: PLAN,
      }),
    ).toBe(true);
    expect(
      receipt.isCurrent({
        editorState: other.getEditorState(),
        updateRevision: 8,
        imageRevision: 3,
        fontRevision: 1,
        compositionAuthority,
        geometry: GEOMETRY,
        plan: PLAN,
      }),
    ).toBe(false);

    expect(
      receipt.isCurrent({
        editorState: editor.getEditorState(),
        updateRevision: 9,
        imageRevision: 3,
        fontRevision: 1,
        compositionAuthority,
        geometry: GEOMETRY,
        plan: PLAN,
      }),
    ).toBe(false);
    expect(
      receipt.isCurrent({
        editorState: editor.getEditorState(),
        updateRevision: 8,
        imageRevision: 4,
        fontRevision: 1,
        compositionAuthority,
        geometry: GEOMETRY,
        plan: PLAN,
      }),
    ).toBe(false);

    expect(
      receipt.isCurrent({
        editorState: editor.getEditorState(),
        updateRevision: 8,
        imageRevision: 3,
        fontRevision: 2,
        compositionAuthority,
        geometry: GEOMETRY,
        plan: PLAN,
      }),
    ).toBe(false);

    revision += 1;
    expect(
      receipt.isCurrent({
        editorState: editor.getEditorState(),
        updateRevision: 8,
        imageRevision: 3,
        fontRevision: 1,
        compositionAuthority,
        geometry: GEOMETRY,
        plan: PLAN,
      }),
    ).toBe(false);

    editor.dispose();
    other.dispose();
  });

  it("rejects the same EditorState after composition authority advances", () => {
    const editor = createEditor();
    const viewportAuthority = createViewportAuthority(() => 0);
    const formalIdleAuthority = Object.freeze({
      sessionId: 0,
      revision: 0,
    });
    const receipt = createCanvasPresentationCandidateReceipt({
      editorState: editor.getEditorState(),
      viewportAuthority,
      updateRevision: 0,
      imageRevision: 0,
      fontRevision: 1,
      compositionAuthority: formalIdleAuthority,
      dirtyNodeKeys: new Set(),
      forceFullFlowLayout: false,
    });
    const currentnessInput = {
      editorState: editor.getEditorState(),
      updateRevision: 0,
      imageRevision: 0,
      fontRevision: 1,
      geometry: GEOMETRY,
      plan: PLAN,
    } as const;

    expect(
      receipt.isCurrent({
        ...currentnessInput,
        compositionAuthority: formalIdleAuthority,
      }),
    ).toBe(true);
    expect(
      receipt.isCurrent({
        ...currentnessInput,
        compositionAuthority: Object.freeze({ sessionId: 1, revision: 1 }),
      }),
    ).toBe(false);
    expect(
      receipt.isCurrent({
        ...currentnessInput,
        compositionAuthority: Object.freeze({ sessionId: 0, revision: 0 }),
      }),
    ).toBe(false);

    editor.dispose();
  });
});

function createViewportAuthority(
  revision: () => number,
): CanvasViewportAuthority {
  return Object.freeze({
    viewportWidth: () => GEOMETRY.viewportWidth,
    viewportHeight: () => GEOMETRY.viewportHeight,
    getZoom: () => GEOMETRY.zoom,
    getRevision: revision,
    setZoom: () => false,
    invalidate() {},
    refreshMeasuredViewport: () => false,
    captureGeometry: () => GEOMETRY,
    isGeometryCurrent(
      candidateRevision: number,
      geometry: CanvasFrameGeometry,
    ) {
      return candidateRevision === revision() && geometry === GEOMETRY;
    },
  });
}
