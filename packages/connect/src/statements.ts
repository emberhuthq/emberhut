import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, isValidUnixMillis, u32be, u64be, utf8Encode } from "./bytes";
import type { SealedRole } from "./signature";

/** 24 hours past `expires` accepted on static key statements. */
const STATIC_STATEMENT_LEEWAY_MS = 24 * 3_600_000;
/** 72 hours ahead of `now` accepted on static key statements. */
const STATIC_STATEMENT_MAX_AHEAD_MS = 72 * 3_600_000;

export type StaticWindowCheckResult = { ok: true } | { ok: false; reason: "expired" | "too_far_ahead" };

/**
 * Encodes a contract statement: ASCII prefix + 0x00 separator + each field prefixed by its 4-byte big-endian length.
 */
export function statement(prefix: string, fields: readonly Uint8Array[]): Uint8Array {
  const parts: Uint8Array[] = [utf8Encode(prefix), new Uint8Array([0])];
  for (const field of fields) {
    parts.push(u32be(field.length), field);
  }
  return concatBytes(...parts);
}

/** Input hashed to compute the 160-bit machine id (`opensecond machine id v1`). */
export function machineIdStatement(publicKey: Uint8Array): Uint8Array {
  return statement("opensecond machine id v1", [publicKey]);
}

/** Statement signed by the machine for `/api/connect/probe`. */
export function probeStatement(fields: {
  nonce: Uint8Array;
  machineId: string;
  kind: string;
  via: string;
  local: string;
  host: string;
}): Uint8Array {
  return statement("opensecond probe v1", [
    fields.nonce,
    utf8Encode(fields.machineId),
    utf8Encode(fields.kind),
    utf8Encode(fields.via),
    utf8Encode(fields.local),
    utf8Encode(fields.host),
  ]);
}

/** Statement signed by the machine when authenticating its relay uplink (`/v1/uplink`). */
export function relayAuthStatement(fields: { relayDomain: string; nonce: Uint8Array; name: string; timeMs: number }): Uint8Array {
  return statement("opensecond relay auth v1", [
    utf8Encode(fields.relayDomain),
    fields.nonce,
    utf8Encode(fields.name),
    u64be(fields.timeMs),
  ]);
}

/** Statement signed by the machine inside `accept` for a sealed relay reconnect ticket. */
export function relayTicketStatement(fields: {
  machineId: string;
  relayDomain: string;
  ticket: Uint8Array;
  expiresMs: number;
}): Uint8Array {
  return statement("opensecond relay ticket v1", [
    utf8Encode(fields.machineId),
    utf8Encode(fields.relayDomain),
    fields.ticket,
    u64be(fields.expiresMs),
  ]);
}

/** Statement signed by the machine when linking to an account directory entry. */
export function linkStatement(fields: { userId: string; relayDomain: string; name: string; timeMs: number }): Uint8Array {
  return statement("opensecond link v1", [
    utf8Encode(fields.userId),
    utf8Encode(fields.relayDomain),
    utf8Encode(fields.name),
    u64be(fields.timeMs),
  ]);
}

/** Statement signed by the machine when unlinking from a relay/directory entry. */
export function unlinkStatement(fields: { machineId: string; relayDomain: string; timeMs: number }): Uint8Array {
  return statement("opensecond unlink v1", [utf8Encode(fields.machineId), utf8Encode(fields.relayDomain), u64be(fields.timeMs)]);
}

/** Normalizes a typed pairing code (ASCII alphanumeric uppercase) and returns its 32-byte SHA-256 hash. */
export function codeHashOfTyped(typed: string): Uint8Array {
  const normal = typed.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return sha256(utf8Encode(normal));
}

/** Statement signed by a device proving ownership of its key during pairing (`PairRequest.keySignature`). */
export function deviceKeyStatement(machineId: string, codeHash: Uint8Array): Uint8Array {
  return statement("opensecond device key v1", [utf8Encode(machineId), codeHash]);
}

/** Statement signed by the retiring identity key for future key handover. */
export function keyHandoverStatement(role: SealedRole, oldPublicKey: Uint8Array, newPublicKey: Uint8Array, timeMs: number): Uint8Array {
  return statement("opensecond key handover v1", [utf8Encode(role), oldPublicKey, newPublicKey, u64be(timeMs)]);
}

/** Statement signed by an identity key authenticating an X25519 static key for sealed sessions. */
export function sealedStaticStatement(role: SealedRole, publicKey: Uint8Array, expiresMs: number): Uint8Array {
  return statement("opensecond sealed static v1", [utf8Encode(role), publicKey, u64be(expiresMs)]);
}

/** Un-signed Noise XX prologue binding machine identity, route kind, and normalized route host. */
export function sealedPrologue(machineId: string, routeKind: string, routeHost: string): Uint8Array {
  return statement("opensecond sealed prologue v1", [utf8Encode(machineId), utf8Encode(routeKind), utf8Encode(routeHost)]);
}

/** Un-signed CPace channel identifier binding pairing to the target machine id. */
export function sealedPairChannel(machineId: string): Uint8Array {
  return statement("opensecond sealed pair v1", [utf8Encode(machineId)]);
}

/** Input to HMAC-SHA-256 under the CPace ISK for pairing key confirmation. */
export function sealedConfirmInput(role: SealedRole, slot: number, handshakeHash: Uint8Array): Uint8Array {
  return statement("opensecond sealed confirm v1", [utf8Encode(role), new Uint8Array([slot & 0xff]), handshakeHash]);
}

/** Validates whether a signed static statement's `expiresMs` falls within the allowed leeway/ahead clock window. */
export function checkStaticStatementWindow(expiresMs: number, nowMs: number): StaticWindowCheckResult {
  if (!isValidUnixMillis(expiresMs) || !isValidUnixMillis(nowMs)) {
    return { ok: false, reason: "too_far_ahead" };
  }
  if (expiresMs + STATIC_STATEMENT_LEEWAY_MS <= nowMs) {
    return { ok: false, reason: "expired" };
  }
  if (expiresMs > nowMs + STATIC_STATEMENT_MAX_AHEAD_MS) {
    return { ok: false, reason: "too_far_ahead" };
  }
  return { ok: true };
}
