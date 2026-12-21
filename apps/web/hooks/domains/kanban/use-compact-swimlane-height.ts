import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { WorkflowStep } from "@/components/kanban-column";

/** Room for the drop slot a lane shows below its last card while a card is dragged over it. */
export const DRAG_DROP_SLOT_PX = 76;

/**
 * A lane grows with its tallest column up to about four and a half cards, then holds that height
 * and its columns scroll inside it, so a busy workflow never makes the Home page long.
 */
export const LANE_MAX_HEIGHT = "25rem";

function toColumnHeight(height: number): string {
  return `clamp(12.5rem, ${height}px, ${LANE_MAX_HEIGHT})`;
}

export function useCompactSwimlaneHeight(
  enabled: boolean,
  steps: WorkflowStep[],
  isDragging: boolean,
) {
  const [heights, setHeights] = useState<Record<string, number>>({});
  const scopeRef = useRef({ enabled, steps });
  scopeRef.current = { enabled, steps };
  const onNaturalHeightChange = useCallback((stepId: string, height: number) => {
    const scope = scopeRef.current;
    if (!scope.enabled || !scope.steps.some((step) => step.id === stepId)) return;
    setHeights((previous) =>
      previous[stepId] === height ? previous : { ...previous, [stepId]: height },
    );
  }, []);
  useLayoutEffect(() => {
    setHeights((previous) => {
      const entries = Object.entries(previous).filter(
        ([id]) => enabled && steps.some((step) => step.id === id),
      );
      return entries.length === Object.keys(previous).length
        ? previous
        : Object.fromEntries(entries);
    });
  }, [enabled, steps]);
  const naturalHeight = Math.max(0, ...steps.map((step) => heights[step.id] ?? 0));
  const settledHeight = useRef(naturalHeight);
  useLayoutEffect(() => {
    if (!isDragging) settledHeight.current = naturalHeight;
  }, [isDragging, naturalHeight]);
  const columnHeight = isDragging
    ? toColumnHeight(settledHeight.current + DRAG_DROP_SLOT_PX)
    : toColumnHeight(naturalHeight);
  return {
    columnHeight: enabled ? columnHeight : undefined,
    onNaturalHeightChange: enabled ? onNaturalHeightChange : undefined,
  };
}
