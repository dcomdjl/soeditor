import { describe, expect, it, vi } from "vitest";

import type { LexicalEditorWithDispose } from "@lexical/extension";

import { createManagedSurfaceFailure } from "../surface/failure.js";
import { createEditor } from "./create-editor.js";
import {
  blurEditorSurface,
  focusEditorSurface,
  getEditorSurfaceSource,
  getSurfaceCompositionSource,
  hasMountedEditorSurface,
  isEditorComposing,
} from "./soeditor-extension.js";
import { createEditor as createLexicalEditor } from "lexical";
import {
  mountEditorSurface,
  type MountedEditorSurface,
} from "../surface/runtime-mount.js";
import type { SurfaceCompositionPublisher } from "../surface/composition-source.js";
import { SurfaceDisposedError } from "../surface/types.js";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
}

interface TestSurface extends MountedEditorSurface {
  readonly runtimeDispose: ReturnType<typeof vi.fn>;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function createTestSurface(
  kind: "canvas" | "dom",
  options: Readonly<{
    closed?: Promise<void>;
    onDispose?: () => void;
    ready?: Promise<void>;
  }> = {},
): TestSurface {
  const runtimeDispose = vi.fn(options.onDispose);
  return {
    kind,
    ready: options.ready ?? Promise.resolve(),
    closed: options.closed ?? new Promise<void>(() => undefined),
    runtimeDispose,
    dispose: runtimeDispose,
  };
}

function mountTestSurface(
  editor: LexicalEditorWithDispose,
  create: (composition: SurfaceCompositionPublisher) => TestSurface,
  kind: "canvas" | "dom" = "canvas",
): TestSurface {
  return mountEditorSurface(editor, { kind, storage: "surface-draft" }, create);
}

describe("SurfaceBridgeExtension mount lease", () => {
  it("publishes a safe terminal cause before a synchronous fallback and ignores late closure", async () => {
    const editor = createEditor();
    const source = getEditorSurfaceSource(editor);
    const closed = createDeferred<void>();
    let fail!: (error: unknown) => void;
    try {
      const surface = mountEditorSurface(
        editor,
        { kind: "canvas", storage: "surface-draft" },
        (_, report) => {
          fail = report;
          return createTestSurface("canvas", { closed: closed.promise });
        },
      );
      await surface.ready;
      fail(
        createManagedSurfaceFailure({
          stage: "ownership",
          diagnosticCode: "SURFACE_OWNERSHIP_LOST",
          safeMessage: "lost",
          cause: new Error("private"),
        }),
      );
      const idle = source.getSnapshot();
      expect(idle).toEqual({
        status: "idle",
        revision: 3,
        termination: {
          reason: "failed",
          sessionId: 1,
          kind: "canvas",
          diagnosticCode: "SURFACE_OWNERSHIP_LOST",
        },
      });
      expect(idle.status === "idle" && Object.isFrozen(idle.termination)).toBe(
        true,
      );
      const next = mountTestSurface(
        editor,
        () => createTestSurface("dom"),
        "dom",
      );
      closed.resolve(undefined);
      await Promise.all([surface.closed, next.ready]);
      surface.dispose();
      expect(source.getSnapshot()).toMatchObject({
        status: "mounted",
        kind: "dom",
        sessionId: 2,
        phase: "ready",
      });
    } finally {
      editor.dispose();
    }
  });

  it("keeps synchronous observers and reentrant mounts on the same session", async () => {
    const editor = createEditor();
    const source = getEditorSurfaceSource(editor);
    const closed = createDeferred<void>();
    const ready = createDeferred<void>();
    const seen: string[] = [];
    const nested = vi.fn(() => createTestSurface("dom"));
    let rejected: unknown;
    let replacement: TestSurface | undefined;
    const unsubscribe = source.subscribe(() => {
      const snapshot = source.getSnapshot();
      const phase = snapshot.status === "mounted" ? snapshot.phase : "idle";
      seen.push(`${phase}:${hasMountedEditorSurface(editor)}`);
      if (snapshot.revision === 1) {
        try {
          mountTestSurface(editor, nested, "dom");
        } catch (error) {
          rejected = error;
        }
      } else if (snapshot.revision === 2) {
        replacement = mountTestSurface(
          editor,
          () => createTestSurface("dom"),
          "dom",
        );
      }
    });
    try {
      const first = mountTestSurface(editor, () =>
        createTestSurface("canvas", {
          ready: ready.promise,
          closed: closed.promise,
        }),
      );
      first.dispose();
      expect(seen).toEqual(["attaching:true", "idle:false", "attaching:true"]);
      expect(rejected).toMatchObject({
        message: expect.stringMatching(/already attached/i),
      });
      expect(nested).not.toHaveBeenCalled();
      expect(replacement).toBeDefined();
      ready.resolve(undefined);
      closed.resolve(undefined);
      await Promise.all([first.ready, first.closed, replacement!.ready]);
      expect(source.getSnapshot()).toMatchObject({
        kind: "dom",
        phase: "ready",
        sessionId: 2,
      });
      expect(seen.slice(3)).toEqual(["ready:true"]);
      replacement!.dispose();
      expect(seen.at(-1)).toBe("idle:false");
    } finally {
      unsubscribe();
      editor.dispose();
    }
  });

  it("cancels before construction if an attaching observer disposes the editor", () => {
    const editor = createEditor();
    const source = getEditorSurfaceSource(editor);
    const factory = vi.fn(() => createTestSurface("canvas"));
    const seen: boolean[] = [];
    source.subscribe(() => {
      seen.push(hasMountedEditorSurface(editor));
      if (source.getSnapshot().status === "mounted") editor.dispose();
    });
    expect(() => mountTestSurface(editor, factory)).toThrow(
      SurfaceDisposedError,
    );
    expect(factory).not.toHaveBeenCalled();
    expect(seen).toEqual([true, false]);
    expect(hasMountedEditorSurface(editor)).toBe(false);
  });

  it("reports the existing mount lease and accepts editors without the optional bridge", () => {
    expect(hasMountedEditorSurface(createLexicalEditor())).toBe(false);
    const editor = createEditor();
    try {
      expect(hasMountedEditorSurface(editor)).toBe(false);
      const surface = mountTestSurface(editor, () =>
        createTestSurface("canvas"),
      );
      expect(hasMountedEditorSurface(editor)).toBe(true);
      surface.dispose();
      expect(hasMountedEditorSurface(editor)).toBe(false);
    } finally {
      editor.dispose();
    }
  });
  it("releases the publisher when the runtime factory throws", () => {
    const editor = createEditor();
    try {
      const failure = new Error("factory failed");
      expect(() =>
        mountTestSurface(editor, () => {
          throw failure;
        }),
      ).toThrow(failure);
      expect(hasMountedEditorSurface(editor)).toBe(false);

      const surface = mountTestSurface(editor, () =>
        createTestSurface("canvas"),
      );
      surface.dispose();
    } finally {
      editor.dispose();
    }
  });

  it("holds the mount lease while the runtime factory is running", () => {
    const editor = createEditor();
    const nestedFactory = vi.fn(() => createTestSurface("dom"));
    try {
      const surface = mountTestSurface(editor, () => {
        expect(hasMountedEditorSurface(editor)).toBe(true);
        expect(() => mountTestSurface(editor, nestedFactory, "dom")).toThrow(
          /already attached/i,
        );
        return createTestSurface("canvas");
      });
      expect(nestedFactory).not.toHaveBeenCalled();
      surface.dispose();
      expect(hasMountedEditorSurface(editor)).toBe(false);
    } finally {
      editor.dispose();
    }
  });

  it.each(["factory", "composition observer"])(
    "cancels a mount when the %s disposes its editor",
    (disposeFrom) => {
      const editor = createEditor();
      const composition = getSurfaceCompositionSource(editor);
      const surface = createTestSurface("canvas");
      let publisher!: SurfaceCompositionPublisher;
      if (disposeFrom === "composition observer") {
        composition.subscribe(() => editor.dispose());
      }

      expect(() =>
        mountTestSurface(editor, (acquiredPublisher) => {
          publisher = acquiredPublisher;
          acquiredPublisher.publish({ preedit: "draft", range: null });
          if (disposeFrom === "factory") {
            editor.dispose();
          }
          return surface;
        }),
      ).toThrow(SurfaceDisposedError);

      expect(hasMountedEditorSurface(editor)).toBe(false);
      expect(surface.runtimeDispose).toHaveBeenCalledTimes(1);
      expect(composition.getSnapshot().status).toBe("idle");
      publisher.publish({ preedit: "stale", range: null });
      expect(composition.getSnapshot().status).toBe("idle");
      surface.dispose();
      editor.dispose();
      expect(surface.runtimeDispose).toHaveBeenCalledTimes(1);
      expect(() =>
        mountTestSurface(editor, () => createTestSurface("canvas")),
      ).toThrow(SurfaceDisposedError);
    },
  );

  it("preserves mount cancellation and cleanup failures without restoring ownership", () => {
    const editor = createEditor();
    const cleanupFailure = new Error("cancelled runtime cleanup failed");
    const surface = createTestSurface("canvas", {
      onDispose: () => {
        throw cleanupFailure;
      },
    });

    let failure: unknown;
    try {
      mountTestSurface(editor, () => {
        editor.dispose();
        return surface;
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([
      expect.any(SurfaceDisposedError),
      cleanupFailure,
    ]);
    expect(hasMountedEditorSurface(editor)).toBe(false);
    expect(surface.runtimeDispose).toHaveBeenCalledTimes(1);
    expect(() => surface.dispose()).not.toThrow();
    expect(() => editor.dispose()).not.toThrow();
    expect(surface.runtimeDispose).toHaveBeenCalledTimes(1);
  });

  it("preserves a factory failure after editor disposal without reopening the lease", () => {
    const editor = createEditor();
    const failure = new Error("factory failed after disposal");
    expect(() =>
      mountTestSurface(editor, () => {
        editor.dispose();
        throw failure;
      }),
    ).toThrow(failure);
    expect(hasMountedEditorSurface(editor)).toBe(false);
    expect(() =>
      mountTestSurface(editor, () => createTestSurface("canvas")),
    ).toThrow(SurfaceDisposedError);
  });

  it("keeps ownership after ready rejects until closed settles", async () => {
    const editor = createEditor();
    const closed = createDeferred<void>();
    const readyFailure = new Error("attach failed");
    const composition = getSurfaceCompositionSource(editor);
    const surface = mountTestSurface(editor, (publisher) => {
      publisher.publish({ preedit: "draft", range: null });
      return createTestSurface("canvas", {
        closed: closed.promise,
        ready: Promise.reject(readyFailure),
      });
    });

    try {
      await expect(surface.ready).rejects.toBe(readyFailure);
      expect(hasMountedEditorSurface(editor)).toBe(true);
      expect(composition.getSnapshot().status).toBe("composing");
      expect(() =>
        mountTestSurface(editor, () => createTestSurface("canvas")),
      ).toThrow(/already attached/i);

      closed.resolve(undefined);
      await surface.closed;
      await Promise.resolve();
      expect(hasMountedEditorSurface(editor)).toBe(false);
      expect(composition.getSnapshot().status).toBe("idle");

      const replacement = mountTestSurface(editor, () =>
        createTestSurface("canvas"),
      );
      replacement.dispose();
    } finally {
      editor.dispose();
    }
  });

  it("rejects duplicate attachment without invoking the second factory", () => {
    const editor = createEditor();
    try {
      const first = mountTestSurface(editor, () => createTestSurface("canvas"));
      const secondFactory = vi.fn(() => createTestSurface("dom"));

      expect(() => mountTestSurface(editor, secondFactory, "dom")).toThrow(
        /already attached/i,
      );
      expect(secondFactory).not.toHaveBeenCalled();

      first.dispose();
    } finally {
      editor.dispose();
    }
  });

  it("finalizes publisher and ownership exactly once on explicit dispose", () => {
    const editor = createEditor();
    try {
      const composition = getSurfaceCompositionSource(editor);
      let publisher!: SurfaceCompositionPublisher;
      const surface = mountTestSurface(editor, (acquiredPublisher) => {
        publisher = acquiredPublisher;
        acquiredPublisher.publish({ preedit: "draft", range: null });
        return createTestSurface("canvas");
      });

      expect(composition.getSnapshot().status).toBe("composing");
      surface.dispose();
      surface.dispose();
      expect(surface.runtimeDispose).toHaveBeenCalledTimes(1);
      expect(composition.getSnapshot().status).toBe("idle");

      publisher.publish({ preedit: "stale", range: null });
      expect(composition.getSnapshot().status).toBe("idle");

      const replacement = mountTestSurface(editor, () =>
        createTestSurface("canvas"),
      );
      replacement.dispose();
    } finally {
      editor.dispose();
    }
  });

  it("finalizes publisher and ownership when runtime disposal throws", () => {
    const editor = createEditor();
    try {
      const composition = getSurfaceCompositionSource(editor);
      const cleanupFailure = new Error("runtime cleanup failed");
      const surface = mountTestSurface(editor, (publisher) => {
        publisher.publish({ preedit: "draft", range: null });
        return createTestSurface("canvas", {
          onDispose: () => {
            throw cleanupFailure;
          },
        });
      });

      expect(() => surface.dispose()).toThrow(cleanupFailure);
      expect(composition.getSnapshot().status).toBe("idle");
      expect(() => surface.dispose()).not.toThrow();
      expect(surface.runtimeDispose).toHaveBeenCalledTimes(1);

      const replacement = mountTestSurface(editor, () =>
        createTestSurface("canvas"),
      );
      replacement.dispose();
    } finally {
      editor.dispose();
    }
  });

  it("finalizes publisher and ownership when closed settles", async () => {
    const editor = createEditor();
    const closed = createDeferred<void>();
    let publisher!: SurfaceCompositionPublisher;
    const surface = mountTestSurface(editor, (acquiredPublisher) => {
      publisher = acquiredPublisher;
      acquiredPublisher.publish({ preedit: "draft", range: null });
      return createTestSurface("canvas", { closed: closed.promise });
    });

    try {
      const composition = getSurfaceCompositionSource(editor);
      closed.resolve(undefined);
      await surface.closed;
      await Promise.resolve();

      expect(surface.runtimeDispose).not.toHaveBeenCalled();
      expect(composition.getSnapshot().status).toBe("idle");
      publisher.publish({ preedit: "stale", range: null });
      expect(composition.getSnapshot().status).toBe("idle");

      const replacement = mountTestSurface(editor, () =>
        createTestSurface("canvas"),
      );
      replacement.dispose();
    } finally {
      editor.dispose();
    }
  });

  it("disposes the active runtime and publisher with the editor", () => {
    const editor = createEditor();
    const composition = getSurfaceCompositionSource(editor);
    const surface = mountTestSurface(editor, (publisher) => {
      publisher.publish({ preedit: "draft", range: null });
      return createTestSurface("canvas");
    });

    editor.dispose();

    expect(surface.runtimeDispose).toHaveBeenCalledTimes(1);
    expect(composition.getSnapshot().status).toBe("idle");
    expect(() => composition.subscribe(() => undefined)).toThrow(
      /editor has been disposed/i,
    );
    expect(() => editor.dispose()).not.toThrow();
  });

  it("publishes EditorSurfaceSource transitions across mount, ready, switch, and dispose", async () => {
    const editor = createEditor();
    const surfaceSource = getEditorSurfaceSource(editor);
    const transitions: string[] = [];
    surfaceSource.subscribe(() => {
      const snap = surfaceSource.getSnapshot();
      transitions.push(
        snap.status === "idle"
          ? `idle:${snap.revision}`
          : `${snap.kind}:${snap.phase}:s${snap.sessionId}:r${snap.revision}`,
      );
    });

    try {
      const ready = createDeferred<void>();
      const canvas = mountTestSurface(
        editor,
        () => createTestSurface("canvas", { ready: ready.promise }),
        "canvas",
      );
      expect(surfaceSource.getSnapshot()).toEqual({
        status: "mounted",
        revision: 1,
        sessionId: 1,
        kind: "canvas",
        phase: "attaching",
      });

      ready.resolve(undefined);
      await canvas.ready;
      expect(surfaceSource.getSnapshot()).toEqual({
        status: "mounted",
        revision: 2,
        sessionId: 1,
        kind: "canvas",
        phase: "ready",
      });

      canvas.dispose();
      expect(surfaceSource.getSnapshot()).toEqual({
        status: "idle",
        revision: 3,
        termination: { reason: "disposed", kind: "canvas", sessionId: 1 },
      });

      const dom = mountTestSurface(
        editor,
        () => createTestSurface("dom"),
        "dom",
      );
      await dom.ready;
      expect(surfaceSource.getSnapshot()).toEqual({
        status: "mounted",
        revision: 5,
        sessionId: 2,
        kind: "dom",
        phase: "ready",
      });
      dom.dispose();

      expect(transitions).toEqual([
        "canvas:attaching:s1:r1",
        "canvas:ready:s1:r2",
        "idle:3",
        "dom:attaching:s2:r4",
        "dom:ready:s2:r5",
        "idle:6",
      ]);
    } finally {
      editor.dispose();
    }
    expect(() => surfaceSource.subscribe(() => undefined)).toThrow(
      /editor has been disposed/i,
    );
  });

  it("forwards focus/blur and composition status safely across headless and mounted surfaces", () => {
    const plain = createLexicalEditor();
    expect(isEditorComposing(plain)).toBe(false);
    expect(focusEditorSurface(plain)).toBe(false);
    expect(blurEditorSurface(plain)).toBe(false);
    expect(getEditorSurfaceSource(plain).getSnapshot()).toEqual({
      status: "idle",
      revision: 0,
    });
    expect(getSurfaceCompositionSource(plain).getSnapshot()).toEqual({
      status: "idle",
      revision: 0,
    });
    getEditorSurfaceSource(plain).subscribe(() => undefined)();
    getSurfaceCompositionSource(plain).subscribe(() => undefined)();

    const editor = createEditor();
    try {
      expect(isEditorComposing(editor)).toBe(false);
      expect(focusEditorSurface(editor)).toBe(false);
      expect(blurEditorSurface(editor)).toBe(false);

      const focusSpy = vi.fn();
      const blurSpy = vi.fn();
      const surface = mountTestSurface(editor, (publisher) => {
        publisher.publish({ preedit: "ni", range: null });
        return {
          ...createTestSurface("canvas"),
          focus: focusSpy,
          blur: blurSpy,
        };
      });
      expect(isEditorComposing(editor)).toBe(true);
      expect(focusEditorSurface(editor)).toBe(true);
      expect(blurEditorSurface(editor)).toBe(true);
      expect(focusSpy).toHaveBeenCalledOnce();
      expect(blurSpy).toHaveBeenCalledOnce();

      surface.dispose();
      expect(isEditorComposing(editor)).toBe(false);
    } finally {
      editor.dispose();
    }
  });
});
