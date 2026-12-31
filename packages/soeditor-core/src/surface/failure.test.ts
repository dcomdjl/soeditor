import { describe, expect, it } from "vitest";

import {
  createManagedSurfaceFailure,
  managedSurfaceDiagnostic,
} from "./failure.js";

describe("managed Surface failures", () => {
  it("keeps the private cause out of the public diagnostic", () => {
    const failure = createManagedSurfaceFailure({
      diagnosticCode: "SURFACE_RESOURCE_FAILED",
      stage: "resource",
      safeMessage: "Canvas surface resource release failed",
      cause: new Error(
        "signed resource https://example.test/private?token=secret failed",
      ),
    });

    expect(managedSurfaceDiagnostic(failure)).toEqual({
      code: "SURFACE_FAILED",
      message: "Canvas surface resource release failed",
      diagnosticCode: "SURFACE_RESOURCE_FAILED",
      stage: "resource",
    });
    expect(JSON.stringify(managedSurfaceDiagnostic(failure))).not.toContain(
      "secret",
    );
    expect(JSON.stringify(failure)).not.toContain("secret");
    expect(failure.cause).toBeInstanceOf(Error);
  });

  it("uses a stable generic diagnostic for unmanaged errors", () => {
    expect(
      managedSurfaceDiagnostic(
        new Error("document text and https://example.test/private"),
      ),
    ).toEqual({
      code: "SURFACE_FAILED",
      message: "The editor surface failed",
      diagnosticCode: "SURFACE_INTERNAL_FAILED",
      stage: "unknown",
    });
  });

  it("keeps concrete Surface metadata opaque and immutable", () => {
    const details = { owner: "surface-owned" };
    const diagnostic = managedSurfaceDiagnostic(
      createManagedSurfaceFailure({
        diagnosticCode: "SURFACE_SPECIFIC_FAILURE",
        stage: "surface-stage",
        safeMessage: "The concrete surface failed",
        cause: new Error("private failure"),
        details,
      }),
    );

    details.owner = "mutated";
    expect(diagnostic.details).toEqual({ owner: "surface-owned" });
    expect(Object.isFrozen(diagnostic.details)).toBe(true);
  });
});
