import { afterEach, describe, expect, it, vi } from "vitest";
import { StoreCheck, storeAnswer, updateStatus } from "./store.js";

/**
 * `chrome.runtime.requestUpdateCheck`, mocked the way the panel calls it: read
 * off the runtime and called bound to it.
 */
function mockCheck(answer: () => Promise<unknown>) {
  const requestUpdateCheck = vi.fn(answer);
  vi.stubGlobal("chrome", { runtime: { requestUpdateCheck } });
  const ask = () => (chrome.runtime as unknown as { requestUpdateCheck: () => Promise<unknown> }).requestUpdateCheck();
  return { requestUpdateCheck, ask };
}

const settle = () => new Promise(r => setTimeout(r, 0));

describe("the store check before Update the panel", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("reads the one word out of either form of the answer", () => {
    expect(updateStatus({ status: "no_update" })).toBe("no_update");
    expect(updateStatus("throttled")).toBe("throttled");
    expect(updateStatus(undefined)).toBeUndefined();
    expect(updateStatus(null)).toBeUndefined();
    expect(storeAnswer("update_available")).toBe("available");
    expect(storeAnswer("no_update")).toBe("none");
    // Unknown is not "none": a throttled check and anything unrecognised offer the button.
    expect(storeAnswer("throttled")).toBe("unknown");
    expect(storeAnswer(undefined)).toBe("unknown");
  });

  for (const [status, answer] of [["update_available", "available"], ["no_update", "none"], ["throttled", "unknown"]] as const) {
    it(`asks once, says checking until it hears, then ${answer} for ${status}`, async () => {
      const { requestUpdateCheck, ask } = mockCheck(async () => ({ status, version: "9.9.9" }));
      const painted = vi.fn();
      const check = new StoreCheck(painted);
      expect(check.for("1.3.0", ask)).toBe("checking");
      expect(check.for("1.3.0", ask)).toBe("checking");   // a repaint mid-flight does not ask again
      await settle();
      expect(painted).toHaveBeenCalledTimes(1);
      expect(check.for("1.3.0", ask)).toBe(answer);
      expect(check.known("1.3.0")).toBe(answer);
      expect(requestUpdateCheck).toHaveBeenCalledTimes(1);
    });
  }

  it("treats a check that throws as unknown", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { ask } = mockCheck(async () => { throw new Error("no"); });
    const check = new StoreCheck(() => {});
    check.for("1.3.0", ask);
    await settle();
    expect(check.for("1.3.0", ask)).toBe("unknown");
  });

  it("asks again only when the daemon's version changes, and drops an answer about the old one", async () => {
    let next: (v: unknown) => void = () => {};
    const { requestUpdateCheck, ask } = mockCheck(() => new Promise(r => { next = r; }));
    const painted = vi.fn();
    const check = new StoreCheck(painted);
    check.for("1.3.0", ask);
    const first = next;
    expect(check.for("1.4.0", ask)).toBe("checking");
    expect(requestUpdateCheck).toHaveBeenCalledTimes(2);
    first({ status: "no_update" });                       // late, and about 1.3.0
    await settle();
    expect(painted).not.toHaveBeenCalled();
    expect(check.known("1.3.0")).toBeUndefined();
    next({ status: "update_available" });
    await settle();
    expect(check.for("1.4.0", ask)).toBe("available");
    for (let i = 0; i < 5; i++) check.for("1.4.0", ask);
    expect(requestUpdateCheck).toHaveBeenCalledTimes(2);
  });
});
