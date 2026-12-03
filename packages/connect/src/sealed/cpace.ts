import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";
import { bytesToNumberLE } from "@noble/curves/utils.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { concatBytes, defaultRandomBytes, isAllZeros, type RandomBytes, utf8Encode } from "../bytes";
import { codeHashOfTyped } from "../statements";

/** Domain separation identifier for CPace on ristretto255. */
export const CPACE_DSI = utf8Encode("CPaceRistretto255");
/** Domain separation identifier for CPace intermediate session keys. */
export const CPACE_DSI_ISK = utf8Encode("CPaceRistretto255_ISK");

const BLOCK_SIZE = 128;
const RISTRETTO_ORDER = ristretto255.Point.Fn.ORDER;

export type RistrettoPoint = ReturnType<typeof ristretto255.Point.fromBytes>;

export class CpaceError extends Error {
  readonly code: "generator" | "share" | "random";

  constructor(code: "generator" | "share" | "random", message: string) {
    super(message);
    this.name = "CpaceError";
    this.code = code;
  }
}

/** Prepends unsigned LEB128 byte length before `data`. */
export function prependLen(data: Uint8Array): Uint8Array {
  let len = data.length;
  const header: number[] = [];
  while (true) {
    const byte = len & 0x7f;
    len >>>= 7;
    if (len === 0) {
      header.push(byte);
      break;
    }
    header.push(byte | 0x80);
  }
  return concatBytes(new Uint8Array(header), data);
}

/** Concatenates multiple fields, each length-prefixed with LEB128. */
export function lvCat(parts: readonly Uint8Array[]): Uint8Array {
  return concatBytes(...parts.map(prependLen));
}

/** Computes the CPace generator string `lv_cat(DSI, PRS, zeros(zpad), CI, sid)`. */
export function generatorString(prs: Uint8Array, ci: Uint8Array, sid: Uint8Array): Uint8Array {
  const used = prependLen(prs).length + prependLen(CPACE_DSI).length;
  const zpad = Math.max(0, BLOCK_SIZE - 1 - used);
  return lvCat([CPACE_DSI, prs, new Uint8Array(zpad), ci, sid]);
}

/** Derives the ristretto255 generator `g = H(generatorString)` using RFC 9496 one-way map. */
export function cpaceGenerator(prs: Uint8Array, ci: Uint8Array, sid: Uint8Array): RistrettoPoint {
  const hash = sha512(generatorString(prs, ci, sid));
  if (!ristretto255_hasher.deriveToCurve) {
    throw new CpaceError("generator", "ristretto255 deriveToCurve unavailable");
  }
  const g = ristretto255_hasher.deriveToCurve(hash);
  if (g.is0()) {
    throw new CpaceError("generator", "CPace generator mapped to identity");
  }
  return g;
}

/** Masks top 4 bits of byte 31, reads little-endian scalar (< L), or returns null for zero/non-canonical. */
export function scalarFromBytes(raw: Uint8Array): bigint | null {
  if (raw.length !== 32) return null;
  const clamped = new Uint8Array(raw);
  clamped[31] = clamped[31]! & 0x0f;
  const s = bytesToNumberLE(clamped);
  if (s === 0n || s >= RISTRETTO_ORDER) return null;
  return s;
}

/** Reads an unrestricted canonical little-endian ristretto255 scalar (used when loading fixed draft/test vectors). */
export function canonicalScalarFromBytes(raw: Uint8Array): bigint | null {
  if (raw.length !== 32) return null;
  const s = bytesToNumberLE(raw);
  if (s === 0n || s >= RISTRETTO_ORDER) return null;
  return s;
}

/** Samples a uniform non-zero scalar below `2^252 < L`. */
export function sampleCpaceScalar(random: RandomBytes = defaultRandomBytes): bigint {
  for (let i = 0; i < 64; i += 1) {
    const scalar = scalarFromBytes(random(32));
    if (scalar !== null) return scalar;
  }
  throw new CpaceError("random", "failed to sample non-zero CPace scalar");
}

/** Computes a CPace public share `encode(y * g)`. */
export function cpaceShare(scalar: bigint, g: RistrettoPoint): Uint8Array {
  return g.multiply(scalar).toBytes();
}

/** Performs RFC 9496 `scalar_mult_vfy(y, X)`, returning 32 zero bytes if `X` fails canonical decode or yields identity. */
export function scalarMultVfy(scalar: bigint, peerBytes: Uint8Array): Uint8Array {
  if (peerBytes.length !== 32) return new Uint8Array(32);
  let point: RistrettoPoint;
  try {
    point = ristretto255.Point.fromBytes(peerBytes);
  } catch {
    return new Uint8Array(32);
  }
  return point.multiply(scalar).toBytes();
}

/** Computes the CPace shared point `K`, throwing `CpaceError("share")` when zero/invalid. */
export function cpaceSharedPoint(scalar: bigint, peerBytes: Uint8Array): Uint8Array {
  const k = scalarMultVfy(scalar, peerBytes);
  if (isAllZeros(k)) {
    throw new CpaceError("share", "CPace share produced identity element");
  }
  return k;
}

/** Computes the 64-byte intermediate session key `ISK`. */
export function deriveIsk(sid: Uint8Array, k: Uint8Array, ya: Uint8Array, ada: Uint8Array, yb: Uint8Array, adb: Uint8Array): Uint8Array {
  const input = concatBytes(lvCat([CPACE_DSI_ISK, sid, k]), lvCat([ya, ada]), lvCat([yb, adb]));
  return sha512(input);
}

/** Computes `HMAC-SHA-256(ISK, confirmInput)` confirmation tag (32 bytes). */
export function confirmTag(iskKey: Uint8Array, confirmInput: Uint8Array): Uint8Array {
  return hmac(sha256, iskKey, confirmInput);
}

/** Converts a typed user code into the 32-byte normalized `PRS` (`SHA-256(normalCode)`). */
export function prsOfCode(typed: string): Uint8Array {
  return codeHashOfTyped(typed);
}
