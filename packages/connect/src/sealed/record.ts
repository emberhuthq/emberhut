import {
  concatBytes,
  isValidUnixMillis,
  MAX_UNIX_MILLIS,
  readU16be,
  readU64be,
  u16be,
  u64be,
  utf8DecodeStrict,
  utf8Encode,
} from "../bytes";
import { verifyStrict } from "../signature";
import { relayTicketStatement } from "../statements";
import { Extensions, type ExtensionEntry, MalformedExtensionsError } from "./extensions";

export const MAX_PLAINTEXT = 16_384;
export const MAX_DATA = MAX_PLAINTEXT - 3;
export const MAX_REASON = 123;
export const TICKET_EXTENSION_KIND = 0x0001;

export type CloseCodeName =
  "normal" | "going-away" | "signed-out" | "lifetime" | "statement" | "protocol" | "pairing-over" | "busy" | "not-paired";

export const CloseCode = {
  Normal: 0,
  GoingAway: 1,
  SignedOut: 2,
  Lifetime: 3,
  Statement: 4,
  Protocol: 5,
  PairingOver: 6,
  Busy: 7,
  NotPaired: 8,
} as const;

export type CloseCodeValue = (typeof CloseCode)[keyof typeof CloseCode];

export function normalizeCloseCode(code: number): CloseCodeValue {
  switch (code) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 6:
    case 7:
    case 8:
      return code;
    default:
      return CloseCode.Protocol;
  }
}

export function closeCodeName(code: CloseCodeValue): CloseCodeName {
  switch (code) {
    case 0:
      return "normal";
    case 1:
      return "going-away";
    case 2:
      return "signed-out";
    case 3:
      return "lifetime";
    case 4:
      return "statement";
    case 5:
      return "protocol";
    case 6:
      return "pairing-over";
    case 7:
      return "busy";
    case 8:
      return "not-paired";
  }
}

export type AcceptKind = "device" | "pairing";

export interface RelayTicket {
  id: Uint8Array;
  expires: number;
  signature: Uint8Array;
}

export function encodeRelayTicket(ticket: RelayTicket): Uint8Array {
  if (ticket.id.length !== 16 || ticket.signature.length !== 64 || !isValidUnixMillis(ticket.expires)) {
    throw new Error("Invalid relay ticket");
  }
  return concatBytes(ticket.id, u64be(ticket.expires), ticket.signature);
}

export function decodeRelayTicket(bytes: Uint8Array): RelayTicket | null {
  if (bytes.length !== 88) return null;
  const id = new Uint8Array(bytes.subarray(0, 16));
  const expiresBig = readU64be(bytes, 16);
  if (expiresBig > BigInt(MAX_UNIX_MILLIS)) return null;
  const expires = Number(expiresBig);
  if (!isValidUnixMillis(expires)) return null;
  const signature = new Uint8Array(bytes.subarray(24, 88));
  return { id, expires, signature };
}

/** Verifies a relay ticket's signature against the machine's public key, machine id, and relay domain. */
export function verifyRelayTicket(
  ticket: RelayTicket,
  machineKey: Uint8Array,
  machineId: string,
  relayDomain: string,
  nowMs: number,
): boolean {
  if (!isValidUnixMillis(ticket.expires) || ticket.expires <= nowMs) return false;
  const msg = relayTicketStatement({
    machineId,
    relayDomain,
    ticket: ticket.id,
    expiresMs: ticket.expires,
  });
  return verifyStrict(machineKey, msg, ticket.signature);
}

export interface AcceptRecord {
  type: "accept";
  kind: AcceptKind;
  ticket: RelayTicket | null;
  other: Extensions;
}

export interface DataRecord {
  type: "data";
  data: Uint8Array;
}

export interface PingRecord {
  type: "ping";
  bytes: Uint8Array;
}

export interface PongRecord {
  type: "pong";
  bytes: Uint8Array;
}

export interface RekeyRecord {
  type: "rekey";
}

export interface CloseRecord {
  type: "close";
  code: CloseCodeValue;
  reason: string;
}

export interface PaddingRecord {
  type: "padding";
}

export interface IgnoredRecord {
  type: "ignored";
  kind: number;
}

export type SealedRecord = AcceptRecord | DataRecord | PingRecord | PongRecord | RekeyRecord | CloseRecord | PaddingRecord | IgnoredRecord;

export type RecordErrorKind = "short" | "padding" | "unknown_type" | "body";

export class RecordError extends Error {
  readonly kind: RecordErrorKind;
  readonly recordType?: number;

  constructor(kind: RecordErrorKind, message: string, recordType?: number) {
    super(message);
    this.name = "RecordError";
    this.kind = kind;
    this.recordType = recordType;
  }
}

/** Truncates UTF-8 reason cleanly to at most `MAX_REASON` (123) bytes without splitting code points. */
export function makeCloseReason(code: CloseCodeValue, reason = ""): { code: CloseCodeValue; reason: string } {
  const bytes = utf8Encode(reason);
  if (bytes.length <= MAX_REASON) {
    return { code: normalizeCloseCode(code), reason };
  }
  let end = MAX_REASON;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) {
    end -= 1;
  }
  return {
    code: normalizeCloseCode(code),
    reason: utf8DecodeStrict(bytes.subarray(0, end)) ?? "",
  };
}

export function encodeRecord(record: SealedRecord, padding = 0): Uint8Array {
  let typeByte: number;
  let body: Uint8Array;

  switch (record.type) {
    case "accept": {
      typeByte = 0x01;
      const entries: ExtensionEntry[] = [...record.other.entries()];
      if (record.ticket) {
        entries.push({ kind: TICKET_EXTENSION_KIND, value: encodeRelayTicket(record.ticket) });
        entries.sort((a, b) => a.kind - b.kind);
      }
      const extBytes = new Extensions(entries).encode();
      body = concatBytes(new Uint8Array([record.kind === "device" ? 0x01 : 0x02]), u16be(extBytes.length), extBytes);
      break;
    }
    case "data":
      typeByte = 0x02;
      body = record.data;
      break;
    case "ping":
      typeByte = 0x03;
      body = record.bytes;
      break;
    case "pong":
      typeByte = 0x04;
      body = record.bytes;
      break;
    case "rekey":
      typeByte = 0x05;
      body = new Uint8Array(0);
      break;
    case "close":
      typeByte = 0x06;
      body = concatBytes(u16be(normalizeCloseCode(record.code)), utf8Encode(makeCloseReason(record.code, record.reason).reason));
      break;
    case "padding":
      typeByte = 0x80;
      body = new Uint8Array(0);
      break;
    case "ignored":
      typeByte = record.kind & 0xff;
      body = new Uint8Array(0);
      break;
  }

  const total = 3 + body.length + padding;
  if (total > MAX_PLAINTEXT) {
    throw new Error(`Sealed record plaintext exceeds ${MAX_PLAINTEXT} bytes: ${total}`);
  }
  const out = new Uint8Array(total);
  out[0] = typeByte;
  out.set(u16be(body.length), 1);
  out.set(body, 3);
  return out;
}

function decodeAcceptBody(body: Uint8Array): AcceptRecord {
  const err = (): RecordError => new RecordError("body", "malformed body for record type 0x01", 0x01);
  if (body.length < 3) throw err();
  const kindByte = body[0]!;
  const kind: AcceptKind | null = kindByte === 0x01 ? "device" : kindByte === 0x02 ? "pairing" : null;
  if (!kind) throw err();
  const extLen = readU16be(body, 1);
  const rest = body.subarray(3);
  if (rest.length !== extLen) throw err();
  let all: Extensions;
  try {
    all = Extensions.parse(rest);
  } catch (e) {
    if (e instanceof MalformedExtensionsError) throw err();
    throw e;
  }
  const ticketBytes = all.get(TICKET_EXTENSION_KIND);
  let ticket: RelayTicket | null = null;
  if (ticketBytes !== null) {
    ticket = decodeRelayTicket(ticketBytes);
    if (!ticket) throw err();
  }
  const other = new Extensions(all.entries().filter((entry) => entry.kind !== TICKET_EXTENSION_KIND));
  return { type: "accept", kind, ticket, other };
}

export function decodeRecord(plaintext: Uint8Array): SealedRecord {
  if (plaintext.length < 3 || plaintext.length > MAX_PLAINTEXT) {
    throw new RecordError("short", "a record shorter than its own length");
  }
  const kind = plaintext[0]!;
  const length = readU16be(plaintext, 1);
  if (3 + length > plaintext.length) {
    throw new RecordError("short", "a record shorter than its own length");
  }
  const body = plaintext.subarray(3, 3 + length);
  const padding = plaintext.subarray(3 + length);
  for (let i = 0; i < padding.length; i += 1) {
    if (padding[i] !== 0) {
      throw new RecordError("padding", "padding that isn't zero");
    }
  }

  const malformed = (): RecordError => new RecordError("body", `malformed body for record type 0x${kind.toString(16)}`, kind);

  switch (kind) {
    case 0x01:
      return decodeAcceptBody(body);
    case 0x02:
      if (body.length < 1 || body.length > MAX_DATA) throw malformed();
      return { type: "data", data: new Uint8Array(body) };
    case 0x03:
      if (body.length !== 8) throw malformed();
      return { type: "ping", bytes: new Uint8Array(body) };
    case 0x04:
      if (body.length !== 8) throw malformed();
      return { type: "pong", bytes: new Uint8Array(body) };
    case 0x05:
      if (body.length !== 0) throw malformed();
      return { type: "rekey" };
    case 0x06: {
      if (body.length < 2) throw malformed();
      const rawCode = readU16be(body, 0);
      const reasonBytes = body.subarray(2);
      if (reasonBytes.length > MAX_REASON) throw malformed();
      const reason = utf8DecodeStrict(reasonBytes);
      if (reason === null) throw malformed();
      return { type: "close", code: normalizeCloseCode(rawCode), reason };
    }
    case 0x80:
      if (body.length !== 0) throw malformed();
      return { type: "padding" };
    default:
      if (kind >= 0x81) {
        return { type: "ignored", kind };
      }
      throw new RecordError("unknown_type", `record type 0x${kind.toString(16)} must be understood`, kind);
  }
}
