import type { CanvasInlinePresentationSource } from "../../extension/canvas-inline-presentation.js";

/** Surface-lifetime subscriptions; the registry itself is fixed before attach. */
export function registerInlinePresentationSubscriptions(
  sources: readonly CanvasInlinePresentationSource[],
  onChange: () => void,
): () => void {
  let active = true;
  const cleanups: (() => void)[] = [];
  const notify = () => {
    if (active) onChange();
  };
  const release = (): unknown[] => {
    active = false;
    const failures: unknown[] = [];
    while (cleanups.length) {
      try {
        cleanups.pop()!();
      } catch (error) {
        failures.push(error);
      }
    }
    return failures;
  };
  try {
    for (const source of sources) {
      const cleanup = source.subscribe(notify);
      if (typeof cleanup !== "function")
        throw new TypeError(
          `Canvas inline presentation ${source.id} subscribe must return a cleanup function`,
        );
      cleanups.push(cleanup);
    }
  } catch (error) {
    const failures = release();
    if (failures.length)
      throw new AggregateError(
        [error, ...failures],
        "Inline presentation registration and rollback failed",
      );
    throw error;
  }
  return () => {
    if (!active) return;
    const failures = release();
    if (failures.length)
      throw new AggregateError(failures, "Inline presentation cleanup failed");
  };
}
