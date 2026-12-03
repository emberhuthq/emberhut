import tr46 from "tr46";

/** Runs UTS 46 ToASCII via `tr46` for host/domain normalization. */
export function toAsciiHost(domain, options) {
  return tr46.toASCII(domain, options);
}
