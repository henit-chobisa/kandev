import { describe, expect, it } from "vitest";
import {
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_IDLE_MS,
  shouldSendHeartbeat,
  type HeartbeatInput,
} from "./use-presence-heartbeat";

const NOW = 10_000_000;
const base: HeartbeatInput = {
  visible: true,
  focused: true,
  now: NOW,
  lastInputAt: NOW - 1_000,
  lastSentAt: -Infinity,
};

describe("shouldSendHeartbeat", () => {
  it.each([
    { name: "visible, focused and used", input: {}, want: true },
    { name: "hidden window", input: { visible: false }, want: false },
    { name: "unfocused window", input: { focused: false }, want: false },
    { name: "no input yet", input: { lastInputAt: -Infinity }, want: false },
    { name: "idle at the boundary", input: { lastInputAt: NOW - PRESENCE_IDLE_MS }, want: false },
    {
      name: "sent too recently",
      input: { lastSentAt: NOW - PRESENCE_HEARTBEAT_MS + 1 },
      want: false,
    },
    { name: "throttle elapsed", input: { lastSentAt: NOW - PRESENCE_HEARTBEAT_MS }, want: true },
  ] as Array<{ name: string; input: Partial<HeartbeatInput>; want: boolean }>)(
    "$name",
    ({ input, want }) => {
      expect(shouldSendHeartbeat({ ...base, ...input })).toBe(want);
    },
  );
});
