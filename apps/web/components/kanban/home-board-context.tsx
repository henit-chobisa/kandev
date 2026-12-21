import { createContext, useContext } from "react";

/** True inside the desktop Home board layout, which renders the Home board look. */
export const HomeBoardLookContext = createContext(false);

export function useHomeBoardLook(): boolean {
  return useContext(HomeBoardLookContext);
}
