import type { SVGProps } from "react";

/**
 * The task status marks: rings, no warning triangles.
 * Each draws in currentColor, so callers set the colour with a text class.
 */
type RingIconProps = SVGProps<SVGSVGElement>;

/** Done: a ring with a check inside, drawn like the running icon (24 box, 2 stroke). */
export function RingDoneIcon(props: RingIconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" {...props}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
      <path
        d="m8 12.3 2.8 2.8 5.4-5.7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Needs attention: a ring with a dot. */
export function RingAttentionIcon(props: RingIconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" {...props}>
      <circle cx="8" cy="8" r="5.7" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="8" cy="8" r="2.4" fill="currentColor" />
    </svg>
  );
}

/** Part way: a ring, half filled. */
export function RingHalfIcon(props: RingIconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" {...props}>
      <circle cx="8" cy="8" r="5.7" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 4.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" />
    </svg>
  );
}

export const RING_DONE_CLASS = "text-[#3e9b5b]";
export const RING_ATTENTION_CLASS = "text-[#d9822b]";
export const RING_HALF_CLASS = "text-[#c0773a]";
