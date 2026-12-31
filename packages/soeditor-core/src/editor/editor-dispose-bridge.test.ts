import { describe, expect, it, vi } from "vitest";

import type { LexicalEditorWithDispose } from "@lexical/extension";
import type { LexicalEditor } from "lexical";

import { installExceptionSafeEditorDisposeBridge } from "./editor-dispose-bridge.js";

function createDisposableEditor(upstream: () => void): LexicalEditor {
  const editor = {
    dispose: upstream,
    [Symbol.dispose]: upstream,
  } as unknown as LexicalEditorWithDispose;
  return editor as unknown as LexicalEditor;
}

describe("editor disposal compatibility bridge", () => {
  it("installs one wrapper and runs later batches in reverse registration order", () => {
    const calls: string[] = [];
    const editor = createDisposableEditor(() => calls.push("upstream"));

    installExceptionSafeEditorDisposeBridge(editor, [
      () => calls.push("first-a"),
      () => calls.push("first-b"),
    ]);
    const firstDispose = (editor as unknown as LexicalEditorWithDispose)
      .dispose;

    installExceptionSafeEditorDisposeBridge(editor, [
      () => calls.push("second-a"),
      () => calls.push("second-b"),
    ]);

    const disposableEditor = editor as unknown as LexicalEditorWithDispose;
    expect(disposableEditor.dispose).toBe(firstDispose);
    expect(disposableEditor[Symbol.dispose]).toBe(firstDispose);

    disposableEditor.dispose();

    expect(calls).toEqual([
      "second-a",
      "second-b",
      "first-a",
      "first-b",
      "upstream",
    ]);
  });

  it("continues all Core pre-cleanups and upstream disposal after a cleanup throws", () => {
    const first = vi.fn(() => {
      throw new Error("first cleanup failed");
    });
    const second = vi.fn();
    const upstream = vi.fn();
    const editor = createDisposableEditor(upstream);

    installExceptionSafeEditorDisposeBridge(editor, [first, second]);

    expect(() =>
      (editor as unknown as LexicalEditorWithDispose).dispose(),
    ).toThrow(/first cleanup failed/i);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(upstream).toHaveBeenCalledTimes(1);

    expect(() =>
      (editor as unknown as LexicalEditorWithDispose).dispose(),
    ).not.toThrow();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("aggregates multiple failures without skipping upstream disposal", () => {
    const firstError = new Error("first");
    const secondError = new Error("second");
    const upstreamError = new Error("upstream");
    const editor = createDisposableEditor(() => {
      throw upstreamError;
    });

    installExceptionSafeEditorDisposeBridge(editor, [
      () => {
        throw firstError;
      },
      () => {
        throw secondError;
      },
    ]);

    let thrown: unknown;
    try {
      (editor as unknown as LexicalEditorWithDispose)[Symbol.dispose]();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors).toEqual([
      firstError,
      secondError,
      upstreamError,
    ]);
  });

  it("aggregates failures across batches in execution order and remains idempotent", () => {
    const firstBatchError = new Error("first batch");
    const secondBatchError = new Error("second batch");
    const upstreamError = new Error("upstream");
    const editor = createDisposableEditor(() => {
      throw upstreamError;
    });

    installExceptionSafeEditorDisposeBridge(editor, [
      () => {
        throw firstBatchError;
      },
    ]);
    installExceptionSafeEditorDisposeBridge(editor, [
      () => {
        throw secondBatchError;
      },
    ]);

    let thrown: unknown;
    try {
      (editor as unknown as LexicalEditorWithDispose).dispose();
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors).toEqual([
      secondBatchError,
      firstBatchError,
      upstreamError,
    ]);
    expect(() =>
      (editor as unknown as LexicalEditorWithDispose)[Symbol.dispose](),
    ).not.toThrow();
  });
});
