import { useEffect, useRef } from "react";

/**
 * Runs `tick` every `ms` while the document is visible. A hidden tab runs no
 * timer; when it shows again, `tick` runs once at once and the interval
 * restarts. Returns the stop function.
 */
export function startVisibleInterval(tick: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const sync = () => {
    if (document.hidden) {
      stop();
      return;
    }
    if (timer !== null) return;
    timer = setInterval(tick, ms);
  };
  const onVisibilityChange = () => {
    if (!document.hidden && timer === null) tick();
    sync();
  };
  sync();
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    stop();
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

/** `startVisibleInterval` for the life of a component, while `enabled`. */
export function useVisibleInterval(tick: () => void, ms: number, enabled = true): void {
  const tickRef = useRef(tick);
  useEffect(() => {
    tickRef.current = tick;
  });
  useEffect(() => {
    if (!enabled) return;
    return startVisibleInterval(() => tickRef.current(), ms);
  }, [enabled, ms]);
}

/** The previous box when the next one measures the same, so a re-measure
 *  that moved nothing does not re-render. */
export function keepIfSameBox<T extends Record<string, number>>(prev: T | null, next: T): T {
  if (!prev) return next;
  for (const key of Object.keys(next)) if (prev[key] !== next[key]) return next;
  return prev;
}
