import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  Button,
  Checkbox,
  Dialog,
  DropdownMenu,
  LivingEmberMark,
  Markdown,
  Popover,
  SegmentedControl,
  Select,
  Switch,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  ThemeProvider,
  ToastProvider,
  useToast,
} from "../index.ts";

function withProviders(ui: React.ReactNode) {
  return (
    <ThemeProvider initialAppearance="dark" initialPreset="paper">
      <ToastProvider>{ui}</ToastProvider>
    </ThemeProvider>
  );
}

describe("Design System primitives", () => {
  it("renders Button variants and busy state", () => {
    const onClick = vi.fn();
    render(
      withProviders(
        <>
          <Button variant="primary" shortcut="⌘K" onClick={onClick}>
            Save
          </Button>
          <Button variant="secondary" loading>
            Loading
          </Button>
        </>,
      ),
    );
    const saveBtn = screen.getByRole("button", { name: /Save/i });
    fireEvent.click(saveBtn);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Loading/i })).toHaveAttribute("aria-busy", "true");
  });

  it("supports roving arrow-key navigation in SegmentedControl and Tabs", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [mode, setMode] = useState("light");
      const [tab, setTab] = useState("one");
      return (
        <>
          <SegmentedControl
            aria-label="Appearance"
            value={mode}
            onChange={setMode}
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
          />
          <Tabs value={tab} onValueChange={setTab}>
            <TabList aria-label="Demo tabs">
              <Tab value="one">Tab One</Tab>
              <Tab value="two">Tab Two</Tab>
            </TabList>
            <TabPanel value="one">Panel One</TabPanel>
            <TabPanel value="two">Panel Two</TabPanel>
          </Tabs>
        </>
      );
    }

    render(withProviders(<Harness />));
    const lightRadio = screen.getByRole("radio", { name: "Light" });
    lightRadio.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");

    const tabOne = screen.getByRole("tab", { name: "Tab One" });
    tabOne.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByText("Panel Two")).toBeInTheDocument();
  });

  it("toggles Switch, Checkbox (including indeterminate), and keyboard Select", async () => {
    const user = userEvent.setup();
    function Controls() {
      const [enabled, setEnabled] = useState(false);
      const [checked, setChecked] = useState<boolean | "indeterminate">("indeterminate");
      const [target, setTarget] = useState("hut");
      return (
        <>
          <Switch checked={enabled} onCheckedChange={setEnabled} label="Keep lit" />
          <Checkbox checked={checked} onCheckedChange={(v) => setChecked(v)} label="Select all" />
          <Select
            label="Target"
            value={target}
            onChange={setTarget}
            options={[
              { value: "hut", label: "Local Hut" },
              { value: "server", label: "Remote Server" },
            ]}
          />
        </>
      );
    }

    render(withProviders(<Controls />));
    const sw = screen.getByRole("switch", { name: "Keep lit" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    await user.click(sw);
    expect(sw).toHaveAttribute("aria-checked", "true");

    const cb = screen.getByRole("checkbox", { name: "Select all" });
    expect(cb).toHaveAttribute("aria-checked", "mixed");
    await user.click(cb);
    expect(cb).toHaveAttribute("aria-checked", "true");

    const combo = screen.getByRole("combobox", { name: "Target" });
    await user.click(combo);
    await user.click(screen.getByRole("option", { name: "Remote Server" }));
    expect(combo).toHaveTextContent("Remote Server");
  });

  it("dismisses Dialog and Popover on Escape and renders DropdownMenu + Toast", async () => {
    const user = userEvent.setup();
    function OverlayDemo() {
      const [open, setOpen] = useState(false);
      const { pushToast } = useToast();
      return (
        <>
          <Button onClick={() => setOpen(true)}>Launch Modal</Button>
          <Dialog open={open} onOpenChange={setOpen} title="Test Modal">
            <p>Inside modal</p>
          </Dialog>
          <Popover
            trigger={({ toggle, ...aria }) => (
              <Button onClick={toggle} {...aria}>
                Pop Trigger
              </Button>
            )}
          >
            <div>Popover content</div>
          </Popover>
          <DropdownMenu
            items={[{ id: "toast", label: "Notify", onSelect: () => pushToast({ title: "Saved cleanly", tone: "success" }) }]}
            trigger={({ toggle, ...aria }) => (
              <Button onClick={toggle} {...aria}>
                Actions
              </Button>
            )}
          />
        </>
      );
    }

    render(withProviders(<OverlayDemo />));
    await user.click(screen.getByRole("button", { name: "Launch Modal" }));
    expect(screen.getByRole("dialog", { name: "Test Modal" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Test Modal" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Pop Trigger" }));
    expect(screen.getByText("Popover content")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Popover content")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Notify" }));
    expect(screen.getByText("Saved cleanly")).toBeInTheDocument();
  });

  it("renders AST Markdown safely without raw HTML execution and supports CodeBlock copy", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    const md = `Hello **Emberhut** [safe](https://emberhut.com) [blocked](javascript:alert(1))

<script>window.__xss = true</script>

\`\`\`ts
const port = 18990;
\`\`\``;

    render(withProviders(<Markdown source={md} />));
    expect(screen.getByRole("link", { name: "safe" })).toHaveAttribute("href", "https://emberhut.com");
    expect(screen.queryByRole("link", { name: "blocked" })).not.toBeInTheDocument();
    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined();

    await user.click(screen.getByRole("button", { name: "Copy code" }));
    expect(writeText).toHaveBeenCalledWith("const port = 18990;");
  });

  it("links inline task references only when taskRefs is enabled and skips code, URLs, and word-joined tokens", () => {
    const key = (id: number) => `${"T-"}${id}`;
    const legacyKey = (id: number) => `${"OT-"}${id}`;
    const k1 = key(42);
    const k2 = key(77);
    const k3 = legacyKey(108);
    const k4 = key(19);
    const k5 = key(23);
    const k6 = key(31);
    const kCode = key(1);
    const kPath = key(2);
    const kExisting = key(3);
    const kSuffix = key(4);
    const kZero = key(0);
    const kFence = key(5);

    const md = [
      `See ${k1}, **${k2}**, *${k3}* in prose.`,
      `> Blockquote ${k4}`,
      `- List item ${k5}`,
      `| Task | Notes |\n| --- | --- |\n| ${k6} | Ready |`,
      `Ignore \`${kCode}\`, feat/${kPath}, NOT-${"11"}, [${kExisting}](https://example.com), ${kSuffix}x, ${kZero}.`,
      "```ts\nconst ref = '" + kFence + "';\n```",
    ].join("\n\n");

    const { rerender } = render(withProviders(<Markdown source={md} />));
    expect(screen.queryByTestId("task-ref-42")).not.toBeInTheDocument();

    const onOpenLink = vi.fn();
    rerender(
      withProviders(
        <Markdown source={md} taskRefs onOpenLink={onOpenLink} resolveTaskTitle={(id) => (id === 42 ? "Fix chat folding" : undefined)} />,
      ),
    );

    const link42 = screen.getByTestId("task-ref-42");
    expect(link42).toHaveTextContent(k1);
    expect(link42).toHaveAttribute("href", "emberhut://task/42");
    expect(link42).toHaveAttribute("title", "Fix chat folding");

    expect(screen.getByTestId("task-ref-77")).toHaveTextContent(k2);
    expect(screen.getByTestId("task-ref-108")).toHaveTextContent(k3);
    expect(screen.getByTestId("task-ref-19")).toHaveTextContent(k4);
    expect(screen.getByTestId("task-ref-23")).toHaveTextContent(k5);
    expect(screen.getByTestId("task-ref-31")).toHaveTextContent(k6);
    expect(screen.getByTestId("task-ref-31")).not.toHaveAttribute("title");

    expect(screen.queryByTestId("task-ref-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("task-ref-2")).not.toBeInTheDocument();
    expect(screen.queryByTestId("task-ref-3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("task-ref-4")).not.toBeInTheDocument();
    expect(screen.queryByTestId("task-ref-5")).not.toBeInTheDocument();
    expect(screen.queryByTestId("task-ref-0")).not.toBeInTheDocument();
    expect(screen.queryByTestId("task-ref-11")).not.toBeInTheDocument();

    fireEvent.click(link42);
    fireEvent.click(screen.getByTestId("task-ref-108"));
    expect(onOpenLink).toHaveBeenNthCalledWith(1, "emberhut://task/42");
    expect(onOpenLink).toHaveBeenNthCalledWith(2, "emberhut://task/108");
  });

  it("renders LivingEmberMark states cleanly", () => {
    const { rerender } = render(withProviders(<LivingEmberMark size={32} tint="amber" state="working" alt="Ember" />));
    const img = screen.getByRole("img", { name: "Ember" });
    expect(img).toHaveAttribute("data-ember-tint", "amber");
    expect(img).toHaveAttribute("data-ember-state", "working");

    rerender(withProviders(<LivingEmberMark size={32} tint="blue" state="offDuty" alt="Ember" />));
    expect(img).toHaveAttribute("data-ember-state", "offDuty");
  });
});
