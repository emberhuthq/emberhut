import { describe, expect, it } from "vitest";
import { barCover } from "./barCover";

describe("bar cover", () => {
  it("is the header and the tab bar under see-through bars", () => {
    expect(barCover({ translucent: true, solidHeader: false, header: 116, tabBar: 83 })).toEqual({ top: 116, bottom: 83 });
  });

  it("leaves out a solid header: the page already starts below it", () => {
    // The room's header is solid: counting it put the strip under it a second header's height down, over the messages.
    expect(barCover({ translucent: true, solidHeader: true, header: 116, tabBar: 83 })).toEqual({ top: 0, bottom: 83 });
  });

  it("is nothing where the bars are solid", () => {
    expect(barCover({ translucent: false, solidHeader: false, header: 64, tabBar: 80 })).toEqual({ top: 0, bottom: 0 });
    expect(barCover({ translucent: false, solidHeader: true, header: 64, tabBar: 80 })).toEqual({ top: 0, bottom: 0 });
  });
});
