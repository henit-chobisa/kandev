import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export type RunningIconPhase = "running" | "preparing";

type RunningIconProps = Omit<ComponentProps<"svg">, "children"> & {
  /** "preparing" fades slower (2.4s) than "running" (1.6s). */
  phase?: RunningIconPhase;
};

/**
 * The one "work is running" glyph: a ring with a half-filled core that fades
 * in and out (plain CSS keyframes in globals.css, `.running-icon-core`). Colour
 * and size come from the caller's classes; reduced motion shows it still.
 */
export function RunningIcon({ phase = "running", className, ...props }: RunningIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      {...props}
      data-running-icon=""
      data-loading-phase={phase}
      className={cn("shrink-0", className)}
    >
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
      <path className="running-icon-core" d="M12 6.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" />
    </svg>
  );
}
