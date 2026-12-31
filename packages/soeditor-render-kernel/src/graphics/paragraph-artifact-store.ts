import { GraphicsDisposedError } from "./errors.js";
import type {
  ParagraphArtifact,
  ParagraphArtifactBuildContext,
  ParagraphArtifactCandidate,
  ParagraphArtifactCandidateLane,
  ParagraphArtifactFrameLease,
  ParagraphArtifactResource,
  ParagraphArtifactSnapshot,
  ParagraphArtifactStore,
} from "./types.js";

interface PendingCandidate {
  readonly candidate: ParagraphArtifactCandidate;
  readonly baseFormalTicket: number;
}

/**
 * Create a backend-neutral paragraph resource ownership session.
 *
 * Formal acceptance and ephemeral presentation are deliberately independent:
 * accepted resources are the next layout's reuse baseline, while a draft frame
 * lease only keeps resources alive for lazy mount/repaint. Native artifacts
 * are collected only after accepted, pending and presented snapshots have all
 * stopped referencing them.
 */
export function createParagraphArtifactStore(
  initialFontRevision: number,
): ParagraphArtifactStore {
  assertFontRevision(initialFontRevision);
  let fontRevision = initialFontRevision;
  let generation = 0;
  let nextTicket = 0;
  let latestFormalTicket = 0;
  let acceptedFormalTicket = 0;
  let accepted: ParagraphArtifactSnapshot | null = null;
  let frameLease: ParagraphArtifactFrameLease | null = null;
  let buildingResources: {
    readonly ticket: number;
    readonly generation: number;
    readonly artifacts: Set<ParagraphArtifact>;
  } | null = null;
  let disposed = false;
  const pending = new Map<ParagraphArtifactCandidate, PendingCandidate>();
  const managedArtifacts = new Set<ParagraphArtifact>();

  const assertActive = (): void => {
    if (disposed) {
      throw new GraphicsDisposedError("ParagraphArtifactStore");
    }
  };

  const collectUnreferenced = (): void => {
    const referenced = new Set<ParagraphArtifact>();
    for (const resource of accepted?.resources ?? []) {
      referenced.add(resource.artifact);
    }
    for (const record of pending.values()) {
      for (const resource of record.candidate.resources) {
        referenced.add(resource.artifact);
      }
    }
    for (const resource of frameLease?.resources ?? []) {
      referenced.add(resource.artifact);
    }
    if (
      !disposed &&
      buildingResources?.ticket === nextTicket &&
      buildingResources.generation === generation
    ) {
      for (const artifact of buildingResources.artifacts) {
        referenced.add(artifact);
      }
    }

    const released = new Set<ParagraphArtifact>();
    for (const artifact of managedArtifacts) {
      if (referenced.has(artifact)) {
        continue;
      }
      managedArtifacts.delete(artifact);
      released.add(artifact);
    }
    disposeArtifacts(released);
  };

  const discardPending = (record: PendingCandidate): void => {
    pending.delete(record.candidate);
    collectUnreferenced();
  };

  const discardAllPending = (
    predicate: (record: PendingCandidate) => boolean = () => true,
  ): void => {
    for (const record of Array.from(pending.values())) {
      if (predicate(record)) {
        pending.delete(record.candidate);
      }
    }
    collectUnreferenced();
  };

  const markFrameLeaseReleased = (lease: ParagraphArtifactFrameLease): void => {
    const state = frameLeaseStates.get(lease);
    if (state !== undefined) {
      state.released = true;
    }
  };

  const clearFrameLease = (): void => {
    if (frameLease === null) {
      return;
    }
    const previous = frameLease;
    frameLease = null;
    markFrameLeaseReleased(previous);
  };

  const synchronizeFontRevision = (
    nextRevision: number,
    keepPresented = false,
  ): void => {
    assertFontRevision(nextRevision);
    if (
      nextRevision === fontRevision &&
      (keepPresented ||
        ((accepted === null || accepted.fontRevision === nextRevision) &&
          (frameLease === null || frameLease.fontRevision === nextRevision)))
    ) {
      return;
    }
    generation += 1;
    latestFormalTicket = 0;
    acceptedFormalTicket = 0;
    pending.clear();
    // A candidate built with newly appended fonts may still fail before
    // publication. Keep the old glyphs available for rollback paint only.
    if (!keepPresented) {
      accepted = null;
      clearFrameLease();
    }
    fontRevision = nextRevision;
    collectUnreferenced();
  };

  const frameLeaseStates = new WeakMap<
    ParagraphArtifactFrameLease,
    { released: boolean }
  >();

  const createFrameLease = (
    candidate: ParagraphArtifactCandidate,
  ): ParagraphArtifactFrameLease => {
    const snapshot = createSnapshot(
      candidate.fontRevision,
      candidate.resources,
    );
    const state = { released: false };
    const lease = Object.freeze({
      ...snapshot,
      ticket: candidate.ticket,
      get released(): boolean {
        return state.released;
      },
      release(): void {
        if (state.released) {
          return;
        }
        state.released = true;
        if (frameLease === lease) {
          frameLease = null;
          collectUnreferenced();
        }
      },
      dispose(): void {
        this.release();
      },
      [Symbol.dispose](): void {
        this.release();
      },
    }) satisfies ParagraphArtifactFrameLease;
    frameLeaseStates.set(lease, state);
    return lease;
  };

  const store: ParagraphArtifactStore = Object.freeze({
    get disposed(): boolean {
      return disposed;
    },

    get fontRevision(): number {
      return fontRevision;
    },

    derive(
      candidateFontRevision: number,
      lane: ParagraphArtifactCandidateLane,
      build: (context: ParagraphArtifactBuildContext) => void,
    ): ParagraphArtifactCandidate {
      assertActive();
      if (lane !== "formal" && lane !== "draft") {
        throw new TypeError(`Unknown paragraph artifact lane: ${String(lane)}`);
      }
      if (typeof build !== "function") {
        throw new TypeError(
          "Paragraph artifact candidate build must be a function",
        );
      }

      const ticket = ++nextTicket;
      synchronizeFontRevision(candidateFontRevision, true);
      const candidateGeneration = generation;
      let building = true;
      const assertCurrentBuild = (): void => {
        assertActive();
        if (
          !building ||
          candidateGeneration !== generation ||
          ticket !== nextTicket
        ) {
          throw new Error(
            "Paragraph artifact candidate build is no longer current",
          );
        }
      };
      assertCurrentBuild();
      if (lane === "formal") {
        latestFormalTicket = ticket;
        // Every pending candidate belongs to the preceding frame attempt.
        // The active frame lease, if any, remains the currently presented one.
        discardAllPending();
      } else {
        // Only the latest draft derived from the current formal attempt can be
        // presented. This does not disturb the pending formal candidate.
        discardAllPending(
          (record) =>
            record.candidate.lane === "draft" &&
            record.baseFormalTicket === latestFormalTicket,
        );
      }

      const resources = new Map<string, ParagraphArtifactResource>();
      const resourceArtifacts = new Set<ParagraphArtifact>();
      const createdDuringBuild = new Set<ParagraphArtifact>();
      const currentBuild = {
        ticket,
        generation: candidateGeneration,
        artifacts: resourceArtifacts,
      };
      buildingResources = currentBuild;
      const addResource = (
        key: string,
        fingerprint: string,
        artifact: ParagraphArtifact,
      ): void => {
        if (resources.has(key)) {
          throw new Error(
            `Paragraph artifact candidate contains duplicate key ${key}`,
          );
        }
        if (resourceArtifacts.has(artifact)) {
          throw new Error(
            "Paragraph artifact candidate reuses one artifact under multiple keys",
          );
        }
        resources.set(key, Object.freeze({ key, fingerprint, artifact }));
        resourceArtifacts.add(artifact);
      };
      const context: ParagraphArtifactBuildContext = Object.freeze({
        previousAccepted:
          accepted?.fontRevision === candidateFontRevision ? accepted : null,
        reuse(key: string, fingerprint: string): ParagraphArtifact | null {
          assertCurrentBuild();
          assertResourceIdentity(key, fingerprint);
          if (resources.has(key)) {
            throw new Error(
              `Paragraph artifact candidate contains duplicate key ${key}`,
            );
          }
          const resource = accepted?.get(key);
          if (
            accepted === null ||
            accepted.fontRevision !== candidateFontRevision ||
            resource === undefined ||
            resource.fingerprint !== fingerprint ||
            resource.artifact.disposed ||
            resource.artifact.fontRevision > candidateFontRevision
          ) {
            return null;
          }
          addResource(key, fingerprint, resource.artifact);
          return resource.artifact;
        },
        create(
          key: string,
          fingerprint: string,
          factory: () => ParagraphArtifact,
        ): ParagraphArtifact {
          assertCurrentBuild();
          assertResourceIdentity(key, fingerprint);
          if (resources.has(key)) {
            throw new Error(
              `Paragraph artifact candidate contains duplicate key ${key}`,
            );
          }
          if (typeof factory !== "function") {
            throw new TypeError(
              `Paragraph artifact factory for ${key} must be a function`,
            );
          }
          const artifact = factory();
          if (managedArtifacts.has(artifact)) {
            throw new Error(
              `Paragraph artifact ${key} is already store-managed; use reuse() for accepted resources`,
            );
          }
          try {
            assertCurrentBuild();
            validateCreatedArtifact(key, artifact, candidateFontRevision);
            addResource(key, fingerprint, artifact);
            managedArtifacts.add(artifact);
            createdDuringBuild.add(artifact);
            return artifact;
          } catch (error) {
            rethrowAfterCleanup(error, () => disposeIfPossible(artifact));
          }
        },
      });

      try {
        assertCurrentBuild();
        build(context);
        assertCurrentBuild();
      } catch (error) {
        const released = new Set<ParagraphArtifact>();
        for (const artifact of createdDuringBuild) {
          // Reentrant reset/disposal or a newer build may already have
          // collected these artifacts. Only the remaining owner releases them.
          if (managedArtifacts.delete(artifact)) {
            released.add(artifact);
          }
        }
        rethrowAfterCleanup(error, () => disposeArtifacts(released));
      } finally {
        building = false;
        if (buildingResources === currentBuild) {
          buildingResources = null;
        }
      }

      const snapshot = createSnapshot(
        candidateFontRevision,
        Array.from(resources.values()),
      );
      const candidate = Object.freeze({
        ...snapshot,
        ticket,
        generation: candidateGeneration,
        lane,
      }) satisfies ParagraphArtifactCandidate;
      pending.set(
        candidate,
        Object.freeze({
          candidate,
          baseFormalTicket: latestFormalTicket,
        }),
      );
      return candidate;
    },

    accept(candidate: ParagraphArtifactCandidate): boolean {
      assertActive();
      const record = pending.get(candidate);
      if (record === undefined) {
        return false;
      }
      if (
        candidate.lane !== "formal" ||
        candidate.generation !== generation ||
        candidate.ticket !== latestFormalTicket ||
        candidate.fontRevision !== fontRevision
      ) {
        discardPending(record);
        return false;
      }

      pending.delete(candidate);
      const nextAccepted = createSnapshot(fontRevision, candidate.resources);
      accepted = nextAccepted;
      acceptedFormalTicket = candidate.ticket;
      // A draft from this formal attempt remains pending so the caller can
      // transfer it to the presented-frame lease after successful paint.
      discardAllPending(
        (other) =>
          other.candidate.lane === "formal" ||
          other.baseFormalTicket !== candidate.ticket,
      );
      // Native disposal can reenter the store and retire the state that was
      // just published. Never report that retired snapshot as accepted.
      return !disposed && accepted === nextAccepted;
    },

    acquireFrameLease(
      candidate: ParagraphArtifactCandidate,
    ): ParagraphArtifactFrameLease | null {
      assertActive();
      const record = pending.get(candidate);
      if (record === undefined) {
        return null;
      }
      if (
        candidate.lane !== "draft" ||
        candidate.generation !== generation ||
        candidate.fontRevision !== fontRevision ||
        record.baseFormalTicket !== latestFormalTicket ||
        record.baseFormalTicket !== acceptedFormalTicket ||
        accepted?.fontRevision !== candidate.fontRevision
      ) {
        discardPending(record);
        return null;
      }

      pending.delete(candidate);
      const previous = frameLease;
      const next = createFrameLease(candidate);
      // Publish the next lease before retiring the prior one so shared
      // resources never become momentarily unreferenced.
      frameLease = next;
      if (previous !== null) {
        markFrameLeaseReleased(previous);
      }
      collectUnreferenced();
      return !disposed && frameLease === next ? next : null;
    },

    releaseFrameLease(): void {
      assertActive();
      clearFrameLease();
      collectUnreferenced();
    },

    discard(candidate: ParagraphArtifactCandidate): void {
      assertActive();
      const record = pending.get(candidate);
      if (record !== undefined) {
        discardPending(record);
      }
    },

    invalidateCandidates(): void {
      assertActive();
      generation += 1;
      // The accepted snapshot remains a valid baseline for subsequent drafts,
      // even when a newer formal attempt has just been invalidated.
      latestFormalTicket = acceptedFormalTicket;
      discardAllPending();
    },

    setFontRevision(nextRevision: number): void {
      assertActive();
      synchronizeFontRevision(nextRevision);
    },

    advanceFontRevision(
      nextRevision: number,
      invalidatedKeys?: ReadonlySet<string>,
    ): void {
      assertActive();
      assertFontRevision(nextRevision);
      if (nextRevision === fontRevision) {
        return;
      }
      if (
        invalidatedKeys === undefined ||
        accepted?.fontRevision !== fontRevision
      ) {
        synchronizeFontRevision(nextRevision);
        return;
      }
      generation += 1;
      latestFormalTicket = 0;
      acceptedFormalTicket = 0;
      pending.clear();
      clearFrameLease();
      const retained = accepted.resources.filter(
        (resource) => !invalidatedKeys.has(resource.key),
      );
      fontRevision = nextRevision;
      accepted =
        retained.length === 0 ? null : createSnapshot(nextRevision, retained);
      collectUnreferenced();
    },

    reset(): void {
      assertActive();
      generation += 1;
      latestFormalTicket = 0;
      acceptedFormalTicket = 0;
      pending.clear();
      accepted = null;
      clearFrameLease();
      collectUnreferenced();
    },

    getAccepted(): ParagraphArtifactSnapshot | null {
      assertActive();
      return accepted;
    },

    getFrameLease(): ParagraphArtifactFrameLease | null {
      assertActive();
      return frameLease;
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      generation += 1;
      latestFormalTicket = 0;
      acceptedFormalTicket = 0;
      pending.clear();
      accepted = null;
      clearFrameLease();
      collectUnreferenced();
    },

    [Symbol.dispose](): void {
      this.dispose();
    },
  });
  return store;
}

function createSnapshot(
  fontRevision: number,
  source: readonly ParagraphArtifactResource[],
): ParagraphArtifactSnapshot {
  const resources = Object.freeze([...source]);
  const resourcesByKey = new Map(
    resources.map((resource) => [resource.key, resource]),
  );
  return Object.freeze({
    fontRevision,
    resources,
    get(key: string): ParagraphArtifactResource | undefined {
      return resourcesByKey.get(key);
    },
  });
}

function validateCreatedArtifact(
  key: string,
  artifact: ParagraphArtifact,
  fontRevision: number,
): void {
  if (
    artifact === null ||
    typeof artifact !== "object" ||
    typeof artifact.dispose !== "function"
  ) {
    throw new TypeError(
      `Paragraph artifact factory for ${key} returned an invalid artifact`,
    );
  }
  if (artifact.disposed) {
    throw new Error(
      `Paragraph artifact factory for ${key} returned a disposed artifact`,
    );
  }
  if (artifact.fontRevision !== fontRevision) {
    throw new Error(
      `Paragraph artifact ${key} belongs to font revision ${artifact.fontRevision}, expected ${fontRevision}`,
    );
  }
}

function assertResourceIdentity(key: string, fingerprint: string): void {
  if (key.trim().length === 0) {
    throw new Error("Paragraph artifact resource key must not be empty");
  }
  if (fingerprint.trim().length === 0) {
    throw new Error(
      `Paragraph artifact fingerprint for ${key} must not be empty`,
    );
  }
}

function assertFontRevision(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(
      "Paragraph artifact font revision must be a non-negative safe integer",
    );
  }
}

function disposeIfPossible(value: unknown): void {
  if (
    value !== null &&
    typeof value === "object" &&
    "dispose" in value &&
    typeof value.dispose === "function" &&
    !("disposed" in value && value.disposed === true)
  ) {
    value.dispose();
  }
}

function rethrowAfterCleanup(error: unknown, cleanup: () => void): never {
  try {
    cleanup();
  } catch (cleanupError) {
    throw new AggregateError(
      [error, cleanupError],
      "Paragraph artifact candidate failed and cleanup failed",
      { cause: error },
    );
  }
  throw error;
}

function disposeArtifacts(artifacts: Iterable<ParagraphArtifact>): void {
  const errors: unknown[] = [];
  for (const artifact of new Set(artifacts)) {
    try {
      artifact.dispose();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(
      errors,
      "One or more paragraph artifacts failed to dispose",
    );
  }
}
