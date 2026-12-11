/**
 * Unified failover pools: pure validation, reordering, compatible-instance filtering, summary formatting,
 * and request building for `GET/POST/PUT/DELETE /api/pools`. Kept React-Native-free so Vitest runs in Node.
 */

import type { PoolMemberView, PoolMemberWrite, PoolView, PoolWrite, ProviderDriver, ProviderInstance } from "@/api";
import { deviceLabel, validLabel } from "./list";

export const DEFAULT_COOLDOWN_SECS = 3600;
export const MIN_COOLDOWN_SECS = 60;
export const MAX_COOLDOWN_SECS = 86_400;
export const MAX_POOL_MEMBERS = 64;

export type MoveDirection = "up" | "down" | -1 | 1;

export interface PoolDraftMember {
  instanceId: string;
  device: string;
  label: string;
  initials: string;
  accent?: string | null;
  driver: ProviderDriver;
  order: number;
  groups: string[];
  groupsOnly: boolean;
  optIn: boolean;
  enabled: boolean;
  canWork?: boolean;
  limitedUntil?: string | null;
  limitedWhy?: string | null;
  used5h?: number | null;
  used7d?: number | null;
}

export interface PoolDraft {
  id?: string;
  label: string;
  continuationFamily: string;
  driver: ProviderDriver;
  device: string | null;
  groupsText: string;
  groupsOnly: boolean;
  enabled: boolean;
  cooldownSecsText: string;
  relinkOnFailover: boolean;
  members: PoolDraftMember[];
}

export interface PoolDraftValidation {
  valid: boolean;
  labelError: string | null;
  familyError: string | null;
  cooldownError: string | null;
  memberError: string | null;
  errors: string[];
}

/** Derives or returns the instance's continuation family key. */
export function continuationFamilyOf(instance: Pick<ProviderInstance, "id" | "driver" | "continuationFamily" | "config">): string {
  const explicit = instance.continuationFamily?.trim();
  if (explicit) return explicit;
  switch (instance.driver) {
    case "claude":
    case "http":
      return "claude";
    case "codex": {
      const home = typeof instance.config?.codexHome === "string" ? instance.config.codexHome.trim() : "";
      return `codex:${home || "~/.codex"}`;
    }
    case "opencode": {
      const url = typeof instance.config?.serverUrl === "string" ? instance.config.serverUrl.trim() : "";
      return `opencode:${url || "local"}`;
    }
    default:
      return `${instance.driver}:${instance.id}`;
  }
}

/** Parses comma-separated group names, trimming blanks and deduplicating while preserving order. */
export function parseGroups(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(",")) {
    const trimmed = part.trim();
    if (trimmed !== "" && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/** Moves a pool member at `index` one slot up or down and re-indexes `order` sequentially from 0. */
export function moveMember<T extends { order?: number }>(members: readonly T[], index: number, direction: MoveDirection): T[] {
  const delta = direction === "up" || direction === -1 ? -1 : 1;
  const target = index + delta;
  if (index < 0 || index >= members.length || target < 0 || target >= members.length) {
    return members.map((m, i) => ({ ...m, order: i }));
  }
  const copy = [...members];
  const current = copy[index]!;
  copy[index] = copy[target]!;
  copy[target] = current;
  return copy.map((m, i) => ({ ...m, order: i }));
}

/** Filters provider instances that share `family` and optionally `device`, excluding instances already added. */
export function compatibleInstances(
  instances: readonly ProviderInstance[],
  family: string,
  device?: string | null,
  existing: readonly Pick<PoolMemberWrite, "instanceId" | "device">[] = [],
): ProviderInstance[] {
  const trimmedFamily = family.trim();
  const pinnedDevice = device?.trim() || null;
  const existingKeys = new Set(existing.map((m) => `${m.device}\u0000${m.instanceId}`));
  return instances.filter((instance) => {
    if (trimmedFamily && continuationFamilyOf(instance) !== trimmedFamily) return false;
    if (pinnedDevice && instance.device !== pinnedDevice) return false;
    if (existingKeys.has(`${instance.device}\u0000${instance.id}`)) return false;
    return true;
  });
}

/** Parses a positive integer cooldown string; returns null if malformed. */
export function parseCooldownSecs(input: string): number | null {
  const trimmed = input.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(num) || num < MIN_COOLDOWN_SECS || num > MAX_COOLDOWN_SECS) return null;
  return num;
}

/** Validates a pool draft against server bounds, member uniqueness, device pin, and continuation family compatibility. */
export function validatePoolDraft(draft: PoolDraft, instances?: readonly ProviderInstance[]): PoolDraftValidation {
  const labelError = validLabel(draft.label) === null ? "A pool label is 1 to 60 characters." : null;
  const family = draft.continuationFamily.trim();
  const familyError = family === "" ? "Continuation family cannot be empty." : null;
  const cooldown = parseCooldownSecs(draft.cooldownSecsText);
  const cooldownError =
    cooldown === null ? `Cooldown must be between ${MIN_COOLDOWN_SECS} and ${MAX_COOLDOWN_SECS.toLocaleString("en-US")} seconds.` : null;

  let memberError: string | null = null;
  if (draft.members.length > MAX_POOL_MEMBERS) {
    memberError = `A pool can have at most ${MAX_POOL_MEMBERS} members.`;
  } else {
    const seen = new Set<string>();
    const pinnedDevice = draft.device?.trim() || null;
    for (const member of draft.members) {
      const key = `${member.device}\u0000${member.instanceId}`;
      if (seen.has(key)) {
        memberError = `Member "${member.label}" on ${deviceLabel(member.device)} is listed twice.`;
        break;
      }
      seen.add(key);
      if (pinnedDevice && member.device !== pinnedDevice) {
        memberError = `Member "${member.label}" is on ${deviceLabel(member.device)}, not ${deviceLabel(pinnedDevice)}.`;
        break;
      }
      if (instances) {
        const found = instances.find((i) => i.device === member.device && i.id === member.instanceId);
        if (found && family && continuationFamilyOf(found) !== family) {
          memberError = `Member "${member.label}" has family "${continuationFamilyOf(found)}", expected "${family}".`;
          break;
        }
      }
    }
  }

  const errors = [labelError, familyError, cooldownError, memberError].filter((e): e is string => e !== null);
  return {
    valid: errors.length === 0,
    labelError,
    familyError,
    cooldownError,
    memberError,
    errors,
  };
}

/** Builds a concise status summary line for a pool card/row. */
export function poolSummaryLine(pool: Pick<PoolView, "enabled" | "device" | "relinkOnFailover" | "members">): string {
  const count = pool.members.length;
  const memberWord = count === 1 ? "1 member" : `${count} members`;
  const ready = pool.members.filter((m) => m.enabled && m.canWork).length;
  const availability = count === 0 ? null : ready === 0 ? "none ready" : ready === count ? "all ready" : `${ready} ready`;
  const scope = pool.device ? deviceLabel(pool.device) : "Any device";
  const continuation = pool.relinkOnFailover ? "Relinks" : "Starts fresh";
  return [pool.enabled ? "Active" : "Paused", memberWord, availability, scope, continuation].filter(Boolean).join(" · ");
}

/** Builds the `PoolWrite` payload sent to `POST /api/pools` or `PUT /api/pools/{id}`. */
export function buildPoolWrite(draft: PoolDraft): PoolWrite {
  const groups = parseGroups(draft.groupsText);
  const cooldown = parseCooldownSecs(draft.cooldownSecsText) ?? DEFAULT_COOLDOWN_SECS;
  const device = draft.device?.trim() || null;
  const id = draft.id?.trim();
  return {
    ...(id ? { id } : {}),
    label: draft.label.trim(),
    continuationFamily: draft.continuationFamily.trim(),
    driver: draft.driver,
    ...(device ? { device } : {}),
    ...(groups.length > 0 ? { groups } : {}),
    ...(draft.groupsOnly ? { groupsOnly: true } : {}),
    enabled: draft.enabled,
    defaultCooldownSecs: cooldown,
    relinkOnFailover: draft.relinkOnFailover,
    members: draft.members.map((m, idx): PoolMemberWrite => {
      const mGroups = m.groups.map((g) => g.trim()).filter(Boolean);
      return {
        instanceId: m.instanceId,
        device: m.device,
        order: idx,
        ...(mGroups.length > 0 ? { groups: mGroups } : {}),
        ...(m.groupsOnly ? { groupsOnly: true } : {}),
        ...(m.optIn ? { optIn: true } : {}),
        enabled: m.enabled,
      };
    }),
  };
}

/** Converts a `ProviderInstance` into a `PoolDraftMember`. */
export function draftMemberFromInstance(instance: ProviderInstance, order: number): PoolDraftMember {
  return {
    instanceId: instance.id,
    device: instance.device,
    label: instance.label,
    initials: instance.initials,
    accent: instance.accent ?? null,
    driver: instance.driver,
    order,
    groups: [...(instance.groups ?? [])],
    groupsOnly: Boolean(instance.groupsOnly),
    optIn: Boolean(instance.optIn),
    enabled: instance.enabled,
    canWork: instance.enabled && instance.health.auth !== "unauthenticated",
    limitedUntil: instance.limitedUntil ?? null,
    limitedWhy: instance.limitedWhy ?? null,
    used5h: instance.used5h ?? null,
    used7d: instance.used7d ?? null,
  };
}

/** Hydrates an editable `PoolDraft` from an existing `PoolView`. */
export function poolDraftFromView(pool: PoolView): PoolDraft {
  const sorted = [...pool.members].sort((a, b) => a.order - b.order);
  return {
    id: pool.id,
    label: pool.label,
    continuationFamily: pool.continuationFamily,
    driver: pool.driver,
    device: pool.device ?? null,
    groupsText: (pool.groups ?? []).join(", "),
    groupsOnly: Boolean(pool.groupsOnly),
    enabled: pool.enabled,
    cooldownSecsText: String(pool.defaultCooldownSecs || DEFAULT_COOLDOWN_SECS),
    relinkOnFailover: pool.relinkOnFailover,
    members: sorted.map((m, idx) => ({
      instanceId: m.instanceId,
      device: m.device,
      label: m.label,
      initials: m.initials,
      accent: m.accent ?? null,
      driver: m.driver,
      order: idx,
      groups: [...(m.groups ?? [])],
      groupsOnly: Boolean(m.groupsOnly),
      optIn: Boolean(m.optIn),
      enabled: m.enabled,
      canWork: m.canWork,
      limitedUntil: m.limitedUntil ?? null,
      limitedWhy: m.limitedWhy ?? null,
      used5h: m.used5h ?? null,
      used7d: m.used7d ?? null,
    })),
  };
}

/** Distinct continuation families found among known provider instances. */
export function familyChoices(
  instances: readonly ProviderInstance[],
): { family: string; driver: ProviderDriver; label: string; count: number }[] {
  const byFamily = new Map<string, { family: string; driver: ProviderDriver; label: string; count: number }>();
  for (const instance of instances) {
    const family = continuationFamilyOf(instance);
    const existing = byFamily.get(family);
    if (existing) {
      existing.count += 1;
    } else {
      byFamily.set(family, {
        family,
        driver: instance.driver,
        label: family === "claude" ? "Claude / API (claude)" : family,
        count: 1,
      });
    }
  }
  return [...byFamily.values()];
}

/** Creates a blank pool draft seeded from an optional provider instance or the first available family. */
export function newPoolDraft(instances: readonly ProviderInstance[], seed?: Pick<ProviderInstance, "id" | "device">): PoolDraft {
  const seeded = seed ? instances.find((i) => i.id === seed.id && i.device === seed.device) : instances[0];
  const family = seeded ? continuationFamilyOf(seeded) : "claude";
  const driver: ProviderDriver = seeded?.driver ?? "claude";
  const label = seeded ? `${seeded.label} pool` : "Failover pool";
  return {
    label,
    continuationFamily: family,
    driver,
    device: seeded?.device ?? null,
    groupsText: "",
    groupsOnly: false,
    enabled: true,
    cooldownSecsText: String(DEFAULT_COOLDOWN_SECS),
    relinkOnFailover: true,
    members: seeded ? [draftMemberFromInstance(seeded, 0)] : [],
  };
}

/** Finds all pools that contain `instance`, along with its 1-based failover rank inside each pool. */
export function poolsForInstance(
  pools: readonly PoolView[] | undefined,
  instance: Pick<ProviderInstance, "id" | "device">,
): { pool: PoolView; place: number; member: PoolMemberView }[] {
  if (!pools) return [];
  const results: { pool: PoolView; place: number; member: PoolMemberView }[] = [];
  for (const pool of pools) {
    const sorted = [...pool.members].sort((a, b) => a.order - b.order);
    const idx = sorted.findIndex((m) => m.instanceId === instance.id && m.device === instance.device);
    if (idx >= 0) {
      results.push({ pool, place: idx + 1, member: sorted[idx]! });
    }
  }
  return results;
}
