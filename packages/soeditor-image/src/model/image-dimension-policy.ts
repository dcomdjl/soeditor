import {
  requiredDataValue,
  snapshotExactDataRecord,
} from "./exact-data-record.js";
import { normalizeImageDimension } from "./image-definition.js";

export interface ImageDimensionPolicy {
  readonly minimumWidth: number;
  readonly minimumHeight: number;
  readonly maximumWidth: number;
  readonly maximumHeight: number;
}

const POLICY_PROPERTIES = Object.freeze([
  "minimumWidth",
  "minimumHeight",
  "maximumWidth",
  "maximumHeight",
] as const satisfies readonly (keyof ImageDimensionPolicy)[]);
const POLICY_PROPERTY_SET = new Set<string>(POLICY_PROPERTIES);

export function normalizeImageDimensionPolicy(
  input: ImageDimensionPolicy,
): Readonly<ImageDimensionPolicy> {
  const label = "@soeditor/image dimension policy";
  const snapshot = snapshotExactDataRecord(input, label, POLICY_PROPERTY_SET);

  const value = (name: (typeof POLICY_PROPERTIES)[number]): number => {
    return normalizeImageDimension(
      requiredDataValue(snapshot, name, label),
      name,
    );
  };
  const policy = Object.freeze({
    minimumWidth: value("minimumWidth"),
    minimumHeight: value("minimumHeight"),
    maximumWidth: value("maximumWidth"),
    maximumHeight: value("maximumHeight"),
  });
  if (
    policy.maximumWidth < policy.minimumWidth ||
    policy.maximumHeight < policy.minimumHeight
  ) {
    throw new TypeError(
      "@soeditor/image maximum dimensions must not be smaller than minimum dimensions",
    );
  }
  return policy;
}

export function dimensionsSatisfyImagePolicy(
  value: Readonly<{ width: number; height: number }>,
  policy: ImageDimensionPolicy,
): boolean {
  return (
    Number.isFinite(value.width) &&
    Number.isFinite(value.height) &&
    value.width >= policy.minimumWidth &&
    value.width <= policy.maximumWidth &&
    value.height >= policy.minimumHeight &&
    value.height <= policy.maximumHeight
  );
}

/** The width interval in which both policy axes can preserve this aspect ratio. */
export function imageAspectRatioBounds(
  value: Readonly<{ width: number; height: number }>,
  policy: ImageDimensionPolicy,
): Readonly<{
  ratio: number;
  minimumWidth: number;
  maximumWidth: number;
}> | null {
  const ratio = value.width / value.height;
  const minimumWidth = Math.max(
    policy.minimumWidth,
    policy.minimumHeight * ratio,
  );
  const maximumWidth = Math.min(
    policy.maximumWidth,
    policy.maximumHeight * ratio,
  );
  return minimumWidth <= maximumWidth
    ? { ratio, minimumWidth, maximumWidth }
    : null;
}
