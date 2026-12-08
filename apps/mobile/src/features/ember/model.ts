/**
 * The ember's model: what thinks for it in every room (the default), and a room's own choice over it. The server keeps
 * both (`GET`/`POST /api/ember/model`) and carries the open room's in the state as `emberModel`, which the room's header
 * shows as a chip. A tap on the chip picks the room's; Settings › Your ember's model picks the default.
 */

import type { EmberModel, EmberModelChange, ModelBadge, ModelChoice, ModelOption, UnavailableModel } from "@/api";
import type { IconName } from "@/ui";

/** How the header's chip looks: its words, its tone and mark, and what a screen reader says. */
export interface ModelChipLook {
  label: string;
  /** `muted`: the default; `own`: the room chose it; `warning`: it can't answer now. */
  tone: "muted" | "own" | "warning";
  icon?: IconName;
  accessibilityLabel: string;
}

/** The chip for a room's model; none from an older server (it sends no `emberModel`). */
export function modelChip(badge: ModelBadge | null | undefined): ModelChipLook | null {
  if (!badge) return null;
  const whose = badge.own ? "this room's own" : "the default";
  const can = badge.available ? "" : ", can't answer now";
  return {
    label: badge.label,
    tone: badge.available ? (badge.own ? "own" : "muted") : "warning",
    icon: badge.available ? (badge.own ? "pin" : undefined) : "alert-circle",
    accessibilityLabel: `Model: ${badge.label}, ${whose}${can}`,
  };
}

/** The same model (whatever account it runs on). */
export function sameModel(
  a: Pick<ModelChoice, "provider" | "model"> | null | undefined,
  b: Pick<ModelChoice, "provider" | "model">,
): boolean {
  return a !== null && a !== undefined && a.provider === b.provider && a.model === b.model;
}

/** An option as a choice: on the provider's usual account. */
export function choiceOf(option: ModelOption): ModelChoice {
  return { provider: option.provider, model: option.model };
}

/** One line of a model picker. */
export interface ModelRow {
  key: string;
  label: string;
  /** Under it: the accounts it runs on, or why it can't answer now. */
  detail?: string;
  checked: boolean;
  disabled: boolean;
  /** What choosing it sends: a model, or null for the default. */
  choice: ModelChoice | null;
  /** Why the room's target can't run it, when Ember can set that up for you ("Set up" beside it). */
  setup?: UnavailableModel;
}

/** What an option's row says under it: why it can't answer, else where it runs. */
function optionDetail(option: ModelOption, targetWhy?: string): string | undefined {
  if (targetWhy) return targetWhy;
  if (!option.available) return option.why?.trim() || "Can't answer now";
  return option.accounts.length > 0 ? `On ${option.accounts.join(", then ")}` : undefined;
}

function optionRow(option: ModelOption, checked: boolean, onTarget?: UnavailableModel): ModelRow {
  const targetWhy = onTarget?.why;
  const unavailable = targetWhy !== undefined || !option.available;
  return {
    key: `${option.provider}/${option.model}`,
    label: option.label,
    detail: optionDetail(option, targetWhy),
    checked,
    disabled: unavailable,
    choice: choiceOf(option),
    ...(onTarget?.canAutoSetup && onTarget.machine && onTarget.missingEngine ? { setup: onTarget } : {}),
  };
}

/** The room's own choice; none: it uses the default (a room the server doesn't list yet too). */
export function roomOwn(model: EmberModel, room: number): ModelChoice | undefined {
  return model.rooms.find((r) => r.room === room)?.own ?? undefined;
}

/**
 * A room's picker: "Use default (…)" first, then every option, the one answering checked; models unavailable on the
 * room's target are greyed with their reason, and offer to be set up when Ember can do that.
 */
export function roomRows(model: EmberModel, room: number, unavailable: readonly UnavailableModel[] = []): ModelRow[] {
  const own = roomOwn(model, room);
  const byModel = new Map(unavailable.map((u) => [u.model, u]));
  return [
    {
      key: "default",
      label: `Use default (${model.label})`,
      detail: "The model of every room without its own",
      checked: own === undefined,
      disabled: false,
      choice: null,
    },
    ...model.options.map((option) => optionRow(option, own !== undefined && sameModel(own, option), byModel.get(option.model))),
  ];
}

/** The default's picker: every option, the default checked. */
export function defaultRows(model: EmberModel): ModelRow[] {
  return model.options.map((option) => optionRow(option, sameModel(model.default, option)));
}

/** What choosing a row sends: for a room, its own (or back to the default); without one, a new default. Nothing for a
 * row already checked, or one that can't answer. */
export function changeFor(row: ModelRow, room?: number): EmberModelChange | null {
  if (row.checked || row.disabled) return null;
  if (room === undefined) return row.choice ? { choice: row.choice } : null;
  return { room, choice: row.choice };
}

/** The rooms with a model of their own, in the rooms' order. */
export function ownRooms(model: EmberModel): EmberModel["rooms"] {
  return model.rooms.filter((r) => r.own !== null && r.own !== undefined);
}

/** Settings' line for the model: `Claude Opus 5.5 in every room`, `Claude Opus 5.5 · 1 room its own`. */
export function modelLine(model: Pick<EmberModel, "label"> & { own: number }): string {
  if (model.own === 0) return `${model.label} in every room`;
  return `${model.label} · ${model.own} room${model.own === 1 ? "" : "s"} ${model.own === 1 ? "its" : "their"} own`;
}
