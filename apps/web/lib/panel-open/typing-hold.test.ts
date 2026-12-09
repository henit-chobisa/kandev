import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type TypingHold = typeof import("./typing-hold");

let hold: TypingHold;
let input: HTMLInputElement;

function typeInto(target: EventTarget): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
}

describe("typing hold", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    hold = await import("./typing-hold");
    hold.installTypingHold();
    input = document.createElement("input");
    document.body.appendChild(input);
  });

  afterEach(() => {
    input.remove();
    vi.useRealTimers();
  });

  const cases: Array<{ name: string; run: (open: () => void) => void; firesAt: number | null }> = [
    { name: "no keys fires now", run: (open) => hold.scheduleAfterTyping(open), firesAt: 0 },
    {
      name: "key 500 ms ago fires at +1500",
      run: (open) => {
        typeInto(input);
        vi.advanceTimersByTime(500);
        hold.scheduleAfterTyping(open);
      },
      firesAt: 1500,
    },
    {
      name: "key during the wait postpones",
      run: (open) => {
        typeInto(input);
        hold.scheduleAfterTyping(open);
        vi.advanceTimersByTime(1000);
        typeInto(input);
      },
      firesAt: 2000,
    },
    {
      name: "key outside a text field is ignored",
      run: (open) => {
        typeInto(document.body);
        hold.scheduleAfterTyping(open);
      },
      firesAt: 0,
    },
  ];

  for (const tc of cases) {
    it(tc.name, () => {
      const open = vi.fn();
      tc.run(open);
      if (tc.firesAt) {
        vi.advanceTimersByTime(tc.firesAt - 1);
        expect(open).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
      }
      expect(open).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(10_000);
      expect(open).toHaveBeenCalledTimes(1);
    });
  }

  it("a newer request replaces the waiting one", () => {
    const older = vi.fn();
    const newer = vi.fn();
    typeInto(input);
    hold.scheduleAfterTyping(older);
    hold.scheduleAfterTyping(newer);
    vi.advanceTimersByTime(hold.TYPING_HOLD_MS);
    expect(older).not.toHaveBeenCalled();
    expect(newer).toHaveBeenCalledTimes(1);
  });
});
