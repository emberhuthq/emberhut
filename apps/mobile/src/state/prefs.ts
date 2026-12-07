import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { createStore } from "zustand/vanilla";
import type { Appearance, ThemeChange, ThemePage } from "@/api";
import type { TaskLocus } from "@/features/tasks/locus";
import { mainRoom } from "@/config/constants";
import { isCurrentThemePage } from "@/theme/builtIn";

export type ThemePreference = Appearance;

/** The Sessions tab's Worker and Environment picks (sessionFilters.ts); none picked: all. */
export interface SessionFilter {
  workers?: string[] | null;
  machines?: string[] | null;
  accounts?: string[] | null;
}

/** How Needs you is grouped: by project, the default, or by when you have to decide. */
export type NeedsGroupingPreference = "project" | "when";

/** Where the agents' rooms sit in the rooms list: after the paused fold, the default, or before it. */
export type AgentsPlace = "below" | "above";

export interface PrefsState {
  /** The appearance this phone kept for itself before the theme lived on the server: sent there once. */
  theme: ThemePreference;
  /** The last theme Emberhut answered (or the change you made on top of it), so the app looks right offline. */
  themeCache: ThemePage | null;
  /** A theme change made offline, sent when Emberhut answers again. */
  themePending: ThemeChange | null;
  /** The local appearance above has been offered to the server (or the server already had a choice). */
  themeMigrated: boolean;
  /** The room on screen, kept across launches. */
  room: number;
  needsGrouping: NeedsGroupingPreference;
  /** The Tasks tab's locus of control filter: all tasks, your own tasks, or delegated agent tasks. */
  taskLocus: TaskLocus;
  /** The Sessions tab's Worker and Environment picks, kept across launches. */
  sessionFilter: SessionFilter;
  /** Whether the rooms list shows the agents' rooms; hidden ones still open from Settings › Appearance. */
  showAgents: boolean;
  agentsPlace: AgentsPlace;
  /** The server's last word on whether it keeps task plans (state.ui.taskPlans), so the tabs are right before it answers. */
  taskPlans: boolean;
  /** A session's screen shows every step, thinking, timers and tokens, as it did before the calm view. */
  sessionDetails: boolean;
  /** A session's screen shows its thinking in the calm view too. */
  sessionThinking: boolean;
  /** Last known display name of the user's Home computer, shown when it goes to sleep. */
  homeDeviceName: string | null;
  /** Whether the one-time HealthKit data-scope explanation sheet has been shown and accepted. */
  healthScopeExplained: boolean;
  setTheme: (theme: ThemePreference) => void;
  setThemeCache: (page: ThemePage | null) => void;
  setThemePending: (change: ThemeChange | null) => void;
  setThemeMigrated: () => void;
  setRoom: (room: number) => void;
  setNeedsGrouping: (grouping: NeedsGroupingPreference) => void;
  setTaskLocus: (locus: TaskLocus) => void;
  setSessionFilter: (filter: SessionFilter) => void;
  setShowAgents: (show: boolean) => void;
  setAgentsPlace: (place: AgentsPlace) => void;
  setTaskPlans: (on: boolean) => void;
  setSessionDetails: (on: boolean) => void;
  setSessionThinking: (on: boolean) => void;
  setHomeDeviceName: (name: string | null) => void;
  setHealthScopeExplained: () => void;
}

/** What this device keeps for itself (not secrets: those are in secure storage). */
export function createPrefsStore(storage: StateStorage) {
  return createStore<PrefsState>()(
    persist(
      (set) => ({
        theme: "system",
        themeCache: null,
        themePending: null,
        themeMigrated: false,
        room: mainRoom,
        needsGrouping: "project",
        taskLocus: "all",
        sessionFilter: {},
        showAgents: true,
        agentsPlace: "below",
        taskPlans: false,
        sessionDetails: false,
        sessionThinking: false,
        homeDeviceName: null,
        healthScopeExplained: false,
        setTheme: (theme) => set({ theme }),
        setThemeCache: (themeCache) => set({ themeCache }),
        setThemePending: (themePending) => set({ themePending }),
        setThemeMigrated: () => set({ themeMigrated: true }),
        setRoom: (room) => set({ room }),
        setNeedsGrouping: (needsGrouping) => set({ needsGrouping }),
        setTaskLocus: (taskLocus) => set({ taskLocus }),
        setSessionFilter: (sessionFilter) => set({ sessionFilter }),
        setShowAgents: (showAgents) => set({ showAgents }),
        setAgentsPlace: (agentsPlace) => set({ agentsPlace }),
        setTaskPlans: (taskPlans) => set({ taskPlans }),
        setSessionDetails: (sessionDetails) => set({ sessionDetails }),
        setSessionThinking: (sessionThinking) => set({ sessionThinking }),
        setHomeDeviceName: (homeDeviceName) => set({ homeDeviceName }),
        setHealthScopeExplained: () => set({ healthScopeExplained: true }),
      }),
      {
        name: "emberhut.prefs",
        // Version 2 invalidates cached v1 theme pages (paper default -> linear v2 default) while keeping user prefs intact.
        version: 2,
        migrate: (persisted, version) => {
          const state = persisted as Partial<PrefsState> | null | undefined;
          if (!state || typeof state !== "object") return persisted as PrefsState;
          if (version < 2 || !isCurrentThemePage(state.themeCache)) {
            return { ...state, themeCache: null } as PrefsState;
          }
          return state as PrefsState;
        },
        storage: createJSONStorage(() => storage),
        partialize: ({
          theme,
          themeCache,
          themePending,
          themeMigrated,
          room,
          needsGrouping,
          taskLocus,
          sessionFilter,
          showAgents,
          agentsPlace,
          taskPlans,
          sessionDetails,
          sessionThinking,
          homeDeviceName,
          healthScopeExplained,
        }) => ({
          theme,
          themeCache,
          themePending,
          themeMigrated,
          room,
          needsGrouping,
          taskLocus,
          sessionFilter,
          showAgents,
          agentsPlace,
          taskPlans,
          sessionDetails,
          sessionThinking,
          homeDeviceName,
          healthScopeExplained,
        }),
      },
    ),
  );
}

/** Stable selectors (each returns a primitive or stored function reference). */
export const selectNeedsGrouping = (s: PrefsState): NeedsGroupingPreference => s.needsGrouping;
export const selectSetNeedsGrouping = (s: PrefsState) => s.setNeedsGrouping;
export const selectTaskLocus = (s: PrefsState): TaskLocus => s.taskLocus;
export const selectSetTaskLocus = (s: PrefsState) => s.setTaskLocus;
