/**
 * The tasks' model: what coding tasks and sessions on the runners run on when they name no model (none: each runner's
 * own default), and a task's own choice over it. A Gemini model runs on the runner's ACP agent, with no Claude account;
 * a Claude one on Claude Code. Settings › Default tasks model picks the default; a task's page picks its own.
 */

import type { ModelOption, TasksModel, TasksModelChange } from "@/api";
import { choiceOf, type ModelRow } from "./model";

/** What the default reads as when there is none. */
export const runnerDefault = "Each runner's default";

/** Whether `model` runs on a runner's ACP agent (Gemini's) rather than Claude Code. */
export function onAcp(model: string): boolean {
  return model.startsWith("gemini-");
}

/** Where a model runs, under its row. */
export function runsOn(model: string | null): string {
  if (model === null) return "The model each runner is set up with";
  return onAcp(model) ? "On the runner's ACP agent, no Claude account" : "On Claude Code, on the runner's accounts";
}

function row(option: ModelOption, checked: boolean): ModelRow {
  return {
    key: `${option.provider}/${option.model}`,
    label: option.label,
    detail: runsOn(option.model),
    checked,
    disabled: false,
    choice: choiceOf(option),
  };
}

/** The default's picker: each runner's own first, then every option, the default checked. */
export function tasksModelRows(model: TasksModel): ModelRow[] {
  const chosen = model.default?.model;
  return [
    { key: "runner", label: runnerDefault, detail: runsOn(null), checked: !chosen, disabled: false, choice: null },
    ...model.options.map((option) => row(option, option.model === chosen)),
  ];
}

/** What choosing a default row sends; nothing for the row already checked. */
export function tasksModelChange(picked: ModelRow): TasksModelChange | null {
  return picked.checked ? null : { choice: picked.choice };
}

/** A task's picker: "Use default (…)" first, then every option, its own checked. */
export function taskModelRows(model: TasksModel, own: string | null | undefined): ModelRow[] {
  const mine = own?.trim() || undefined;
  return [
    {
      key: "default",
      label: `Use default (${model.label})`,
      detail: "The default tasks model, from Settings",
      checked: mine === undefined,
      disabled: false,
      choice: null,
    },
    ...model.options.map((option) => row(option, option.model === mine)),
  ];
}

/** A task's model in words: its own's name, else the default's. */
export function taskModelLine(model: TasksModel | undefined, own: string | null | undefined): string {
  const mine = own?.trim();
  if (!mine) return `Default · ${model?.label ?? runnerDefault}`;
  return model?.options.find((o) => o.model === mine)?.label ?? mine;
}

/** The models a new session can run, with the tasks' options (Gemini Neon) a server list lacks. */
export function withTasksModels<T extends { id: string; name: string }>(
  models: readonly T[],
  tasks: TasksModel | undefined,
): { id: string; name: string }[] {
  const all: { id: string; name: string }[] = models.map(({ id, name }) => ({ id, name }));
  for (const option of tasks?.options ?? []) {
    if (!all.some((m) => m.id === option.model)) all.push({ id: option.model, name: option.label });
  }
  return all;
}
