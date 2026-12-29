import { create } from "zustand";

type Board = { taskId: string; sessionId: string };

type OpenBoardState = {
  board: Board | null;
  /** In a small window, with Kandev in front. */
  isSmall: boolean;
  open: (board: Board) => void;
  shrink: () => void;
  close: () => void;
};

/** Which session shows the board. Only a person opens it. */
export const useOpenBoard = create<OpenBoardState>((set) => ({
  board: null,
  isSmall: false,
  open: (board) => set({ board, isSmall: false }),
  shrink: () => set({ isSmall: true }),
  close: () => set({ board: null, isSmall: false }),
}));
