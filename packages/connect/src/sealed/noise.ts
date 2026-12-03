import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, defaultRandomBytes, type RandomBytes, u64le, utf8Encode } from "../bytes";
import { type StaticKeyHandle, x25519Dh, x25519PublicKey } from "../signature";

export const NOISE_PROTOCOL_NAME = "Noise_XX_25519_ChaChaPoly_SHA256";
const MAX_NONCE = 0xffff_ffff_ffff_ffffn;

export class NoiseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoiseError";
  }
}

function makeNonce(counter: bigint): Uint8Array {
  return concatBytes(new Uint8Array(4), u64le(counter));
}

function hkdf2(chainingKey: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] {
  const tempKey = hmac(sha256, chainingKey, ikm);
  const out1 = hmac(sha256, tempKey, new Uint8Array([1]));
  const out2 = hmac(sha256, tempKey, concatBytes(out1, new Uint8Array([2])));
  return [out1, out2];
}

/** Noise `CipherState` for ChaChaPoly (`00000000 || u64le(n)`). */
export class CipherState {
  private key: Uint8Array | null;
  private counter = 0n;

  constructor(key: Uint8Array | null = null) {
    this.key = key ? new Uint8Array(key) : null;
  }

  hasKey(): boolean {
    return this.key !== null;
  }

  nonce(): bigint {
    return this.counter;
  }

  setNonce(nonce: bigint): void {
    this.counter = nonce;
  }

  encryptWithAd(ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
    if (!this.key) return new Uint8Array(plaintext);
    if (this.counter >= MAX_NONCE) throw new NoiseError("Noise nonce exhausted");
    const n = makeNonce(this.counter);
    const out = chacha20poly1305(this.key, n, ad).encrypt(plaintext);
    this.counter += 1n;
    return out;
  }

  decryptWithAd(ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    if (!this.key) return new Uint8Array(ciphertext);
    if (this.counter >= MAX_NONCE) throw new NoiseError("Noise nonce exhausted");
    const n = makeNonce(this.counter);
    try {
      const out = chacha20poly1305(this.key, n, ad).decrypt(ciphertext);
      this.counter += 1n;
      return out;
    } catch {
      throw new NoiseError("AEAD decryption failed");
    }
  }

  /** Noise `Rekey()`: encrypt 32 zero bytes under nonce 2^64 - 1 and replace `k`, leaving `n` unchanged. */
  rekey(): void {
    if (!this.key) return;
    const out = chacha20poly1305(this.key, makeNonce(MAX_NONCE), new Uint8Array(0)).encrypt(new Uint8Array(32));
    this.key = new Uint8Array(out.subarray(0, 32));
  }
}

/** Noise `SymmetricState` initialized for `Noise_XX_25519_ChaChaPoly_SHA256`. */
export class SymmetricState {
  private ck: Uint8Array;
  private h: Uint8Array;
  private cipher: CipherState;

  constructor(protocolName = NOISE_PROTOCOL_NAME) {
    const nameBytes = utf8Encode(protocolName);
    this.h = nameBytes.length <= 32 ? concatBytes(nameBytes, new Uint8Array(32 - nameBytes.length)) : sha256(nameBytes);
    this.ck = new Uint8Array(this.h);
    this.cipher = new CipherState(null);
  }

  handshakeHash(): Uint8Array {
    return new Uint8Array(this.h);
  }

  mixHash(data: Uint8Array): void {
    this.h = sha256(concatBytes(this.h, data));
  }

  mixKey(ikm: Uint8Array): void {
    const [nextCk, tempK] = hkdf2(this.ck, ikm);
    this.ck = nextCk;
    this.cipher = new CipherState(tempK);
  }

  encryptAndHash(plaintext: Uint8Array): Uint8Array {
    const ciphertext = this.cipher.encryptWithAd(this.h, plaintext);
    this.mixHash(ciphertext);
    return ciphertext;
  }

  decryptAndHash(ciphertext: Uint8Array): Uint8Array {
    const plaintext = this.cipher.decryptWithAd(this.h, ciphertext);
    this.mixHash(ciphertext);
    return plaintext;
  }

  split(): [CipherState, CipherState] {
    const [k1, k2] = hkdf2(this.ck, new Uint8Array(0));
    return [new CipherState(k1), new CipherState(k2)];
  }
}

export interface NoiseTransport {
  send: CipherState;
  receive: CipherState;
  handshakeHash: Uint8Array;
  remoteStatic: Uint8Array;
}

/** Noise XX initiator (`-> e`, `<- e, ee, s, es`, `-> s, se`). */
export class NoiseInitiator {
  private readonly symmetric: SymmetricState;
  private readonly staticKey: StaticKeyHandle;
  private readonly ephSecret: Uint8Array;
  private readonly ephPublic: Uint8Array;
  private remoteEphemeral: Uint8Array | null = null;
  private remoteStatic: Uint8Array | null = null;
  private phase: "msg1" | "msg2" | "msg3" | "done" = "msg1";

  constructor(options: { prologue: Uint8Array; staticKey: StaticKeyHandle; ephemeralSecret?: Uint8Array; random?: RandomBytes }) {
    this.symmetric = new SymmetricState();
    this.symmetric.mixHash(options.prologue);
    this.staticKey = options.staticKey;
    const rand = options.random ?? defaultRandomBytes;
    const eph = options.ephemeralSecret ? new Uint8Array(options.ephemeralSecret) : rand(32);
    if (eph.length !== 32) throw new NoiseError("Ephemeral secret must be 32 bytes");
    this.ephSecret = eph;
    this.ephPublic = x25519PublicKey(eph);
  }

  /** Produces message 1 (`e || EncryptAndHash(payload)`). */
  writeMessage1(payload: Uint8Array = new Uint8Array(0)): Uint8Array {
    if (this.phase !== "msg1") throw new NoiseError("Unexpected phase for message 1");
    this.symmetric.mixHash(this.ephPublic);
    const encPayload = this.symmetric.encryptAndHash(payload);
    this.phase = "msg2";
    return concatBytes(this.ephPublic, encPayload);
  }

  /** Consumes message 2 (`e, ee, s, es`) and returns its decrypted payload. */
  readMessage2(message: Uint8Array): Uint8Array {
    if (this.phase !== "msg2") throw new NoiseError("Unexpected phase for message 2");
    if (message.length < 32 + 48 + 16) throw new NoiseError("Message 2 too short");
    const re = message.subarray(0, 32);
    this.remoteEphemeral = new Uint8Array(re);
    this.symmetric.mixHash(re);

    const ee = x25519Dh(this.ephSecret, re);
    if (!ee) throw new NoiseError("Zero DH result on ee");
    this.symmetric.mixKey(ee);

    const rs = this.symmetric.decryptAndHash(message.subarray(32, 80));
    if (rs.length !== 32) throw new NoiseError("Invalid remote static key length");
    this.remoteStatic = rs;

    const es = x25519Dh(this.ephSecret, rs);
    if (!es) throw new NoiseError("Zero DH result on es");
    this.symmetric.mixKey(es);

    const payload = this.symmetric.decryptAndHash(message.subarray(80));
    this.phase = "msg3";
    return payload;
  }

  /** Returns the responder's authenticated X25519 static key after message 2 is read. */
  getRemoteStatic(): Uint8Array | null {
    return this.remoteStatic ? new Uint8Array(this.remoteStatic) : null;
  }

  /** Produces message 3 (`s, se`) and derives transport ciphers (`send = c1`, `receive = c2`). */
  async writeMessage3(payload: Uint8Array = new Uint8Array(0)): Promise<{ message: Uint8Array; transport: NoiseTransport }> {
    if (this.phase !== "msg3" || !this.remoteEphemeral || !this.remoteStatic) {
      throw new NoiseError("Unexpected phase for message 3");
    }
    const encS = this.symmetric.encryptAndHash(this.staticKey.publicKey);
    const se = await this.staticKey.dh(this.remoteEphemeral);
    if (!se) throw new NoiseError("Zero DH result on se");
    this.symmetric.mixKey(se);
    const encPayload = this.symmetric.encryptAndHash(payload);
    const [send, receive] = this.symmetric.split();
    this.phase = "done";
    return {
      message: concatBytes(encS, encPayload),
      transport: {
        send,
        receive,
        handshakeHash: this.symmetric.handshakeHash(),
        remoteStatic: new Uint8Array(this.remoteStatic),
      },
    };
  }
}

/** Noise XX responder (`-> e`, `<- e, ee, s, es`, `-> s, se`). */
export class NoiseResponder {
  private readonly symmetric: SymmetricState;
  private readonly staticKey: StaticKeyHandle;
  private readonly ephSecret: Uint8Array;
  private readonly ephPublic: Uint8Array;
  private remoteEphemeral: Uint8Array | null = null;
  private phase: "msg1" | "msg2" | "msg3" | "done" = "msg1";

  constructor(options: { prologue: Uint8Array; staticKey: StaticKeyHandle; ephemeralSecret?: Uint8Array; random?: RandomBytes }) {
    this.symmetric = new SymmetricState();
    this.symmetric.mixHash(options.prologue);
    this.staticKey = options.staticKey;
    const rand = options.random ?? defaultRandomBytes;
    const eph = options.ephemeralSecret ? new Uint8Array(options.ephemeralSecret) : rand(32);
    if (eph.length !== 32) throw new NoiseError("Ephemeral secret must be 32 bytes");
    this.ephSecret = eph;
    this.ephPublic = x25519PublicKey(eph);
  }

  /** Consumes message 1 (`-> e`) and returns its decrypted payload. */
  readMessage1(message: Uint8Array): Uint8Array {
    if (this.phase !== "msg1") throw new NoiseError("Unexpected phase for message 1");
    if (message.length < 32) throw new NoiseError("Message 1 too short");
    const re = message.subarray(0, 32);
    this.remoteEphemeral = new Uint8Array(re);
    this.symmetric.mixHash(re);
    const payload = this.symmetric.decryptAndHash(message.subarray(32));
    this.phase = "msg2";
    return payload;
  }

  /** Produces message 2 (`<- e, ee, s, es`). */
  async writeMessage2(payload: Uint8Array = new Uint8Array(0)): Promise<Uint8Array> {
    if (this.phase !== "msg2" || !this.remoteEphemeral) {
      throw new NoiseError("Unexpected phase for message 2");
    }
    this.symmetric.mixHash(this.ephPublic);
    const ee = x25519Dh(this.ephSecret, this.remoteEphemeral);
    if (!ee) throw new NoiseError("Zero DH result on ee");
    this.symmetric.mixKey(ee);

    const encS = this.symmetric.encryptAndHash(this.staticKey.publicKey);
    const es = await this.staticKey.dh(this.remoteEphemeral);
    if (!es) throw new NoiseError("Zero DH result on es");
    this.symmetric.mixKey(es);

    const encPayload = this.symmetric.encryptAndHash(payload);
    this.phase = "msg3";
    return concatBytes(this.ephPublic, encS, encPayload);
  }

  /** Consumes message 3 (`-> s, se`) and derives transport ciphers (`send = c2`, `receive = c1`). */
  readMessage3(message: Uint8Array): { payload: Uint8Array; transport: NoiseTransport } {
    if (this.phase !== "msg3") throw new NoiseError("Unexpected phase for message 3");
    if (message.length < 48 + 16) throw new NoiseError("Message 3 too short");
    const rs = this.symmetric.decryptAndHash(message.subarray(0, 48));
    if (rs.length !== 32) throw new NoiseError("Invalid remote static key length");

    const se = x25519Dh(this.ephSecret, rs);
    if (!se) throw new NoiseError("Zero DH result on se");
    this.symmetric.mixKey(se);

    const payload = this.symmetric.decryptAndHash(message.subarray(48));
    const [receive, send] = this.symmetric.split();
    this.phase = "done";
    return {
      payload,
      transport: {
        send,
        receive,
        handshakeHash: this.symmetric.handshakeHash(),
        remoteStatic: rs,
      },
    };
  }
}
