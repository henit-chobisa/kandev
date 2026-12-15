"use client";

import { useEffect } from "react";
import { useAppStore } from "@/components/state-provider";
import { getWebSocketClient } from "@/lib/ws/connection";

/** At most one heartbeat this often. */
export const PRESENCE_HEARTBEAT_MS = 30_000;
/** No mouse or keyboard input for this long means the person stepped away. */
export const PRESENCE_IDLE_MS = 5 * 60_000;

const PRESENCE_ACTION = "user.presence.heartbeat";
const INPUT_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

export type HeartbeatInput = {
  visible: boolean;
  focused: boolean;
  now: number;
  lastInputAt: number;
  lastSentAt: number;
};

/**
 * A window reports presence while it is visible, focused and was used in the
 * last PRESENCE_IDLE_MS, throttled to one heartbeat per PRESENCE_HEARTBEAT_MS.
 */
export function shouldSendHeartbeat({
  visible,
  focused,
  now,
  lastInputAt,
  lastSentAt,
}: HeartbeatInput): boolean {
  return (
    visible &&
    focused &&
    now - lastInputAt < PRESENCE_IDLE_MS &&
    now - lastSentAt >= PRESENCE_HEARTBEAT_MS
  );
}

/**
 * Tells the backend the person is at this window, so it holds back phone
 * pushes and the desktop banner for questions while they are here.
 */
export function usePresenceHeartbeat() {
  const connected = useAppStore((state) => state.connection.status === "connected");

  useEffect(() => {
    if (!connected) return;
    let lastInputAt = -Infinity;
    let lastSentAt = -Infinity;

    const tick = () => {
      const now = Date.now();
      const send = shouldSendHeartbeat({
        visible: document.visibilityState === "visible",
        focused: document.hasFocus(),
        now,
        lastInputAt,
        lastSentAt,
      });
      const client = getWebSocketClient();
      if (!send || !client) return;
      lastSentAt = now;
      client.request(PRESENCE_ACTION, {}).catch(() => undefined);
    };
    const onInput = () => {
      lastInputAt = Date.now();
      tick();
    };

    for (const event of INPUT_EVENTS) {
      window.addEventListener(event, onInput, { passive: true, capture: true });
    }
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    const interval = window.setInterval(tick, PRESENCE_HEARTBEAT_MS);
    return () => {
      for (const event of INPUT_EVENTS) {
        window.removeEventListener(event, onInput, { capture: true });
      }
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
      window.clearInterval(interval);
    };
  }, [connected]);
}
