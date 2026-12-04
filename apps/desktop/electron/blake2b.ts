/**
 * Pure TypeScript streaming RFC 7693 BLAKE2b-512 implementation.
 *
 * Packaged Electron builds link BoringSSL rather than OpenSSL, so Node's
 * `crypto.createHash("blake2b512")` throws `Digest method not supported`.
 * This zero-dependency implementation uses split 32-bit arithmetic for
 * full 64-bit BLAKE2b-512 support without external packages.
 */

const BLOCK_SIZE = 128;
const DIGEST_SIZE = 64;

const IV_LO = new Uint32Array([0xf3bcc908, 0x84caa73b, 0xfe94f82b, 0x5f1d36f1, 0xade682d1, 0x2b3e6c1f, 0xfb41bd6b, 0x137e2179]);

const IV_HI = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);

// 12 rounds x 16 message word indices (RFC 7693 Section 2.7; rounds 10-11 repeat 0-1).
const SIGMA = new Uint8Array([
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3, 11, 8, 12, 0, 5, 2, 15, 13,
  10, 14, 3, 6, 7, 1, 9, 4, 7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8, 9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13, 2,
  12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9, 12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11, 13, 11, 7, 14, 12, 1, 3, 9, 5, 0,
  15, 4, 8, 6, 2, 10, 6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5, 10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0, 0, 1, 2,
  3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3,
]);

function mixG(
  vLo: Uint32Array,
  vHi: Uint32Array,
  mLo: Uint32Array,
  mHi: Uint32Array,
  a: number,
  b: number,
  c: number,
  d: number,
  xIdx: number,
  yIdx: number,
): void {
  let aLo = vLo[a] ?? 0;
  let aHi = vHi[a] ?? 0;
  let bLo = vLo[b] ?? 0;
  let bHi = vHi[b] ?? 0;
  let cLo = vLo[c] ?? 0;
  let cHi = vHi[c] ?? 0;
  let dLo = vLo[d] ?? 0;
  let dHi = vHi[d] ?? 0;

  const xLo = mLo[xIdx] ?? 0;
  const xHi = mHi[xIdx] ?? 0;
  const yLo = mLo[yIdx] ?? 0;
  const yHi = mHi[yIdx] ?? 0;

  // a = a + b + x
  aLo = (aLo + bLo) >>> 0;
  aHi = (aHi + bHi + (aLo < bLo ? 1 : 0)) >>> 0;
  aLo = (aLo + xLo) >>> 0;
  aHi = (aHi + xHi + (aLo < xLo ? 1 : 0)) >>> 0;

  // d = ROTR64(d ^ a, 32)
  let tLo = (dLo ^ aLo) >>> 0;
  let tHi = (dHi ^ aHi) >>> 0;
  dLo = tHi;
  dHi = tLo;

  // c = c + d
  cLo = (cLo + dLo) >>> 0;
  cHi = (cHi + dHi + (cLo < dLo ? 1 : 0)) >>> 0;

  // b = ROTR64(b ^ c, 24)
  tLo = (bLo ^ cLo) >>> 0;
  tHi = (bHi ^ cHi) >>> 0;
  bLo = ((tLo >>> 24) | (tHi << 8)) >>> 0;
  bHi = ((tHi >>> 24) | (tLo << 8)) >>> 0;

  // a = a + b + y
  aLo = (aLo + bLo) >>> 0;
  aHi = (aHi + bHi + (aLo < bLo ? 1 : 0)) >>> 0;
  aLo = (aLo + yLo) >>> 0;
  aHi = (aHi + yHi + (aLo < yLo ? 1 : 0)) >>> 0;

  // d = ROTR64(d ^ a, 16)
  tLo = (dLo ^ aLo) >>> 0;
  tHi = (dHi ^ aHi) >>> 0;
  dLo = ((tLo >>> 16) | (tHi << 16)) >>> 0;
  dHi = ((tHi >>> 16) | (tLo << 16)) >>> 0;

  // c = c + d
  cLo = (cLo + dLo) >>> 0;
  cHi = (cHi + dHi + (cLo < dLo ? 1 : 0)) >>> 0;

  // b = ROTR64(b ^ c, 63)
  tLo = (bLo ^ cLo) >>> 0;
  tHi = (bHi ^ cHi) >>> 0;
  bLo = ((tLo << 1) | (tHi >>> 31)) >>> 0;
  bHi = ((tHi << 1) | (tLo >>> 31)) >>> 0;

  vLo[a] = aLo;
  vHi[a] = aHi;
  vLo[b] = bLo;
  vHi[b] = bHi;
  vLo[c] = cLo;
  vHi[c] = cHi;
  vLo[d] = dLo;
  vHi[d] = dHi;
}

/** Streaming RFC 7693 BLAKE2b-512 (unkeyed, 64-byte digest) hasher. */
export class Blake2b512 {
  private readonly hLo = new Uint32Array(8);
  private readonly hHi = new Uint32Array(8);
  private readonly vLo = new Uint32Array(16);
  private readonly vHi = new Uint32Array(16);
  private readonly mLo = new Uint32Array(16);
  private readonly mHi = new Uint32Array(16);
  private readonly buffer = new Uint8Array(BLOCK_SIZE);

  private bufferLen = 0;
  private t0Lo = 0;
  private t0Hi = 0;
  private t1Lo = 0;
  private t1Hi = 0;
  private finalized = false;

  constructor() {
    this.hLo.set(IV_LO);
    this.hHi.set(IV_HI);
    // Parameter block word 0: digest_length=64, key_length=0, fanout=1, depth=1 -> 0x01010040.
    this.hLo[0] = ((this.hLo[0] ?? 0) ^ 0x01010040) >>> 0;
  }

  /** Appends bytes (or UTF-8 string) to the hash state. */
  update(chunk: Uint8Array | string): this {
    if (this.finalized) {
      throw new Error("Cannot update BLAKE2b-512 hasher after digest() has been called.");
    }
    const input = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    const len = input.byteLength;
    if (len === 0) return this;

    let offset = 0;

    // Only compress a full buffer once additional bytes are known to follow,
    // so an exact 128-byte-multiple message still keeps its last block for isFinal=true.
    if (this.bufferLen === BLOCK_SIZE) {
      this.compress(this.buffer, 0, BLOCK_SIZE, false);
      this.bufferLen = 0;
    } else if (this.bufferLen > 0) {
      const needed = BLOCK_SIZE - this.bufferLen;
      if (len <= needed) {
        this.buffer.set(input, this.bufferLen);
        this.bufferLen += len;
        return this;
      }
      this.buffer.set(input.subarray(0, needed), this.bufferLen);
      this.compress(this.buffer, 0, BLOCK_SIZE, false);
      this.bufferLen = 0;
      offset = needed;
    }

    while (len - offset > BLOCK_SIZE) {
      this.compress(input, offset, BLOCK_SIZE, false);
      offset += BLOCK_SIZE;
    }

    const remaining = len - offset;
    if (remaining > 0) {
      this.buffer.set(input.subarray(offset), 0);
      this.bufferLen = remaining;
    }

    return this;
  }

  /** Finalizes the hash and returns the 64-byte BLAKE2b-512 digest. */
  digest(): Buffer {
    if (this.finalized) {
      throw new Error("BLAKE2b-512 digest() has already been called.");
    }
    this.finalized = true;

    this.buffer.fill(0, this.bufferLen);
    this.compress(this.buffer, 0, this.bufferLen, true);

    const out = Buffer.allocUnsafe(DIGEST_SIZE);
    for (let i = 0; i < 8; i += 1) {
      out.writeUInt32LE(this.hLo[i] ?? 0, i * 8);
      out.writeUInt32LE(this.hHi[i] ?? 0, i * 8 + 4);
    }
    return out;
  }

  private addCounter(bytes: number): void {
    const nextT0Lo = (this.t0Lo + bytes) >>> 0;
    if (nextT0Lo < this.t0Lo) {
      const nextT0Hi = (this.t0Hi + 1) >>> 0;
      if (nextT0Hi === 0) {
        const nextT1Lo = (this.t1Lo + 1) >>> 0;
        if (nextT1Lo === 0) {
          this.t1Hi = (this.t1Hi + 1) >>> 0;
        }
        this.t1Lo = nextT1Lo;
      }
      this.t0Hi = nextT0Hi;
    }
    this.t0Lo = nextT0Lo;
  }

  private compress(block: Uint8Array, offset: number, bytesCompressed: number, isFinal: boolean): void {
    this.addCounter(bytesCompressed);

    const { hLo, hHi, vLo, vHi, mLo, mHi } = this;
    for (let i = 0; i < 8; i += 1) {
      vLo[i] = hLo[i] ?? 0;
      vHi[i] = hHi[i] ?? 0;
      vLo[i + 8] = IV_LO[i] ?? 0;
      vHi[i + 8] = IV_HI[i] ?? 0;
    }

    vLo[12] = ((vLo[12] ?? 0) ^ this.t0Lo) >>> 0;
    vHi[12] = ((vHi[12] ?? 0) ^ this.t0Hi) >>> 0;
    vLo[13] = ((vLo[13] ?? 0) ^ this.t1Lo) >>> 0;
    vHi[13] = ((vHi[13] ?? 0) ^ this.t1Hi) >>> 0;

    if (isFinal) {
      vLo[14] = ((vLo[14] ?? 0) ^ 0xffffffff) >>> 0;
      vHi[14] = ((vHi[14] ?? 0) ^ 0xffffffff) >>> 0;
    }

    for (let i = 0; i < 16; i += 1) {
      const base = offset + i * 8;
      mLo[i] = ((block[base] ?? 0) | ((block[base + 1] ?? 0) << 8) | ((block[base + 2] ?? 0) << 16) | ((block[base + 3] ?? 0) << 24)) >>> 0;
      mHi[i] =
        ((block[base + 4] ?? 0) | ((block[base + 5] ?? 0) << 8) | ((block[base + 6] ?? 0) << 16) | ((block[base + 7] ?? 0) << 24)) >>> 0;
    }

    for (let round = 0; round < 12; round += 1) {
      const s = round * 16;
      mixG(vLo, vHi, mLo, mHi, 0, 4, 8, 12, SIGMA[s] ?? 0, SIGMA[s + 1] ?? 0);
      mixG(vLo, vHi, mLo, mHi, 1, 5, 9, 13, SIGMA[s + 2] ?? 0, SIGMA[s + 3] ?? 0);
      mixG(vLo, vHi, mLo, mHi, 2, 6, 10, 14, SIGMA[s + 4] ?? 0, SIGMA[s + 5] ?? 0);
      mixG(vLo, vHi, mLo, mHi, 3, 7, 11, 15, SIGMA[s + 6] ?? 0, SIGMA[s + 7] ?? 0);

      mixG(vLo, vHi, mLo, mHi, 0, 5, 10, 15, SIGMA[s + 8] ?? 0, SIGMA[s + 9] ?? 0);
      mixG(vLo, vHi, mLo, mHi, 1, 6, 11, 12, SIGMA[s + 10] ?? 0, SIGMA[s + 11] ?? 0);
      mixG(vLo, vHi, mLo, mHi, 2, 7, 8, 13, SIGMA[s + 12] ?? 0, SIGMA[s + 13] ?? 0);
      mixG(vLo, vHi, mLo, mHi, 3, 4, 9, 14, SIGMA[s + 14] ?? 0, SIGMA[s + 15] ?? 0);
    }

    for (let i = 0; i < 8; i += 1) {
      hLo[i] = ((hLo[i] ?? 0) ^ (vLo[i] ?? 0) ^ (vLo[i + 8] ?? 0)) >>> 0;
      hHi[i] = ((hHi[i] ?? 0) ^ (vHi[i] ?? 0) ^ (vHi[i + 8] ?? 0)) >>> 0;
    }
  }
}

/** Creates a streaming RFC 7693 BLAKE2b-512 hasher. */
export function createBlake2b512(): Blake2b512 {
  return new Blake2b512();
}

/** Computes the 64-byte RFC 7693 BLAKE2b-512 digest for a buffer or UTF-8 string. */
export function blake2b512(data: Uint8Array | string): Buffer {
  return new Blake2b512().update(data).digest();
}
