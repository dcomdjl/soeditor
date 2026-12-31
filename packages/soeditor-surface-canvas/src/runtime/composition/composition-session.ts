import type { ElementNode } from "lexical";

import {
  assertCanvasPlainDataGraph,
  validateCanvasPlacementPlan,
} from "@soeditor/render-kernel";
import type {
  CanvasDocumentComposeCandidate,
  CanvasDocumentComposeContext,
  CanvasDocumentComposeDiagnostic,
  CanvasDocumentComposeInput,
  CanvasFlowArtifact,
} from "@soeditor/render-kernel";
import type {
  AnyCanvasDocumentComposerContribution,
  CanvasDocumentComposerContribution,
} from "./types.js";

const COMPOSER_DIAGNOSTIC_CODE = /^[A-Z][A-Z0-9_]{0,127}$/u;

/** Structured fail-closed boundary for invalid product composer output. */
export class CanvasDocumentComposerValidationError extends Error {
  readonly code = "INVALID_CANVAS_DOCUMENT_COMPOSITION";

  constructor(
    readonly composerId: string,
    readonly property: string,
    message: string,
    cause?: unknown,
  ) {
    super(
      `Canvas document composer ${composerId} returned invalid composition data at ${property}: ${message}`,
      { cause },
    );
    this.name = "CanvasDocumentComposerValidationError";
  }
}

type CanvasCompositionLane = "formal" | "draft";

interface CanvasCompositionCandidate<TArtifact = unknown> {
  readonly ticket: number;
  readonly generation: number;
  readonly lane: CanvasCompositionLane;
  readonly composerId: string;
  readonly value: CanvasDocumentComposeCandidate<TArtifact>;
}

/** @internal Accepted session state consumed by the Canvas runtime. */
interface CanvasAcceptedComposerArtifact {
  readonly composerId: string;
  readonly value: unknown;
  readonly diagnostics: readonly CanvasDocumentComposeDiagnostic[];
}

export interface CanvasCompositionSession {
  derive<TNode extends ElementNode, TDocumentSpec, TArtifact>(
    composer: CanvasDocumentComposerContribution<
      TNode,
      TDocumentSpec,
      TArtifact
    >,
    input: CanvasDocumentComposeInput<TDocumentSpec>,
    context: CanvasDocumentComposeContext,
    lane: CanvasCompositionLane,
  ): CanvasCompositionCandidate<TArtifact>;
  /**
   * Accepts only the latest current formal candidate. A false result means the
   * candidate was stale, already accepted, or draft-only and must be discarded.
   *
   * Accepted-artifact lifecycle hooks run synchronously after state commit.
   * Hook failures are aggregated and thrown without rolling back that state.
   */
  accept(candidate: CanvasCompositionCandidate): boolean;
  /** Invalidates outstanding candidates while retaining the accepted artifact. */
  invalidateCandidates(): void;
  /** Clears both outstanding candidates and the accepted artifact. */
  reset(): void;
  getAccepted(): CanvasAcceptedComposerArtifact | null;
}

/**
 * Owns opaque composer artifacts independently from product contributions.
 *
 * The session never attempts to clone or inspect an artifact. Contributions
 * receive only the artifact from the last explicitly accepted formal
 * candidate produced by the same registered composer identity.
 */
export function createCanvasCompositionSession(): CanvasCompositionSession {
  let generation = 0;
  let nextTicket = 0;
  let latestFormalTicket = 0;
  let accepted: CanvasAcceptedComposerArtifact | null = null;
  let acceptedOwner: CanvasCompositionOwner | null = null;
  const composerIdentities = new WeakMap<object, object>();
  const candidateOwners = new WeakMap<
    CanvasCompositionCandidate,
    CanvasCompositionOwner
  >();

  return Object.freeze({
    derive<TNode extends ElementNode, TDocumentSpec, TArtifact>(
      composer: CanvasDocumentComposerContribution<
        TNode,
        TDocumentSpec,
        TArtifact
      >,
      input: CanvasDocumentComposeInput<TDocumentSpec>,
      context: CanvasDocumentComposeContext,
      lane: CanvasCompositionLane,
    ): CanvasCompositionCandidate<TArtifact> {
      const candidateGeneration = generation;
      const ticket = ++nextTicket;
      if (lane === "formal") {
        latestFormalTicket = ticket;
      }
      const composerIdentity = getComposerIdentity(
        composer,
        composerIdentities,
      );
      const previous =
        accepted !== null && acceptedOwner?.identity === composerIdentity
          ? (accepted.value as TArtifact)
          : null;
      const value = validateComposeCandidate(
        composer.id,
        composer.compose(input, previous, context),
        input.flows,
      );
      const candidate = Object.freeze({
        ticket,
        generation: candidateGeneration,
        lane,
        composerId: composer.id,
        value,
      });
      candidateOwners.set(
        candidate,
        Object.freeze({
          identity: composerIdentity,
          composer:
            composer as unknown as AnyCanvasDocumentComposerContribution,
        }),
      );
      return candidate;
    },

    accept(candidate: CanvasCompositionCandidate): boolean {
      const owner = candidateOwners.get(candidate);
      if (
        owner === undefined ||
        candidate.lane !== "formal" ||
        candidate.generation !== generation ||
        candidate.ticket !== latestFormalTicket
      ) {
        return false;
      }
      candidateOwners.delete(candidate);
      latestFormalTicket = 0;
      const previousOwner = acceptedOwner;
      accepted = Object.freeze({
        composerId: candidate.composerId,
        value: candidate.value.artifact,
        diagnostics: candidate.value.diagnostics,
      });
      acceptedOwner = owner;
      const lifecycleErrors: unknown[] = [];
      if (previousOwner !== null && previousOwner.identity !== owner.identity) {
        notifyAcceptedArtifact(previousOwner, null, lifecycleErrors);
      }
      notifyAcceptedArtifact(owner, candidate.value.artifact, lifecycleErrors);
      throwAcceptedArtifactLifecycleErrors(lifecycleErrors, "accept");
      return true;
    },

    invalidateCandidates(): void {
      generation += 1;
      latestFormalTicket = 0;
    },

    reset(): void {
      generation += 1;
      latestFormalTicket = 0;
      const previousOwner = acceptedOwner;
      accepted = null;
      acceptedOwner = null;
      if (previousOwner !== null) {
        const lifecycleErrors: unknown[] = [];
        notifyAcceptedArtifact(previousOwner, null, lifecycleErrors);
        throwAcceptedArtifactLifecycleErrors(lifecycleErrors, "reset");
      }
    },

    getAccepted(): CanvasAcceptedComposerArtifact | null {
      return accepted;
    },
  });
}

interface CanvasCompositionOwner {
  readonly identity: object;
  readonly composer: AnyCanvasDocumentComposerContribution;
}

function notifyAcceptedArtifact(
  owner: CanvasCompositionOwner,
  artifact: unknown,
  errors: unknown[],
): void {
  try {
    owner.composer.onAcceptedArtifact?.(artifact);
  } catch (error) {
    errors.push(error);
  }
}

function throwAcceptedArtifactLifecycleErrors(
  errors: readonly unknown[],
  operation: "accept" | "reset",
): void {
  if (errors.length > 0) {
    throw new AggregateError(
      errors,
      `Canvas accepted-artifact lifecycle hook failed during ${operation} after state commit`,
    );
  }
}

function getComposerIdentity(
  composer: object,
  identities: WeakMap<object, object>,
): object {
  const existing = identities.get(composer);
  if (existing !== undefined) {
    return existing;
  }
  const identity = Object.freeze({});
  identities.set(composer, identity);
  return identity;
}

/**
 * Composer SPI boundary: plain-data and diagnostics checks happen here, and
 * the placement plan gets its single structural check from Render Kernel.
 * Scene construction downstream trusts the accepted plan.
 */
function validateComposeCandidate<TArtifact>(
  composerId: string,
  candidate: CanvasDocumentComposeCandidate<TArtifact>,
  flows: readonly CanvasFlowArtifact[],
): CanvasDocumentComposeCandidate<TArtifact> {
  let property = "candidate";
  try {
    assertCanvasPlainDataGraph(candidate, {
      label: "candidate",
      // The product artifact is intentionally opaque. Only the data property
      // that carries its identity is inspected; Core never walks its internals.
      isOpaqueProperty: (owner, key) =>
        owner === candidate && key === "artifact",
    });
    const unknownKeys = Object.keys(candidate).filter(
      (key) =>
        key !== "placement" && key !== "artifact" && key !== "diagnostics",
    );
    if (unknownKeys.length > 0)
      throw new TypeError(
        `candidate has unsupported properties: ${unknownKeys.join(", ")}`,
      );
    property = "diagnostics";
    if (!Array.isArray(candidate.diagnostics))
      throw new TypeError("must be an array");
    const diagnostics = Object.freeze(
      candidate.diagnostics.map((diagnostic) => {
        if (
          typeof diagnostic !== "object" ||
          diagnostic === null ||
          (diagnostic.outputIntegrity !== "complete" &&
            diagnostic.outputIntegrity !== "degraded" &&
            diagnostic.outputIntegrity !== "incomplete") ||
          typeof diagnostic.code !== "string" ||
          !COMPOSER_DIAGNOSTIC_CODE.test(diagnostic.code) ||
          typeof diagnostic.message !== "string" ||
          diagnostic.message.trim().length === 0 ||
          (diagnostic.ownerKey !== undefined &&
            typeof diagnostic.ownerKey !== "string")
        )
          throw new TypeError("invalid diagnostic DTO");
        return Object.freeze({
          outputIntegrity: diagnostic.outputIntegrity,
          code: diagnostic.code,
          message: diagnostic.message,
          ...(diagnostic.ownerKey === undefined
            ? {}
            : { ownerKey: diagnostic.ownerKey }),
        });
      }),
    );
    property = "placement";
    validateCanvasPlacementPlan(flows, candidate.placement);
    return Object.freeze({
      placement: candidate.placement,
      artifact: candidate.artifact,
      diagnostics,
    });
  } catch (cause) {
    throw new CanvasDocumentComposerValidationError(
      composerId,
      property,
      cause instanceof Error ? cause.message : "invalid composition data",
      cause,
    );
  }
}

/** Type-erased helper used by the runtime registry. */
export function deriveAnyCanvasCompositionCandidate(
  session: CanvasCompositionSession,
  composer: AnyCanvasDocumentComposerContribution,
  input: CanvasDocumentComposeInput<unknown>,
  context: CanvasDocumentComposeContext,
  lane: CanvasCompositionLane,
): CanvasCompositionCandidate {
  return session.derive(composer, input, context, lane);
}
