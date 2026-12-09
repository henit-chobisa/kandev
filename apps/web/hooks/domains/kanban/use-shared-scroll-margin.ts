import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * Distance from the top of the shared scroller's content to the top of the
 * target, so a virtualizer bound to the shared scroller can place its rows.
 */
export function useSharedScrollMargin(
  scrollerRef: RefObject<HTMLElement | null> | null,
  targetRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): number {
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const scroller = scrollerRef?.current;
    const target = targetRef.current;
    if (!enabled || !scroller || !target) return undefined;
    const measure = () => {
      const next =
        target.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop;
      setMargin((previous) => (Math.abs(previous - next) < 0.5 ? previous : next));
    };
    measure();
    window.addEventListener("resize", measure);
    if (typeof ResizeObserver === "undefined") {
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [enabled, scrollerRef, targetRef]);
  return enabled ? margin : 0;
}
