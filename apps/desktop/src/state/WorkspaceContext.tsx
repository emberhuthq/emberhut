import { createContext, useContext } from "react";
import { useStore, type StoreApi } from "zustand";
import type { WorkspaceState } from "./workspaceStore.ts";

const WorkspaceStoreContext = createContext<StoreApi<WorkspaceState> | null>(null);

export const WorkspaceStoreProvider = WorkspaceStoreContext.Provider;

export function useWorkspaceStoreApi(): StoreApi<WorkspaceState> {
  const store = useContext(WorkspaceStoreContext);
  if (!store) throw new Error("useWorkspaceStoreApi must be called inside WorkspaceStoreProvider");
  return store;
}

export function useWorkspace<T>(selector: (state: WorkspaceState) => T): T {
  const store = useWorkspaceStoreApi();
  return useStore(store, selector);
}

/** The workspace store when there is one (a panel shown inside and outside the workspace), else null. */
export function useOptionalWorkspaceStoreApi(): StoreApi<WorkspaceState> | null {
  return useContext(WorkspaceStoreContext);
}
