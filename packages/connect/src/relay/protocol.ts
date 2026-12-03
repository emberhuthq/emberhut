import { isValidUnixMillis, utf8Encode } from "../bytes";
import { decodeBase64Url, encodeBase64Url } from "../encoding";
import type { RelayTicket } from "../sealed/record";

export const RELAY_VERSION = 1;
export const RELAY_UPLINK_PATH = "/v1/uplink";
export const RELAY_SEALED_PATH = "/v1/sealed/";
export const RELAY_MAX_MESSAGE = 65_536;
export const RELAY_MAX_WRITE = 16_384;
export const RELAY_STREAM_WINDOW = 262_144;

/** WebSocket close codes received by a device on `/v1/sealed/<machine-id>`. */
export const DeviceWsCloseCode = {
  Normal: 1000,
  GoingAway: 1001,
  TooLarge: 1009,
  Moving: 4001,
  BadRequest: 4400,
  Timeout: 4410,
  Idle: 4411,
  TooLargeBeforeMark: 4413,
  Limit: 4429,
  Reset: 4499,
  Offline: 4503,
  Full: 4507,
} as const;

export type DeviceWsCloseCodeValue = number;

export interface ParsedCloseReason {
  reason: string;
  retry: number | null;
  time: number | null;
  fields: Record<string, string>;
}

const CLOSE_WORD_RE = /^[a-z0-9-]+$/;

/** Strictly parses semicolon-delimited `key=value` close reason strings (`reason=limit;retry=30`), returning null when invalid. */
export function parseCloseReason(raw: string): ParsedCloseReason | null {
  if (utf8Encode(raw).length > 123) return null;
  if (raw.trim() === "") return null;
  const fields: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0 || eq === part.length - 1) return null;
    const key = part.slice(0, eq);
    const val = part.slice(eq + 1);
    if (key.includes("=") || val.includes("=") || /\s/.test(key) || /\s/.test(val)) return null;
    fields[key] = val;
  }
  const reason = fields.reason;
  if (!reason || !CLOSE_WORD_RE.test(reason)) return null;

  let retry: number | null = null;
  if (fields.retry !== undefined) {
    if (!/^\d+$/.test(fields.retry)) return null;
    const n = Number(fields.retry);
    if (!Number.isSafeInteger(n) || n > 0xffff_ffff) return null;
    retry = n;
  }

  let time: number | null = null;
  if (fields.time !== undefined) {
    if (!/^\d+$/.test(fields.time)) return null;
    const t = Number(fields.time);
    if (!isValidUnixMillis(t)) return null;
    time = t;
  }

  return { reason, retry, time, fields };
}

/** Formats canonical semicolon-delimited `reason=<word>` (and optional `;retry=<secs>`) close reason. */
export function formatCloseReason(fields: { reason: string; retry?: number }): string {
  const parts = [`reason=${fields.reason}`];
  if (fields.retry !== undefined) {
    parts.push(`retry=${fields.retry}`);
  }
  return parts.join(";");
}

export interface WireTicketJson {
  type: "ticket";
  id: string;
  expires: number;
  signature: string;
}

export type DeviceControlMessage = { type: "ticket"; ticket: RelayTicket } | { type: "drain"; within: number } | { type: "unknown" };

/** Encodes a `RelayTicket` into the relay device control JSON message (`{"type":"ticket",...}`). */
export function encodeTicketControl(ticket: RelayTicket): string {
  const payload: WireTicketJson = {
    type: "ticket",
    id: encodeBase64Url(ticket.id),
    expires: ticket.expires,
    signature: encodeBase64Url(ticket.signature),
  };
  return JSON.stringify(payload);
}

/** Parses an incoming text control message on a device relay WebSocket (`drain`, etc.). */
export function parseDeviceControl(rawText: string): DeviceControlMessage | null {
  let obj: unknown;
  try {
    obj = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;
  if (typeof rec.type !== "string") return null;

  if (rec.type === "drain") {
    if (typeof rec.within !== "number" || !Number.isInteger(rec.within) || rec.within < 0) {
      return null;
    }
    return { type: "drain", within: rec.within };
  }

  if (rec.type === "ticket") {
    if (typeof rec.id !== "string" || typeof rec.expires !== "number" || typeof rec.signature !== "string") {
      return null;
    }
    const id = decodeBase64Url(rec.id, 16);
    const sig = decodeBase64Url(rec.signature, 64);
    if (!id.ok || !sig.ok || !Number.isInteger(rec.expires) || rec.expires < 0) return null;
    return { type: "ticket", ticket: { id: id.bytes, expires: rec.expires, signature: sig.bytes } };
  }

  return { type: "unknown" };
}

export type RelayReconnectPolicy =
  { kind: "none" } | { kind: "immediate" } | { kind: "delay"; delayMs: number } | { kind: "backoff" } | { kind: "fatal" };

/** Classifies a relay WebSocket close code & reason into a client reconnect policy. */
export function classifyCloseForReconnect(code: number, rawReason = ""): RelayReconnectPolicy {
  const parsed = parseCloseReason(rawReason);
  switch (code) {
    case DeviceWsCloseCode.Normal:
      return { kind: "none" };
    case DeviceWsCloseCode.Moving:
      return { kind: "immediate" };
    case DeviceWsCloseCode.GoingAway:
      return { kind: "delay", delayMs: 0 };
    case DeviceWsCloseCode.Limit:
      return parsed?.retry !== null && parsed?.retry !== undefined
        ? { kind: "delay", delayMs: Math.max(1000, parsed.retry * 1000) }
        : { kind: "backoff" };
    case DeviceWsCloseCode.BadRequest:
    case DeviceWsCloseCode.TooLarge:
    case DeviceWsCloseCode.TooLargeBeforeMark:
      return { kind: "fatal" };
    case DeviceWsCloseCode.Timeout:
    case DeviceWsCloseCode.Idle:
    case DeviceWsCloseCode.Reset:
    case DeviceWsCloseCode.Offline:
    case DeviceWsCloseCode.Full:
    default:
      return { kind: "backoff" };
  }
}
