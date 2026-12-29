"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { IconArrowsMaximize, IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Button } from "@kandev/ui/button";

const EDGE = 12;
const WIDTH = 440;
/** The backdrop that shows around the board. */
const FRAME = 14;
/** Starts above the chat box, so it does not cover it. */
const START = { right: 24, bottom: 148 };
/** Below this a press is a click, not a drag. */
const DRAG_START = 4;

type Place = { right: number; bottom: number };
type SmallWindow = { x: number; y: number; width: number; height: number };

function useScreen() {
  const [screen, setScreen] = useState({ width: innerWidth, height: innerHeight });
  useEffect(() => {
    const measure = () => setScreen({ width: innerWidth, height: innerHeight });
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, []);
  return screen;
}

const between = (value: number, most: number) => Math.max(EDGE, Math.min(value, most - EDGE));

/** Where the small window and the board inside its frame are. The window keeps its distance to the bottom right corner and stays on screen. */
export function useSmallWindow() {
  const screen = useScreen();
  const [place, setPlace] = useState<Place>(START);
  const width = Math.min(WIDTH, screen.width * 0.45);
  const scale = (width - 2 * FRAME) / screen.width;
  const height = screen.height * scale + 2 * FRAME;
  const right = between(place.right, screen.width - width);
  const bottom = between(place.bottom, screen.height - height);
  const tile: SmallWindow = {
    x: screen.width - width - right,
    y: screen.height - height - bottom,
    width,
    height,
  };
  const board = { x: tile.x + FRAME, y: tile.y + FRAME, scale };
  return { tile, board, place: { right, bottom }, setPlace };
}

const WALLPAPER = [
  "radial-gradient(90% 120% at 0% 0%, color-mix(in oklab, #ff8a5c 62%, var(--background)), transparent)",
  "radial-gradient(90% 120% at 100% 100%, color-mix(in oklab, #ff9fbe 58%, var(--background)), transparent)",
  "color-mix(in oklab, #ffd3a8 60%, var(--background))",
].join(", ");

/** The soft wallpaper behind the small board, like the frame of a shared screenshot. */
export function SmallWindowBackdrop({ tile }: { tile: SmallWindow }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed z-40 rounded-[20px] shadow-2xl ring-1 ring-foreground/10 animate-in fade-in duration-300"
      style={{
        width: tile.width,
        height: tile.height,
        left: tile.x,
        top: tile.y,
        background: WALLPAPER,
      }}
    />
  );
}

type Props = {
  tile: SmallWindow;
  place: Place;
  onMove: (place: Place) => void;
  onDragging: (isDragging: boolean) => void;
  onGrow: () => void;
  onClose: () => void;
};

/** Lies over the small board: drag it anywhere, click it to go back to the full board. */
export function SmallWindowFrame({ tile, place, onMove, onDragging, onGrow, onClose }: Props) {
  const { t } = useTranslation();
  const press = useRef<{ x: number; y: number; from: Place; moved: boolean } | null>(null);

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    press.current = { x: event.clientX, y: event.clientY, from: place, moved: false };
  };
  const move = (event: PointerEvent) => {
    const start = press.current;
    if (!start) return;
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (!start.moved && Math.hypot(x, y) < DRAG_START) return;
    if (!start.moved) onDragging(true);
    start.moved = true;
    onMove({ right: start.from.right - x, bottom: start.from.bottom - y });
  };
  const end = (isClick: boolean) => {
    const start = press.current;
    press.current = null;
    if (!start) return;
    if (start.moved) onDragging(false);
    else if (isClick) onGrow();
  };

  return (
    <div
      data-testid="thinking-board-small"
      className="group fixed z-40"
      style={{
        width: tile.width,
        height: tile.height,
        left: tile.x,
        top: tile.y,
      }}
    >
      <div
        className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => end(true)}
        onPointerCancel={() => end(false)}
      />
      <div className="absolute right-5 top-5 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t("task:thinkingBoardGrow")}
          className="h-7 w-7 cursor-pointer rounded-full bg-background shadow-md"
          onClick={onGrow}
        >
          <IconArrowsMaximize className="h-3.5 w-3.5" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t("task:thinkingBoardClose")}
          className="h-7 w-7 cursor-pointer rounded-full bg-background shadow-md"
          onClick={onClose}
        >
          <IconX className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
