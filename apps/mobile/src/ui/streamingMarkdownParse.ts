/** Finds the byte index after the last `\n\n` boundary outside any open fenced code block. */
export function findLastSafeBoundary(slice: string): number | null {
  let fence: "`" | "~" | null = null;
  let lastBoundary: number | null = null;
  let pos = 0;
  const lines = slice.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]!;
    const hasNewline = i < lines.length - 1;
    const marker = raw.trimStart();
    if (fence !== null) {
      if ((fence === "`" && marker.startsWith("```")) || (fence === "~" && marker.startsWith("~~~"))) {
        fence = null;
      }
    } else if (marker.startsWith("```")) {
      fence = "`";
    } else if (marker.startsWith("~~~")) {
      fence = "~";
    } else if (marker === "" && hasNewline) {
      lastBoundary = pos + raw.length + 1;
    }
    pos += raw.length + (hasNewline ? 1 : 0);
  }
  return lastBoundary;
}

/** Auto-balances unclosed fenced code blocks, `**`, and `` ` `` in the active streaming tail. */
export function balanceStreamingTail(tail: string): string {
  let openFence: "```" | "~~~" | null = null;
  for (const raw of tail.split("\n")) {
    const marker = raw.trimStart();
    if (openFence === "```" && marker.startsWith("```")) openFence = null;
    else if (openFence === "~~~" && marker.startsWith("~~~")) openFence = null;
    else if (openFence === null && marker.startsWith("```")) openFence = "```";
    else if (openFence === null && marker.startsWith("~~~")) openFence = "~~~";
  }
  if (openFence !== null) {
    return tail.endsWith("\n") ? `${tail}${openFence}` : `${tail}\n${openFence}`;
  }

  let inFence: "`" | "~" | null = null;
  let inCode = false;
  let boldOpen = false;
  for (const rawLine of tail.split("\n")) {
    const marker = rawLine.trimStart();
    if (inFence !== null) {
      if ((inFence === "`" && marker.startsWith("```")) || (inFence === "~" && marker.startsWith("~~~"))) {
        inFence = null;
      }
      continue;
    }
    if (marker.startsWith("```")) {
      inFence = "`";
      continue;
    }
    if (marker.startsWith("~~~")) {
      inFence = "~";
      continue;
    }
    for (let i = 0; i < rawLine.length; i += 1) {
      const ch = rawLine[i];
      if (ch === "\\" && i + 1 < rawLine.length) {
        i += 1;
        continue;
      }
      if (ch === "`") {
        inCode = !inCode;
        continue;
      }
      if (!inCode && ch === "*" && rawLine[i + 1] === "*") {
        boldOpen = !boldOpen;
        i += 1;
      }
    }
  }
  if (!inCode && !boldOpen) return tail;
  return `${tail}${inCode ? "`" : ""}${boldOpen ? "**" : ""}`;
}
