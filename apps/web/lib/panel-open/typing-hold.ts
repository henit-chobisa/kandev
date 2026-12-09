/**
 * Holds agent panel opens while the owner types. A key in a text field
 * within the last TYPING_HOLD_MS delays the open until that much time has
 * passed since the last key. One pending slot: a newer request replaces the
 * waiting one, and each request runs at most once.
 */
export const TYPING_HOLD_MS = 2000;

let lastKeyAt = Number.NEGATIVE_INFINITY;
let pendingRun: (() => void) | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
let installed = false;

/** Input, textarea, or an editable element (CodeMirror, rich text). */
export function isTextField(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return true;
  return target.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

export function noteKey(): void {
  lastKeyAt = Date.now();
}

function fire(): void {
  pendingTimer = null;
  const wait = lastKeyAt + TYPING_HOLD_MS - Date.now();
  if (wait > 0) {
    pendingTimer = setTimeout(fire, wait);
    return;
  }
  const run = pendingRun;
  pendingRun = null;
  run?.();
}

/** Run `run` once the typing hold allows it, replacing any waiting run. */
export function scheduleAfterTyping(run: () => void): void {
  if (pendingTimer !== null) clearTimeout(pendingTimer);
  pendingTimer = null;
  pendingRun = run;
  fire();
}

/** Installs one capture keydown listener on the document; later calls do nothing. */
export function installTypingHold(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener(
    "keydown",
    (event) => {
      if (isTextField(event.target)) noteKey();
    },
    true,
  );
}
