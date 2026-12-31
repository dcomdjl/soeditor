import CanvasKitInit from "canvaskit-wasm";
import type { CanvasKit } from "canvaskit-wasm";

import { CanvasKitInitializationError } from "../errors.js";

let canvasKitPromise: Promise<CanvasKit> | undefined;

/**
 * Loads the pinned CanvasKit module once per realm.
 *
 * CanvasKit has no unload operation, so the module intentionally stays
 * resident for the lifetime of the Window/Worker. The first caller's
 * `locateFile` decides where the WASM binary is fetched from; later callers
 * share that module. A failed load is not cached and may be retried.
 */
export function loadCanvasKit(
  locateFile?: (file: string) => string,
): Promise<CanvasKit> {
  canvasKitPromise ??= Promise.resolve()
    .then(() =>
      CanvasKitInit(locateFile === undefined ? undefined : { locateFile }),
    )
    .catch((cause: unknown) => {
      canvasKitPromise = undefined;
      throw new CanvasKitInitializationError(
        "CanvasKit module initialization failed",
        { cause },
      );
    });
  return canvasKitPromise;
}
