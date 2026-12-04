import { createStore } from "zustand/vanilla";
import type { DecisionGate, DecisionWeight } from "./model";

export interface ResolvedDecisionEntry {
  itemKey: string;
  taskId: number | null;
  keyLabel: string;
  headline: string;
  outcome: string;
  gate: DecisionGate;
}

export const EMPTY_RESOLVED_DECISIONS: readonly ResolvedDecisionEntry[] = Object.freeze([]);
export const EMPTY_SKIPPED_KEYS: readonly string[] = Object.freeze([]);

export type NeedsViewMode = "deck" | "list";

export interface NeedsUiState {
  selectedProject: string;
  focusedProject: string | null;
  focusedInitialTotal: number;
  weightFilter: DecisionWeight;
  viewMode: NeedsViewMode;
  deckIndex: number;
  skippedKeys: readonly string[];
  resolvedByProject: Readonly<Record<string, readonly ResolvedDecisionEntry[]>>;
  setSelectedProject: (projectKey: string) => void;
  enterProjectFocus: (projectKey: string, totalCount: number) => void;
  exitProjectFocus: () => void;
  setWeightFilter: (weight: DecisionWeight) => void;
  setViewMode: (mode: NeedsViewMode) => void;
  setDeckIndex: (index: number) => void;
  skipItem: (itemKey: string) => void;
  recordResolved: (projectKey: string, entry: ResolvedDecisionEntry) => void;
  unrecordResolvedByTask: (taskId: number) => void;
  reset: () => void;
}

const initialSnapshot = {
  selectedProject: "all",
  focusedProject: null as string | null,
  focusedInitialTotal: 0,
  weightFilter: "all" as DecisionWeight,
  viewMode: "deck" as NeedsViewMode,
  deckIndex: 0,
  skippedKeys: EMPTY_SKIPPED_KEYS,
  resolvedByProject: {} as Readonly<Record<string, readonly ResolvedDecisionEntry[]>>,
};

/**
 * Ephemeral UI store for the Needs you triage deck: active project pill, Project Focus Mode, decision-weight filter,
 * skipped-card ordering, and handled-decision log per project (supporting Zeigarnik closure and Undo reconciliation).
 */
export function createNeedsUiStore() {
  return createStore<NeedsUiState>()((set) => ({
    ...initialSnapshot,

    setSelectedProject(projectKey) {
      set((s) => ({
        selectedProject: projectKey,
        focusedProject: projectKey === "all" ? null : s.focusedProject === projectKey ? s.focusedProject : null,
        focusedInitialTotal: projectKey === "all" ? 0 : s.focusedProject === projectKey ? s.focusedInitialTotal : 0,
        deckIndex: 0,
      }));
    },

    enterProjectFocus(projectKey, totalCount) {
      set((s) => {
        const cleanResolved =
          totalCount > 0 && projectKey in s.resolvedByProject
            ? Object.fromEntries(Object.entries(s.resolvedByProject).filter(([k]) => k !== projectKey))
            : s.resolvedByProject;
        return {
          focusedProject: projectKey,
          selectedProject: projectKey,
          focusedInitialTotal: Math.max(0, totalCount),
          deckIndex: 0,
          skippedKeys: EMPTY_SKIPPED_KEYS,
          resolvedByProject: cleanResolved,
        };
      });
    },

    exitProjectFocus() {
      set({
        focusedProject: null,
        selectedProject: "all",
        focusedInitialTotal: 0,
        deckIndex: 0,
      });
    },

    setWeightFilter(weight) {
      set({ weightFilter: weight, deckIndex: 0 });
    },

    setViewMode(mode) {
      set((s) => (s.viewMode === mode ? s : { viewMode: mode }));
    },

    setDeckIndex(index) {
      const clamped = Math.max(0, index);
      set((s) => (s.deckIndex === clamped ? s : { deckIndex: clamped }));
    },

    skipItem(itemKey) {
      set((s) => {
        const next = [...s.skippedKeys.filter((k) => k !== itemKey), itemKey];
        if (next.length === s.skippedKeys.length && next.every((k, i) => k === s.skippedKeys[i])) return s;
        return { skippedKeys: next };
      });
    },

    recordResolved(projectKey, entry) {
      set((s) => {
        const existing = s.resolvedByProject[projectKey] ?? EMPTY_RESOLVED_DECISIONS;
        if (existing.some((e) => e.itemKey === entry.itemKey)) return s;
        return {
          resolvedByProject: {
            ...s.resolvedByProject,
            [projectKey]: [...existing, entry],
          },
        };
      });
    },

    unrecordResolvedByTask(taskId) {
      set((s) => {
        let changed = false;
        const next: Record<string, readonly ResolvedDecisionEntry[]> = {};
        for (const [key, list] of Object.entries(s.resolvedByProject)) {
          const filtered = list.filter((e) => e.taskId !== taskId);
          if (filtered.length !== list.length) {
            changed = true;
            if (filtered.length > 0) next[key] = filtered;
          } else {
            next[key] = list;
          }
        }
        return changed ? { resolvedByProject: next } : s;
      });
    },

    reset() {
      set({ ...initialSnapshot, resolvedByProject: {} });
    },
  }));
}

/**
 * Stable selectors returning primitives or direct state/frozen references (never freshly allocated objects or arrays),
 * required by React 19's `useSyncExternalStore`.
 */
export const selectSelectedProject = (s: NeedsUiState): string => s.selectedProject;
export const selectFocusedProject = (s: NeedsUiState): string | null => s.focusedProject;
export const selectFocusedInitialTotal = (s: NeedsUiState): number => s.focusedInitialTotal;
export const selectWeightFilter = (s: NeedsUiState): DecisionWeight => s.weightFilter;
export const selectViewMode = (s: NeedsUiState): NeedsViewMode => s.viewMode;
export const selectDeckIndex = (s: NeedsUiState): number => s.deckIndex;
export const selectSkippedKeys = (s: NeedsUiState): readonly string[] => s.skippedKeys;
export const selectProjectDecisions = (s: NeedsUiState, projectKey: string | null): readonly ResolvedDecisionEntry[] =>
  projectKey ? (s.resolvedByProject[projectKey] ?? EMPTY_RESOLVED_DECISIONS) : EMPTY_RESOLVED_DECISIONS;
