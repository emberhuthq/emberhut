// @vitest-environment node
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { blake2b512, createBlake2b512 } from "./blake2b.ts";

function nodeBlake2b512Hex(data: Uint8Array | string): string {
  return crypto.createHash("blake2b512").update(data).digest("hex");
}

function deterministicBytes(length: number, seed = 0x5a): Buffer {
  const buf = Buffer.allocUnsafe(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    buf[i] = state >>> 24;
  }
  return buf;
}

describe("Pure TypeScript RFC 7693 BLAKE2b-512", () => {
  it("matches official RFC 7693 test vectors", () => {
    // Empty input vector
    expect(blake2b512("").toString("hex")).toBe(
      "786a02f742015903c6c6fd852552d272912f4740e15847618a86e217f71f5419d25e1031afee585313896444934eb04b903a685b1448b755d56f701afe9be2ce",
    );

    // RFC 7693 Appendix A ("abc")
    expect(blake2b512("abc").toString("hex")).toBe(
      "ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923",
    );

    // Standard multi-word vector
    expect(blake2b512("The quick brown fox jumps over the lazy dog").toString("hex")).toBe(
      "a8add4bdddfd93e4877d2746e62817b116364a1fa7bc148d95090bc7333b3673f82401cf7aa2e4cb1ecd90296e3f14cb5413f8ed77be73045b13914cdcd6a918",
    );
  });

  it("matches Node OpenSSL blake2b512 across block boundaries and multi-block inputs", () => {
    const boundaryLengths = [0, 1, 2, 31, 63, 64, 65, 127, 128, 129, 255, 256, 257, 384, 512, 1024];
    for (const len of boundaryLengths) {
      const input = deterministicBytes(len, 17 + len);
      expect(blake2b512(input).toString("hex")).toBe(nodeBlake2b512Hex(input));
    }
  });

  it("produces identical digests across arbitrary streaming chunk splits, empty chunks, and subarray offsets", () => {
    for (const totalLength of [384, 409]) {
      const payload = deterministicBytes(totalLength, totalLength);
      const expectedHex = nodeBlake2b512Hex(payload);

      for (const chunkSize of [1, 3, 7, 16, 63, 64, 127, 128, 129, 200]) {
        const hasher = createBlake2b512();
        hasher.update(new Uint8Array(0));
        for (let offset = 0; offset < payload.length; offset += chunkSize) {
          // Wrap inside a larger ArrayBuffer so byteOffset > 0 is exercised too.
          const slice = payload.subarray(offset, Math.min(offset + chunkSize, payload.length));
          const backed = new Uint8Array(slice.length + 13);
          backed.set(slice, 5);
          hasher.update(backed.subarray(5, 5 + slice.length));
          hasher.update(new Uint8Array(0));
        }
        expect(hasher.digest().toString("hex")).toBe(expectedHex);
      }

      // Exact 128-byte chunk followed by empty chunks then another full 128-byte chunk
      const boundaryHasher = createBlake2b512();
      boundaryHasher.update(payload.subarray(0, 128));
      boundaryHasher.update(new Uint8Array(0));
      boundaryHasher.update(payload.subarray(128, 256));
      boundaryHasher.update(new Uint8Array(0));
      boundaryHasher.update(payload.subarray(256));
      expect(boundaryHasher.digest().toString("hex")).toBe(expectedHex);
    }
  });

  it("matches Node OpenSSL blake2b512 across random sizes up to multi-MB payloads", () => {
    const randomSizes = [19, 137, 1_531, 16_384, 65_535, 65_536, 65_537, 262_147, 2_621_577];
    for (const size of randomSizes) {
      const payload = crypto.randomBytes(size);
      const expectedHex = nodeBlake2b512Hex(payload);

      const hasher = createBlake2b512();
      const streamChunkSize = 64 * 1024;
      for (let offset = 0; offset < payload.length; offset += streamChunkSize) {
        hasher.update(payload.subarray(offset, Math.min(offset + streamChunkSize, payload.length)));
      }
      expect(hasher.digest().toString("hex")).toBe(expectedHex);
    }
  });

  it("rejects updates or duplicate digests after finalization", () => {
    const hasher = createBlake2b512();
    hasher.update("abc");
    const first = hasher.digest();
    expect(first).toHaveLength(64);
    expect(() => hasher.update("def")).toThrow(/after digest/i);
    expect(() => hasher.digest()).toThrow(/already been called/i);
  });
});
