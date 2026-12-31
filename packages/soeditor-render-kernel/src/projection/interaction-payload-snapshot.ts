import { cloneCanvasPlainDataGraph } from "./boundary-budget.js";
import { throwAdapterProjectionError } from "./adapter-projection-boundary.js";

/** Validate an adapter interaction payload and return a frozen copy. */
export function snapshotInteractionPayload(
  payload: unknown,
  adapterId: string,
  sourceKey: string,
  path: string,
): unknown {
  try {
    return cloneCanvasPlainDataGraph(payload, {
      label: `interaction.${path}`,
    });
  } catch (cause) {
    throwAdapterProjectionError(
      adapterId,
      sourceKey,
      cause instanceof Error
        ? cause.message
        : `interaction ${path} must be an immutable data-only DTO`,
      path,
    );
  }
}
