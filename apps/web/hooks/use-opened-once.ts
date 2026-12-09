import { useState } from "react";

/**
 * True from the first render where `open` is true onward. A lazily loaded
 * dialog mounts on its first open and stays mounted, so it still animates
 * closed and keeps its state between opens.
 */
export function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}
