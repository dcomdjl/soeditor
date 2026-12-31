export type TableDomGestureKind = "resize" | "controls-reorder";

export interface TableDomGestureReceipt {
  readonly kind: TableDomGestureKind;
  readonly pointerId: number;
  readonly revision: number;
}

interface ActiveGesture {
  readonly receipt: TableDomGestureReceipt;
  readonly cancel: () => void;
  readonly cleanup: () => void;
}

export interface TableDomGestureArbiter {
  tryBegin(
    kind: TableDomGestureKind,
    pointerId: number,
    cancel: () => void,
    ownerDocument?: Document,
  ): TableDomGestureReceipt | null;
  isCurrent(receipt: TableDomGestureReceipt): boolean;
  finish(receipt: TableDomGestureReceipt): void;
  cancelActive(): void;
}

/** Pure DOM/data primitive. Editor-scoped ownership is composed one level up. */
export function createTableDomGestureArbiter(): TableDomGestureArbiter {
  let active: ActiveGesture | null = null;
  let revision = 0;
  return Object.freeze({
    tryBegin(
      kind: TableDomGestureKind,
      pointerId: number,
      cancel: () => void,
      ownerDocument?: Document,
    ) {
      if (
        active !== null ||
        !Number.isSafeInteger(pointerId) ||
        pointerId < 0
      ) {
        return null;
      }
      revision += 1;
      const receipt = Object.freeze({ kind, pointerId, revision });
      active = {
        receipt,
        cancel,
        cleanup:
          ownerDocument === undefined
            ? () => {}
            : registerGestureTerminalEvents(ownerDocument, () => {
                const current = active;
                if (current?.receipt !== receipt) {
                  return;
                }
                active = null;
                current.cleanup();
                current.cancel();
              }),
      };
      return receipt;
    },
    isCurrent(receipt: TableDomGestureReceipt) {
      return active?.receipt === receipt;
    },
    finish(receipt: TableDomGestureReceipt) {
      if (active?.receipt === receipt) {
        active.cleanup();
        active = null;
      }
    },
    cancelActive() {
      const current = active;
      active = null;
      current?.cleanup();
      current?.cancel();
    },
  });
}

function registerGestureTerminalEvents(
  ownerDocument: Document,
  cancel: () => void,
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    cancel();
  };
  const onVisibilityChange = () => {
    if (ownerDocument.visibilityState !== "visible") {
      cancel();
    }
  };
  const view = ownerDocument.defaultView;
  ownerDocument.addEventListener("keydown", onKeyDown, true);
  ownerDocument.addEventListener("visibilitychange", onVisibilityChange);
  view?.addEventListener("blur", cancel);
  return () => {
    ownerDocument.removeEventListener("keydown", onKeyDown, true);
    ownerDocument.removeEventListener("visibilitychange", onVisibilityChange);
    view?.removeEventListener("blur", cancel);
  };
}
