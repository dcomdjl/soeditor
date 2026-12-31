import {
  defineExtension,
  getPeerDependencyFromEditor,
} from "@lexical/extension";
import { HistoryExtension } from "@lexical/history";
import { RichTextExtension } from "@lexical/rich-text";
import type { LexicalEditor } from "lexical";

import { installExceptionSafeEditorDisposeBridge } from "./editor-dispose-bridge.js";
import {
  createSurfaceCompositionStore,
  type SurfaceCompositionSource,
} from "../surface/composition-source.js";
import {
  createEditorSurfaceStore,
  type EditorSurfaceSource,
} from "../surface/surface-source.js";
import type {
  MountedEditorSurface,
  SurfaceMountDescriptor,
  SurfaceRuntimeFactory,
} from "../surface/runtime-mount.js";
import { managedSurfaceDiagnostic } from "../surface/failure.js";
import { SurfaceDisposedError } from "../surface/types.js";

interface SurfaceBridgeExtensionOutput {
  hasMountedSurface(): boolean;
  focusSurface(): boolean;
  blurSurface(): boolean;
  mountSurface<TSurface extends MountedEditorSurface>(
    descriptor: SurfaceMountDescriptor,
    create: SurfaceRuntimeFactory<TSurface>,
  ): TSurface;
  readonly composition: SurfaceCompositionSource;
  readonly surface: EditorSurfaceSource;
}

const controllerDisposers = new WeakMap<
  SurfaceBridgeExtensionOutput,
  () => void
>();

/** Minimal Surface bridge without prescribing rich-text or history policy. */
export const SurfaceBridgeExtension = defineExtension({
  name: "@soeditor/core/SurfaceBridge",
  build(): SurfaceBridgeExtensionOutput {
    return createSurfaceController();
  },
  register(editor, _config, state) {
    const output = state.getOutput();
    installExceptionSafeEditorDisposeBridge(editor, [
      () => disposeSurfaceController(output),
    ]);
    return () => disposeSurfaceController(output);
  },
});

/**
 * Convenience default preset. Advanced applications may install
 * SurfaceBridgeExtension directly and choose their own text/history graph.
 */
export const SoeditorExtension = defineExtension({
  name: "@soeditor/core",
  dependencies: [RichTextExtension, HistoryExtension, SurfaceBridgeExtension],
});

const IDLE_COMPOSITION_SNAPSHOT = Object.freeze({
  status: "idle" as const,
  revision: 0,
});

const IDLE_COMPOSITION_SOURCE: SurfaceCompositionSource = Object.freeze({
  getSnapshot: () => IDLE_COMPOSITION_SNAPSHOT,
  subscribe: () => () => undefined,
});

const IDLE_SURFACE_SNAPSHOT = Object.freeze({
  status: "idle" as const,
  revision: 0,
});

const IDLE_SURFACE_SOURCE: EditorSurfaceSource = Object.freeze({
  getSnapshot: () => IDLE_SURFACE_SNAPSHOT,
  subscribe: () => () => undefined,
});

/**
 * Read the editor-lifetime composition source shared by DOM/Canvas Surface.
 * Editors built without `SurfaceBridgeExtension` receive an inert `idle` source.
 */
export function getSurfaceCompositionSource(
  editor: LexicalEditor,
): SurfaceCompositionSource {
  return (
    getPeerDependencyFromEditor<typeof SurfaceBridgeExtension>(
      editor,
      SurfaceBridgeExtension.name,
    )?.output.composition ?? IDLE_COMPOSITION_SOURCE
  );
}

/**
 * Read the editor-lifetime Surface mount session source.
 * Editors built without `SurfaceBridgeExtension` receive an inert `idle` source.
 */
export function getEditorSurfaceSource(
  editor: LexicalEditor,
): EditorSurfaceSource {
  return (
    getPeerDependencyFromEditor<typeof SurfaceBridgeExtension>(
      editor,
      SurfaceBridgeExtension.name,
    )?.output.surface ?? IDLE_SURFACE_SOURCE
  );
}

/** Read the mount lease, including construction, without requiring the bridge. */
export function hasMountedEditorSurface(editor: LexicalEditor): boolean {
  return (
    getPeerDependencyFromEditor<typeof SurfaceBridgeExtension>(
      editor,
      SurfaceBridgeExtension.name,
    )?.output.hasMountedSurface() ?? false
  );
}

/**
 * True when either Lexical's native DOM root or an attached Surface draft is
 * actively composing. Safe to call on editors without `SurfaceBridgeExtension`.
 */
export function isEditorComposing(editor: LexicalEditor): boolean {
  if (editor.isComposing()) {
    return true;
  }
  return (
    getPeerDependencyFromEditor<typeof SurfaceBridgeExtension>(
      editor,
      SurfaceBridgeExtension.name,
    )?.output.composition.getSnapshot().status === "composing"
  );
}

/**
 * Focus the currently mounted Surface (DOM or Canvas), or a directly attached
 * Lexical DOM root when `SurfaceBridgeExtension` is absent. Returns `false`
 * when no interactive Surface or DOM root is mounted.
 */
export function focusEditorSurface(editor: LexicalEditor): boolean {
  const bridge = getPeerDependencyFromEditor<typeof SurfaceBridgeExtension>(
    editor,
    SurfaceBridgeExtension.name,
  );
  if (bridge !== undefined && bridge.output.hasMountedSurface()) {
    return bridge.output.focusSurface();
  }
  if (editor.getRootElement() !== null) {
    editor.focus();
    return true;
  }
  return false;
}

/**
 * Blur the currently mounted Surface (DOM or Canvas), or a directly attached
 * Lexical DOM root when `SurfaceBridgeExtension` is absent. Never touches
 * global `window.getSelection()` when no DOM root is owned by the editor.
 */
export function blurEditorSurface(editor: LexicalEditor): boolean {
  const bridge = getPeerDependencyFromEditor<typeof SurfaceBridgeExtension>(
    editor,
    SurfaceBridgeExtension.name,
  );
  if (bridge !== undefined && bridge.output.hasMountedSurface()) {
    return bridge.output.blurSurface();
  }
  if (editor.getRootElement() !== null) {
    editor.blur();
    return true;
  }
  return false;
}

function createSurfaceController(): SurfaceBridgeExtensionOutput {
  // The published session owns the lease, including while the factory runs.
  let runtime: MountedEditorSurface | null = null;
  let disposed = false;
  const composition = createSurfaceCompositionStore();
  const surfaceStore = createEditorSurfaceStore();
  const hasMountedSurface = () =>
    surfaceStore.source.getSnapshot().status === "mounted";
  const disposedError = (): SurfaceDisposedError =>
    new SurfaceDisposedError(
      "Cannot attach a surface after the editor has been disposed",
    );

  const mountSurface = <TSurface extends MountedEditorSurface>(
    descriptor: SurfaceMountDescriptor,
    create: SurfaceRuntimeFactory<TSurface>,
  ): TSurface => {
    if (disposed) {
      throw disposedError();
    }
    if (hasMountedSurface()) {
      throw new Error("A surface is already attached; dispose it first");
    }

    const publisher = composition.acquirePublisher(
      descriptor.kind,
      descriptor.storage,
    );
    const sessionId = surfaceStore.beginMount(descriptor.kind);
    const isCurrent = () => {
      const snapshot = surfaceStore.source.getSnapshot();
      return snapshot.status === "mounted" && snapshot.sessionId === sessionId;
    };
    const release = (diagnosticCode?: string): void => {
      publisher.dispose();
      // An idle observer can synchronously mount the next runtime.
      if (!isCurrent()) return;
      runtime = null;
      surfaceStore.release(sessionId, diagnosticCode);
    };

    if (!isCurrent()) {
      release();
      throw disposedError();
    }

    const reportTerminalFailure = (failure: unknown): void => {
      release(managedSurfaceDiagnostic(failure).diagnosticCode);
    };
    let surface: TSurface;
    try {
      surface = create(publisher, reportTerminalFailure);
    } catch (error) {
      reportTerminalFailure(error);
      throw error;
    }

    const disposeSurface = surface.dispose.bind(surface);
    let disposeRequested = false;
    surface.dispose = (): void => {
      if (disposeRequested) {
        return;
      }
      disposeRequested = true;
      try {
        disposeSurface();
      } catch (error) {
        reportTerminalFailure(error);
        throw error;
      } finally {
        release();
      }
    };
    // A ready rejection diagnoses attachment failure, but does not prove that
    // the runtime has completed terminal cleanup. Keep the single-Surface
    // lease until post-cleanup notification, explicit disposal or closure.
    let rejectedCode: string | undefined;
    void surface.ready.then(
      () => surfaceStore.markReady(sessionId),
      (error) => {
        if (!(error instanceof SurfaceDisposedError))
          rejectedCode = managedSurfaceDiagnostic(error).diagnosticCode;
      },
    );
    void surface.closed.then(
      () => release(rejectedCode),
      reportTerminalFailure,
    );

    // Factories and their synchronous observers can dispose the editor. Never
    // publish a runtime returned after its mounting lease was revoked.
    if (!isCurrent()) {
      const cancelled = disposedError();
      try {
        surface.dispose();
      } catch (cleanupError) {
        throw new AggregateError(
          [cancelled, cleanupError],
          "Surface mount and cleanup failed",
          { cause: cancelled },
        );
      }
      throw cancelled;
    }
    runtime = surface;
    return surface;
  };

  const output: SurfaceBridgeExtensionOutput = {
    hasMountedSurface,
    focusSurface(): boolean {
      if (disposed || runtime?.focus === undefined) {
        return false;
      }
      runtime.focus();
      return true;
    },
    blurSurface(): boolean {
      if (disposed || runtime?.blur === undefined) {
        return false;
      }
      runtime.blur();
      return true;
    },
    composition: composition.source,
    surface: surfaceStore.source,
    mountSurface,
  };

  controllerDisposers.set(output, () => {
    if (disposed) {
      return;
    }
    disposed = true;
    try {
      runtime?.dispose();
    } finally {
      runtime = null;
      try {
        composition.dispose();
      } finally {
        surfaceStore.dispose();
        controllerDisposers.delete(output);
      }
    }
  });
  return output;
}

function disposeSurfaceController(output: SurfaceBridgeExtensionOutput): void {
  controllerDisposers.get(output)?.();
}
