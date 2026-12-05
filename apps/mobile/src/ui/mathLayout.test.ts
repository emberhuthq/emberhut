import { describe, expect, it } from "vitest";
import { formatInlineMathRuns, formatInlineMathText, parseLatex } from "./latexAst";
import { layoutLatexToSvg } from "./mathLayout";

describe("Mobile LaTeX AST and SVG box layout", () => {
  it("formats inline fraction 19/81 cleanly into typographic Unicode runs", () => {
    const runs = formatInlineMathRuns(String.raw`\frac{19}{81}`);
    expect(runs).toEqual([{ text: "¹⁹⁄₈₁" }]);
    expect(formatInlineMathText(String.raw`\frac{19}{81}`)).toBe("¹⁹⁄₈₁");
  });

  it("formats inline variables, Greek symbols, functions, and superscripts cleanly", () => {
    const text = formatInlineMathText(String.raw`\alpha + x^2 - \sin(\theta_i)`);
    expect(text).toBe("α + x² − sin(θᵢ)");
  });

  it("neutralizes untrusted LaTeX commands without emitting links or scripts", () => {
    expect(formatInlineMathText(String.raw`\href{javascript:alert(1)}{click}`)).toBe("click");
    expect(formatInlineMathText(String.raw`\url{javascript:alert(1)}`)).toBe("");
    expect(formatInlineMathText(String.raw`\includegraphics{https://example.com/a.png}`)).toBe("");
    expect(formatInlineMathText(String.raw`\htmlData{x=1}{y^2}`)).toBe("y²");
  });

  it("lays out display equations with stacked fractions, tall delimiters, and binary spacing", () => {
    const formula = String.raw`R(t, S) = \left(1 + \frac{19}{81} \cdot \frac{t}{S}\right)^{-0.5}`;
    const layout = layoutLatexToSvg(formula, 18);

    expect(layout.width).toBeGreaterThan(100);
    expect(layout.height).toBeGreaterThan(40);
    expect(Number.isFinite(layout.width)).toBe(true);
    expect(Number.isFinite(layout.height)).toBe(true);
    expect(layout.primitives.filter((p) => p.kind === "line")).toHaveLength(2);
    expect(layout.primitives.filter((p) => p.kind === "path")).toHaveLength(2);
    const texts = layout.primitives.filter((p) => p.kind === "text");
    expect(texts.some((t) => t.text === "19")).toBe(true);
    expect(texts.some((t) => t.text === "81")).toBe(true);
    expect(texts.some((t) => t.text === "0.5")).toBe(true);
    expect(texts.some((t) => t.text === "−")).toBe(true);

    // Binary minus has spacing around it (`a - b` is wider than unary `-b`)
    const binaryMinus = layoutLatexToSvg("a - b", 18);
    const unaryMinus = layoutLatexToSvg("-b", 18);
    expect(binaryMinus.width - unaryMinus.width).toBeGreaterThan(12);
  });

  it("handles roots, big operators, matrices, and malformed/deeply nested LaTeX without throwing", () => {
    const sqrtLayout = layoutLatexToSvg(String.raw`\sqrt[3]{x^2 + 1}`, 18);
    expect(sqrtLayout.primitives.some((p) => p.kind === "path")).toBe(true);

    const sumLayout = layoutLatexToSvg(String.raw`\sum_{i=1}^{n} x_i`, 18);
    expect(sumLayout.primitives.some((p) => p.kind === "text" && p.text === "∑")).toBe(true);

    const matrixLayout = layoutLatexToSvg(String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}`, 18);
    expect(matrixLayout.primitives.filter((p) => p.kind === "path")).toHaveLength(2);

    const broken = parseLatex(String.raw`\frac{1}{` + "{".repeat(60) + "x");
    expect(broken.kind).toBeTruthy();
    const brokenSvg = layoutLatexToSvg(String.raw`\frac{1}{` + "{".repeat(60) + "x", 18);
    expect(Number.isFinite(brokenSvg.width)).toBe(true);
    expect(Number.isFinite(brokenSvg.height)).toBe(true);
  });
});
