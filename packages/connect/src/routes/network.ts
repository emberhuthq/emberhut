import { isIpv4, parseIpv6, routeAddress } from "../hosts";

/**
 * Whether an IPv4 address is loopback, private (RFC 1918), link-local (169.254/16),
 * or shared CGNAT / tailnet address space (100.64.0.0/10).
 */
export function isLocalOrPrivateIpv4(ip: string): boolean {
  if (!isIpv4(ip)) return false;
  const [a, b] = ip.split(".").map(Number) as [number, number, number, number];
  if (a === 127) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/** Whether an IPv6 literal (`[...]` or unbracketed) is loopback, link-local, or ULA (`fc00::/7`). */
export function isLocalOrPrivateIpv6(hostText: string): boolean {
  const inner = hostText.startsWith("[") && hostText.endsWith("]") ? hostText.slice(1, -1) : hostText;
  const groups = parseIpv6(inner);
  if (!groups) return false;
  const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
  if (isLoopback) return true;
  const firstWord = groups[0]!;
  // fc00::/7 (ULA) and fe80::/10 (link-local).
  if ((firstWord & 0xfe00) === 0xfc00) return true;
  if ((firstWord & 0xffc0) === 0xfe80) return true;
  return false;
}

/**
 * Plain HTTP policy matching ADR 0007: HTTPS is always permitted; plain HTTP is permitted only on
 * loopback, RFC1918/CGNAT/ULA/link-local addresses, `.local` mDNS names, or an explicitly paired route URL.
 */
export function isPlainHttpRoutePermitted(url: string, explicit = false): boolean {
  if (explicit) return true;
  const addr = routeAddress(url);
  if (!addr) return false;
  if (addr.scheme === "https") return true;
  const bareHost = addr.host.startsWith("[") ? addr.host.slice(0, addr.host.indexOf("]") + 1) : addr.host.split(":")[0]!;
  if (bareHost === "localhost" || bareHost.endsWith(".local")) return true;
  if (isLocalOrPrivateIpv4(bareHost) || isLocalOrPrivateIpv6(bareHost)) return true;
  return false;
}
