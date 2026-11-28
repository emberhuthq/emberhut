import { describe, expect, it } from "vitest";
import { scrollPlan } from "./scroll";

describe("scrollPlan", () => {
  it("follows the end when the latest words are in sight there", () => {
    expect(scrollPlan({ content: 3000, height: 800, lastWords: 2500 })).toEqual({ follow: true, y: 2200 });
  });

  it("lands on the latest words' top when the end would hide it", () => {
    expect(scrollPlan({ content: 3000, height: 800, lastWords: 1200 })).toEqual({ follow: false, y: 1188 });
  });

  it("follows when there are no words yet, or everything fits", () => {
    expect(scrollPlan({ content: 3000, height: 800, lastWords: null })).toEqual({ follow: true, y: 2200 });
    expect(scrollPlan({ content: 500, height: 800, lastWords: 100 })).toEqual({ follow: true, y: 0 });
  });
});
