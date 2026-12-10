// A tool's input and output as a person reads them: without the harness's own notes, with anything that looks like a
// secret or a key's path masked, and kept short until asked for all of it.

/** Lines the agent's harness adds to a tool's output that say nothing about the work. */
const noiseLines: readonly RegExp[] = [/^Shell cwd was reset to .*$/, /^\(Bash completed with no output\)$/, /^<\/?persisted-output>$/];

// Terminal colour codes: ESC "[" ... a final letter. Built from a string so the escape isn't a control character in a regex.
const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, "g");
const reminders = /<system-reminder>[\s\S]*?<\/system-reminder>\n?/g;
/** `Read`'s line numbers: "    12→text". */
const numbered = /^\s*\d+→/;

/** A tool's output without the harness's notes, terminal colours or `Read`'s line numbers. */
export function cleanOutput(text: string): string {
  const lines = text.replace(reminders, "").replace(ansi, "").replace(/\r\n?/g, "\n").split("\n");
  const kept = lines.filter((l) => !noiseLines.some((n) => n.test(l.trim())));
  const filled = kept.filter((l) => l.trim() !== "");
  const unnumber = filled.length > 0 && filled.filter((l) => numbered.test(l)).length >= filled.length * 0.8;
  return (unnumber ? kept.map((l) => l.replace(numbered, "")) : kept).join("\n").replace(/^\n+|\s+$/g, "");
}

export const HIDDEN = "[hidden]";
export const HIDDEN_PATH = "[hidden path]";

/** A path's file or folder names that hold keys or secrets. */
const keyNames: readonly RegExp[] = [
  /keychain/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)/,
  /^AuthKey_/,
  /^credentials(?:\.json)?$/i,
  /^\.(?:netrc|pgpass|npmrc|pypirc)$/,
  /\.(?:pem|p8|p12|pfx|key|jks|keystore|mobileprovision)$/i,
  /^[\w-]*\.env(?:\.[a-z]+)?$/,
];
const keyDirs = /(?:^|[\\/])(?:\.ssh|\.gnupg|secrets?)[\\/]./i;
const notAPath = /^(?:process|import|os|self|this)\./;

/** A word that is a path to a key, a keychain, a secrets folder or an env file. */
export function isKeyPath(word: string): boolean {
  const pathy = /[\\/]/.test(word);
  const name = word.split(/[\\/]/).pop() ?? "";
  // A bare ".env" or "keychain" is a word in a sentence; with a folder, or a name of its own, it's a file.
  if (notAPath.test(word) || (!pathy && (name === ".env" || (!name.includes(".") && !/^(?:id_|AuthKey_)/.test(name))))) return false;
  return keyDirs.test(word) || keyNames.some((k) => k.test(name));
}

/** Values with a shape only secrets have. */
const secretValues: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g,
  /\b(?:sk|rk)-(?:ant-|proj-|live-)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|rk|whsec)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bgh[opusr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_\w{20,}/g,
  /\bglpat-[\w-]{20,}/g,
  /\bxox[abprs]-[\w-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[\w-]{30,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
];

/** `NAME=value` and `"name": "value"` where the name says it's a secret. */
const assigned =
  /(["']?)\b([\w.-]*(?:secret|token|passw(?:or)?d|passphrase|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?key|client[_-]?secret|credential)s?)\1(\s*[=:]\s*)(["']?)([^\s"'`,;)}\]]+)/gi;
const notAValue = /^(?:\[hidden\]|\*+|•+|<[^>]*>|\$\{?\w+\}?|true|false|null|none|undefined|\d{1,5}|process\.env\.\w+|env\.\w+)$/i;

/** Long random-looking runs: letters of both cases and several digits. */
const entropic = /(?<![\w/.-])[A-Za-z0-9_+-]{32,}={0,2}(?![\w/])/g;
const looksRandom = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 3;

/** Text with anything that looks like a secret, a token or a key's path masked. */
export function maskSecrets(text: string): string {
  let out = text;
  for (const re of secretValues) out = out.replace(re, HIDDEN);
  out = out.replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{16,}/g, `$1 ${HIDDEN}`);
  out = out.replace(/(\b[a-z][\w+.-]*:\/\/)[^\s:@/]+:[^\s@/]+@/gi, `$1${HIDDEN}@`);
  out = out.replace(assigned, (all, q: string, name: string, eq: string, vq: string, value: string) =>
    notAValue.test(value) ? all : `${q}${name}${q}${eq}${vq}${HIDDEN}`,
  );
  out = out.replace(entropic, (s) => (looksRandom(s) ? HIDDEN : s));
  out = out.replace(/[^\s"'`;|&<>(),=]+/g, (word) => {
    const bare = word.replace(/[.,:]+$/, "");
    return bare !== "" && isKeyPath(bare) ? HIDDEN_PATH + word.slice(bare.length) : word;
  });
  return out;
}

/** What details show of a tool's text: cleaned, then masked. */
export const detailText = (text: string): string => maskSecrets(cleanOutput(text));

/** How much of a tool's input or output shows before "Show all". */
export const SHORT_LINES = 12;
export const SHORT_CHARS = 1200;

/** The first lines of `text`, and whether there is more. */
export function shortText(text: string, lines = SHORT_LINES, chars = SHORT_CHARS): { text: string; more: boolean } {
  const all = text.split("\n");
  let shown = all.slice(0, lines).join("\n");
  if (shown.length > chars) shown = `${shown.slice(0, chars).replace(/\s+\S*$/, "")}…`;
  return { text: shown, more: shown.length < text.length };
}
