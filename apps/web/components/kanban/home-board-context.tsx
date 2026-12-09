import { createContext, useContext, type ReactNode, type RefObject } from "react";

/** True inside the desktop Home board layout, which renders the Home board look. */
export const HomeBoardLookContext = createContext(false);

export function useHomeBoardLook(): boolean {
  return useContext(HomeBoardLookContext);
}

/** The Home page's vertical scroller; compact lane lists virtualize against it. */
export const HomeBoardScrollerContext = createContext<RefObject<HTMLElement | null> | null>(null);

export function useHomeBoardScroller(): RefObject<HTMLElement | null> | null {
  return useContext(HomeBoardScrollerContext);
}

/** The Home page's vertical scroller, shared with the lane lists that virtualize against it. */
export function SwimlaneScroller({
  scrollerRef,
  className,
  children,
}: {
  scrollerRef: RefObject<HTMLDivElement | null>;
  className: string;
  children: ReactNode;
}) {
  return (
    <div ref={scrollerRef} className={className} data-testid="swimlane-container">
      <HomeBoardScrollerContext.Provider value={scrollerRef}>
        {children}
      </HomeBoardScrollerContext.Provider>
    </div>
  );
}
