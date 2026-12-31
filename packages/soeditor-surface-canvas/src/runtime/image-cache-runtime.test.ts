import {
  $createHorizontalRuleNode,
  HorizontalRuleExtension,
  HorizontalRuleNode,
  getExtensionDependencyFromEditor,
} from "@lexical/extension";
import { expect, it, vi } from "vitest";
import { $getRoot } from "lexical";

import { createCanvasTestEditor as createEditor } from "../testing.js";
import { defineCanvasNodeAdapter } from "../extension/canvas-node-adapter.js";
import { CanvasSurfaceExtension } from "../extension/canvas-surface-extension.js";
import { attachCanvasSurface } from "../index.js";
import { createDeterministicCanvasAttachOptions } from "../testing.js";
import type { ResolvedCanvasImage } from "./image-cache.js";
import { stubCanvas2d } from "./dom.test-support.js";

const ImageAtomAdapter = defineCanvasNodeAdapter({
  id: "fixture/ImageHorizontalRule",
  node: HorizontalRuleNode,
  editing: "atomic",
  project(node, context) {
    return context.atom(node, {
      visual: [
        {
          kind: "image",
          src: "asset:image",
          alt: "Fixture image",
          width: 16,
          height: 16,
        },
      ],
    });
  },
});

it("fails the Canvas lifecycle when host image cleanup fails", async () => {
  const restoreCanvas2d = stubCanvas2d();
  const editor = createEditor({ extensions: [HorizontalRuleExtension] });
  const unregister = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  ).output.registerNodeAdapter(ImageAtomAdapter);
  editor.update(
    () => {
      $getRoot().clear().append($createHorizontalRuleNode());
    },
    { discrete: true },
  );
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: 320 },
    clientHeight: { value: 240 },
  });
  document.body.append(container);
  const releaseFailure = new Error("host image cleanup failed");
  const options = createDeterministicCanvasAttachOptions({
    attach: {
      async imageLoader() {
        return {
          source: document.createElement("canvas"),
          naturalWidth: 0,
          naturalHeight: 1,
          release() {
            throw releaseFailure;
          },
        };
      },
    },
  });
  const surface = attachCanvasSurface(editor, {
    mode: "canvas",
    container,
    options,
  });

  try {
    await expect(surface.ready).resolves.toBeUndefined();
    await surface.closed;
    expect(surface.getDiagnostics()).toEqual([
      {
        code: "SURFACE_FAILED",
        message: "Canvas image resource cleanup failed",
        diagnosticCode: "SURFACE_RESOURCE_FAILED",
        stage: "resource",
        capability: "image-resource",
      },
    ]);
  } finally {
    surface.dispose();
    unregister();
    editor.dispose();
    options.graphicsProvider.dispose();
    container.remove();
    restoreCanvas2d();
  }
});

it("fails closed when a resolved host image throws during publication", async () => {
  const restoreCanvas2d = stubCanvas2d();
  const editor = createEditor({ extensions: [HorizontalRuleExtension] });
  const unregister = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  ).output.registerNodeAdapter(ImageAtomAdapter);
  editor.update(
    () => {
      $getRoot().clear().append($createHorizontalRuleNode());
    },
    { discrete: true },
  );
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: 320 },
    clientHeight: { value: 240 },
  });
  document.body.append(container);
  const publicationFailure = new Error("host image getter failed");
  const release = vi.fn();
  const options = createDeterministicCanvasAttachOptions({
    attach: {
      async imageLoader() {
        return {
          source: document.createElement("canvas"),
          get naturalWidth(): number {
            throw publicationFailure;
          },
          naturalHeight: 1,
          release,
        };
      },
    },
  });
  const surface = attachCanvasSurface(editor, {
    mode: "canvas",
    container,
    options,
  });

  try {
    await surface.ready;
    await surface.closed;
    expect(release).toHaveBeenCalledOnce();
    expect(surface.getDiagnostics()).toEqual([
      {
        code: "SURFACE_FAILED",
        message: "Canvas image resource publication failed",
        diagnosticCode: "SURFACE_RESOURCE_FAILED",
        stage: "resource",
        capability: "image-resource",
      },
    ]);
    expect(container.childNodes).toHaveLength(0);
  } finally {
    surface.dispose();
    unregister();
    editor.dispose();
    options.graphicsProvider.dispose();
    container.remove();
    restoreCanvas2d();
  }
});

it("reports a stale image release failure after the Surface has closed", async () => {
  const restoreCanvas2d = stubCanvas2d();
  const editor = createEditor({ extensions: [HorizontalRuleExtension] });
  const unregister = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  ).output.registerNodeAdapter(ImageAtomAdapter);
  editor.update(
    () => {
      $getRoot().clear().append($createHorizontalRuleNode());
    },
    { discrete: true },
  );
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: 320 },
    clientHeight: { value: 240 },
  });
  document.body.append(container);
  let resolveLoad!: (value: ResolvedCanvasImage) => void;
  let requestSignal: AbortSignal | undefined;
  const releaseFailure = new Error("stale host image cleanup failed");
  const release = vi.fn(() => {
    throw releaseFailure;
  });
  const observerFailure = new Error("release observer failed");
  const onImageReleaseError = vi.fn(() => {
    throw observerFailure;
  });
  const baseOptions = createDeterministicCanvasAttachOptions({
    attach: {
      imageLoader(request) {
        requestSignal = request.signal;
        return new Promise((resolve) => {
          resolveLoad = resolve;
        });
      },
      onImageReleaseError,
    },
  });
  const options = { ...baseOptions };
  const surface = attachCanvasSurface(editor, {
    mode: "canvas",
    container,
    options,
  });

  try {
    await surface.ready;
    await vi.waitFor(() => {
      expect(resolveLoad).toBeTypeOf("function");
    });

    // Attach options are a captured Surface contract, not a live callback
    // registry that can be replaced after validation.
    (
      options as { onImageReleaseError?: (error: unknown) => void }
    ).onImageReleaseError = vi.fn();
    surface.dispose();
    await surface.closed;
    expect(requestSignal?.aborted).toBe(true);

    resolveLoad({
      source: document.createElement("canvas"),
      naturalWidth: 1,
      naturalHeight: 1,
      release,
    });
    await vi.waitFor(() => {
      expect(onImageReleaseError).toHaveBeenCalledWith(releaseFailure);
    });
    expect(onImageReleaseError).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    surface.dispose();
    unregister();
    editor.dispose();
    options.graphicsProvider.dispose();
    container.remove();
    restoreCanvas2d();
  }
});
