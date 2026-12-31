export type TableBatchInsertOrder = "row-major" | "column-major";

export interface TableBatchInsertNaming {
  readonly baseName: string;
  readonly separator: string;
  readonly start: number;
}

export interface TableBatchInsertNamePlan {
  readonly names: readonly string[];
  readonly diagnostics: readonly string[];
}

export function createTableBatchInsertNamePlan(
  count: number,
  naming: TableBatchInsertNaming,
  reservedNames: ReadonlySet<string> = new Set(),
): TableBatchInsertNamePlan {
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    naming === null ||
    typeof naming !== "object" ||
    typeof naming.baseName !== "string" ||
    naming.baseName.trim().length === 0 ||
    typeof naming.separator !== "string" ||
    naming.separator.length > 8 ||
    !Number.isSafeInteger(naming.start) ||
    naming.start < 0 ||
    naming.start > Number.MAX_SAFE_INTEGER - (count - 1)
  ) {
    return { names: [], diagnostics: ["Invalid batch insertion naming rule"] };
  }
  const names = Array.from(
    { length: count },
    (_, index) =>
      `${naming.baseName.trim()}${naming.separator}${naming.start + index}`,
  );
  const collisions = names.filter((name) => reservedNames.has(name));
  return collisions.length === 0
    ? { names, diagnostics: [] }
    : {
        names: [],
        diagnostics: collisions.map((name) => `Name already exists: ${name}`),
      };
}
