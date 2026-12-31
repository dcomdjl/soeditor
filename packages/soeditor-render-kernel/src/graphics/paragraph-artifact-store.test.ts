import { describe, expect, it, vi } from "vitest";

import { GraphicsDisposedError } from "./errors.js";
import { createParagraphArtifactStore } from "./paragraph-artifact-store.js";
import type {
  ParagraphArtifact,
  ParagraphArtifactBuildContext,
  ParagraphArtifactCandidate,
  ParagraphHit,
  ParagraphRange,
  RasterSurface,
} from "./types.js";

describe("paragraph artifact store", () => {
  it("accepts formal resources, reuses them explicitly and releases only dropped artifacts", () => {
    const store = createParagraphArtifactStore(1);
    const firstArtifact = new FakeParagraphArtifact("first", 1);
    const first = store.derive(1, "formal", (context) => {
      context.create("block:a", "a@1", () => firstArtifact);
    });

    expect(store.accept(first)).toBe(true);
    expect(store.getAccepted()?.get("block:a")?.artifact).toBe(firstArtifact);

    const secondArtifact = new FakeParagraphArtifact("second", 1);
    const second = store.derive(1, "formal", (context) => {
      expect(context.reuse("block:a", "a@1")).toBe(firstArtifact);
      expect(context.reuse("block:missing", "missing@1")).toBeNull();
      context.create("block:b", "b@1", () => secondArtifact);
    });
    expect(store.accept(second)).toBe(true);
    expect(firstArtifact.disposeCount).toBe(0);
    expect(secondArtifact.disposeCount).toBe(0);

    const third = store.derive(1, "formal", (context) => {
      expect(context.reuse("block:b", "b@1")).toBe(secondArtifact);
    });
    expect(store.accept(third)).toBe(true);
    expect(firstArtifact.disposeCount).toBe(1);
    expect(secondArtifact.disposeCount).toBe(0);

    store.dispose();
    expect(secondArtifact.disposeCount).toBe(1);
  });

  it("disposes stale and failed candidate resources without touching accepted reuse", () => {
    const store = createParagraphArtifactStore(1);
    const acceptedArtifact = new FakeParagraphArtifact("accepted", 1);
    const acceptedCandidate = store.derive(1, "formal", (context) => {
      context.create("accepted", "accepted@1", () => acceptedArtifact);
    });
    expect(store.accept(acceptedCandidate)).toBe(true);

    const staleArtifact = new FakeParagraphArtifact("stale", 1);
    const stale = store.derive(1, "formal", (context) => {
      context.reuse("accepted", "accepted@1");
      context.create("stale", "stale@1", () => staleArtifact);
    });
    const failedArtifact = new FakeParagraphArtifact("failed", 1);

    expect(() =>
      store.derive(1, "formal", (context) => {
        context.reuse("accepted", "accepted@1");
        context.create("failed", "failed@1", () => failedArtifact);
        throw new Error("layout failed");
      }),
    ).toThrow("layout failed");

    expect(staleArtifact.disposeCount).toBe(1);
    expect(failedArtifact.disposeCount).toBe(1);
    expect(acceptedArtifact.disposeCount).toBe(0);
    expect(store.accept(stale)).toBe(false);
    expect(staleArtifact.disposeCount).toBe(1);

    const paintFailureArtifact = new FakeParagraphArtifact("paint-failure", 1);
    const paintFailure = store.derive(1, "formal", (context) => {
      context.reuse("accepted", "accepted@1");
      context.create(
        "paint-failure",
        "paint-failure@1",
        () => paintFailureArtifact,
      );
    });
    store.discard(paintFailure);
    expect(paintFailureArtifact.disposeCount).toBe(1);
    expect(acceptedArtifact.disposeCount).toBe(0);
  });

  it("retains draft artifacts through a frame lease until the frame is superseded", () => {
    const store = createParagraphArtifactStore(1);
    const oldFormalArtifact = new FakeParagraphArtifact("old-formal", 1);
    const oldFormal = store.derive(1, "formal", (context) => {
      context.create("block:a", "a@1", () => oldFormalArtifact);
    });
    expect(store.accept(oldFormal)).toBe(true);

    const nextFormalArtifact = new FakeParagraphArtifact("next-formal", 1);
    const nextFormal = store.derive(1, "formal", (context) => {
      context.create("block:a", "a@2", () => nextFormalArtifact);
    });
    const draftArtifact = new FakeParagraphArtifact("draft", 1);
    const draft = store.derive(1, "draft", (context) => {
      expect(context.reuse("block:a", "a@1")).toBe(oldFormalArtifact);
      context.create("composition", "draft@1", () => draftArtifact);
    });

    // Publication order: paint while both candidates are pending, accept the
    // formal reuse baseline, then transfer draft resources to the frame lease.
    expect(store.accept(nextFormal)).toBe(true);
    const lease = store.acquireFrameLease(draft);
    expect(lease).not.toBeNull();
    expect(store.getFrameLease()).toBe(lease);

    // Replacing accepted formal state must not break the still-presented draft.
    expect(oldFormalArtifact.disposeCount).toBe(0);
    expect(draftArtifact.disposeCount).toBe(0);
    expect(nextFormalArtifact.disposeCount).toBe(0);

    store.releaseFrameLease();
    expect(lease?.released).toBe(true);
    expect(oldFormalArtifact.disposeCount).toBe(1);
    expect(draftArtifact.disposeCount).toBe(1);
    expect(nextFormalArtifact.disposeCount).toBe(0);
  });

  it("atomically replaces one ephemeral frame lease with the next", () => {
    const store = createParagraphArtifactStore(1);
    const formalArtifact = new FakeParagraphArtifact("formal", 1);
    const formal = store.derive(1, "formal", (context) => {
      context.create("formal", "formal@1", () => formalArtifact);
    });
    expect(store.accept(formal)).toBe(true);

    const firstDraftArtifact = new FakeParagraphArtifact("draft-1", 1);
    const firstDraft = store.derive(1, "draft", (context) => {
      context.reuse("formal", "formal@1");
      context.create("draft", "draft@1", () => firstDraftArtifact);
    });
    const firstLease = store.acquireFrameLease(firstDraft);
    expect(firstLease).not.toBeNull();

    const secondDraftArtifact = new FakeParagraphArtifact("draft-2", 1);
    const secondDraft = store.derive(1, "draft", (context) => {
      context.reuse("formal", "formal@1");
      context.create("draft", "draft@2", () => secondDraftArtifact);
    });
    const secondLease = store.acquireFrameLease(secondDraft);

    expect(secondLease).not.toBeNull();
    expect(firstLease?.released).toBe(true);
    expect(firstDraftArtifact.disposeCount).toBe(1);
    expect(formalArtifact.disposeCount).toBe(0);
    expect(secondDraftArtifact.disposeCount).toBe(0);

    secondLease?.release();
    expect(secondDraftArtifact.disposeCount).toBe(1);
    expect(formalArtifact.disposeCount).toBe(0);
  });

  it("discards an unleased draft and never promotes it to accepted state", () => {
    const store = createParagraphArtifactStore(1);
    const formalArtifact = new FakeParagraphArtifact("formal", 1);
    const formal = store.derive(1, "formal", (context) => {
      context.create("formal", "formal@1", () => formalArtifact);
    });
    expect(store.accept(formal)).toBe(true);

    const draftArtifact = new FakeParagraphArtifact("draft", 1);
    const draft = store.derive(1, "draft", (context) => {
      context.create("draft", "draft@1", () => draftArtifact);
    });

    expect(store.accept(draft)).toBe(false);
    expect(draftArtifact.disposeCount).toBe(1);
    expect(store.getAccepted()?.get("formal")?.artifact).toBe(formalArtifact);
    expect(formalArtifact.disposeCount).toBe(0);
  });

  it("refuses to lease a draft when its formal frame was not accepted", () => {
    const store = createParagraphArtifactStore(1);
    const acceptedArtifact = new FakeParagraphArtifact("accepted", 1);
    const accepted = store.derive(1, "formal", (context) => {
      context.create("accepted", "accepted@1", () => acceptedArtifact);
    });
    expect(store.accept(accepted)).toBe(true);

    const rejectedFormalArtifact = new FakeParagraphArtifact("rejected", 1);
    const rejectedFormal = store.derive(1, "formal", (context) => {
      context.create("formal", "formal@2", () => rejectedFormalArtifact);
    });
    const draftArtifact = new FakeParagraphArtifact("draft", 1);
    const draft = store.derive(1, "draft", (context) => {
      context.create("draft", "draft@2", () => draftArtifact);
    });

    store.discard(rejectedFormal);
    expect(store.acquireFrameLease(draft)).toBeNull();
    expect(rejectedFormalArtifact.disposeCount).toBe(1);
    expect(draftArtifact.disposeCount).toBe(1);
    expect(acceptedArtifact.disposeCount).toBe(0);
  });

  it("keeps the prior presentation alive across a failed font update without reusing its glyphs", () => {
    const store = createParagraphArtifactStore(1);
    const first = new FakeParagraphArtifact("first", 1);
    const draft = new FakeParagraphArtifact("draft", 1);
    expect(
      store.accept(
        store.derive(1, "formal", (context) => {
          context.create("body", "key", () => first);
        }),
      ),
    ).toBe(true);
    const lease = store.acquireFrameLease(
      store.derive(1, "draft", (context) => {
        context.create("draft", "draft", () => draft);
      }),
    );
    const failed = new FakeParagraphArtifact("failed", 2);
    expect(() =>
      store.derive(2, "formal", (context) => {
        expect(context.previousAccepted).toBeNull();
        expect(context.reuse("body", "key")).toBeNull();
        context.create("body", "key", () => failed);
        throw new Error("missing glyph");
      }),
    ).toThrow("missing glyph");
    store.invalidateCandidates();
    expect(failed.disposeCount).toBe(1);
    expect(first.disposeCount).toBe(0);
    expect(draft.disposeCount).toBe(0);
    expect(lease?.released).toBe(false);
    expect(
      store.acquireFrameLease(store.derive(2, "draft", () => {})),
    ).toBeNull();
    const next = new FakeParagraphArtifact("next", 3);
    const candidate = store.derive(3, "formal", (context) => {
      context.create("body", "key", () => next);
    });
    expect(first.disposeCount).toBe(0);
    expect(store.accept(candidate)).toBe(true);
    expect(first.disposeCount).toBe(1);
    expect(draft.disposeCount).toBe(0);
    store.releaseFrameLease();
    expect(draft.disposeCount).toBe(1);
    store.dispose();
    expect(next.disposeCount).toBe(1);
  });

  it("invalidates accepted, pending and leased resources on font revision changes", () => {
    const store = createParagraphArtifactStore(1);
    const acceptedArtifact = new FakeParagraphArtifact("accepted", 1);
    const formal = store.derive(1, "formal", (context) => {
      context.create("formal", "formal@1", () => acceptedArtifact);
    });
    expect(store.accept(formal)).toBe(true);

    const draftArtifact = new FakeParagraphArtifact("draft", 1);
    const draft = store.derive(1, "draft", (context) => {
      context.create("draft", "draft@1", () => draftArtifact);
    });
    const lease = store.acquireFrameLease(draft);
    const pendingArtifact = new FakeParagraphArtifact("pending", 1);
    store.derive(1, "draft", (context) => {
      context.create("pending", "pending@1", () => pendingArtifact);
    });

    store.setFontRevision(2);

    expect(store.fontRevision).toBe(2);
    expect(store.getAccepted()).toBeNull();
    expect(store.getFrameLease()).toBeNull();
    expect(lease?.released).toBe(true);
    expect(acceptedArtifact.disposeCount).toBe(1);
    expect(draftArtifact.disposeCount).toBe(1);
    expect(pendingArtifact.disposeCount).toBe(1);

    const wrongRevision = new FakeParagraphArtifact("wrong", 1);
    expect(() =>
      store.derive(2, "formal", (context) => {
        context.create("wrong", "wrong@1", () => wrongRevision);
      }),
    ).toThrow("expected 2");
    expect(wrongRevision.disposeCount).toBe(1);
  });

  it("retains unaffected accepted resources when advanceFontRevision invalidates a subset of keys", () => {
    const store = createParagraphArtifactStore(1);
    const keepArtifact = new FakeParagraphArtifact("keep", 1);
    const rebuildArtifact = new FakeParagraphArtifact("rebuild", 1);
    const formal = store.derive(1, "formal", (context) => {
      context.create("keep", "keep@stable", () => keepArtifact);
      context.create("rebuild", "rebuild@1", () => rebuildArtifact);
    });
    expect(store.accept(formal)).toBe(true);

    store.advanceFontRevision?.(2, new Set(["rebuild"]));

    expect(store.fontRevision).toBe(2);
    expect(rebuildArtifact.disposeCount).toBe(1);
    expect(keepArtifact.disposeCount).toBe(0);
    expect(store.getAccepted()?.fontRevision).toBe(2);
    expect(store.getAccepted()?.get("keep")?.artifact).toBe(keepArtifact);
    expect(store.getAccepted()?.get("rebuild")).toBeUndefined();

    const rebuiltArtifact = new FakeParagraphArtifact("rebuild-v2", 2);
    let reusedKeep: unknown = null;
    const next = store.derive(2, "formal", (context) => {
      reusedKeep = context.reuse("keep", "keep@stable");
      context.create("rebuild", "rebuild@2", () => rebuiltArtifact);
    });
    expect(reusedKeep).toBe(keepArtifact);
    expect(store.accept(next)).toBe(true);
    expect(keepArtifact.disposeCount).toBe(0);
    expect(rebuiltArtifact.disposeCount).toBe(0);

    store.dispose();
    expect(keepArtifact.disposeCount).toBe(1);
    expect(rebuiltArtifact.disposeCount).toBe(1);
  });

  it("does not dispose an accepted artifact passed incorrectly to create", () => {
    const store = createParagraphArtifactStore(1);
    const acceptedArtifact = new FakeParagraphArtifact("accepted", 1);
    const formal = store.derive(1, "formal", (context) => {
      context.create("accepted", "accepted@1", () => acceptedArtifact);
    });
    expect(store.accept(formal)).toBe(true);

    expect(() =>
      store.derive(1, "formal", (context) => {
        context.create("alias", "alias@1", () => acceptedArtifact);
      }),
    ).toThrow("already store-managed");
    expect(acceptedArtifact.disposeCount).toBe(0);
    expect(store.getAccepted()?.get("accepted")?.artifact).toBe(
      acceptedArtifact,
    );
  });

  it("resets and disposes deterministically", () => {
    const store = createParagraphArtifactStore(1);
    const artifact = new FakeParagraphArtifact("accepted", 1);
    const formal = store.derive(1, "formal", (context) => {
      context.create("accepted", "accepted@1", () => artifact);
    });
    expect(store.accept(formal)).toBe(true);

    store.reset();
    expect(artifact.disposeCount).toBe(1);
    expect(store.getAccepted()).toBeNull();

    store.dispose();
    store.dispose();
    expect(() => store.getAccepted()).toThrow(GraphicsDisposedError);
    expect(() => store.derive(1, "formal", () => {})).toThrow(
      GraphicsDisposedError,
    );
  });

  it.each(["dispose", "reset", "invalidateCandidates"] as const)(
    "rejects resources returned after a factory calls %s",
    (action) => {
      const store = createParagraphArtifactStore(1);
      const registered = new FakeParagraphArtifact("registered", 1);
      const returned = new FakeParagraphArtifact("returned", 1);
      const disposeRegistered = vi.spyOn(registered, "dispose");
      const disposeReturned = vi.spyOn(returned, "dispose");

      expect(() =>
        store.derive(1, "formal", (context) => {
          context.create("registered", "registered@1", () => registered);
          context.create("returned", "returned@1", () => {
            store[action]();
            return returned;
          });
        }),
      ).toThrow(
        action === "dispose"
          ? GraphicsDisposedError
          : "candidate build is no longer current",
      );

      expect(disposeRegistered).toHaveBeenCalledExactlyOnceWith();
      expect(disposeReturned).toHaveBeenCalledExactlyOnceWith();
      if (action !== "dispose") {
        const recovery = store.derive(1, "formal", () => {});
        expect(store.accept(recovery)).toBe(true);
      }
      store.dispose();
      expect(disposeRegistered).toHaveBeenCalledExactlyOnceWith();
      expect(disposeReturned).toHaveBeenCalledExactlyOnceWith();
    },
  );

  it("rejects invalidation after the final resource and preserves accepted and leased artifacts", () => {
    const store = createParagraphArtifactStore(1);
    const acceptedArtifact = new FakeParagraphArtifact("accepted", 1);
    const formal = store.derive(1, "formal", (context) => {
      context.create("accepted", "accepted@1", () => acceptedArtifact);
    });
    expect(store.accept(formal)).toBe(true);
    const draftArtifact = new FakeParagraphArtifact("draft", 1);
    const draft = store.derive(1, "draft", (context) => {
      context.create("draft", "draft@1", () => draftArtifact);
    });
    const lease = store.acquireFrameLease(draft);
    const invalidated = new FakeParagraphArtifact("invalidated", 1);
    const disposeInvalidated = vi.spyOn(invalidated, "dispose");

    expect(() =>
      store.derive(1, "formal", (context) => {
        context.reuse("accepted", "accepted@1");
        context.create("invalidated", "invalidated@1", () => invalidated);
        store.invalidateCandidates();
      }),
    ).toThrow("candidate build is no longer current");

    expect(disposeInvalidated).toHaveBeenCalledExactlyOnceWith();
    expect(acceptedArtifact.disposed).toBe(false);
    expect(draftArtifact.disposed).toBe(false);
    expect(store.getFrameLease()).toBe(lease);
    expect(lease?.released).toBe(false);
    store.dispose();
    expect(disposeInvalidated).toHaveBeenCalledExactlyOnceWith();
  });

  it("derives a new draft from the accepted baseline after invalidating a newer formal attempt", () => {
    const store = createParagraphArtifactStore(1);
    const acceptedArtifact = new FakeParagraphArtifact("accepted", 1);
    const accepted = store.derive(1, "formal", (context) => {
      context.create("paragraph", "accepted@1", () => acceptedArtifact);
    });
    expect(store.accept(accepted)).toBe(true);
    const pendingArtifact = new FakeParagraphArtifact("pending", 1);
    const pending = store.derive(1, "formal", (context) => {
      context.create("paragraph", "pending@1", () => pendingArtifact);
    });

    store.invalidateCandidates();

    expect(store.accept(pending)).toBe(false);
    expect(pendingArtifact.disposeCount).toBe(1);
    const draft = store.derive(1, "draft", (context) => {
      expect(context.reuse("paragraph", "accepted@1")).toBe(acceptedArtifact);
    });
    const lease = store.acquireFrameLease(draft);
    expect(lease?.get("paragraph")?.artifact).toBe(acceptedArtifact);
    expect(acceptedArtifact.disposed).toBe(false);
    store.dispose();
  });

  it.each(["formal", "draft"] as const)(
    "rejects an outer build superseded by a nested %s build",
    (lane) => {
      const store = createParagraphArtifactStore(1);
      const baseline = store.derive(1, "formal", () => {});
      expect(store.accept(baseline)).toBe(true);
      const outer = new FakeParagraphArtifact("outer", 1);
      const nestedArtifact = new FakeParagraphArtifact("nested", 1);
      const returned = new FakeParagraphArtifact("returned", 1);
      const disposeOuter = vi.spyOn(outer, "dispose");
      let nested: ParagraphArtifactCandidate | undefined;

      expect(() =>
        store.derive(1, lane, (context) => {
          context.create("outer", "outer@1", () => outer);
          context.create("returned", "returned@1", () => {
            nested = store.derive(1, lane, (inner) => {
              inner.create("nested", "nested@1", () => nestedArtifact);
            });
            return returned;
          });
        }),
      ).toThrow("candidate build is no longer current");

      expect(disposeOuter).toHaveBeenCalledExactlyOnceWith();
      expect(returned.disposeCount).toBe(1);
      expect(nestedArtifact.disposed).toBe(false);
      expect(nested).toBeDefined();
      if (lane === "formal") {
        expect(store.accept(nested!)).toBe(true);
      } else {
        expect(store.acquireFrameLease(nested!)).not.toBeNull();
      }
      store.dispose();
      expect(disposeOuter).toHaveBeenCalledExactlyOnceWith();
      expect(nestedArtifact.disposeCount).toBe(1);
    },
  );

  it("keeps in-progress resources alive when releasing a previous draft", () => {
    const store = createParagraphArtifactStore(1);
    const formal = store.derive(1, "formal", () => {});
    store.accept(formal);
    const draftArtifact = new FakeParagraphArtifact("draft", 1);
    const draft = store.derive(1, "draft", (context) => {
      context.create("draft", "draft@1", () => draftArtifact);
    });
    store.acquireFrameLease(draft);
    const nextArtifact = new FakeParagraphArtifact("next", 1);

    const next = store.derive(1, "formal", (context) => {
      context.create("next", "next@1", () => nextArtifact);
      store.releaseFrameLease();
      expect(nextArtifact.disposed).toBe(false);
    });

    expect(draftArtifact.disposed).toBe(true);
    expect(store.accept(next)).toBe(true);
    expect(nextArtifact.disposed).toBe(false);
    store.dispose();
    expect(nextArtifact.disposeCount).toBe(1);
  });

  it.each(["reset", "dispose"] as const)(
    "does not report acceptance after retiring an old artifact calls %s",
    (action) => {
      const store = createParagraphArtifactStore(1);
      const previousArtifact = new FakeParagraphArtifact("previous", 1);
      const previous = store.derive(1, "formal", (context) => {
        context.create("paragraph", "previous@1", () => previousArtifact);
      });
      store.accept(previous);
      const nextArtifact = new FakeParagraphArtifact("next", 1);
      const next = store.derive(1, "formal", (context) => {
        context.create("paragraph", "next@1", () => nextArtifact);
      });
      const disposePrevious = vi
        .spyOn(previousArtifact, "dispose")
        .mockImplementation(() => {
          FakeParagraphArtifact.prototype.dispose.call(previousArtifact);
          store[action]();
        });

      expect(store.accept(next)).toBe(false);
      expect(disposePrevious).toHaveBeenCalledExactlyOnceWith();
      expect(nextArtifact.disposeCount).toBe(1);
      store.dispose();
    },
  );

  it("does not report acceptance when disposal accepts a newer snapshot", () => {
    const store = createParagraphArtifactStore(1);
    const previousArtifact = new FakeParagraphArtifact("previous", 1);
    const previous = store.derive(1, "formal", (context) => {
      context.create("paragraph", "previous@1", () => previousArtifact);
    });
    store.accept(previous);
    const nextArtifact = new FakeParagraphArtifact("next", 1);
    const next = store.derive(1, "formal", (context) => {
      context.create("paragraph", "next@1", () => nextArtifact);
    });
    const replacementArtifact = new FakeParagraphArtifact("replacement", 1);
    vi.spyOn(previousArtifact, "dispose").mockImplementation(() => {
      FakeParagraphArtifact.prototype.dispose.call(previousArtifact);
      const replacement = store.derive(1, "formal", (context) => {
        context.create("paragraph", "replacement@1", () => replacementArtifact);
      });
      expect(store.accept(replacement)).toBe(true);
    });

    expect(store.accept(next)).toBe(false);
    expect(store.getAccepted()?.get("paragraph")?.artifact).toBe(
      replacementArtifact,
    );
    expect(nextArtifact.disposeCount).toBe(1);
    expect(replacementArtifact.disposed).toBe(false);
    store.dispose();
  });

  it.each(["reset", "dispose"] as const)(
    "does not return a frame lease after retiring the previous draft calls %s",
    (action) => {
      const store = createParagraphArtifactStore(1);
      store.accept(store.derive(1, "formal", () => {}));
      const previousArtifact = new FakeParagraphArtifact("previous", 1);
      const previous = store.derive(1, "draft", (context) => {
        context.create("draft", "previous@1", () => previousArtifact);
      });
      const previousLease = store.acquireFrameLease(previous);
      const nextArtifact = new FakeParagraphArtifact("next", 1);
      const next = store.derive(1, "draft", (context) => {
        context.create("draft", "next@1", () => nextArtifact);
      });
      const disposePrevious = vi
        .spyOn(previousArtifact, "dispose")
        .mockImplementation(() => {
          FakeParagraphArtifact.prototype.dispose.call(previousArtifact);
          store[action]();
        });

      expect(store.acquireFrameLease(next)).toBeNull();
      expect(previousLease?.released).toBe(true);
      expect(disposePrevious).toHaveBeenCalledExactlyOnceWith();
      expect(nextArtifact.disposeCount).toBe(1);
      store.dispose();
    },
  );

  it("does not return a frame lease superseded during disposal", () => {
    const store = createParagraphArtifactStore(1);
    store.accept(store.derive(1, "formal", () => {}));
    const previousArtifact = new FakeParagraphArtifact("previous", 1);
    const previous = store.derive(1, "draft", (context) => {
      context.create("draft", "previous@1", () => previousArtifact);
    });
    store.acquireFrameLease(previous);
    const nextArtifact = new FakeParagraphArtifact("next", 1);
    const next = store.derive(1, "draft", (context) => {
      context.create("draft", "next@1", () => nextArtifact);
    });
    const replacementArtifact = new FakeParagraphArtifact("replacement", 1);
    vi.spyOn(previousArtifact, "dispose").mockImplementation(() => {
      FakeParagraphArtifact.prototype.dispose.call(previousArtifact);
      const replacement = store.derive(1, "draft", (context) => {
        context.create("draft", "replacement@1", () => replacementArtifact);
      });
      expect(store.acquireFrameLease(replacement)).not.toBeNull();
    });

    expect(store.acquireFrameLease(next)).toBeNull();
    expect(store.getFrameLease()?.get("draft")?.artifact).toBe(
      replacementArtifact,
    );
    expect(nextArtifact.disposeCount).toBe(1);
    expect(replacementArtifact.disposed).toBe(false);
    store.dispose();
  });

  it("does not allow an escaped context to acquire resources after its build", () => {
    const store = createParagraphArtifactStore(1);
    let escaped: ParagraphArtifactBuildContext | undefined;
    const candidate = store.derive(1, "formal", (context) => {
      escaped = context;
    });
    const factory = vi.fn(() => new FakeParagraphArtifact("late", 1));

    expect(() => escaped?.create("late", "late@1", factory)).toThrow(
      "candidate build is no longer current",
    );
    expect(() => escaped?.reuse("late", "late@1")).toThrow(
      "candidate build is no longer current",
    );
    expect(factory).not.toHaveBeenCalled();
    expect(store.accept(candidate)).toBe(true);
    store.dispose();
  });

  it("preserves the build failure when disposal also fails and releases all resources", () => {
    const store = createParagraphArtifactStore(1);
    const buildError = new Error("layout failed");
    const disposalError = new Error("native disposal failed");
    const first = new FakeParagraphArtifact("first", 1);
    const second = new FakeParagraphArtifact("second", 1);
    const disposeFirst = vi.spyOn(first, "dispose").mockImplementation(() => {
      throw disposalError;
    });
    const disposeSecond = vi.spyOn(second, "dispose");
    let failure: unknown;

    try {
      store.derive(1, "formal", (context) => {
        context.create("first", "first@1", () => first);
        context.create("second", "second@1", () => second);
        throw buildError;
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).cause).toBe(buildError);
    expect((failure as AggregateError).errors).toContain(buildError);
    expect((failure as AggregateError).errors[1].errors).toContain(
      disposalError,
    );
    store.dispose();
    expect(disposeFirst).toHaveBeenCalledExactlyOnceWith();
    expect(disposeSecond).toHaveBeenCalledExactlyOnceWith();
  });

  it("preserves an invalidated build failure when the returned resource cannot be disposed", () => {
    const store = createParagraphArtifactStore(1);
    const artifact = new FakeParagraphArtifact("returned", 1);
    const disposalError = new Error("native disposal failed");
    const dispose = vi.spyOn(artifact, "dispose").mockImplementation(() => {
      throw disposalError;
    });
    let failure: unknown;

    try {
      store.derive(1, "formal", (context) => {
        context.create("returned", "returned@1", () => {
          store.dispose();
          return artifact;
        });
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).cause).toBeInstanceOf(
      GraphicsDisposedError,
    );
    expect((failure as AggregateError).errors).toContain(disposalError);
    expect(dispose).toHaveBeenCalledExactlyOnceWith();
  });

  it("reuses a large accepted snapshot with linear resource traversal", () => {
    const store = createParagraphArtifactStore(1);
    const resourceCount = 256;
    const accepted = store.derive(1, "formal", (context) => {
      for (let index = 0; index < resourceCount; index += 1) {
        const key = `paragraph:${index}`;
        context.create(key, key, () => new FakeParagraphArtifact(key, 1));
      }
    });
    store.accept(accepted);

    // Count visited Map entries instead of elapsed time. Repeatedly scanning
    // accumulated resources costs N² even when shaping is entirely reused.
    const values = Map.prototype.values;
    let entriesVisited = 0;
    const traversal = vi
      .spyOn(Map.prototype, "values")
      .mockImplementation(function* (this: Map<unknown, unknown>) {
        for (const value of values.call(this)) {
          entriesVisited += 1;
          yield value;
        }
        return undefined;
      });
    let reused: ParagraphArtifactCandidate;
    try {
      reused = store.derive(1, "formal", (context) => {
        for (let index = 0; index < resourceCount; index += 1) {
          const key = `paragraph:${index}`;
          context.reuse(key, key);
        }
      });
    } finally {
      traversal.mockRestore();
    }

    expect(reused.resources).toEqual(accepted.resources);
    expect(entriesVisited).toBeLessThanOrEqual(resourceCount * 4);
    expect(store.accept(reused)).toBe(true);
    store.dispose();
  });
});

class FakeParagraphArtifact implements ParagraphArtifact {
  readonly text = "";
  readonly width = 100;
  readonly height = 20;
  readonly intrinsicWidths = Object.freeze({ min: 0, max: 0 });
  readonly lines = Object.freeze([]);
  readonly unresolvedCodepoints = Object.freeze([]);
  readonly lineMetricResolution = Object.freeze({ mode: "natural" as const });
  disposed = false;
  disposeCount = 0;

  constructor(
    readonly id: string,
    readonly fontRevision: number,
  ) {}

  hitTest(): ParagraphHit {
    return Object.freeze({ offset: 0, affinity: "downstream" });
  }

  visualCaretNeighbor(): ParagraphHit | null {
    return null;
  }

  sourceLineRects(_range: ParagraphRange) {
    return Object.freeze([]);
  }

  rangeRects(_range: ParagraphRange) {
    return Object.freeze([]);
  }

  placeholderRects() {
    return Object.freeze([]);
  }

  paint(_surface: RasterSurface, _x: number, _y: number): void {}

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.disposeCount += 1;
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}
