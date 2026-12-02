/** What a page's bars are, for how much of it they cover. */
export interface Bars {
  /** The header and tab bar are see-through and the page runs under both (iOS under the tabs). */
  translucent: boolean;
  /** This page's header is solid: the page starts below it, so it covers nothing of the page. */
  solidHeader: boolean;
  header: number;
  tabBar: number;
}

/** How much of the page the see-through bars cover, top and bottom: only a see-through bar covers any. */
export function barCover({ translucent, solidHeader, header, tabBar }: Bars): { top: number; bottom: number } {
  if (!translucent) return { top: 0, bottom: 0 };
  return { top: solidHeader ? 0 : header, bottom: tabBar };
}
