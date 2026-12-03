import { describe, expect, it } from "vitest";
import { concatBytes, utf8Decode, utf8Encode } from "../bytes";
import { decodeBase64Url, encodeBase64Url } from "../encoding";
import { executeHttp1OverStream } from "../http1";
import { machineIdOf } from "../machineId";
import { MachineSession } from "../sealed/machine";
import { MachinePairing } from "../sealed/pairing";
import { encodeRefusal } from "../sealed/preamble";
import { CloseCode, decodeRelayTicket, type RelayTicket } from "../sealed/record";
import { generateEd25519Key, generateStaticKey, signEd25519 } from "../signature";
import { codeHashOfTyped, relayTicketStatement } from "../statements";
import { YamuxSession, type YamuxStream } from "../yamux";
import { MemoryTicketStore, SealedSessionClient, type WebSocketLike } from "./transport";

class MockWebSocket implements WebSocketLike {
  binaryType = "arraybuffer";
  readyState = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: string | Uint8Array | ArrayBuffer }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null = null;

  private readonly onClientSend: (ws: MockWebSocket, data: string | Uint8Array | ArrayBuffer) => void;
  private readonly onClientClose: (ws: MockWebSocket, code?: number, reason?: string) => void;

  constructor(
    onClientSend: (ws: MockWebSocket, data: string | Uint8Array | ArrayBuffer) => void,
    onClientClose: (ws: MockWebSocket, code?: number, reason?: string) => void,
  ) {
    this.onClientSend = onClientSend;
    this.onClientClose = onClientClose;
    queueMicrotask(() => {
      if (this.readyState === 0) {
        this.readyState = 1;
        this.onopen?.({});
      }
    });
  }

  send(data: string | Uint8Array | ArrayBuffer): void {
    this.onClientSend(this, data);
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    this.onClientClose(this, code, reason);
    this.onclose?.({ code, reason });
  }

  deliverFromServer(data: string | Uint8Array): void {
    if (this.readyState !== 1) return;
    this.onmessage?.({ data });
  }
}

function makeTicket(machineSeed: Uint8Array, machineId: string, relayDomain: string, nowMs: number): RelayTicket {
  const id = new Uint8Array(16).fill(9);
  const expires = nowMs + 86_400_000;
  const sig = signEd25519(machineSeed, relayTicketStatement({ machineId, relayDomain, ticket: id, expiresMs: expires }));
  return { id, expires, signature: sig };
}

function wireMachineServer(options: {
  machineSeed: Uint8Array;
  machineId: string;
  relayDomain: string;
  nowMs: number;
  acceptKind?: "device" | "pairing";
  ticket?: RelayTicket | null;
  onTextControl?: (text: string) => void;
  onHttp?: (reqText: string, stream: YamuxStream, sessionInfo: { pairing: boolean }) => Promise<void>;
}) {
  const sockets: MockWebSocket[] = [];
  const ticketsSeen: string[] = [];

  const factory = () => {
    const machineStatic = generateStaticKey(options.machineSeed, "machine", options.nowMs);
    const machine = new MachineSession({
      staticKey: machineStatic,
      machineId: options.machineId,
      relayHost: options.relayDomain,
      speaks: [1],
    });
    let decidedPairing = options.acceptKind === "pairing";
    let firstFrame = true;
    const yamux = new YamuxSession({
      side: "server",
      onOutput: (b) => {
        machine.send(b);
        const out = machine.takeOutput();
        if (out.length > 0) ws.deliverFromServer(out);
      },
      onIncomingStream: (stream) => {
        (async () => {
          const req = await stream.readAll();
          const reqText = utf8Decode(req);
          if (options.onHttp) {
            await options.onHttp(reqText, stream, { pairing: decidedPairing });
          } else {
            const payload = utf8Encode(JSON.stringify({ ok: true, path: reqText.split(" ")[1] }));
            await stream.write(concatBytes(utf8Encode(`HTTP/1.1 200 OK\r\nContent-Length: ${payload.length}\r\n\r\n`), payload));
            stream.closeWrite();
          }
        })().catch(() => {
          stream.reset();
        });
      },
    });

    const ws = new MockWebSocket(
      (_sock, data) => {
        if (typeof data === "string") {
          options.onTextControl?.(data);
          if (firstFrame) {
            ticketsSeen.push(data);
            firstFrame = false;
          }
          return;
        }
        firstFrame = false;
        const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
        machine
          .receive(bytes, options.nowMs)
          .then(() => {
            const hsOut = machine.takeOutput();
            if (hsOut.length > 0) ws.deliverFromServer(hsOut);
            while (true) {
              const ev = machine.pollEvent();
              if (!ev) break;
              if (ev.type === "hello") {
                decidedPairing = options.acceptKind === "pairing";
                machine.decide({
                  type: "accept",
                  kind: decidedPairing ? "pairing" : "device",
                  ticket: options.ticket ?? null,
                });
                const out = machine.takeOutput();
                if (out.length > 0) ws.deliverFromServer(out);
              } else if (ev.type === "data") {
                yamux.receive(ev.data);
              }
            }
          })
          .catch(() => {});
      },
      () => {
        yamux.closeAll();
      },
    );
    sockets.push(ws);
    return ws;
  };

  return { factory, sockets, ticketsSeen };
}

describe("SealedSessionClient relay transport", () => {
  it("completes handshake, stores signed ticket, presents ticket on reconnect, and serves multiplexed HTTP", async () => {
    const nowMs = 1_795_561_073_000;
    const machineKey = generateEd25519Key();
    const deviceKey = generateEd25519Key();
    const machineId = machineIdOf(machineKey.publicKey);
    const relayDomain = "relay.example";
    const ticket = makeTicket(machineKey.seed, machineId, relayDomain, nowMs);
    const ticketStore = new MemoryTicketStore();

    const server = wireMachineServer({
      machineSeed: machineKey.seed,
      machineId,
      relayDomain,
      nowMs,
      ticket,
    });

    const client = new SealedSessionClient({
      relayUrl: `wss://${relayDomain}/v1/sealed/${machineId}`,
      getStaticKey: () => generateStaticKey(deviceKey.seed, "device", nowMs),
      pinnedKey: machineKey.publicKey,
      ticketStore,
      webSocketFactory: server.factory,
      now: () => nowMs,
    });

    const res = await client.fetch("/api/status", { headers: { Authorization: "Bearer t1" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, path: "/api/status" });
    expect(ticketStore.get(machineId, relayDomain, nowMs)).not.toBeNull();
    expect(server.ticketsSeen.length).toBe(0);

    client.close();

    // Second client presents saved ticket as the first WebSocket text frame.
    const client2 = new SealedSessionClient({
      relayUrl: `wss://${relayDomain}/v1/sealed/${machineId}`,
      getStaticKey: () => generateStaticKey(deviceKey.seed, "device", nowMs),
      pinnedKey: machineKey.publicKey,
      ticketStore,
      webSocketFactory: server.factory,
      now: () => nowMs,
    });
    const res2 = await client2.fetch("/api/second");
    expect(res2.status).toBe(200);
    expect(server.ticketsSeen.length).toBe(1);
    const parsedTicket = JSON.parse(server.ticketsSeen[0]!) as { type?: string };
    expect(parsedTicket.type).toBe("ticket");
    client2.close();
  });

  it("handles drain control message with seamless background handoff", async () => {
    const nowMs = 1_795_561_073_000;
    const machineKey = generateEd25519Key();
    const deviceKey = generateEd25519Key();
    const machineId = machineIdOf(machineKey.publicKey);
    const server = wireMachineServer({
      machineSeed: machineKey.seed,
      machineId,
      relayDomain: "relay.example",
      nowMs,
    });

    const client = new SealedSessionClient({
      relayUrl: `wss://relay.example/v1/sealed/${machineId}`,
      getStaticKey: () => generateStaticKey(deviceKey.seed, "device", nowMs),
      pinnedKey: machineKey.publicKey,
      webSocketFactory: server.factory,
      now: () => nowMs,
    });

    await client.connect();
    expect(server.sockets.length).toBe(1);
    server.sockets[0]!.deliverFromServer(JSON.stringify({ type: "drain", within: 0 }));

    await new Promise((r) => setTimeout(r, 20));
    expect(server.sockets.length).toBe(2);

    const res = await client.fetch("/api/after-drain");
    expect(res.status).toBe(200);
    client.close();
  });

  it("rejects pairing acceptance on normal device sessions (sessions.json rule 4)", async () => {
    const nowMs = 1_795_561_073_000;
    const machineKey = generateEd25519Key();
    const deviceKey = generateEd25519Key();
    const machineId = machineIdOf(machineKey.publicKey);
    const server = wireMachineServer({
      machineSeed: machineKey.seed,
      machineId,
      relayDomain: "relay.example",
      nowMs,
      acceptKind: "pairing",
    });

    const client = new SealedSessionClient({
      relayUrl: `wss://relay.example/v1/sealed/${machineId}`,
      getStaticKey: () => generateStaticKey(deviceKey.seed, "device", nowMs),
      pinnedKey: machineKey.publicKey,
      webSocketFactory: server.factory,
      now: () => nowMs,
    });

    await expect(client.connect()).rejects.toThrow(/Expected device session/);
    client.close();
  });

  it("completes 4-slot CPace sealed pairing end-to-end and saves ticket & pin", async () => {
    const nowMs = 1_795_561_073_000;
    const machineKey = generateEd25519Key();
    const deviceKey = generateEd25519Key();
    const machineId = machineIdOf(machineKey.publicKey);
    const relayDomain = "relay.example";
    const ticket = makeTicket(machineKey.seed, machineId, relayDomain, nowMs);
    const pairingCode = "ABCD-EFGH";
    const ticketStore = new MemoryTicketStore();

    const factory = () => {
      const machineStatic = generateStaticKey(machineKey.seed, "machine", nowMs);
      const machine = new MachineSession({ staticKey: machineStatic, machineId, relayHost: relayDomain });
      let mp: MachinePairing | null = null;
      const yamux = new YamuxSession({
        side: "server",
        onOutput: (b) => {
          machine.send(b);
          const o = machine.takeOutput();
          if (o.length > 0) ws.deliverFromServer(o);
        },
        onIncomingStream: (stream) => {
          (async () => {
            const reqText = utf8Decode(await stream.readAll());
            const [head, body] = reqText.split("\r\n\r\n");
            const reqPath = head!.split(" ")[1];
            const json = JSON.parse(body!) as Record<string, unknown>;
            if (reqPath === "/api/auth/pair/sealed/start") {
              const shares = (json.shares as string[]).map((s) => {
                const dec = decodeBase64Url(s, 32);
                if (!dec.ok) throw new Error("bad share");
                return dec.bytes;
              });
              const res = MachinePairing.answer(
                machineId,
                machine.handshakeHash()!,
                [shares[0]!, shares[1]!, shares[2]!, shares[3]!],
                [codeHashOfTyped("QRST-UVWX"), codeHashOfTyped(pairingCode)],
              );
              mp = res.pairing;
              const resp = JSON.stringify({
                ok: true,
                status: 200,
                shares: res.answer.shares.map(encodeBase64Url),
                confirms: res.answer.confirms.map(encodeBase64Url),
              });
              await stream.write(
                utf8Encode(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${resp.length}\r\n\r\n${resp}`),
              );
              stream.closeWrite();
            } else if (reqPath === "/api/auth/pair/sealed/finish") {
              const confirmDec = decodeBase64Url(String(json.confirm), 32);
              if (!confirmDec.ok) throw new Error("bad confirm");
              expect(mp!.verifyFinish(Number(json.slot), confirmDec.bytes)).toBe(true);
              const resp = JSON.stringify({
                ok: true,
                status: 200,
                access: "acc-1",
                refresh: "ref-1",
                device: 7,
                expires: new Date(nowMs + 3_600_000).toISOString(),
                machine: { id: machineId, publicKey: encodeBase64Url(machineKey.publicKey) },
                ticket: {
                  id: encodeBase64Url(ticket.id),
                  expires: ticket.expires,
                  signature: encodeBase64Url(ticket.signature),
                },
              });
              await stream.write(
                utf8Encode(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${resp.length}\r\n\r\n${resp}`),
              );
              stream.closeWrite();
            }
          })().catch(() => {
            stream.reset();
          });
        },
      });
      const ws = new MockWebSocket(
        (_s, d) => {
          const bytes = typeof d === "string" ? utf8Encode(d) : d instanceof Uint8Array ? d : new Uint8Array(d);
          machine
            .receive(bytes, nowMs)
            .then(() => {
              const out = machine.takeOutput();
              if (out.length > 0) ws.deliverFromServer(out);
              while (true) {
                const ev = machine.pollEvent();
                if (!ev) break;
                if (ev.type === "hello") {
                  machine.decide({ type: "accept", kind: "pairing" });
                  const o = machine.takeOutput();
                  if (o.length > 0) ws.deliverFromServer(o);
                } else if (ev.type === "data") {
                  yamux.receive(ev.data);
                }
              }
            })
            .catch(() => {});
        },
        () => yamux.closeAll(),
      );
      return ws;
    };

    const client = new SealedSessionClient({
      relayUrl: `wss://${relayDomain}/v1/sealed/${machineId}`,
      getStaticKey: () => generateStaticKey(deviceKey.seed, "device", nowMs),
      ticketStore,
      webSocketFactory: factory,
      now: () => nowMs,
    });

    const result = await client.pair({ code: "abcd efgh", install: "inst-1", name: "Phone", model: "mobile" });
    expect(result.tokens.access).toBe("acc-1");
    expect(result.machine.id).toBe(machineId);
    expect(ticketStore.get(machineId, relayDomain, nowMs)).toEqual(ticket);
    expect(encodeBase64Url(client.getPinnedKey()!)).toBe(encodeBase64Url(machineKey.publicKey));
    expect(CloseCode.Normal).toBe(0);
    expect(encodeRefusal([1]).length).toBe(7);
    expect(decodeRelayTicket).toBeDefined();
    expect(executeHttp1OverStream).toBeDefined();
    client.close();
  });
});
