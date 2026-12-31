/** Host/session permission; never part of the table document state. */
export interface TableEditingPolicy {
  readonly isStructureEditingEnabled: () => boolean;
}
