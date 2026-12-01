import { describe, expect, it } from "vitest";
import { DEFAULT_ANDROID_BUILD_NUMBER, DEFAULT_IOS_BUILD_NUMBER, DEFAULT_VERSION, MAX_BUILD_NUMBER, readReleaseBuild } from "./release";

describe("readReleaseBuild", () => {
  it("falls back to local development constants when EMBERHUT_BUILD and EMBERHUT_VERSION are unset or empty", () => {
    for (const env of [{}, { EMBERHUT_BUILD: undefined, EMBERHUT_VERSION: undefined }, { EMBERHUT_BUILD: "", EMBERHUT_VERSION: "" }]) {
      expect(readReleaseBuild(env)).toEqual({
        version: DEFAULT_VERSION,
        fullVersion: null,
        androidVersionCode: DEFAULT_ANDROID_BUILD_NUMBER,
        iosBuildNumber: String(DEFAULT_IOS_BUILD_NUMBER),
        fromEnv: false,
      });
    }
  });

  it("sets androidVersionCode and iosBuildNumber from valid EMBERHUT_BUILD values", () => {
    for (const [raw, expected] of [
      ["1", 1],
      ["10001", 10_001],
      ["10006", 10_006],
      ["10099", 10_099],
      ["255999999", 255_999_999],
      [String(MAX_BUILD_NUMBER), MAX_BUILD_NUMBER],
    ] as const) {
      expect(readReleaseBuild({ EMBERHUT_BUILD: raw })).toEqual({
        version: DEFAULT_VERSION,
        fullVersion: null,
        androidVersionCode: expected,
        iosBuildNumber: raw,
        fromEnv: true,
      });
    }
  });

  it("throws loudly when EMBERHUT_BUILD is invalid", () => {
    for (const bad of [
      "0",
      "-1",
      "+1",
      "010006",
      "10006.5",
      "1e4",
      "abc",
      "10006abc",
      "   ",
      " 10006 ",
      String(MAX_BUILD_NUMBER + 1),
      "99999999999999999999",
    ]) {
      expect(() => readReleaseBuild({ EMBERHUT_BUILD: bad }), `EMBERHUT_BUILD=${JSON.stringify(bad)}`).toThrow(/EMBERHUT_BUILD/);
    }
  });

  it("extracts plain X.Y.Z marketing version and preserves full EMBERHUT_VERSION", () => {
    for (const [raw, short] of [
      ["0.1.0", "0.1.0"],
      ["0.1.0-alpha.6", "0.1.0"],
      ["0.1.0-beta.1", "0.1.0"],
      ["0.1.0-rc.32", "0.1.0"],
      ["1.2.3", "1.2.3"],
      ["255.99.99", "255.99.99"],
    ] as const) {
      expect(readReleaseBuild({ EMBERHUT_VERSION: raw })).toEqual({
        version: short,
        fullVersion: raw,
        androidVersionCode: DEFAULT_ANDROID_BUILD_NUMBER,
        iosBuildNumber: String(DEFAULT_IOS_BUILD_NUMBER),
        fromEnv: false,
      });
    }
  });

  it("throws loudly when EMBERHUT_VERSION is malformed or out of range", () => {
    for (const bad of [
      "v0.1.0",
      "v0.1.0-alpha.6",
      "0.1",
      "0.1.0.0",
      "01.0.0",
      "0.1.0-alpha.0",
      "0.1.0-alpha.33",
      "0.1.0-alpha.01",
      "0.1.0-gamma.1",
      "0.100.0",
      "0.1.100",
      "256.0.0",
      "   ",
      "0.1.0 ",
    ]) {
      expect(() => readReleaseBuild({ EMBERHUT_VERSION: bad }), `EMBERHUT_VERSION=${JSON.stringify(bad)}`).toThrow(/EMBERHUT_VERSION/);
    }
    expect(() => readReleaseBuild({ EMBERHUT_VERSION: "v0.1.0-alpha.6" })).toThrow(/omit the leading 'v'/);
  });

  it("combines EMBERHUT_BUILD and EMBERHUT_VERSION for tag-driven release builds", () => {
    expect(readReleaseBuild({ EMBERHUT_BUILD: "10006", EMBERHUT_VERSION: "0.1.0-alpha.6" })).toEqual({
      version: "0.1.0",
      fullVersion: "0.1.0-alpha.6",
      androidVersionCode: 10_006,
      iosBuildNumber: "10006",
      fromEnv: true,
    });
  });
});
