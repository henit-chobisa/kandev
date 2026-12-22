"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";

const RetainedStateStoreContext = createContext<Map<string, unknown> | null>(null);
const RetainedStateScopeContext = createContext<string | null>(null);

/**
 * Holds row UI state (an expanded tool call, an open turn group) for one
 * transcript while its rows unmount outside the virtual window.
 */
export function RetainedRowStateProvider({
  transcriptKey,
  children,
}: {
  transcriptKey: string | null;
  children: ReactNode;
}) {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new transcript starts empty.
  const store = useMemo(() => new Map<string, unknown>(), [transcriptKey]);
  return (
    <RetainedStateStoreContext.Provider value={store}>
      {children}
    </RetainedStateStoreContext.Provider>
  );
}

/** Names the message whose row state the hooks below it retain. */
export function RetainedStateScope({ id, children }: { id: string; children: ReactNode }) {
  return (
    <RetainedStateScopeContext.Provider value={id}>{children}</RetainedStateScopeContext.Provider>
  );
}

/**
 * `useState` that survives its row scrolling out of the virtual window and
 * back. `scope` defaults to the enclosing message; without a transcript
 * provider it is plain component state.
 */
export function useRetainedState<T>(
  slot: string,
  initial: T,
  scope?: string,
): [T, Dispatch<SetStateAction<T>>] {
  const store = useContext(RetainedStateStoreContext);
  const enclosingScope = useContext(RetainedStateScopeContext);
  const owner = scope ?? enclosingScope;
  const key = store && owner ? `${owner}\u0000${slot}` : null;
  const [value, setValue] = useState<T>(() =>
    key && store!.has(key) ? (store!.get(key) as T) : initial,
  );
  useEffect(() => {
    if (key && (store!.has(key) || !Object.is(value, initial))) store!.set(key, value);
  }, [initial, key, store, value]);
  return [value, setValue];
}
