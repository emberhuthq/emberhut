import { concatBytes, readU16be, u16be } from "../bytes";

export interface ExtensionEntry {
  kind: number;
  value: Uint8Array;
}

export class MalformedExtensionsError extends Error {
  constructor() {
    super("malformed extensions");
    this.name = "MalformedExtensionsError";
  }
}

/**
 * Extension TLV sequence: ascending unique `u16be kind`, `u16be len`, `value` filling exact slice.
 */
export class Extensions {
  private readonly items: ExtensionEntry[];

  constructor(entries: ExtensionEntry[] = []) {
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      if (entry.kind < 0 || entry.kind > 0xffff || entry.value.length > 0xffff) {
        throw new MalformedExtensionsError();
      }
      if (i > 0 && entries[i - 1]!.kind >= entry.kind) {
        throw new MalformedExtensionsError();
      }
    }
    this.items = entries.map((e) => ({ kind: e.kind, value: new Uint8Array(e.value) }));
  }

  static parse(bytes: Uint8Array): Extensions {
    const entries: ExtensionEntry[] = [];
    let offset = 0;
    while (offset < bytes.length) {
      if (offset + 4 > bytes.length) throw new MalformedExtensionsError();
      const kind = readU16be(bytes, offset);
      const length = readU16be(bytes, offset + 2);
      offset += 4;
      if (offset + length > bytes.length) throw new MalformedExtensionsError();
      if (entries.length > 0 && entries[entries.length - 1]!.kind >= kind) {
        throw new MalformedExtensionsError();
      }
      entries.push({ kind, value: new Uint8Array(bytes.subarray(offset, offset + length)) });
      offset += length;
    }
    return new Extensions(entries);
  }

  entries(): readonly ExtensionEntry[] {
    return this.items;
  }

  get(kind: number): Uint8Array | null {
    const found = this.items.find((e) => e.kind === kind);
    return found ? found.value : null;
  }

  byteLength(): number {
    let sum = 0;
    for (const item of this.items) sum += 4 + item.value.length;
    return sum;
  }

  encode(): Uint8Array {
    if (this.items.length === 0) return new Uint8Array(0);
    const parts: Uint8Array[] = [];
    for (const item of this.items) {
      parts.push(u16be(item.kind), u16be(item.value.length), item.value);
    }
    return concatBytes(...parts);
  }
}
