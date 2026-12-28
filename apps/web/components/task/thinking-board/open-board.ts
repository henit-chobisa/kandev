import { create } from "zustand";

type OpenBoardState = {
  sessionId: string | null;
  open: (sessionId: string) => void;
  close: () => void;
};

/** Which session shows the board. Only a person opens it. */
export const useOpenBoard = create<OpenBoardState>((set) => ({
  sessionId: null,
  open: (sessionId) => set({ sessionId }),
  close: () => set({ sessionId: null }),
}));
