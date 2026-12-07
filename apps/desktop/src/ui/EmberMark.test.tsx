import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider } from "@/design-system/index.ts";
import { EmberMark } from "./EmberMark.tsx";

afterEach(() => {
  cleanup();
});

describe("EmberMark seam component", () => {
  it("renders welcome, compact, and inline variants with expected default sizes and state forwarding", () => {
    const { rerender } = render(
      <ThemeProvider>
        <EmberMark variant="welcome" state="working" alt="Ember welcome" />
      </ThemeProvider>,
    );

    const wrapper = screen.getByTestId("ember-mark");
    expect(wrapper).toHaveAttribute("data-ember-variant", "welcome");
    const emblem = screen.getByRole("img", { name: "Ember welcome" });
    expect(emblem).toHaveAttribute("data-ember-state", "working");
    expect(emblem).toHaveStyle({ width: "48px", height: "48px" });

    rerender(
      <ThemeProvider>
        <EmberMark variant="compact" state="idle" alt="Ember compact" />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("ember-mark")).toHaveAttribute("data-ember-variant", "compact");
    expect(screen.getByRole("img", { name: "Ember compact" })).toHaveStyle({ width: "28px", height: "28px" });

    rerender(
      <ThemeProvider>
        <EmberMark variant="inline" size={20} state="offDuty" alt="Ember inline" />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("ember-mark")).toHaveAttribute("data-ember-variant", "inline");
    const inlineEmblem = screen.getByRole("img", { name: "Ember inline" });
    expect(inlineEmblem).toHaveAttribute("data-ember-state", "offDuty");
    expect(inlineEmblem).toHaveStyle({ width: "20px", height: "20px" });
  });
});
