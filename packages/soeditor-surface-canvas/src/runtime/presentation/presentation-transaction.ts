import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { runSurfaceCleanupCallbacks } from "./canvas-surface-failure.js";

/**
 * Per-render candidate receipt. It owns only rollback/publication bookkeeping;
 * it is not a Surface state machine and never owns accepted presentation state.
 */
export interface CanvasPresentationTransaction {
  readonly previousAccepted: CanvasPresentationFrame | null;
  publication:
    | { readonly kind: "idle" }
    | { readonly kind: "candidate" }
    | { readonly kind: "publishing" }
    | {
        readonly kind: "published";
        readonly presentation: CanvasPresentationFrame;
      };
  discardCandidateResource: (() => void) | null;
  rollback: "pending" | "complete" | "failed";
}

export function createCanvasPresentationTransaction(
  previousAccepted: CanvasPresentationFrame | null,
): CanvasPresentationTransaction {
  return {
    previousAccepted,
    publication: { kind: "idle" },
    discardCandidateResource: null,
    rollback: "pending",
  };
}

export function rollbackCanvasPresentationTransaction(
  transaction: CanvasPresentationTransaction,
  callbacks: readonly (() => void)[],
): void {
  if (transaction.rollback !== "pending") {
    return;
  }
  // Consume the receipt before cleanup. A cleanup failure may propagate into
  // the outer render catch, which must never invalidate the same candidate a
  // second time.
  transaction.rollback = "complete";
  const cleanupErrors = runSurfaceCleanupCallbacks(callbacks);
  if (cleanupErrors.length > 0) {
    transaction.rollback = "failed";
    throw new AggregateError(cleanupErrors, "Canvas candidate rollback failed");
  }
}

/**
 * A product accepted-artifact hook may synchronously publish a newer frame
 * before the superseded outer hook throws. In that case the outer transaction
 * must not roll back resources that may now belong to the inner publication.
 */
export function isPublishedCanvasPresentationTransactionSuperseded(
  transaction: CanvasPresentationTransaction,
  accepted: CanvasPresentationFrame | null,
  isCurrent: (presentation: CanvasPresentationFrame) => boolean,
): boolean {
  const publication = transaction.publication;
  return (
    publication.kind === "published" &&
    accepted !== null &&
    accepted !== publication.presentation &&
    isCurrent(accepted)
  );
}

type CanvasPresentationTransactionFailureDisposition =
  "superseded" | "recoverable" | "terminal";

/** Classify a candidate failure after any attempted rollback has settled. */
export function classifyCanvasPresentationTransactionFailure(
  transaction: CanvasPresentationTransaction,
  accepted: CanvasPresentationFrame | null,
): CanvasPresentationTransactionFailureDisposition {
  if (transaction.rollback === "failed") {
    return "terminal";
  }
  if (
    transaction.publication.kind !== "published" &&
    accepted !== null &&
    accepted !== transaction.previousAccepted
  ) {
    return "superseded";
  }
  if (transaction.publication.kind === "candidate") {
    return "recoverable";
  }
  return "terminal";
}
