import { constantTimeEqual } from "./bytes";
import { decodeBase64Url } from "./encoding";
import { type HostScheme, isNormalHost, isNormalSocketAddress, parseNormalHost, routeAddress } from "./hosts";
import { isMachineId, isValidMachineName, machineIdOf } from "./machineId";
import { isPublicKey, verifyStrict } from "./signature";
import { probeStatement } from "./statements";

const ROUTE_KIND_RE = /^[a-z0-9-]{1,32}$/;
const LOOPBACK_IPV4_RE = /^127\./;

export type ProbeVia = "direct" | "relayed";

export interface ProbeAnswer {
  id: string;
  publicKey: string;
  via: ProbeVia;
  local: string;
  host: string;
  signature: string;
}

export type ProbeDecodeError = "publicKey" | "wrongKey" | "via" | "reached" | "host" | "local" | "signature" | "shape";
export type ReadProbe = { ok: true; answer: ProbeAnswer } | { ok: false; refusedBy: ProbeDecodeError };
export type ProbeCheck = { ok: true } | { ok: false; error: "otherMachine" | "signature" };

export interface RouteEntry {
  kind: string;
  url: string;
  label: string | null;
  up: boolean;
}

export interface RouteList {
  id: string;
  publicKey: Uint8Array;
  publicKeyB64: string;
  name: string;
  sealed: number[];
  routes: RouteEntry[];
}

export interface VerifyProbeExpected {
  nonce: Uint8Array;
  kind: string;
  expectedKey?: Uint8Array;
  expectedId?: string;
  routeUrl?: string;
  /** Target port on loopback for `ssh` route forwards. */
  sshMachinePort?: number;
  scheme?: HostScheme;
  expectedHost?: string;
  expectedLocal?: string;
}

export type VerifyProbeResult =
  { ok: true; id: string; publicKey: Uint8Array; via: ProbeVia; local: string; host: string } | { ok: false; reason: string };

/** Whether `kind` matches `[a-z0-9-]{1,32}`. */
export function isValidRouteKind(kind: string): boolean {
  return ROUTE_KIND_RE.test(kind);
}

/** Validates and parses a probe answer's JSON shape, key, machine id, and normal forms. */
export function readProbeAnswer(body: unknown): ReadProbe {
  if (typeof body !== "object" || body === null) return { ok: false, refusedBy: "shape" };
  const { id, publicKey, via, local, host, signature } = body as Record<string, unknown>;
  if (
    typeof id !== "string" ||
    typeof publicKey !== "string" ||
    typeof via !== "string" ||
    typeof local !== "string" ||
    typeof host !== "string" ||
    typeof signature !== "string"
  ) {
    return { ok: false, refusedBy: "shape" };
  }
  const key = decodeBase64Url(publicKey, 32);
  if (!key.ok || !isPublicKey(key.bytes)) return { ok: false, refusedBy: "publicKey" };
  if (machineIdOf(key.bytes) !== id) return { ok: false, refusedBy: "wrongKey" };
  if (via !== "direct" && via !== "relayed") return { ok: false, refusedBy: "via" };
  if ((via === "relayed") !== (local === "")) return { ok: false, refusedBy: "reached" };
  if (!isNormalHost(host)) return { ok: false, refusedBy: "host" };
  if (local !== "" && !isNormalSocketAddress(local)) return { ok: false, refusedBy: "local" };
  if (!decodeBase64Url(signature, 64).ok) return { ok: false, refusedBy: "signature" };
  return {
    ok: true,
    answer: { id, publicKey, via, local, host, signature },
  };
}

/** Checks a decoded probe answer against the expected machine id and nonce/kind signature. */
export function checkProbeAnswer(answer: ProbeAnswer, probe: { nonce: Uint8Array; kind: string; expected: string }): ProbeCheck {
  if (answer.id !== probe.expected) return { ok: false, error: "otherMachine" };
  const key = decodeBase64Url(answer.publicKey, 32);
  const signature = decodeBase64Url(answer.signature, 64);
  if (!key.ok || !signature.ok) return { ok: false, error: "signature" };
  const signed = probeStatement({
    nonce: probe.nonce,
    machineId: answer.id,
    kind: probe.kind,
    via: answer.via,
    local: answer.local,
    host: answer.host,
  });
  return verifyStrict(key.bytes, signed, signature.bytes) ? { ok: true } : { ok: false, error: "signature" };
}

/** Whether a verified probe answer binds to the given route entry. */
export function probeBinds(answer: ProbeAnswer, kind: string, route: { kind: string; url: string }): boolean {
  if (kind !== route.kind) return false;
  const address = routeAddress(route.url);
  if (address === null) return false;
  const byAddress = () => address.isAddress && answer.via === "direct" && answer.local === address.socket;
  const byName = () => address.scheme === "https" && answer.via === "direct" && answer.host === address.host;
  switch (route.kind) {
    case "loopback":
    case "lan":
      return byAddress();
    case "vpn":
      return address.isAddress ? byAddress() : byName();
    case "public":
      return byName();
    default:
      return false;
  }
}

/** Infers the probe kind (`loopback`, `lan`, or `public`) for a route URL from a pairing link. */
export function linkRouteKind(url: string): "loopback" | "lan" | "public" | null {
  const address = routeAddress(url);
  if (address === null) return null;
  if (!address.isAddress) return "public";
  return address.socket?.startsWith("127.") || address.socket?.startsWith("[::1]") ? "loopback" : "lan";
}

function isLoopbackSocketAddress(socketAddr: string, expectedPort?: number): boolean {
  if (!isNormalSocketAddress(socketAddr)) return false;
  if (socketAddr.startsWith("[")) {
    const closeIdx = socketAddr.indexOf("]");
    const port = Number(socketAddr.slice(closeIdx + 2));
    return socketAddr.slice(1, closeIdx) === "::1" && (expectedPort === undefined || port === expectedPort);
  }
  const colonIdx = socketAddr.indexOf(":");
  const port = Number(socketAddr.slice(colonIdx + 1));
  return LOOPBACK_IPV4_RE.test(socketAddr.slice(0, colonIdx)) && (expectedPort === undefined || port === expectedPort);
}

function extractUrlSchemeAndAuthority(routeUrl: string): { scheme: "http" | "https"; authority: string; port: number } | null {
  let url: URL;
  try {
    url = new URL(routeUrl);
  } catch {
    return null;
  }
  const scheme = url.protocol === "https:" ? "https" : url.protocol === "http:" ? "http" : null;
  if (!scheme) return null;
  const parsed = parseNormalHost(url.host, scheme);
  if (!parsed) return null;
  return { scheme, authority: parsed.normalized, port: parsed.port ?? (scheme === "https" ? 443 : 80) };
}

/** End-to-end verification of a `/api/connect/probe` JSON response against pins and route binding. */
export function verifyProbeAnswer(raw: unknown, expected: VerifyProbeExpected): VerifyProbeResult {
  if (!isValidRouteKind(expected.kind)) {
    return { ok: false, reason: "invalid route kind" };
  }
  if (expected.nonce.length !== 32) {
    return { ok: false, reason: "nonce must be 32 bytes" };
  }
  const decoded = readProbeAnswer(raw);
  if (!decoded.ok) {
    return { ok: false, reason: `refused by ${decoded.refusedBy}` };
  }
  const answer = decoded.answer;
  if (!isMachineId(answer.id)) {
    return { ok: false, reason: "invalid machine id" };
  }
  const pkDecoded = decodeBase64Url(answer.publicKey, 32);
  const sigDecoded = decodeBase64Url(answer.signature, 64);
  if (!pkDecoded.ok || !sigDecoded.ok) {
    return { ok: false, reason: "invalid encoding" };
  }
  if (expected.expectedId !== undefined && answer.id !== expected.expectedId) {
    return { ok: false, reason: "machine id mismatch" };
  }
  if (expected.expectedKey !== undefined && !constantTimeEqual(pkDecoded.bytes, expected.expectedKey)) {
    return { ok: false, reason: "public key mismatch" };
  }

  const parsedRoute = expected.routeUrl !== undefined ? extractUrlSchemeAndAuthority(expected.routeUrl) : null;
  if (expected.routeUrl !== undefined && !parsedRoute) {
    return { ok: false, reason: "invalid route url" };
  }
  const hostScheme: HostScheme =
    expected.scheme !== undefined ? expected.scheme : answer.via === "relayed" ? "https" : (parsedRoute?.scheme ?? null);
  if (!isNormalHost(answer.host, hostScheme)) {
    return { ok: false, reason: "probe host is not in normal form" };
  }
  if (expected.expectedLocal !== undefined && answer.local !== expected.expectedLocal) {
    return { ok: false, reason: "probe local binding mismatch" };
  }
  if (expected.expectedHost !== undefined && answer.host !== expected.expectedHost) {
    return { ok: false, reason: "probe host binding mismatch" };
  }

  if (parsedRoute) {
    if (expected.kind === "ssh") {
      if (answer.via !== "direct" || !parsedRoute.authority.startsWith("127.0.0.1:")) {
        return { ok: false, reason: "ssh route loopback binding mismatch" };
      }
      if (answer.host !== parsedRoute.authority || !isLoopbackSocketAddress(answer.local, expected.sshMachinePort)) {
        return { ok: false, reason: "ssh route loopback binding mismatch" };
      }
    } else if (!probeBinds(answer, expected.kind, { kind: expected.kind, url: expected.routeUrl! })) {
      return { ok: false, reason: "probe answer does not bind route" };
    }
  }

  const msg = probeStatement({
    nonce: expected.nonce,
    machineId: answer.id,
    kind: expected.kind,
    via: answer.via,
    local: answer.local,
    host: answer.host,
  });
  if (!verifyStrict(pkDecoded.bytes, msg, sigDecoded.bytes)) {
    return { ok: false, reason: "probe signature verification failed" };
  }

  return { ok: true, id: answer.id, publicKey: pkDecoded.bytes, via: answer.via, local: answer.local, host: answer.host };
}

/** Validates and parses a `/api/connect` `RouteList` JSON response, returning `null` if invalid. */
export function parseRouteList(raw: unknown): RouteList | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== "string" ||
    typeof obj.publicKey !== "string" ||
    typeof obj.name !== "string" ||
    !Array.isArray(obj.sealed) ||
    !Array.isArray(obj.routes)
  ) {
    return null;
  }
  if (!isMachineId(obj.id) || !isValidMachineName(obj.name)) return null;
  const pkDecoded = decodeBase64Url(obj.publicKey, 32);
  if (!pkDecoded.ok || !isPublicKey(pkDecoded.bytes)) return null;
  if (machineIdOf(pkDecoded.bytes) !== obj.id) return null;

  const sealed: number[] = [];
  for (const item of obj.sealed) {
    if (typeof item !== "number" || !Number.isInteger(item) || item < 1) return null;
    if (sealed.length > 0 && item <= sealed[sealed.length - 1]!) return null;
    sealed.push(item);
  }

  const routes: RouteEntry[] = [];
  for (const entry of obj.routes) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return null;
    const r = entry as Record<string, unknown>;
    if (typeof r.kind !== "string" || typeof r.url !== "string" || typeof r.up !== "boolean") return null;
    if (r.label !== null && r.label !== undefined && typeof r.label !== "string") return null;
    routes.push({
      kind: r.kind,
      url: r.url,
      label: r.label ?? null,
      up: r.up,
    });
  }

  return {
    id: obj.id,
    publicKey: pkDecoded.bytes,
    publicKeyB64: obj.publicKey,
    name: obj.name,
    sealed,
    routes,
  };
}
