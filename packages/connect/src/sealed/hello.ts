import { concatBytes, isValidUnixMillis, MAX_UNIX_MILLIS, readU16be, readU64be, u16be, u64be } from "../bytes";
import { isPublicKey, type SealedRole, type StaticKeyHandle, verifyStrict } from "../signature";
import { checkStaticStatementWindow, sealedStaticStatement } from "../statements";
import { Extensions, MalformedExtensionsError } from "./extensions";

/** Fixed byte length of a Hello payload without extensions. */
export const HELLO_LEN = 106;

export type HelloErrorKind = "length" | "extensions" | "key" | "expires";

export class HelloError extends Error {
  readonly kind: HelloErrorKind;

  constructor(kind: HelloErrorKind, message: string) {
    super(message);
    this.name = "HelloError";
    this.kind = kind;
  }
}

export type StatementCheckResult =
  { ok: true } | { ok: false; error: "signature" } | { ok: false; error: "window"; reason: "expired" | "too_far_ahead" };

export class Hello {
  readonly identity: Uint8Array;
  readonly expires: number;
  readonly signature: Uint8Array;
  readonly extensions: Extensions;

  constructor(options: { identity: Uint8Array; expires: number; signature: Uint8Array; extensions?: Extensions }) {
    this.identity = new Uint8Array(options.identity);
    this.expires = options.expires;
    this.signature = new Uint8Array(options.signature);
    this.extensions = options.extensions ?? new Extensions();
  }

  static fromStaticKey(key: StaticKeyHandle, extensions: Extensions = new Extensions()): Hello {
    return new Hello({
      identity: key.identity,
      expires: key.expires,
      signature: key.signature,
      extensions,
    });
  }

  encode(): Uint8Array {
    const extBytes = this.extensions.encode();
    return concatBytes(this.identity, u64be(this.expires), this.signature, u16be(extBytes.length), extBytes);
  }

  static parse(bytes: Uint8Array): Hello {
    if (bytes.length < HELLO_LEN) {
      throw new HelloError("length", "a hello of the wrong length");
    }
    const identity = bytes.subarray(0, 32);
    const expiresBig = readU64be(bytes, 32);
    const signature = bytes.subarray(40, 104);
    const extLen = readU16be(bytes, 104);
    const rest = bytes.subarray(HELLO_LEN);
    if (rest.length !== extLen) {
      throw new HelloError("length", "a hello of the wrong length");
    }
    let extensions: Extensions;
    try {
      extensions = Extensions.parse(rest);
    } catch (err) {
      if (err instanceof MalformedExtensionsError) {
        throw new HelloError("extensions", err.message);
      }
      throw err;
    }
    if (!isPublicKey(identity)) {
      throw new HelloError("key", "a hello's identity key doesn't read");
    }
    if (expiresBig > BigInt(MAX_UNIX_MILLIS)) {
      throw new HelloError("expires", "a hello's expires is out of range");
    }
    const expires = Number(expiresBig);
    if (!isValidUnixMillis(expires)) {
      throw new HelloError("expires", "a hello's expires is out of range");
    }
    return new Hello({ identity, expires, signature, extensions });
  }

  check(role: SealedRole, staticKey: Uint8Array, nowMs: number): StatementCheckResult {
    const statementBytes = sealedStaticStatement(role, staticKey, this.expires);
    if (!verifyStrict(this.identity, statementBytes, this.signature)) {
      return { ok: false, error: "signature" };
    }
    const win = checkStaticStatementWindow(this.expires, nowMs);
    if (!win.ok) {
      return { ok: false, error: "window", reason: win.reason };
    }
    return { ok: true };
  }
}
