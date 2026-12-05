import { useMemo } from "react";
import { Platform, ScrollView, StyleSheet, Text as NativeText, type TextStyle } from "react-native";
import Svg, { Line, Path, Text as SvgText } from "react-native-svg";
import { monoFont, useTheme, type TypeVariant } from "@/theme";
import { formatInlineMathRuns } from "./latexAst";
import { layoutLatexToSvg } from "./mathLayout";

const mathFont = Platform.OS === "ios" ? "Georgia" : "serif";

/** Offline display-mode LaTeX equation drawn into a single horizontally scrollable SVG with zero WebViews. */
export function MathBlock({ latex, color, variant = "body" }: { latex: string; color: string; variant?: TypeVariant }) {
  const { type } = useTheme();
  const fontSize = Math.max(type[variant].fontSize, 16);
  const layout = useMemo(() => layoutLatexToSvg(latex, fontSize), [latex, fontSize]);

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
      <Svg
        width={layout.width}
        height={layout.height}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        accessible
        accessibilityRole="image"
        accessibilityLabel={layout.accessibleText}
      >
        {layout.primitives.map((p, idx) => {
          if (p.kind === "text") {
            return (
              <SvgText
                key={idx}
                x={p.x}
                y={p.y}
                fill={color}
                fontSize={p.fontSize}
                fontFamily={p.mono ? monoFont : mathFont}
                fontStyle={p.italic ? "italic" : "normal"}
                fontWeight={p.bold ? "700" : "400"}
                textAnchor={p.anchor ?? "start"}
              >
                {p.text}
              </SvgText>
            );
          }
          if (p.kind === "line") {
            return (
              <Line key={idx} x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke={color} strokeWidth={p.strokeWidth} strokeLinecap="round" />
            );
          }
          return (
            <Path
              key={idx}
              d={p.d}
              stroke={color}
              strokeWidth={p.strokeWidth}
              fill={p.fill ? color : "none"}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        })}
      </Svg>
    </ScrollView>
  );
}

/** Inline LaTeX math formatted into native typographic runs (serif italic variables, Unicode fractions & scripts). */
export function InlineMath({ latex, style }: { latex: string; style?: TextStyle }) {
  const runs = useMemo(() => formatInlineMathRuns(latex), [latex]);
  return (
    <NativeText style={style}>
      {runs.map((run, idx) => (
        <NativeText
          key={idx}
          style={{
            fontFamily: run.mono ? monoFont : mathFont,
            ...(run.italic ? { fontStyle: "italic" } : {}),
            ...(run.bold ? { fontWeight: "700" } : {}),
          }}
        >
          {run.text}
        </NativeText>
      ))}
    </NativeText>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    paddingVertical: 2,
  },
});
