import { ElementNode } from "lexical";
import { describe, expect, it, vi } from "vitest";

import type { CanvasDocumentComposeContext } from "@soeditor/render-kernel";
import {
  CanvasDocumentComposerValidationError,
  createCanvasCompositionSession,
  type CanvasCompositionSession,
} from "./composition-session.js";
import type { CanvasDocumentComposerContribution } from "./types.js";

interface TestArtifact {
  readonly revision: number;
}

function context(): CanvasDocumentComposeContext {
  return Object.freeze({
    viewportWidth: 320,
    viewportHeight: 240,
    preferredTargetBlockSize: 512,
    changedObjectKeys: new Set<string>(),
    intrinsicChangedObjectKeys: new Set<string>(),
    fragmentFlow() {
      throw new Error("not used by composition session tests");
    },
    fragmentLinearFlow() {
      throw new Error("not used by composition session tests");
    },
  });
}

function composer(
  id: string,
  compose: (
    previous: TestArtifact | null,
  ) => Readonly<{ artifact: TestArtifact }>,
  onAcceptedArtifact?: (artifact: TestArtifact | null) => void,
): CanvasDocumentComposerContribution<ElementNode, null, TestArtifact> {
  return Object.freeze({
    id,
    ownerNode: ElementNode,
    createDocumentSpec: () => null,
    ...(onAcceptedArtifact === undefined ? {} : { onAcceptedArtifact }),
    compose(
      _input: Readonly<{ spec: null; flows: readonly never[] }>,
      previous: TestArtifact | null,
    ) {
      const value = compose(previous);
      return Object.freeze({
        placement: Object.freeze({
          width: 320,
          height: 240,
          targets: Object.freeze([]),
        }),
        artifact: value.artifact,
        diagnostics: Object.freeze([]),
      });
    },
  });
}

function derive(
  session: CanvasCompositionSession,
  contribution: CanvasDocumentComposerContribution<
    ElementNode,
    null,
    TestArtifact
  >,
  lane: "formal" | "draft" = "formal",
) {
  return session.derive(
    contribution,
    Object.freeze({ spec: null, flows: Object.freeze([]) }),
    context(),
    lane,
  );
}

describe("Canvas composition accepted artifact session", () => {
  it("passes only the last explicitly accepted artifact to the same composer", () => {
    const seen: Array<TestArtifact | null> = [];
    const contribution = composer("pages", (previous) => {
      seen.push(previous);
      return {
        artifact: Object.freeze({
          revision: (previous?.revision ?? 0) + 1,
        }),
      };
    });
    const session = createCanvasCompositionSession();

    const first = derive(session, contribution);
    expect(seen).toEqual([null]);
    expect(session.getAccepted()).toBeNull();
    expect(session.accept(first)).toBe(true);

    const second = derive(session, contribution);
    expect(seen).toEqual([null, { revision: 1 }]);
    expect(session.accept(second)).toBe(true);
    expect(session.getAccepted()).toEqual({
      composerId: "pages",
      value: { revision: 2 },
      diagnostics: [],
    });
  });

  it("never accepts an IME draft artifact", () => {
    const contribution = composer("pages", (previous) => ({
      artifact: Object.freeze({
        revision: (previous?.revision ?? 0) + 1,
      }),
    }));
    const session = createCanvasCompositionSession();
    const formal = derive(session, contribution);
    expect(session.accept(formal)).toBe(true);

    const draft = derive(session, contribution, "draft");
    expect(session.accept(draft)).toBe(false);
    expect(session.getAccepted()).toEqual({
      composerId: "pages",
      value: { revision: 1 },
      diagnostics: [],
    });
  });

  it("discards a stale candidate after authority invalidation", () => {
    const contribution = composer("pages", () => ({
      artifact: Object.freeze({ revision: 1 }),
    }));
    const session = createCanvasCompositionSession();
    const stale = derive(session, contribution);

    session.invalidateCandidates();

    expect(session.accept(stale)).toBe(false);
    expect(session.getAccepted()).toBeNull();
  });

  it("discards an older formal candidate derived in the same generation", () => {
    const contribution = composer("pages", (previous) => ({
      artifact: Object.freeze({
        revision: (previous?.revision ?? 0) + 1,
      }),
    }));
    const session = createCanvasCompositionSession();
    const older = derive(session, contribution);
    const latest = derive(session, contribution);

    expect(session.accept(older)).toBe(false);
    expect(session.accept(latest)).toBe(true);
  });

  it("publishes only a newly accepted latest formal artifact", () => {
    const onAcceptedArtifact = vi.fn();
    const contribution = composer(
      "pages",
      (previous) => ({
        artifact: Object.freeze({
          revision: (previous?.revision ?? 0) + 1,
        }),
      }),
      onAcceptedArtifact,
    );
    const session = createCanvasCompositionSession();
    const stale = derive(session, contribution);
    const latest = derive(session, contribution);
    const draft = derive(session, contribution, "draft");

    expect(onAcceptedArtifact).not.toHaveBeenCalled();
    expect(session.accept(stale)).toBe(false);
    expect(session.accept(draft)).toBe(false);
    expect(onAcceptedArtifact).not.toHaveBeenCalled();

    expect(session.accept(latest)).toBe(true);
    expect(onAcceptedArtifact).toHaveBeenCalledTimes(1);
    expect(onAcceptedArtifact).toHaveBeenLastCalledWith({ revision: 1 });

    expect(session.accept(latest)).toBe(false);
    expect(onAcceptedArtifact).toHaveBeenCalledTimes(1);
  });

  it("clears the old owner before publishing a switched composer", () => {
    const events: string[] = [];
    const session = createCanvasCompositionSession();
    const pages = composer(
      "pages",
      () => ({ artifact: Object.freeze({ revision: 7 }) }),
      (artifact) => {
        expect(session.getAccepted()?.composerId).toBe(
          artifact === null ? "continuous" : "pages",
        );
        events.push(`pages:${artifact?.revision ?? "null"}`);
      },
    );
    const continuous = composer(
      "continuous",
      () => ({ artifact: Object.freeze({ revision: 11 }) }),
      (artifact) => {
        expect(session.getAccepted()?.composerId).toBe("continuous");
        events.push(`continuous:${artifact?.revision ?? "null"}`);
      },
    );

    expect(session.accept(derive(session, pages))).toBe(true);
    events.length = 0;

    expect(session.accept(derive(session, continuous))).toBe(true);

    expect(events).toEqual(["pages:null", "continuous:11"]);
  });

  it("updates the same owner without an intermediate null publication", () => {
    const onAcceptedArtifact = vi.fn();
    const contribution = composer(
      "pages",
      (previous) => ({
        artifact: Object.freeze({
          revision: (previous?.revision ?? 0) + 1,
        }),
      }),
      onAcceptedArtifact,
    );
    const session = createCanvasCompositionSession();

    expect(session.accept(derive(session, contribution))).toBe(true);
    expect(session.accept(derive(session, contribution))).toBe(true);

    expect(onAcceptedArtifact.mock.calls).toEqual([
      [{ revision: 1 }],
      [{ revision: 2 }],
    ]);
  });

  it("does not pass an artifact across different composer identities", () => {
    const pages = composer("pages", () => ({
      artifact: Object.freeze({ revision: 7 }),
    }));
    const continuousCompose = vi.fn((previous: TestArtifact | null) => ({
      artifact: Object.freeze({
        revision: previous?.revision ?? 0,
      }),
    }));
    const continuous = composer("continuous", continuousCompose);
    const session = createCanvasCompositionSession();
    expect(session.accept(derive(session, pages))).toBe(true);

    const next = derive(session, continuous);

    expect(continuousCompose).toHaveBeenCalledWith(null);
    expect(session.accept(next)).toBe(true);
    expect(session.getAccepted()?.composerId).toBe("continuous");
  });

  it("does not use a matching diagnostic id as composer identity", () => {
    const first = composer("shared-id", () => ({
      artifact: Object.freeze({ revision: 7 }),
    }));
    const secondCompose = vi.fn((previous: TestArtifact | null) => ({
      artifact: Object.freeze({
        revision: previous?.revision ?? 0,
      }),
    }));
    const second = composer("shared-id", secondCompose);
    const session = createCanvasCompositionSession();
    expect(session.accept(derive(session, first))).toBe(true);

    const next = derive(session, second);

    expect(secondCompose).toHaveBeenCalledWith(null);
    expect(session.accept(next)).toBe(true);
    expect(session.getAccepted()).toMatchObject({
      composerId: "shared-id",
      value: { revision: 0 },
    });
  });

  it("rejects candidates created by another composition session", () => {
    const contribution = composer("pages", () => ({
      artifact: Object.freeze({ revision: 1 }),
    }));
    const source = createCanvasCompositionSession();
    const destination = createCanvasCompositionSession();

    expect(destination.accept(derive(source, contribution))).toBe(false);
    expect(destination.getAccepted()).toBeNull();
  });

  it("owns validated diagnostics with the accepted candidate", () => {
    const diagnostic = {
      code: "COMPOSE_NOTE",
      outputIntegrity: "complete" as const,
      message: "original",
    };
    const diagnostics = [diagnostic];
    const contribution = Object.freeze({
      id: "pages",
      ownerNode: ElementNode,
      createDocumentSpec: () => null,
      compose() {
        return {
          placement: {
            width: 320,
            height: 240,
            targets: [],
          },
          artifact: Object.freeze({ revision: 1 }),
          diagnostics,
        };
      },
    }) satisfies CanvasDocumentComposerContribution<
      ElementNode,
      null,
      TestArtifact
    >;
    const session = createCanvasCompositionSession();
    const candidate = derive(session, contribution);

    diagnostic.message = "mutated";
    diagnostics.push({
      code: "LATE",
      message: "late mutation",
      outputIntegrity: "complete",
    });

    expect(session.accept(candidate)).toBe(true);
    expect(session.getAccepted()?.diagnostics).toEqual([
      {
        code: "COMPOSE_NOTE",
        message: "original",
        outputIntegrity: "complete",
      },
    ]);
    expect(Object.isFrozen(session.getAccepted()?.diagnostics)).toBe(true);
    expect(() =>
      (session.getAccepted()?.diagnostics as unknown as unknown[]).push({}),
    ).toThrow(TypeError);
  });

  it("preserves an opaque artifact identity without inspecting it", () => {
    let internalGetterReads = 0;
    const artifact = Object.defineProperty({ revision: 1 }, "productOwned", {
      enumerable: true,
      get() {
        internalGetterReads += 1;
        throw new Error("Core must not inspect opaque artifact internals");
      },
    }) as TestArtifact;
    const contribution = Object.freeze({
      id: "opaque-artifact",
      ownerNode: ElementNode,
      createDocumentSpec: () => null,
      compose() {
        return {
          placement: {
            width: 100,
            height: 100,
            targets: [
              {
                id: "page:1",
                rect: { x: 0, y: 0, width: 100, height: 100 },
                placements: [],
              },
            ],
          },
          artifact,
          diagnostics: [],
        };
      },
    }) satisfies CanvasDocumentComposerContribution<
      ElementNode,
      null,
      TestArtifact
    >;
    const candidate = derive(createCanvasCompositionSession(), contribution);

    expect(candidate.value.artifact).toBe(artifact);
    expect(candidate.value.placement.targets[0]).toMatchObject({
      id: "page:1",
      rect: { width: 100 },
    });
    expect(internalGetterReads).toBe(0);
  });

  it("fails closed on invalid target appearance recipes", () => {
    const deriveAppearance = (appearance: Record<string, unknown>) =>
      derive(
        createCanvasCompositionSession(),
        Object.freeze({
          id: "target-appearance",
          ownerNode: ElementNode,
          createDocumentSpec: () => null,
          compose: () => ({
            placement: {
              width: 100,
              height: 100,
              targets: [
                {
                  id: "page:1",
                  rect: { x: 0, y: 0, width: 100, height: 100 },
                  placements: [],
                  appearance,
                },
              ],
            },
            artifact: { revision: 1 },
            diagnostics: [],
          }),
        }) as unknown as CanvasDocumentComposerContribution<
          ElementNode,
          null,
          TestArtifact
        >,
      );
    const decoration = {
      rect: { x: 10, y: 20, width: 12, height: 1 },
      color: "#c0c0c0",
    };
    expect(() =>
      deriveAppearance({
        background: "  WHITE ",
        border: { color: "#0f172a", width: 1.5 },
        boxShadows: [{ color: "#000", offsetX: 0, offsetY: 1, blurRadius: 4 }],
        decorations: [{ ...decoration, layer: "foreground", opacity: 0.4 }],
      }),
    ).not.toThrow();
    for (const [appearance, message] of [
      [{ boxShadow: "0 1px 4px #000" }, /unsupported properties: boxShadow/i],
      [
        {
          decorations: [
            { ...decoration, rect: { ...decoration.rect, width: -1 } },
          ],
        },
        /non-negative coordinates and size/,
      ],
      [
        { decorations: [{ ...decoration, color: "url(example)" }] },
        /color token/,
      ],
      [{ decorations: [{ ...decoration, opacity: 2 }] }, /opacity/],
      [{ decorations: [{ ...decoration, layer: "invalid" }] }, /layer/],
      [{ border: { color: "#0f172a", width: 0 } }, /border width/i],

      [{ border: { color: "not-a-color", width: 1 } }, /color token/],
    ] as const) {
      expect(() => deriveAppearance(appearance)).toThrow(message);
      expect(() => deriveAppearance(appearance)).toThrow(
        expect.objectContaining({
          code: "INVALID_CANVAS_DOCUMENT_COMPOSITION",
          property: "placement",
        }),
      );
    }
  });

  it("rejects candidate accessors, unknown plan fields, and oversized strings", () => {
    const session = createCanvasCompositionSession();
    let accessorReads = 0;
    const accessorCandidate = Object.defineProperties(
      {},
      {
        placement: {
          enumerable: true,
          get() {
            accessorReads += 1;
            return { width: 0, height: 0, targets: [] };
          },
        },
        artifact: { enumerable: true, value: { revision: 1 } },
        diagnostics: { enumerable: true, value: [] },
      },
    );
    const invalidContribution = Object.freeze({
      id: "invalid-candidate",
      ownerNode: ElementNode,
      createDocumentSpec: () => null,
      compose: () => accessorCandidate as never,
    }) satisfies CanvasDocumentComposerContribution<
      ElementNode,
      null,
      TestArtifact
    >;
    expect(() => derive(session, invalidContribution)).toThrow(
      CanvasDocumentComposerValidationError,
    );
    expect(accessorReads).toBe(0);

    const unknownFieldContribution = Object.freeze({
      id: "unknown-plan-field",
      ownerNode: ElementNode,
      createDocumentSpec: () => null,
      compose: () => ({
        placement: {
          width: 1,
          height: 1,
          targets: [
            {
              id: "target",
              rect: { x: 0, y: 0, width: 1, height: 1 },
              placements: [],
              productDebugState: "must-not-cross",
            },
          ],
        },
        artifact: { revision: 1 },
        diagnostics: [],
      }),
    }) satisfies CanvasDocumentComposerContribution<
      ElementNode,
      null,
      TestArtifact
    >;
    expect(() => derive(session, unknownFieldContribution)).toThrow(
      /unsupported properties: productDebugState/i,
    );
  });

  it("retains the accepted artifact when a later candidate fails validation", () => {
    let valid = true;
    const contribution = Object.freeze({
      id: "recoverable-validation",
      ownerNode: ElementNode,
      createDocumentSpec: () => null,
      compose() {
        return {
          placement: valid
            ? { width: 1, height: 1, targets: [] }
            : { width: -1, height: 1, targets: [] },
          artifact: Object.freeze({ revision: valid ? 1 : 2 }),
          diagnostics: [],
        };
      },
    }) satisfies CanvasDocumentComposerContribution<
      ElementNode,
      null,
      TestArtifact
    >;
    const session = createCanvasCompositionSession();
    expect(session.accept(derive(session, contribution))).toBe(true);
    const accepted = session.getAccepted();

    valid = false;
    expect(() => derive(session, contribution)).toThrow(
      CanvasDocumentComposerValidationError,
    );
    expect(session.getAccepted()).toBe(accepted);
    expect(session.getAccepted()?.value).toEqual({ revision: 1 });
  });

  it.each([undefined, "unverified", true])(
    "rejects unclassified output integrity %s",
    (outputIntegrity) => {
      const contribution = {
        ...composer("pages", () => ({
          artifact: Object.freeze({ revision: 1 }),
        })),
        compose() {
          return {
            placement: { width: 320, height: 240, targets: [] },
            artifact: { revision: 1 },
            diagnostics: [
              {
                code: "NOTE",
                message: "unclassified",
                outputIntegrity: outputIntegrity as never,
              },
            ],
          };
        },
      };
      expect(() =>
        derive(createCanvasCompositionSession(), contribution),
      ).toThrow(/invalid diagnostic/i);
    },
  );

  it("rejects diagnostic codes that could carry document content", () => {
    const base = composer("pages", () => ({
      artifact: Object.freeze({ revision: 1 }),
    }));
    const contribution = Object.freeze({
      ...base,
      compose() {
        return Object.freeze({
          placement: Object.freeze({
            width: 320,
            height: 240,
            targets: Object.freeze([]),
          }),
          artifact: Object.freeze({ revision: 1 }),
          diagnostics: Object.freeze([
            Object.freeze({
              outputIntegrity: "complete" as const,
              code: "user text or https://example.test/private",
              message: "not publicly trusted",
            }),
          ]),
        });
      },
    }) satisfies CanvasDocumentComposerContribution<
      ElementNode,
      null,
      TestArtifact
    >;

    expect(() =>
      derive(createCanvasCompositionSession(), contribution),
    ).toThrow(/invalid diagnostic/i);
  });

  it("rejects a candidate invalidated by re-entrant composition", () => {
    const session = createCanvasCompositionSession();
    const contribution = composer("pages", () => {
      session.invalidateCandidates();
      return { artifact: Object.freeze({ revision: 1 }) };
    });

    const reentrant = derive(session, contribution);

    expect(session.accept(reentrant)).toBe(false);
    expect(session.getAccepted()).toBeNull();
  });

  it("reset clears the accepted artifact", () => {
    const onAcceptedArtifact = vi.fn();
    const contribution = composer(
      "pages",
      () => ({
        artifact: Object.freeze({ revision: 1 }),
      }),
      onAcceptedArtifact,
    );
    const session = createCanvasCompositionSession();
    expect(session.accept(derive(session, contribution))).toBe(true);
    onAcceptedArtifact.mockClear();

    session.reset();

    expect(session.getAccepted()).toBeNull();
    expect(onAcceptedArtifact).toHaveBeenCalledExactlyOnceWith(null);
    session.reset();
    expect(onAcceptedArtifact).toHaveBeenCalledTimes(1);
  });

  it("commits one accepted owner before aggregating lifecycle hook errors", () => {
    const oldHookError = new Error("old owner cleanup failed");
    const nextHookError = new Error("next owner publish failed");
    const oldHook = vi.fn((artifact: TestArtifact | null) => {
      if (artifact === null) {
        throw oldHookError;
      }
    });
    const nextHook = vi.fn(() => {
      throw nextHookError;
    });
    const session = createCanvasCompositionSession();
    const pages = composer(
      "pages",
      () => ({ artifact: Object.freeze({ revision: 1 }) }),
      oldHook,
    );
    const continuous = composer(
      "continuous",
      () => ({ artifact: Object.freeze({ revision: 2 }) }),
      nextHook,
    );
    expect(session.accept(derive(session, pages))).toBe(true);

    let failure: unknown;
    try {
      session.accept(derive(session, continuous));
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([
      oldHookError,
      nextHookError,
    ]);
    expect(session.getAccepted()).toMatchObject({
      composerId: "continuous",
      value: { revision: 2 },
    });
    expect(oldHook).toHaveBeenLastCalledWith(null);
    expect(nextHook).toHaveBeenLastCalledWith({ revision: 2 });
  });

  it("clears accepted state even if its reset lifecycle hook fails", () => {
    const resetError = new Error("reset observer failed");
    const onAcceptedArtifact = vi.fn((artifact: TestArtifact | null) => {
      if (artifact === null) {
        throw resetError;
      }
    });
    const contribution = composer(
      "pages",
      () => ({ artifact: Object.freeze({ revision: 1 }) }),
      onAcceptedArtifact,
    );
    const session = createCanvasCompositionSession();
    expect(session.accept(derive(session, contribution))).toBe(true);

    expect(() => session.reset()).toThrow(AggregateError);
    expect(session.getAccepted()).toBeNull();
    expect(onAcceptedArtifact).toHaveBeenLastCalledWith(null);
  });
});
