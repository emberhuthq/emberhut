import { constantTimeEqual, defaultRandomBytes, type RandomBytes } from "../bytes";
import { codeHashOfTyped, sealedConfirmInput, sealedPairChannel } from "../statements";
import { confirmTag, cpaceGenerator, CpaceError, cpaceShare, cpaceSharedPoint, deriveIsk, sampleCpaceScalar } from "./cpace";

export const PAIRING_SLOTS = 4;

export type FourSlots = [Uint8Array, Uint8Array, Uint8Array, Uint8Array];

export class WrongCodeError extends Error {
  constructor() {
    super("That code isn't right. Check it, or make a new one.");
    this.name = "WrongCodeError";
  }
}

function slotKey(sid: Uint8Array, slot: number, k: Uint8Array, ya: Uint8Array, yb: Uint8Array): Uint8Array {
  const ad = new Uint8Array([slot & 0xff]);
  return deriveIsk(sid, k, ya, ad, yb, ad);
}

/** Device side of 4-slot sealed CPace pairing. */
export class DevicePairing {
  private readonly sid: Uint8Array;
  private readonly scalars: readonly [bigint, bigint, bigint, bigint];
  readonly shares: FourSlots;

  private constructor(sid: Uint8Array, scalars: readonly [bigint, bigint, bigint, bigint], shares: FourSlots) {
    this.sid = new Uint8Array(sid);
    this.scalars = scalars;
    this.shares = shares;
  }

  static start(machineId: string, sid: Uint8Array, typedCode: string, random: RandomBytes = defaultRandomBytes): DevicePairing {
    const scalars: [bigint, bigint, bigint, bigint] = [
      sampleCpaceScalar(random),
      sampleCpaceScalar(random),
      sampleCpaceScalar(random),
      sampleCpaceScalar(random),
    ];
    return DevicePairing.startWith(machineId, sid, codeHashOfTyped(typedCode), scalars);
  }

  static startWith(
    machineId: string,
    sid: Uint8Array,
    codeHash: Uint8Array,
    scalars: readonly [bigint, bigint, bigint, bigint],
  ): DevicePairing {
    const g = cpaceGenerator(codeHash, sealedPairChannel(machineId), sid);
    const shares: FourSlots = [cpaceShare(scalars[0], g), cpaceShare(scalars[1], g), cpaceShare(scalars[2], g), cpaceShare(scalars[3], g)];
    return new DevicePairing(sid, scalars, shares);
  }

  /** Verifies machine confirmation tags and returns `{ slot, confirm }` for the matching slot. */
  finish(machineShares: FourSlots, machineConfirms: FourSlots): { slot: number; confirm: Uint8Array } {
    for (let slot = 0; slot < PAIRING_SLOTS; slot += 1) {
      let k: Uint8Array;
      try {
        k = cpaceSharedPoint(this.scalars[slot]!, machineShares[slot]!);
      } catch (err) {
        if (err instanceof CpaceError && err.code === "share") continue;
        throw err;
      }
      const key = slotKey(this.sid, slot, k, this.shares[slot]!, machineShares[slot]!);
      const expected = confirmTag(key, sealedConfirmInput("machine", slot, this.sid));
      if (constantTimeEqual(expected, machineConfirms[slot]!)) {
        return {
          slot,
          confirm: confirmTag(key, sealedConfirmInput("device", slot, this.sid)),
        };
      }
    }
    throw new WrongCodeError();
  }
}

export interface MachinePairingStartAnswer {
  shares: FourSlots;
  confirms: FourSlots;
}

/** Machine side of 4-slot sealed CPace pairing (used by vectors and loopback integration tests). */
export class MachinePairing {
  private readonly sid: Uint8Array;
  private readonly keys: readonly [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  readonly codeCount: number;

  private constructor(sid: Uint8Array, keys: readonly [Uint8Array, Uint8Array, Uint8Array, Uint8Array], codeCount: number) {
    this.sid = new Uint8Array(sid);
    this.keys = keys;
    this.codeCount = codeCount;
  }

  static answer(
    machineId: string,
    sid: Uint8Array,
    deviceShares: FourSlots,
    codeHashes: readonly Uint8Array[],
    random: RandomBytes = defaultRandomBytes,
  ): { pairing: MachinePairing; answer: MachinePairingStartAnswer } {
    const scalars: [bigint, bigint, bigint, bigint] = [
      sampleCpaceScalar(random),
      sampleCpaceScalar(random),
      sampleCpaceScalar(random),
      sampleCpaceScalar(random),
    ];
    const fillers: FourSlots = [random(32), random(32), random(32), random(32)];
    return MachinePairing.answerWith(machineId, sid, deviceShares, codeHashes, scalars, fillers);
  }

  static answerWith(
    machineId: string,
    sid: Uint8Array,
    deviceShares: FourSlots,
    codeHashes: readonly Uint8Array[],
    scalars: readonly [bigint, bigint, bigint, bigint],
    fillers: FourSlots,
  ): { pairing: MachinePairing; answer: MachinePairingStartAnswer } {
    const channel = sealedPairChannel(machineId);
    const sharesOut: Uint8Array[] = [];
    const confirmsOut: Uint8Array[] = [];
    const keys: Uint8Array[] = [];

    for (let slot = 0; slot < PAIRING_SLOTS; slot += 1) {
      const prs = codeHashes[slot] ?? fillers[slot]!;
      const g = cpaceGenerator(prs, channel, sid);
      const yb = cpaceShare(scalars[slot]!, g);
      const ya = deviceShares[slot]!;
      const k = cpaceSharedPoint(scalars[slot]!, ya);
      const key = slotKey(sid, slot, k, ya, yb);
      sharesOut.push(yb);
      confirmsOut.push(confirmTag(key, sealedConfirmInput("machine", slot, sid)));
      keys.push(key);
    }

    return {
      pairing: new MachinePairing(
        sid,
        keys as unknown as [Uint8Array, Uint8Array, Uint8Array, Uint8Array],
        Math.min(codeHashes.length, PAIRING_SLOTS),
      ),
      answer: {
        shares: sharesOut as unknown as FourSlots,
        confirms: confirmsOut as unknown as FourSlots,
      },
    };
  }

  /** Verifies the device's final confirmation tag against the selected slot (`0 <= slot < codeCount`). */
  verifyFinish(slot: number, deviceConfirm: Uint8Array): boolean {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.codeCount) return false;
    const expected = confirmTag(this.keys[slot]!, sealedConfirmInput("device", slot, this.sid));
    return constantTimeEqual(expected, deviceConfirm);
  }
}
