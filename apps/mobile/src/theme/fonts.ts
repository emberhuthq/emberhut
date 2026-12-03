import { Platform } from "react-native";
import type { ThemeFont } from "@/api";
import { fontFamilyFor } from "./tokens";

export { fontFamilyFor };

/** The fixed-width font for code and logs: "monospace" is Android's name for it, iOS has Menlo. */
export const monoFont = fontFamilyFor("mono", Platform.OS)!;

/** Platform font family name for a theme font choice (`undefined` keeps the platform system font). */
export function fontFamily(font: ThemeFont): string | undefined {
  return fontFamilyFor(font, Platform.OS);
}
