// The app window's network policy, shared by the main process (the CSP header and the request
// gate) and index.html (the CSP meta tag, which a test keeps equal to this one).
//
// A paired hut is often reached over plain http on a private address (a LAN or a private mesh such
// as Tailscale), and a CSP source list can't name address ranges. So the policy takes `http:` and
// `ws:`, and the main process cancels any plain http or ws request from the app window to a host
// that isn't loopback, private or local: the same rule the server applies to a hut's URL
// (crates/opensecond-core/src/private_network.rs).

import { SEALED_HOME_PROTOCOL } from "./sealedHome.ts";

export const HTML_PREVIEW_SCHEME = "opensecond-preview";
export const HTML_PREVIEW_PROTOCOL = `${HTML_PREVIEW_SCHEME}:`;

export const HTML_PREVIEW_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

export const APP_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: http: https: ${SEALED_HOME_PROTOCOL}`,
  `media-src 'self' blob: http: https: ${SEALED_HOME_PROTOCOL}`,
  `frame-src 'self' blob: http: https: ${HTML_PREVIEW_PROTOCOL}`,
  `connect-src 'self' http: https: ws: wss: ${SEALED_HOME_PROTOCOL}`,
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

function ipv4Octets(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const octets: [number, number, number, number] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  return octets.every((o) => o <= 255) ? octets : null;
}

function isPrivateOrLoopbackV4([a, b]: readonly [number, number, number, number]): boolean {
  return (
    a === 127 || // loopback
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) // carrier-grade NAT, used by private meshes
  );
}

/** The eight 16-bit groups of an IPv6 address as the URL parser writes it (no brackets). */
function ipv6Groups(host: string): number[] | null {
  if (!host.includes(":") || !/^[0-9a-f:]+$/i.test(host)) return null;
  const [first = "", second, ...more] = host.split("::");
  if (more.length > 0) return null;
  const part = (s: string) => (s ? s.split(":").map((g) => parseInt(g, 16)) : []);
  const head = part(first);
  const tail = second === undefined ? [] : part(second);
  const fill = 8 - head.length - tail.length;
  if (fill < 0 || (second === undefined && fill !== 0)) return null;
  const groups = [...head, ...Array<number>(fill).fill(0), ...tail];
  return groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

function isPrivateOrLoopbackV6(groups: readonly number[]): boolean {
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
  const zeroHead = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  if (zeroHead && g5 === 0 && g6 === 0 && g7 === 1) return true; // ::1
  if (zeroHead && g5 === 0xffff) {
    // An IPv4 address mapped into IPv6.
    return isPrivateOrLoopbackV4([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  }
  return (g0 & 0xfe00) === 0xfc00; // fc00::/7, unique-local
}

/** Whether plain (unencrypted) traffic may go to `hostname`: loopback, private, `localhost` or `.local`. */
export function isPlainTrafficHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) {
    const groups = ipv6Groups(host.slice(1, -1));
    return groups !== null && isPrivateOrLoopbackV6(groups);
  }
  const v4 = ipv4Octets(host);
  if (v4) return isPrivateOrLoopbackV4(v4);
  if (host === "localhost") return true;
  const dot = host.lastIndexOf(".");
  return dot !== -1 && host.slice(dot + 1) === "local";
}

/** Whether `rawUrl` targets the isolated custom protocol used to render sandboxed HTML previews. */
export function isHtmlPreviewUrl(rawUrl: string): boolean {
  try {
    return new URL(rawUrl).protocol === HTML_PREVIEW_PROTOCOL;
  } catch {
    return false;
  }
}

/** Whether the app window may make a request to `rawUrl`: plain http and ws only to a private host. */
export function isAppRequestAllowed(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol === HTML_PREVIEW_PROTOCOL) return true;
  if (url.protocol !== "http:" && url.protocol !== "ws:") return true;
  return isPlainTrafficHost(url.hostname);
}
