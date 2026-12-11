/**
 * Where this phone's updates come from: the store that installed it. iOS builds come through TestFlight, so the row opens
 * the TestFlight app (`itms-beta://`), or its web page when the app isn't installed; Android builds come through Google
 * Play, so it opens the app's Play listing. The phone never updates itself.
 */

/** Where the product as a whole is, said beside the app's version: one line to change when OpenSecond moves on (`null` once it is finished). */
export const productStage: string | null = "Alpha";

/** The app's id in the stores (`app.config.ts`). */
export const appId = "ai.opensecond.mobile";

/** The row that says where updates come from: its title, the address it opens, and the one to try when that fails. */
export interface StoreLink {
  title: string;
  url: string;
  fallback: string;
}

/** Where updates come from on `os`. */
export function storeLink(os: string): StoreLink {
  if (os === "ios") {
    return { title: "Updates come through TestFlight", url: "itms-beta://", fallback: "https://testflight.apple.com/" };
  }
  return {
    title: "Updates come through Google Play",
    url: `market://details?id=${appId}`,
    fallback: `https://play.google.com/store/apps/details?id=${appId}`,
  };
}

/** The version line, with the product's stage: `0.1.0 · Alpha (build 6)`, or without the build when it isn't known. */
export function versionLine(
  version: string | null | undefined,
  build: string | number | null | undefined,
  stage: string | null = productStage,
): string {
  const shown = stage ? `${version ?? "?"} · ${stage}` : (version ?? "?");
  return build === null || build === undefined || build === "" ? shown : `${shown} (build ${build})`;
}
