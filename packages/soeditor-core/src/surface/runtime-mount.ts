import { getExtensionDependencyFromEditor } from "@lexical/extension";
import type { LexicalEditor } from "lexical";

import { SurfaceBridgeExtension } from "../editor/soeditor-extension.js";
import type {
  SurfaceCompositionPublisher,
  SurfaceCompositionStorage,
} from "./composition-source.js";

/** Minimal lifecycle shape required by the editor-owned Surface lease. */
export interface MountedEditorSurface {
  readonly kind: "canvas" | "dom";
  readonly ready: Promise<void>;
  readonly closed: Promise<void>;
  focus?(): void;
  blur?(): void;
  dispose(): void;
}

export interface SurfaceMountDescriptor {
  readonly kind: "canvas" | "dom";
  readonly storage: SurfaceCompositionStorage;
}

export type SurfaceRuntimeFactory<TSurface extends MountedEditorSurface> = (
  composition: SurfaceCompositionPublisher,
  /** Call only after terminal cleanup, before notifying the host. */
  reportTerminalFailure: (failure: unknown) => void,
) => TSurface;

/**
 * Acquire the editor-owned single-Surface lease for a concrete runtime.
 *
 * The lease is held while the factory runs. If the editor is disposed during
 * creation, Core disposes the returned runtime and rejects the mount.
 *
 * Core retains the lease and composition publisher until explicit disposal, a post-cleanup
 * terminal failure report or `closed` settlement. A `ready` rejection alone does not prove that runtime
 * cleanup has completed and therefore does not release ownership.
 */
export function mountEditorSurface<TSurface extends MountedEditorSurface>(
  editor: LexicalEditor,
  descriptor: SurfaceMountDescriptor,
  create: SurfaceRuntimeFactory<TSurface>,
): TSurface {
  return getExtensionDependencyFromEditor(
    editor,
    SurfaceBridgeExtension,
  ).output.mountSurface(descriptor, create);
}
