import { concatBytes } from "../bytes";
import { encodeFrame } from "./frame";
import type { CipherState } from "./noise";
import { decodeRecord, encodeRecord, type SealedRecord } from "./record";

/** A side rekeys after sending 65,536 records since handshake or last rekey. */
export const REKEY_RECORDS = 65_536;
/** Rekey at least once per hour in which at least one record was sent. */
export const REKEY_EVERY_MS = 3_600_000;

const MAX_SEALABLE_NONCE = 0xffff_ffff_ffff_fffdn; // u64::MAX - 2
const EMPTY_AD = new Uint8Array(0);

export type OpenRecordError = { ok: false; kind: "decrypt" } | { ok: false; kind: "record"; error: Error };

/** Manages sending and receiving encrypted sealed record frames with automatic rekeying. */
export class RecordCipher {
  readonly send: CipherState;
  readonly receive: CipherState;
  private sentSinceRekey = 0;
  private rekeyedAtMs: number;

  constructor(send: CipherState, receive: CipherState, nowMs: number) {
    this.send = send;
    this.receive = receive;
    this.rekeyedAtMs = nowMs;
  }

  /** Seals `record` and returns framed wire bytes (plus an automatic `rekey` frame after the 65,536th record). */
  seal(record: SealedRecord, padding = 0): Uint8Array {
    const first = this.sealPlaintext(encodeRecord(record, padding));
    if (record.type === "rekey") {
      this.send.rekey();
      this.sentSinceRekey = 0;
      return first;
    }
    this.sentSinceRekey += 1;
    if (this.sentSinceRekey >= REKEY_RECORDS) {
      const rekeyFrame = this.rekey();
      return concatBytes(first, rekeyFrame);
    }
    return first;
  }

  /** Seals raw record plaintext bytes (useful when testing padded/malformed vector records). */
  sealPlaintext(plaintext: Uint8Array): Uint8Array {
    if (this.send.nonce() >= MAX_SEALABLE_NONCE) {
      throw new Error("Sending cipher nonce exhausted");
    }
    const ct = this.send.encryptWithAd(EMPTY_AD, plaintext);
    return encodeFrame(ct);
  }

  /** Emits a `rekey` record and immediately rotates the outgoing key. */
  rekey(): Uint8Array {
    const frame = this.sealPlaintext(encodeRecord({ type: "rekey" }));
    this.send.rekey();
    this.sentSinceRekey = 0;
    return frame;
  }

  /** Checks whether an hour has passed since last rekey and emits a `rekey` frame if records were sent. */
  tick(nowMs: number): Uint8Array | null {
    const due = nowMs - this.rekeyedAtMs >= REKEY_EVERY_MS;
    if (due && this.sentSinceRekey > 0) {
      const frame = this.rekey();
      this.rekeyedAtMs = nowMs;
      return frame;
    }
    if (due) {
      this.rekeyedAtMs = nowMs;
    }
    return null;
  }

  /** Opens one decrypted frame body into a `SealedRecord`, rekeying incoming state on `rekey`. */
  open(frameBody: Uint8Array): SealedRecord {
    const plaintext = this.receive.decryptWithAd(EMPTY_AD, frameBody);
    const record = decodeRecord(plaintext);
    if (record.type === "rekey") {
      this.receive.rekey();
    }
    return record;
  }
}
