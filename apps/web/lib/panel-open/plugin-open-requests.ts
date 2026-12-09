import { create } from "zustand";

/** One agent open request for a plugin panel. Agent input: untrusted. */
export type PluginOpenRequest = {
  readonly id: string;
  readonly params: Readonly<Record<string, string>>;
};

type PluginOpenRequestsState = {
  byPanelId: Record<string, PluginOpenRequest>;
  setRequest: (panelId: string, request: PluginOpenRequest) => void;
};

/**
 * Latest agent open request per dock panel id. In memory only and never in
 * dock panel params, so a layout restore or reload does not replay it.
 */
export const usePluginOpenRequests = create<PluginOpenRequestsState>((set) => ({
  byPanelId: {},
  setRequest: (panelId, request) =>
    set((state) => ({ byPanelId: { ...state.byPanelId, [panelId]: request } })),
}));
