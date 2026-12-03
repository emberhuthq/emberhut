import { createRequire } from "node:module";
import React, { type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityGlyph, ActivityLoader, resolveActivityPalette } from "./ActivityLoader";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup: (element: ReactElement) => string;
};

const motionState = vi.hoisted(() => ({
  reduced: false,
  scheme: "dark" as "light" | "dark",
  withRepeatCalls: 0,
  cancelCalls: 0,
}));

vi.mock("react-native", () => ({
  StyleSheet: {
    absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
    create: <T extends Record<string, unknown>>(styles: T) => styles,
  },
  View: ({
    children,
    testID,
    accessible,
    accessibilityLabel,
    accessibilityLiveRegion,
    style,
  }: {
    children?: ReactNode;
    testID?: string;
    accessible?: boolean;
    accessibilityLabel?: string;
    accessibilityLiveRegion?: string;
    style?: unknown;
  }) => (
    <div
      data-testid={testID}
      data-accessible={accessible ? "true" : "false"}
      aria-live={accessibilityLiveRegion === "polite" ? "polite" : undefined}
      aria-label={accessibilityLabel}
      data-style={style ? JSON.stringify(style) : undefined}
    >
      {children}
    </div>
  ),
  Text: ({ children, style }: { children?: ReactNode; style?: unknown }) => (
    <span data-style={style ? JSON.stringify(style) : undefined}>{children}</span>
  ),
}));

vi.mock("react-native-reanimated", () => {
  const AnimatedView = ({ children, style, testID }: { children?: ReactNode; style?: unknown; testID?: string }) => (
    <div data-testid={testID} data-animated-view="true" data-style={style ? JSON.stringify(style) : undefined}>
      {children}
    </div>
  );
  return {
    default: { View: AnimatedView },
    View: AnimatedView,
    Easing: { linear: "linear", sin: "sin", inOut: () => "inOut" },
    cancelAnimation: () => {
      motionState.cancelCalls += 1;
    },
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    useReducedMotion: () => motionState.reduced,
    useSharedValue: (v: number) => ({ value: v }),
    withRepeat: (anim: unknown) => {
      motionState.withRepeatCalls += 1;
      return anim;
    },
    withSequence: (...args: unknown[]) => args[0],
    withTiming: (toValue: number) => toValue,
  };
});

vi.mock("react-native-svg", () => {
  const Svg = ({
    children,
    width,
    height,
    viewBox,
  }: {
    children?: ReactNode;
    width?: number | string;
    height?: number | string;
    viewBox?: string;
  }) => (
    <svg width={width} height={height} viewBox={viewBox}>
      {children}
    </svg>
  );
  const Path = ({ d, fill }: { d?: string; fill?: string }) => <path d={d} fill={fill} />;
  const Circle = ({ cx, cy, r, fill, opacity }: { cx?: string; cy?: string; r?: string; fill?: string; opacity?: number }) => (
    <circle cx={cx} cy={cy} r={r} fill={fill} opacity={opacity} />
  );
  return { default: Svg, Svg, Path, Circle };
});

vi.mock("@/theme", () => ({
  useTheme: () => ({
    scheme: motionState.scheme,
    colors: {
      text: motionState.scheme === "dark" ? "#F2F3F5" : "#111318",
      textSecondary: motionState.scheme === "dark" ? "#9BA1AE" : "#525866",
      textTertiary: motionState.scheme === "dark" ? "#858C9B" : "#616877",
      accent: motionState.scheme === "dark" ? "#818CF8" : "#4F46E5",
    },
    spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
    type: {
      caption: { fontSize: 12, lineHeight: 16, fontWeight: "400" },
      callout: { fontSize: 15, lineHeight: 20, fontWeight: "400" },
    },
  }),
}));

beforeEach(() => {
  motionState.reduced = false;
  motionState.scheme = "dark";
  motionState.withRepeatCalls = 0;
  motionState.cancelCalls = 0;
});

describe("resolveActivityPalette", () => {
  it("resolves symbolic ember tints to concrete SVG hex colors and never leaks symbolic names", () => {
    for (const scheme of ["light", "dark"] as const) {
      for (const tint of ["ember", "amber", "coral", "blue", "unknown-tint", undefined]) {
        const resolved = resolveActivityPalette(tint, scheme);
        expect(resolved.core).toMatch(/^#/);
        expect(resolved.facet).toMatch(/^#/);
        expect(resolved.highlight).toMatch(/^#/);
        expect(resolved.halo).toMatch(/^(#|rgba?\()/);
        expect(resolved.core).not.toBe("ember");
      }
    }
    expect(resolveActivityPalette("ember", "dark").core).not.toBe(resolveActivityPalette("ember", "light").core);
    expect(resolveActivityPalette("#22C55E", "dark").core).toBe("#22C55E");
    expect(resolveActivityPalette(null, "light", "#4F46E5", "accent").core).toBe("#4F46E5");
  });
});

describe("Mobile ActivityLoader & ActivityGlyph", () => {
  it("renders kinetic starburst glyph, status label, and tabular-nums elapsed duration", () => {
    const html = renderToStaticMarkup(<ActivityLoader label="Reading files…" elapsed="0:18" tint="ember" />);
    expect(html).toContain('data-testid="activity-loader"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("<svg");
    expect(html).toContain("<path");
    expect(html).toContain("<circle");
    expect(html).toContain('width="18"');
    expect(html).toContain("Reading files…");
    expect(html).toContain("0:18");
    expect(html).toContain("tabular-nums");
  });

  it("supports sm size variant and omits elapsed timer when omitted", () => {
    const html = renderToStaticMarkup(<ActivityLoader size="sm" label="Thinking…" />);
    expect(html).toContain('width="14"');
    expect(html).toContain('height="14"');
    expect(html).toContain("Thinking…");
    expect(html).not.toContain("tabular-nums");
  });

  it("uses static fallback under reducedMotion with zero shimmer overlays", () => {
    motionState.reduced = true;
    const html = renderToStaticMarkup(<ActivityLoader label="Running checks…" elapsed="1:04" reducedMotion />);
    expect(html).toContain("Running checks…");
    expect(html).toContain("1:04");
    expect(html.replace(/&quot;/g, '"')).toContain('"rotate":"45deg"');
    expect(html).not.toContain("shimmerClip");

    const glyphOnly = renderToStaticMarkup(<ActivityGlyph size={16} tint="blue" reducedMotion />);
    expect(glyphOnly).toContain('width="16"');
    expect(glyphOnly).toContain('fill="#93C5FD"');
  });
});
