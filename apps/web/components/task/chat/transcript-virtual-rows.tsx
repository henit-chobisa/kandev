"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  defaultRangeExtractor,
  observeElementRect,
  useVirtualizer,
  type Range,
  type Rect,
  type VirtualItem,
  type Virtualizer,
} from "@tanstack/react-virtual";
import type { RenderItem } from "@/hooks/use-processed-messages";
import { getItemKey } from "./message-list-shared";

/** Close to the mean measured row height of long mixed transcripts. */
export const TRANSCRIPT_ROW_ESTIMATE_PX = 176;
export const TRANSCRIPT_OVERSCAN_ROWS = 6;
const MEASUREMENT_CACHE_SESSIONS = 8;

/** Measured row sizes per session, so a remounted panel restores real geometry. */
const measurementCacheBySession = new Map<string, VirtualItem[]>();

function rememberMeasurements(sessionId: string, snapshot: VirtualItem[]) {
  measurementCacheBySession.delete(sessionId);
  if (snapshot.length === 0) return;
  measurementCacheBySession.set(sessionId, snapshot);
  while (measurementCacheBySession.size > MEASUREMENT_CACHE_SESSIONS) {
    const oldest = measurementCacheBySession.keys().next().value;
    if (oldest === undefined) break;
    measurementCacheBySession.delete(oldest);
  }
}

export type TranscriptVirtualRowsHandle = {
  /** Mounts the row for `key` synchronously; false when the key is not loaded. */
  ensureMounted: (key: string) => boolean;
};

type TranscriptVirtualRowsProps = {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  items: readonly RenderItem[];
  sessionId: string | null;
  /** Rows kept mounted wherever they are: DOM-located scroll targets and edges. */
  pinnedKeys: readonly (string | null | undefined)[];
  renderRow: (item: RenderItem, index: number) => ReactNode;
};

type TranscriptVirtualizer = Virtualizer<HTMLDivElement, HTMLDivElement>;

/** A hidden panel reports a zero rect; keep the last real one so the window holds. */
function useStableRectObserver() {
  return useMemo(() => {
    let lastRect: Rect | null = null;
    return (instance: TranscriptVirtualizer, cb: (rect: Rect) => void) =>
      observeElementRect(instance, (rect) => {
        if (rect.height === 0 && rect.width === 0) {
          cb(lastRect ?? { width: 0, height: window.innerHeight });
          return;
        }
        lastRect = rect;
        cb(rect);
      });
  }, []);
}

/**
 * Measures rows and records which keys have a real size. A hidden row
 * measures 0: it keeps its last size, and stays unmeasured so it is mounted
 * again once the panel shows.
 */
function useRowMeasurement(sessionId: string | null) {
  return useMemo(() => {
    const measured = new Set<string>(
      (sessionId ? measurementCacheBySession.get(sessionId) : undefined)?.map((item) =>
        String(item.key),
      ),
    );
    const measure = (
      element: HTMLDivElement,
      entry: ResizeObserverEntry | undefined,
      instance: TranscriptVirtualizer,
    ): number => {
      const key = instance.options.getItemKey(instance.indexFromElement(element));
      const size = readRowSize(element, entry, instance.itemSizeCache.get(key));
      if (size > 0) {
        measured.add(String(key));
        return size;
      }
      return instance.itemSizeCache.get(key) ?? TRANSCRIPT_ROW_ESTIMATE_PX;
    };
    return { measured, measure };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one record per mounted transcript.
  }, []);
}

/**
 * A row's unrounded border-box height. Rounded sizes would make every spacer
 * differ from the rows it replaces by a fraction of a pixel (zoom, fractional
 * line heights), and the reader's row would creep as rows unmount.
 */
function readRowSize(
  element: HTMLElement,
  entry: ResizeObserverEntry | undefined,
  cachedSize: number | undefined,
): number {
  const box = entry?.borderBoxSize?.[0];
  if (box) return box.blockSize;
  return cachedSize ?? element.getBoundingClientRect().height;
}

function readRowsTop(scroller: HTMLElement, rows: HTMLElement): number {
  return (
    rows.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  );
}

/** The rows' offset inside the scroller: the status rows and prompt bar sit above them. */
function useRowsScrollMargin(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  rowsRef: React.RefObject<HTMLDivElement | null>,
) {
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const rows = rowsRef.current;
    if (!scroller || !rows) return;
    const sync = () => {
      const next = Math.max(0, readRowsTop(scroller, rows));
      setScrollMargin((previous) => (previous === next ? previous : next));
    };
    sync();
    const observer = new ResizeObserver(sync);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [scrollRef, rowsRef]);
  return scrollMargin;
}

function useIndexByKey(items: readonly RenderItem[]) {
  return useMemo(() => {
    const map = new Map<string, number>();
    items.forEach((item, index) => map.set(getItemKey(item), index));
    return map;
  }, [items]);
}

/**
 * Rows mounted beyond the viewport window: pins, focus, a prepend's
 * carry-over, and every row not yet measured. A row is mounted once when it
 * arrives, so each spacer stands for real heights and mounting a row later
 * never moves the reader.
 */
/**
 * A row whose item changed (a message updated, a group grew) needs a new
 * measurement even while it is outside the window; until then the spacer
 * would keep its old height and the transcript would not grow or follow.
 */
function useForgetChangedRows(items: readonly RenderItem[], measured: Set<string>) {
  const itemByKeyRef = useRef(new Map<string, RenderItem>());
  const previous = itemByKeyRef.current;
  const next = new Map<string, RenderItem>();
  for (const item of items) {
    const key = getItemKey(item);
    const before = previous.get(key);
    if (before !== undefined && before !== item) measured.delete(key);
    next.set(key, item);
  }
  itemByKeyRef.current = next;
}

function pinnedIndexes(
  items: readonly RenderItem[],
  indexByKey: Map<string, number>,
  keys: readonly (string | null | undefined)[],
  measured: Set<string>,
) {
  const pinned = new Set<number>();
  if (items.length > 0) pinned.add(items.length - 1);
  items.forEach((item, index) => {
    if (!measured.has(getItemKey(item))) pinned.add(index);
  });
  for (const key of keys) {
    const index = key ? indexByKey.get(key) : undefined;
    if (index !== undefined) pinned.add(index);
  }
  return pinned;
}

type RenderedRow = { key: string; index: number };
type PrependHold = { keys: string[]; offset: number | null };

/**
 * Holds the window on the rows that were on screen through a render that
 * inserts rows above them (an older page, or a task description replaced by
 * stored prompts). Until a scroll event reports the re-anchored offset, the
 * virtualizer's offset is stale and its window would swap the reader's rows
 * for the new top rows.
 */
function usePrependHold(
  indexByKey: Map<string, number>,
  virtualizerRef: React.RefObject<TranscriptVirtualizer | null>,
) {
  const renderedRowsRef = useRef<RenderedRow[]>([]);
  const holdRef = useRef<PrependHold | null>(null);
  const offset = virtualizerRef.current?.scrollOffset ?? null;
  const prepended = renderedRowsRef.current.some(
    ({ key, index }) => (indexByKey.get(key) ?? -1) > index,
  );
  if (prepended) {
    holdRef.current = { keys: renderedRowsRef.current.map((row) => row.key), offset };
  } else if (holdRef.current && holdRef.current.offset !== offset) {
    holdRef.current = null;
  }
  const hold = holdRef.current;
  return { holding: hold !== null, carried: hold?.keys ?? [], renderedRowsRef };
}

function useForcedRow(sessionId: string | null) {
  const [forced, setForced] = useState<{ sessionId: string | null; key: string } | null>(null);
  const forcedKey = forced?.sessionId === sessionId ? forced.key : null;
  return { forcedKey, setForced };
}

function useFocusedRow(
  rowsRef: React.RefObject<HTMLDivElement | null>,
  items: readonly RenderItem[],
) {
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  useEffect(() => {
    const rows = rowsRef.current;
    if (!rows) return;
    const onFocusIn = (event: FocusEvent) => {
      const row = (event.target as Element | null)?.closest<HTMLElement>("[data-index]");
      const index = row ? Number(row.dataset.index) : NaN;
      const item = Number.isInteger(index) ? items[index] : undefined;
      setFocusedKey(item ? getItemKey(item) : null);
    };
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      if (!next || !rows.contains(next)) setFocusedKey(null);
    };
    rows.addEventListener("focusin", onFocusIn);
    rows.addEventListener("focusout", onFocusOut);
    return () => {
      rows.removeEventListener("focusin", onFocusIn);
      rows.removeEventListener("focusout", onFocusOut);
    };
  }, [items, rowsRef]);
  return focusedKey;
}

function useTranscriptVirtualizer(
  props: TranscriptVirtualRowsProps,
  rowsRef: React.RefObject<HTMLDivElement | null>,
  pinned: Set<number>,
  holding: boolean,
  measureRow: ReturnType<typeof useRowMeasurement>["measure"],
) {
  const { scrollRef, items, sessionId } = props;
  const scrollMargin = useRowsScrollMargin(scrollRef, rowsRef);
  const observeRect = useStableRectObserver();
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = new Set(holding ? [] : defaultRangeExtractor(range));
      for (const index of pinned) if (index < range.count) indexes.add(index);
      return [...indexes].sort((a, b) => a - b);
    },
    [pinned, holding],
  );
  const getKey = useCallback((index: number) => getItemKey(items[index]), [items]);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => TRANSCRIPT_ROW_ESTIMATE_PX,
    getItemKey: getKey,
    overscan: TRANSCRIPT_OVERSCAN_ROWS,
    scrollMargin,
    rangeExtractor,
    measureElement: measureRow,
    observeElementRect: observeRect,
    // A zero rect yields no range, so the first commit would mount no rows
    // (not even pinned ones) and the transcript would grow a frame later.
    initialRect: { width: 0, height: typeof window === "undefined" ? 0 : window.innerHeight },
    initialOffset: () => scrollRef.current?.scrollTop ?? 0,
    // A synchronous render inside the scroll event would flush the other
    // transcript state queued by that event before the remaining scroll
    // listeners read their geometry.
    useFlushSync: false,
    // The scroll owners place the transcript; the virtualizer only reads the
    // offset. Its own write on attach would reset a restored position to 0.
    scrollToFn: () => {},
    initialMeasurementsCache: sessionId ? measurementCacheBySession.get(sessionId) : undefined,
  });
  // Rows are measured when they arrive, so a mounted row's later resize is
  // left to the browser, as for the unvirtualized transcript.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false;
  useEffect(() => {
    if (!sessionId) return;
    return () => rememberMeasurements(sessionId, virtualizer.takeSnapshot());
  }, [sessionId, virtualizer]);
  return virtualizer;
}

function renderWindow(
  virtualizer: TranscriptVirtualizer,
  items: readonly RenderItem[],
  renderRow: TranscriptVirtualRowsProps["renderRow"],
) {
  const scrollMargin = virtualizer.options.scrollMargin;
  const nodes: ReactNode[] = [];
  let cursor = scrollMargin;
  for (const virtualItem of virtualizer.getVirtualItems()) {
    const item = items[virtualItem.index];
    if (!item) continue;
    const gap = virtualItem.start - cursor;
    if (gap > 0) nodes.push(<TranscriptSpacer key={`gap-${virtualItem.key}`} height={gap} />);
    nodes.push(
      <div
        key={virtualItem.key}
        data-index={virtualItem.index}
        ref={virtualizer.measureElement}
        className="flow-root"
      >
        {renderRow(item, virtualItem.index)}
      </div>,
    );
    cursor = virtualItem.end;
  }
  const tail = scrollMargin + virtualizer.getTotalSize() - cursor;
  if (tail > 0) nodes.push(<TranscriptSpacer key="gap-tail" height={tail} />);
  return nodes;
}

function TranscriptSpacer({ height }: { height: number }) {
  return <div aria-hidden data-transcript-spacer style={{ height, overflowAnchor: "none" }} />;
}

/**
 * Mounts only the transcript rows near the viewport, in normal document flow:
 * spacer blocks stand in for the measured (or estimated) height of the rows
 * outside the window, so scrollTop and scrollHeight keep their meaning for the
 * native scroll owners. Pinned rows (scroll targets, the prompt edges, the
 * newest row, the focused row) stay mounted wherever they are.
 */
export const TranscriptVirtualRows = forwardRef<
  TranscriptVirtualRowsHandle,
  TranscriptVirtualRowsProps
>(function TranscriptVirtualRows(props, ref) {
  const { items, sessionId, pinnedKeys, renderRow } = props;
  const rowsRef = useRef<HTMLDivElement>(null);
  const { forcedKey, setForced } = useForcedRow(sessionId);
  const focusedKey = useFocusedRow(rowsRef, items);
  const indexByKey = useIndexByKey(items);
  const virtualizerRef = useRef<TranscriptVirtualizer | null>(null);
  const { holding, carried, renderedRowsRef } = usePrependHold(indexByKey, virtualizerRef);
  const { measured, measure } = useRowMeasurement(sessionId);
  useForgetChangedRows(items, measured);
  const pinned = pinnedIndexes(
    items,
    indexByKey,
    [...pinnedKeys, forcedKey, focusedKey, ...carried],
    measured,
  );
  const virtualizer = useTranscriptVirtualizer(props, rowsRef, pinned, holding, measure);
  virtualizerRef.current = virtualizer;
  const nodes = renderWindow(virtualizer, items, renderRow);
  useLayoutEffect(() => {
    // A mounted row whose item changed without changing size gets no resize
    // callback; take its size here so it can leave the window again.
    for (const virtualItem of virtualizer.getVirtualItems()) {
      const key = String(virtualItem.key);
      if (measured.has(key)) continue;
      const element = virtualizer.elementsCache.get(virtualItem.key);
      const height = element?.getBoundingClientRect().height ?? 0;
      if (height > 0 && Math.abs(height - virtualItem.size) < 0.5) measured.add(key);
    }
    renderedRowsRef.current = virtualizer
      .getVirtualItems()
      .map((virtualItem) => ({ key: String(virtualItem.key), index: virtualItem.index }));
  });
  useImperativeHandle(
    ref,
    () => ({
      ensureMounted: (key: string) => {
        if (!indexByKey.has(key)) return false;
        const rows = rowsRef.current;
        if (rows?.querySelector(`[id="msg-${CSS.escape(key)}"]`)) return true;
        flushSync(() => setForced({ sessionId, key }));
        return true;
      },
    }),
    [indexByKey, sessionId, setForced],
  );
  return (
    <div ref={rowsRef} data-transcript-rows>
      {nodes}
    </div>
  );
});
