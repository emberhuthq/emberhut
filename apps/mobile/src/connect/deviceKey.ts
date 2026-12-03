import {
  codeHashOfTyped,
  decodeBase64Url,
  defaultRandomBytes,
  deviceKeyStatement,
  ed25519PublicKey,
  encodeBase64Url,
  InMemoryStaticKey,
  signEd25519,
  STATIC_KEY_LIFETIME_MS,
  staticKeyFromSecret,
  type RandomBytes,
  type StaticKeyHandle,
} from "@emberhut/connect";
import type { SecureStorage } from "@/api/auth";

const DEVICE_IDENTITY_KEY = "emberhut.device.identity.v1";

export interface DeviceKeyProof {
  publicKey: string;
  keySignature: string;
}

export interface DeviceKeyStore {
  getIdentitySeed(): Promise<Uint8Array>;
  getPublicKey(): Promise<Uint8Array>;
  getStaticKey(): Promise<StaticKeyHandle>;
  signDeviceKeyProof(machineId: string, code: string): Promise<DeviceKeyProof>;
}

/**
 * Manages the device's persistent Ed25519 identity key in SecureStorage and its rotating
 * X25519 static key for sealed sessions.
 */
export function createDeviceKeyStore(
  storage: SecureStorage,
  random: RandomBytes = defaultRandomBytes,
  now: () => number = () => Date.now(),
): DeviceKeyStore {
  let cachedSeed: Uint8Array | null = null;
  let loadingSeed: Promise<Uint8Array> | null = null;
  let cachedStaticKey: InMemoryStaticKey | null = null;

  async function loadOrCreateSeed(): Promise<Uint8Array> {
    if (cachedSeed !== null) return cachedSeed;
    const raw = await storage.getItem(DEVICE_IDENTITY_KEY);
    if (raw !== null) {
      const decoded = decodeBase64Url(raw, 32);
      if (decoded.ok) {
        cachedSeed = decoded.bytes;
        return cachedSeed;
      }
    }
    const created = random(32);
    await storage.setItem(DEVICE_IDENTITY_KEY, encodeBase64Url(created));
    cachedSeed = created;
    return created;
  }

  function getIdentitySeed(): Promise<Uint8Array> {
    if (cachedSeed !== null) return Promise.resolve(cachedSeed);
    if (loadingSeed !== null) return loadingSeed;
    loadingSeed = loadOrCreateSeed().finally(() => {
      loadingSeed = null;
    });
    return loadingSeed;
  }

  async function getPublicKey(): Promise<Uint8Array> {
    return ed25519PublicKey(await getIdentitySeed());
  }

  async function getStaticKey(): Promise<StaticKeyHandle> {
    const nowMs = now();
    if (cachedStaticKey !== null && !cachedStaticKey.isDue(nowMs) && cachedStaticKey.expires > nowMs) {
      return cachedStaticKey;
    }
    const seed = await getIdentitySeed();
    const secret = random(32);
    const expires = nowMs + STATIC_KEY_LIFETIME_MS;
    cachedStaticKey = staticKeyFromSecret(seed, "device", secret, expires);
    return cachedStaticKey;
  }

  async function signDeviceKeyProof(machineId: string, code: string): Promise<DeviceKeyProof> {
    const seed = await getIdentitySeed();
    const publicKey = ed25519PublicKey(seed);
    const stmt = deviceKeyStatement(machineId, codeHashOfTyped(code));
    const sig = signEd25519(seed, stmt);
    return {
      publicKey: encodeBase64Url(publicKey),
      keySignature: encodeBase64Url(sig),
    };
  }

  return {
    getIdentitySeed,
    getPublicKey,
    getStaticKey,
    signDeviceKeyProof,
  };
}
