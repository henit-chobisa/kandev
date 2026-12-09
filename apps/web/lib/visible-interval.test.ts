import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepIfSameBox, startVisibleInterval } from "./visible-interval";

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("startVisibleInterval", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    setHidden(false);
    vi.useRealTimers();
  });

  it.each([
    // [name, hidden at start, steps: [hidden after step, ms to advance], expected ticks]
    ["ticks while visible", false, [[false, 3000]], 3],
    ["runs no timer while hidden", true, [[true, 5000]], 0],
    [
      "stops when the tab hides",
      false,
      [
        [false, 2000],
        [true, 5000],
      ],
      2,
    ],
    [
      "ticks at once and resumes when shown",
      true,
      [
        [true, 5000],
        [false, 2000],
      ],
      3,
    ],
  ] as const)("%s", (_name, hiddenAtStart, steps, expected) => {
    setHidden(hiddenAtStart);
    const tick = vi.fn();
    const stop = startVisibleInterval(tick, 1000);
    for (const [hidden, ms] of steps) {
      if (document.hidden !== hidden) setHidden(hidden);
      vi.advanceTimersByTime(ms);
    }
    stop();
    vi.advanceTimersByTime(5000);
    expect(tick).toHaveBeenCalledTimes(expected);
  });
});

describe("keepIfSameBox", () => {
  const box = { top: 1, left: 2, width: 3, height: 4 };
  it.each([
    ["keeps the previous box when nothing moved", box, { ...box }, box],
    ["takes the next box when it moved", box, { ...box, top: 9 }, { ...box, top: 9 }],
  ])("%s", (_name, prev, next, expected) => {
    const result = keepIfSameBox(prev, next);
    expect(result).toEqual(expected);
    expect(result === prev).toBe(expected === prev);
  });
});
