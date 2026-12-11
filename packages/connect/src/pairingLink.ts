import { parseForm } from "./form";
import { machineIdError } from "./machineId";

/** A pairing link: the machine's id, a one-time code, and routes to try in order. */
export interface PairingLink {
  id: string;
  code: string;
  routes: string[];
}

export type PairingLinkError =
  | { kind: "notAPairingLink" }
  | { kind: "tooLong" }
  | { kind: "missing"; key: "id" | "code" }
  | { kind: "repeated"; key: "id" | "code" }
  | { kind: "tooManyRoutes" }
  | { kind: "emptyRoute" }
  | { kind: "id" };

export type ParsedLink = { ok: true; link: PairingLink } | { ok: false; error: PairingLinkError };

export const pairingLinkBase = "https://opensecond.ai/pair";
const MAX_ROUTES = 8;
const MAX_LENGTH = 2_000;

const refuse = (error: PairingLinkError): ParsedLink => ({ ok: false, error });

/** Parses an OpenSecond pairing link (`https://opensecond.ai/pair#id=...&code=...&route=...`). */
export function parsePairingLink(text: string): ParsedLink {
  if ([...text].length > MAX_LENGTH) return refuse({ kind: "tooLong" });
  const start = `${pairingLinkBase}#`;
  if (!text.startsWith(start)) return refuse({ kind: "notAPairingLink" });
  let id: string | undefined;
  let code: string | undefined;
  const routes: string[] = [];
  for (const [key, value] of parseForm(text.slice(start.length))) {
    if (key === "id") {
      if (id !== undefined) return refuse({ kind: "repeated", key: "id" });
      id = value;
    } else if (key === "code") {
      if (code !== undefined) return refuse({ kind: "repeated", key: "code" });
      code = value;
    } else if (key === "route") {
      routes.push(value);
    }
  }
  if (id === undefined || id === "") return refuse({ kind: "missing", key: "id" });
  if (machineIdError(id) !== null) return refuse({ kind: "id" });
  if (code === undefined || code === "") return refuse({ kind: "missing", key: "code" });
  if (routes.length > MAX_ROUTES) return refuse({ kind: "tooManyRoutes" });
  if (routes.some((route) => route === "")) return refuse({ kind: "emptyRoute" });
  return { ok: true, link: { id, code, routes } };
}

/** Human-readable refusal message for the pairing UI. */
export function linkErrorText(error: PairingLinkError): string {
  switch (error.kind) {
    case "notAPairingLink":
      return "That isn't an OpenSecond pairing link. One starts with https://opensecond.ai/pair#.";
    case "tooLong":
      return "That pairing link is too long to be one OpenSecond made.";
    case "missing":
      return error.key === "id" ? "That pairing link doesn't say which hut it is for." : "That pairing link has no code.";
    case "repeated":
      return `That pairing link has more than one ${error.key === "id" ? "hut" : "code"}.`;
    case "tooManyRoutes":
    case "emptyRoute":
      return "That pairing link's addresses can't be read.";
    case "id":
      return "That pairing link's hut id can't be read.";
  }
}
