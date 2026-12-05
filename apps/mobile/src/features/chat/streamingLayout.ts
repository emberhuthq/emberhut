const BLOCK_MARKER_RE = /^ {0,3}(?:#{1,6}\s|```|~~~|[-*+]\s|\d+\.\s|>\s|---+$|\*{3,}$|_{3,}$|\|.+\||\$\$|\\\[)/m;

/**
 * Fast O(n) scan used during 60fps streaming instead of rebuilding full markdown AST blocks
 * on every revealed character frame.
 */
export function hasMarkdownBlockSyntax(text: string): boolean {
  return BLOCK_MARKER_RE.test(text);
}
