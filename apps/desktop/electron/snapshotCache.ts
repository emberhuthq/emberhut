import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SnapshotRoomData, SnapshotWorkspaceData } from "../src/shared/ipc.ts";
import { normalizeServerKey } from "./credentials.ts";

export const KEPT_MESSAGES = 200;
const CACHE_FORMAT_VERSION = 1;

interface StoredWorkspaceEnvelope {
  version: number;
  data: SnapshotWorkspaceData;
}

interface StoredRoomEnvelope {
  version: number;
  data: SnapshotRoomData;
}

export interface PreparedRoomWrite {
  serverFolder: string;
  filePath: string;
  writeSeq: number;
  clearGen: number;
  snapshot: SnapshotRoomData;
}

/** Derives a collision-free, path-safe folder name for a normalized server URL. */
export function folderForServer(serverUrl: string): string {
  let key: string;
  try {
    key = normalizeServerKey(serverUrl);
  } catch {
    key = serverUrl.trim().replace(/\/+$/, "");
  }
  return crypto.createHash("sha256").update(key, "utf8").digest("hex").slice(0, 32);
}

/** Owner-only (`0600`) atomic on-disk snapshot cache for per-hut workspace and room cold-start hydration. */
export class SnapshotCacheStore {
  private readonly clearGenByServer = new Map<string, number>();
  private readonly writeSeqByPath = new Map<string, number>();
  private globalClearGen = 0;

  constructor(private readonly rootDir: string) {}

  private serverFolderKey(serverUrl: string): string {
    return folderForServer(serverUrl);
  }

  private serverDirPath(serverFolder: string): string {
    return path.join(this.rootDir, serverFolder);
  }

  private workspaceFilePath(serverFolder: string): string {
    return path.join(this.serverDirPath(serverFolder), "workspace.json");
  }

  private roomFilePath(serverFolder: string, roomId: number): string {
    const safeRoom = Math.max(1, Math.floor(roomId));
    return path.join(this.serverDirPath(serverFolder), `chat-${safeRoom}.json`);
  }

  private getClearGen(serverFolder: string): number {
    return this.globalClearGen + (this.clearGenByServer.get(serverFolder) ?? 0);
  }

  private nextWriteSeq(filePath: string): number {
    const next = (this.writeSeqByPath.get(filePath) ?? 0) + 1;
    this.writeSeqByPath.set(filePath, next);
    return next;
  }

  private atomicWriteEnvelope(
    serverFolder: string,
    filePath: string,
    expectedClearGen: number,
    expectedWriteSeq: number,
    payload: StoredWorkspaceEnvelope | StoredRoomEnvelope,
  ): boolean {
    if (this.getClearGen(serverFolder) !== expectedClearGen) {
      return false;
    }
    if ((this.writeSeqByPath.get(filePath) ?? 0) !== expectedWriteSeq) {
      return false;
    }

    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // Ignore chmod error on non-POSIX filesystems
    }

    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), { encoding: "utf8", mode: 0o600 });

    if (this.getClearGen(serverFolder) !== expectedClearGen || (this.writeSeqByPath.get(filePath) ?? 0) !== expectedWriteSeq) {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // Ignore cleanup failure
      }
      return false;
    }

    fs.renameSync(tmpPath, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Ignore chmod error on non-POSIX filesystems
    }
    return true;
  }

  readWorkspace(serverUrl: string): SnapshotWorkspaceData | null {
    const serverFolder = this.serverFolderKey(serverUrl);
    const filePath = this.workspaceFilePath(serverFolder);
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredWorkspaceEnvelope>;
      if (parsed?.version !== CACHE_FORMAT_VERSION || !parsed.data || typeof parsed.data !== "object") {
        return null;
      }
      const data = parsed.data as Partial<SnapshotWorkspaceData>;
      if (typeof data.serverUrl !== "string" || typeof data.activeRoom !== "number" || !data.state) {
        return null;
      }
      return data as SnapshotWorkspaceData;
    } catch {
      return null;
    }
  }

  writeWorkspace(snapshot: SnapshotWorkspaceData): boolean {
    const serverFolder = this.serverFolderKey(snapshot.serverUrl);
    const filePath = this.workspaceFilePath(serverFolder);
    const clearGen = this.getClearGen(serverFolder);
    const writeSeq = this.nextWriteSeq(filePath);
    return this.atomicWriteEnvelope(serverFolder, filePath, clearGen, writeSeq, {
      version: CACHE_FORMAT_VERSION,
      data: snapshot,
    });
  }

  readRoom(serverUrl: string, roomId: number): SnapshotRoomData | null {
    const serverFolder = this.serverFolderKey(serverUrl);
    const filePath = this.roomFilePath(serverFolder, roomId);
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredRoomEnvelope>;
      if (parsed?.version !== CACHE_FORMAT_VERSION || !parsed.data || typeof parsed.data !== "object") {
        return null;
      }
      const data = parsed.data as Partial<SnapshotRoomData>;
      if (typeof data.serverUrl !== "string" || typeof data.roomId !== "number" || !Array.isArray(data.messages)) {
        return null;
      }
      return data as SnapshotRoomData;
    } catch {
      return null;
    }
  }

  prepareRoomWrite(snapshot: SnapshotRoomData): PreparedRoomWrite {
    const serverFolder = this.serverFolderKey(snapshot.serverUrl);
    const filePath = this.roomFilePath(serverFolder, snapshot.roomId);
    const clearGen = this.getClearGen(serverFolder);
    const writeSeq = this.nextWriteSeq(filePath);
    const boundedMessages = snapshot.messages.slice(-KEPT_MESSAGES);
    return {
      serverFolder,
      filePath,
      writeSeq,
      clearGen,
      snapshot: {
        ...snapshot,
        messages: boundedMessages,
      },
    };
  }

  commitPreparedRoomWrite(prepared: PreparedRoomWrite): boolean {
    return this.atomicWriteEnvelope(prepared.serverFolder, prepared.filePath, prepared.clearGen, prepared.writeSeq, {
      version: CACHE_FORMAT_VERSION,
      data: prepared.snapshot,
    });
  }

  writeRoom(snapshot: SnapshotRoomData): boolean {
    return this.commitPreparedRoomWrite(this.prepareRoomWrite(snapshot));
  }

  clearServer(serverUrl: string): void {
    const serverFolder = this.serverFolderKey(serverUrl);
    this.clearGenByServer.set(serverFolder, (this.clearGenByServer.get(serverFolder) ?? 0) + 1);
    const dir = this.serverDirPath(serverFolder);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failure
    }
  }

  clearAll(): void {
    this.globalClearGen += 1;
    try {
      fs.rmSync(this.rootDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failure
    }
  }
}
