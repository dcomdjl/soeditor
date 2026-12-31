import { describe, expect, it, vi } from "vitest";
import { registerInlinePresentationSubscriptions } from "./inline-presentation-subscriptions.js";

describe("inline presentation subscription lifetime", () => {
  it("releases once and ignores late source callbacks", () => {
    const onChange = vi.fn(),
      cleanup = vi.fn();
    let notify = () => {};
    const release = registerInlinePresentationSubscriptions(
      [
        {
          id: "source",
          $read: () => undefined,
          subscribe: (listener) => {
            notify = listener;
            return cleanup;
          },
        },
      ],
      onChange,
    );
    notify();
    expect(onChange).toHaveBeenCalledTimes(1);
    release();
    release();
    notify();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
  it("rolls back earlier resources and disables leaked callbacks when a later source fails", () => {
    const cleanup = vi.fn(),
      onChange = vi.fn();
    let notify = () => {};
    expect(() =>
      registerInlinePresentationSubscriptions(
        [
          {
            id: "first",
            $read: () => undefined,
            subscribe: (listener) => {
              notify = listener;
              return cleanup;
            },
          },
          {
            id: "second",
            $read: () => undefined,
            subscribe: () => {
              throw new Error("failed");
            },
          },
        ],
        onChange,
      ),
    ).toThrow("failed");
    expect(cleanup).toHaveBeenCalledTimes(1);
    notify();
    expect(onChange).not.toHaveBeenCalled();
  });
});
