import type { SVGProps } from "react";

/**
 * The task status marks: solid rings, no outlined checks or warning triangles.
 * Each draws in currentColor, so callers set the colour with a text class.
 */
type RingIconProps = SVGProps<SVGSVGElement>;

/** Done: a solid circle with a white check. */
export function RingDoneIcon(props: RingIconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" {...props}>
      <circle cx="8" cy="8" r="6.5" fill="currentColor" />
      <path
        d="m5.3 8.2 1.8 1.8 3.6-3.8"
        stroke="#fff"
        strokeWidth="1.5"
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
