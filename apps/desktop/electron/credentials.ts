import fs from "node:fs";
import path from "node:path";
import type { SessionTokens } from "../src/shared/ipc.ts";

export interface CipherBackend {
  isAvailable: () => boolean;
  encrypt: (plaintext: string) => Buffer;
  decrypt: (ciphertext: Buffer) => string;
}

interface StoredEnvelope {
  encrypted: boolean;
  data: string;
}

type VaultMap = Record<string, StoredEnvelope>;

/** Normalizes server base URLs to a canonical origin+path key without trailing slashes. */
export function normalizeServerKey(serverUrl: string): string {
  const trimmed = serverUrl.trim();
  const parsed = new URL(trimmed);
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

/** `safeStorage`-backed session vault writing owner-only (`0600`) encrypted session records. */
export class CredentialStore {
  constructor(
    private readonly vaultPath: string,
    private readonly cipher: CipherBackend,
  ) {}

  private readMap(): VaultMap {
    try {
      const raw = fs.readFileSync(this.vaultPath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object" ? (parsed as VaultMap) : {};
    } catch {
      return {};
    }
  }

  private writeMap(map: VaultMap): void {
    fs.mkdirSync(path.dirname(this.vaultPath), { recursive: true, mode: 0o700 });
    const tmp = `${this.vaultPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(map, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, this.vaultPath);
  }

  getSession(serverUrl: string): SessionTokens | null {
    const key = normalizeServerKey(serverUrl);
    const entry = this.readMap()[key];
    if (!entry) return null;

    try {
      const json = entry.encrypted
        ? this.cipher.isAvailable()
          ? this.cipher.decrypt(Buffer.from(entry.data, "base64"))
          : null
        : Buffer.from(entry.data, "base64").toString("utf8");
      if (!json) return null;
      const parsed = JSON.parse(json) as Partial<SessionTokens>;
      if (typeof parsed.accessToken !== "string" || typeof parsed.serverUrl !== "string") return null;
      return parsed as SessionTokens;
    } catch {
      return null;
    }
  }

  setSession(session: SessionTokens): void {
    const key = normalizeServerKey(session.serverUrl);
    const payload = JSON.stringify({ ...session, serverUrl: key });
    const map = this.readMap();

    if (this.cipher.isAvailable()) {
      map[key] = {
        encrypted: true,
        data: this.cipher.encrypt(payload).toString("base64"),
      };
    } else {
      map[key] = {
        encrypted: false,
        data: Buffer.from(payload, "utf8").toString("base64"),
      };
    }
    this.writeMap(map);
  }

  clearSession(serverUrl: string): void {
    const key = normalizeServerKey(serverUrl);
    const map = this.readMap();
    if (!(key in map)) return;
    delete map[key];
    this.writeMap(map);
  }

  /** Lists every server URL currently stored in the credential vault. */
  listServers(): string[] {
    return Object.keys(this.readMap());
  }
}
