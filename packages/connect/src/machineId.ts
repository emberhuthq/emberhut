import { sha256 } from "@noble/hashes/sha2.js";
import { utf8Encode } from "./bytes";
import { decodeBase64Url, encodeBase32Lower, type DecodeError } from "./encoding";
import { isPublicKey } from "./signature";
import { machineIdStatement, statement } from "./statements";

export { statement };

/** Length in characters of a canonical base32-lower 160-bit machine identifier. */
export const MACHINE_ID_LENGTH = 32;
/** Alias matching mobile connect conventions. */
export const machineIdLength = MACHINE_ID_LENGTH;

const KEY_BYTES = 32;
const ID_BYTES = 20;
const MACHINE_ID_RE = /^[a-z2-7]{32}$/;

// Unicode White_Space property code points (docs/api.md) and Cc / bidi controls checked without control regexes.
const EXTRA_WS = new Set([0x0085, 0x00a0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000]);
const BIDI_CONTROLS = new Set([0x061c, 0x200e, 0x200f]);

function isContractWhitespace(cp: number): boolean {
  return (cp >= 0x0009 && cp <= 0x000d) || cp === 0x0020 || EXTRA_WS.has(cp) || (cp >= 0x2000 && cp <= 0x200a);
}

function trimContractWhitespace(text: string): string {
  const points = [...text];
  let start = 0;
  let end = points.length;
  while (start < end && isContractWhitespace(points[start]!.codePointAt(0)!)) start += 1;
  while (end > start && isContractWhitespace(points[end - 1]!.codePointAt(0)!)) end -= 1;
  return points.slice(start, end).join("");
}

function hasForbiddenNameChar(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (
      cp <= 0x001f ||
      (cp >= 0x007f && cp <= 0x009f) ||
      BIDI_CONTROLS.has(cp) ||
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

/** Computes the canonical 32-character machine id from a 32-byte Ed25519 public key. */
export function machineIdOf(publicKey: Uint8Array): string {
  if (publicKey.length !== KEY_BYTES) {
    throw new Error(`Public key must be 32 bytes, got ${publicKey.length}`);
  }
  const digest = sha256(machineIdStatement(publicKey));
  return encodeBase32Lower(digest.subarray(0, ID_BYTES));
}

/**
 * Why text isn't a machine id, or null when it is one (32 chars of `a-z` and `2-7`),
 * checked in the contract's order: uppercase first, then UTF-8 length, then alphabet.
 */
export function machineIdError(text: string): DecodeError | null {
  if (/[A-Z]/.test(text)) return "symbol";
  if (utf8Encode(text).length !== MACHINE_ID_LENGTH) return "length";
  return /^[a-z2-7]+$/.test(text) ? null : "symbol";
}

/** Returns whether `text` is syntactically a canonical 32-char lowercase base32 machine id. */
export function isMachineId(text: string): boolean {
  return MACHINE_ID_RE.test(text);
}

/** A machine's id and base64url public key, as a pairing answer or directory entry carries them. */
export interface MachineKey {
  id: string;
  publicKey: string;
}

export type MachineCheck = { ok: true; machine: MachineKey | null } | { ok: false; reason: "missing" | "wrongKey" | "otherMachine" };

/** Checks a pairing answer's `machine` field against an expected machine id (or null for unpinned typed pairing). */
export function checkMachine(machine: unknown, expected: string | null): MachineCheck {
  if (machine === undefined || machine === null) {
    return expected === null ? { ok: true, machine: null } : { ok: false, reason: "missing" };
  }
  if (typeof machine !== "object") return { ok: false, reason: "wrongKey" };
  const { id, publicKey } = machine as Record<string, unknown>;
  if (typeof id !== "string" || typeof publicKey !== "string") return { ok: false, reason: "wrongKey" };
  const key = decodeBase64Url(publicKey, KEY_BYTES);
  if (!key.ok || !isPublicKey(key.bytes) || machineIdOf(key.bytes) !== id) {
    return { ok: false, reason: "wrongKey" };
  }
  if (expected !== null && id !== expected) return { ok: false, reason: "otherMachine" };
  return { ok: true, machine: { id, publicKey } };
}

/** User-facing message when a pairing answer fails `checkMachine`. */
export const notTheMachine = "This server didn't prove it is the hut you meant.";

/** Normalizes a machine name as a sender (trims White_Space, caps at 60 scalar values, refuses Cc/bidi controls). */
export function normalizeMachineName(raw: string): string | null {
  const trimmed = trimContractWhitespace(raw);
  const clipped = trimContractWhitespace([...trimmed].slice(0, 60).join(""));
  if (clipped.length === 0 || hasForbiddenNameChar(clipped)) return null;
  return clipped;
}

/** Validates an already-normalized machine name on receive. */
export function isValidMachineName(text: string): boolean {
  if (text.length === 0) return false;
  if (trimContractWhitespace(text) !== text) return false;
  if ([...text].length > 60) return false;
  return !hasForbiddenNameChar(text);
}
