import { describe, expect, it, vi } from "vitest";

import type { CanvasPresentationFrame } from "./presentation-frame.js";
import {
  classifyCanvasPresentationTransactionFailure,
  createCanvasPresentationTransaction,
  isPublishedCanvasPresentationTransactionSuperseded,
  rollbackCanvasPresentationTransaction,
} from "./presentation-transaction.js";

function frame(id: string): CanvasPresentationFrame {
  return { id } as unknown as CanvasPresentationFrame;
}

describe("Canvas presentation transaction", () => {
  it("consumes rollback exactly once even when cleanup fails", () => {
    const transaction = createCanvasPresentationTransaction(null);
    transaction.publication = { kind: "candidate" };
    const first = vi.fn(() => {
      throw new Error("cleanup failed");
    });
    const second = vi.fn();

    expect(() =>
      rollbackCanvasPresentationTransaction(transaction, [first, second]),
    ).toThrow(/candidate rollback failed/i);
    expect(transaction.rollback).toBe("failed");
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    expect(() =>
      rollbackCanvasPresentationTransaction(transaction, [first, second]),
    ).not.toThrow();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("distinguishes recoverable, irreversible and superseded failures", () => {
    const previous = frame("previous");
    const candidate = createCanvasPresentationTransaction(previous);
    candidate.publication = { kind: "candidate" };

    expect(
      classifyCanvasPresentationTransactionFailure(candidate, previous),
    ).toBe("recoverable");

    candidate.publication = { kind: "publishing" };
    expect(
      classifyCanvasPresentationTransactionFailure(candidate, previous),
    ).toBe("terminal");

    const superseded = createCanvasPresentationTransaction(previous);
    superseded.publication = { kind: "candidate" };
    expect(
      classifyCanvasPresentationTransactionFailure(superseded, frame("newer")),
    ).toBe("superseded");
  });

  it("detects a newer accepted frame after this transaction published", () => {
    const previous = frame("previous");
    const published = frame("published");
    const newer = frame("newer");
    const transaction = createCanvasPresentationTransaction(previous);
    transaction.publication = { kind: "published", presentation: published };

    expect(
      isPublishedCanvasPresentationTransactionSuperseded(
        transaction,
        newer,
        (candidate) => candidate === newer,
      ),
    ).toBe(true);
    expect(
      isPublishedCanvasPresentationTransactionSuperseded(
        transaction,
        published,
        () => true,
      ),
    ).toBe(false);
  });
});
