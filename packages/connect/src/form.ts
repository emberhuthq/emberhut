// application/x-www-form-urlencoded parser (the URL Standard's rules), without URLSearchParams.

/** Parses a form-encoded string into `[name, value]` pairs. */
export function parseForm(encoded: string): [string, string][] {
  if (encoded === "") return [];
  const pairs: [string, string][] = [];
  for (const piece of encoded.split("&")) {
    if (piece === "") continue;
    const eq = piece.indexOf("=");
    const rawName = eq < 0 ? piece : piece.slice(0, eq);
    const rawValue = eq < 0 ? "" : piece.slice(eq + 1);
    pairs.push([decodeFormComponent(rawName), decodeFormComponent(rawValue)]);
  }
  return pairs;
}

/** `+` becomes space, valid `%XX` escapes are decoded as UTF-8 with replacement characters on broken sequences. */
function decodeFormComponent(text: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x2b) {
      bytes.push(0x20);
      continue;
    }
    if (code === 0x25 && i + 2 < text.length) {
      const hex = text.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    const point = text.codePointAt(i)!;
    const width = point > 0xffff ? 2 : 1;
    for (const byte of new TextEncoder().encode(text.slice(i, i + width))) bytes.push(byte);
    i += width - 1;
  }
  return decodeUtf8Lossy(bytes);
}

/** Decodes UTF-8 bytes as String.from_utf8_lossy (and WHATWG TextDecoder) does: U+FFFD for each maximal invalid prefix. */
export function decodeUtf8Lossy(bytes: readonly number[]): string {
  let out = "";
  let i = 0;
  const isCont = (byte: number | undefined): byte is number => byte !== undefined && (byte & 0xc0) === 0x80;
  while (i < bytes.length) {
    const b0 = bytes[i]!;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      const b1 = bytes[i + 1];
      if (!isCont(b1)) {
        out += "\ufffd";
        i += 1;
      } else {
        out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
        i += 2;
      }
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      const min = b0 === 0xe0 ? 0xa0 : 0x80;
      const max = b0 === 0xed ? 0x9f : 0xbf;
      if (b1 === undefined || b1 < min || b1 > max) {
        out += "\ufffd";
        i += 1;
      } else if (!isCont(b2)) {
        out += "\ufffd";
        i += 2;
      } else {
        out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
        i += 3;
      }
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      const b3 = bytes[i + 3];
      const min = b0 === 0xf0 ? 0x90 : 0x80;
      const max = b0 === 0xf4 ? 0x8f : 0xbf;
      if (b1 === undefined || b1 < min || b1 > max) {
        out += "\ufffd";
        i += 1;
      } else if (!isCont(b2)) {
        out += "\ufffd";
        i += 2;
      } else if (!isCont(b3)) {
        out += "\ufffd";
        i += 3;
      } else {
        out += String.fromCodePoint(((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
        i += 4;
      }
    } else {
      out += "\ufffd";
      i += 1;
    }
  }
  return out;
}
