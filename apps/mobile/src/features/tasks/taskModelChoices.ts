/**
 * Pure helpers for choosing a task's model from unified `PickerPage` and `ProviderPreferences`.
 */

import type { PickerInstance, PickerModel, PickerPage, ProviderPreferences, ProvidersPage } from "@/api";
import { applyModelOrder, isModelHidden, modelNames } from "@/features/ember/picker";
import { driverLabel } from "@/features/providers/list";

export const RUNNER_DEFAULT_LABEL = "Each runner's default";

export interface TaskModelOption {
  key: string;
  model: string;
  label: string;
  detail: string;
  checked: boolean;
  instance?: PickerInstance;
}

/** Resolves the default tasks model display label from synced preferences and the room picker. */
export function defaultTasksModelLabel(picker: PickerPage | undefined, preferences: ProviderPreferences | undefined): string {
  const defaultId = preferences?.defaultTasks?.model?.trim();
  if (!defaultId) return RUNNER_DEFAULT_LABEL;
  return modelNames(picker).find((m) => m.id === defaultId)?.name ?? defaultId;
}

/** Formats the task Details "Model" row subtitle from `usePicker` + `useProviderPreferences`. */
export function taskModelLine(
  picker: PickerPage | undefined,
  preferences: ProviderPreferences | undefined,
  own: string | null | undefined,
): string {
  const mine = own?.trim();
  if (!mine) return `Default · ${defaultTasksModelLabel(picker, preferences)}`;
  return modelNames(picker).find((m) => m.id === mine)?.name ?? mine;
}

/** Builds selectable model rows for `TaskModelSheet`, with "Use default" first followed by visible picker models. */
export function taskModelOptions(
  picker: PickerPage | undefined,
  preferences: ProviderPreferences | undefined,
  providers: ProvidersPage | undefined,
  own: string | null | undefined,
): TaskModelOption[] {
  const mine = own?.trim() || "";
  const defaultLabel = defaultTasksModelLabel(picker, preferences);
  const rows: TaskModelOption[] = [
    {
      key: "default",
      model: "",
      label: `Use default (${defaultLabel})`,
      detail: "Default tasks model across devices",
      checked: mine === "",
    },
  ];

  const seenModels = new Set<string>();
  const descriptors = providers?.descriptors ?? [];
  for (const instance of picker?.instances ?? []) {
    const ordered = applyModelOrder(instance.models, instance.id, picker?.modelOrder);
    for (const model of ordered) {
      if (isModelHidden(picker?.hiddenModels, { instanceId: instance.id, model: model.id })) continue;
      if (seenModels.has(model.id)) continue;
      seenModels.add(model.id);
      rows.push({
        key: `${instance.id}/${model.id}`,
        model: model.id,
        label: model.name,
        detail: `${instance.label} · ${descriptors.length > 0 ? driverLabel({ descriptors }, instance.driver) : instance.driver}`,
        checked: mine === model.id,
        instance,
      });
    }
  }

  // Keep a custom model id selectable/checked if the task already has one not listed in the picker.
  if (mine !== "" && !seenModels.has(mine)) {
    rows.push({
      key: `custom/${mine}`,
      model: mine,
      label: mine,
      detail: "Saved on this task",
      checked: true,
    });
  }

  return rows;
}

/** Helper to look up a model's PickerModel record if needed. */
export function findPickerModel(picker: PickerPage | undefined, modelId: string): PickerModel | undefined {
  for (const instance of picker?.instances ?? []) {
    const m = instance.models.find((item) => item.id === modelId);
    if (m) return m;
  }
  return undefined;
}
