import {
  createManagedSurfaceFailure,
  type createSurfaceLifecycle,
} from "@soeditor/core/surface";
import type { createCanvasVisualTargetHost } from "./target-host.js";

/**
 * Check the owned shell and resources, allowing unrelated siblings.
 * A missing or reordered resource is a terminal Surface failure.
 */
export function createCanvasSurfaceOwnership(deps: {
  readonly container: HTMLElement;
  readonly host: HTMLElement;
  readonly targetHost: ReturnType<typeof createCanvasVisualTargetHost>;
  readonly lifecycle: ReturnType<typeof createSurfaceLifecycle>;
}) {
  const { container, host, targetHost, lifecycle } = deps;
  const doc = container.ownerDocument;
  const hasHostOwnership = (): boolean =>
    container.isConnected &&
    container.ownerDocument === doc &&
    host.parentNode === container &&
    targetHost.hasOwnership();
  const retainHostOwnership = (): boolean => {
    if (hasHostOwnership()) {
      return true;
    }
    lifecycle.fail(
      createManagedSurfaceFailure({
        diagnosticCode: "SURFACE_OWNERSHIP_LOST",
        stage: "ownership",
        safeMessage:
          "Canvas surface lost ownership of its container or host subtree",
        cause: new Error(
          "Canvas surface lost ownership of its connected container/host subtree",
        ),
        capability: "surface-ownership",
      }),
    );
    return false;
  };
  const assertOwnedAndUsable = (): void => {
    lifecycle.assertUsable();
    if (!retainHostOwnership()) {
      lifecycle.assertUsable();
    }
  };
  return { hasHostOwnership, retainHostOwnership, assertOwnedAndUsable };
}
