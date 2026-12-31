import type { BlockLayout, FlowLayoutArtifact } from "../layout/types.js";
import type {
  CanvasBreakOpportunityKind,
  CanvasFragmentBreakPolicy,
  CanvasLinearFlowFragmentationInput,
} from "./types.js";
export const LINEAR_FLOW_PROTOCOL = "core/linear-flow";

export interface LinearUnit {
  readonly id: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly breakAfter?: CanvasBreakOpportunityKind;
}

export interface LinearObject {
  readonly block: BlockLayout;
  readonly units: readonly LinearUnit[];
  readonly policy: CanvasFragmentBreakPolicy;
  /** Sorted indexes; boundary lookahead must not rescan the remaining text. */
  readonly forcedBreakUnitIndexes: readonly number[];
  readonly nestedForcedBreakSourceKeys?: ReadonlySet<string>;
}

export interface LinearObjectSource {
  readonly length: number;
  readonly indexByKey: ReadonlyMap<string, number>;
  get(index: number): LinearObject;
}

export interface ResolvedCursor {
  readonly objectIndex: number;
  readonly unitIndex: number;
  readonly object: LinearObject;
  readonly unit: LinearUnit;
}

export interface IncrementalChange {
  readonly startFragmentainerIndex: number;
  readonly lastDirtyObjectIndex: number;
  readonly minReusableSuffixFragmentainerIndex: number;
}

export interface ResolvedLinearFlowFragmentationInput extends CanvasLinearFlowFragmentationInput {
  readonly flowId: string;
  readonly flowLayout: FlowLayoutArtifact;
}
