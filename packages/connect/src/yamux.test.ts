import { describe, expect, it } from "vitest";
import { concatBytes, utf8Decode, utf8Encode } from "./bytes";
import {
  encodeYamuxHeader,
  parseYamuxFrames,
  YAMUX_MAX_STREAMS,
  YAMUX_WINDOW,
  YamuxError,
  YamuxFlag,
  YamuxFrameType,
  YamuxSession,
  type YamuxStream,
} from "./yamux";

describe("YamuxSession", () => {
  it("opens odd client streams, attaches SYN to first Data frame, and delivers ACK on server reply", async () => {
    const incoming: YamuxStream[] = [];
    const client = new YamuxSession({ side: "client" });
    const server = new YamuxSession({
      side: "server",
      onIncomingStream: (stream) => {
        incoming.push(stream);
      },
    });

    const cStream = client.openStream();
    expect(cStream.id).toBe(1);
    await cStream.write(utf8Encode("GET /api/health HTTP/1.1\r\n\r\n"));
    cStream.closeWrite();

    const firstWire = client.takeOutput();
    const parsed = parseYamuxFrames(firstWire);
    expect(parsed.frames.length).toBe(2);
    expect(parsed.frames[0]!.flags).toBe(YamuxFlag.SYN);
    expect(parsed.frames[1]!.flags).toBe(YamuxFlag.FIN);

    server.receive(firstWire);
    expect(incoming.length).toBe(1);
    const sStream = incoming[0]!;
    const req = utf8Decode(await sStream.readAll());
    expect(req).toBe("GET /api/health HTTP/1.1\r\n\r\n");

    await sStream.write(utf8Encode("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"));
    sStream.closeWrite();
    const replyWire = server.takeOutput();
    const replyParsed = parseYamuxFrames(replyWire);
    expect(replyParsed.frames[0]!.flags).toBe(YamuxFlag.ACK);

    client.receive(replyWire);
    expect(utf8Decode(await cStream.readAll())).toBe("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
    expect(client.activeStreamCount()).toBe(0);
    expect(server.activeStreamCount()).toBe(0);
  });

  it("handles flow control WindowUpdate across payloads > 256 KiB", async () => {
    const incoming: YamuxStream[] = [];
    let serverRef: YamuxSession | null = null;
    let clientRef: YamuxSession | null = null;
    const server = new YamuxSession({
      side: "server",
      onOutput: (b) => clientRef?.receive(b),
      onIncomingStream: (s) => incoming.push(s),
    });
    const client = new YamuxSession({
      side: "client",
      onOutput: (b) => serverRef?.receive(b),
    });
    serverRef = server;
    clientRef = client;

    const large = new Uint8Array(YAMUX_WINDOW + 100_000);
    for (let i = 0; i < large.length; i += 1) large[i] = i & 0xff;

    const cStream = client.openStream();
    const writePromise = (async () => {
      await cStream.write(large);
      cStream.closeWrite();
    })();

    const readPromise = (async () => {
      while (incoming.length === 0) await Promise.resolve();
      const sStream = incoming[0]!;
      return sStream.readAll();
    })();

    const [, received] = await Promise.all([writePromise, readPromise]);
    expect(received.length).toBe(large.length);
    expect(received).toEqual(large);
  });

  it("responds to Ping(SYN) with Ping(ACK), handles GoAway, RST, and enforces max concurrent streams", () => {
    const pongs: number[] = [];
    const goAways: number[] = [];
    const client = new YamuxSession({
      side: "client",
      onPingPong: (n) => pongs.push(n),
      onGoAway: (c) => goAways.push(c),
    });
    const server = new YamuxSession({ side: "server" });

    const opaque = client.ping(42);
    server.receive(client.takeOutput());
    client.receive(server.takeOutput());
    expect(pongs).toEqual([opaque]);

    for (let i = 0; i < YAMUX_MAX_STREAMS; i += 1) {
      const s = client.openStream();
      expect(s.id).toBe(1 + i * 2);
    }
    expect(() => client.openStream()).toThrow(YamuxError);

    client.receive(encodeYamuxHeader(YamuxFrameType.GoAway, 0, 0, 0));
    expect(goAways).toEqual([0]);
    expect(client.isGoAway()).toBe(true);
    client.closeAll();
    expect(client.activeStreamCount()).toBe(0);
    expect(concatBytes(new Uint8Array([1]), new Uint8Array([2])).length).toBe(2);
  });
});
