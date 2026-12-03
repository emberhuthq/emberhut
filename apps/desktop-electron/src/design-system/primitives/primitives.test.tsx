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

  it("renders LivingEmberMark states cleanly", () => {
    const { rerender } = render(withProviders(<LivingEmberMark size={32} tint="amber" state="working" alt="Ember" />));
    const img = screen.getByRole("img", { name: "Ember" });
    expect(img).toHaveAttribute("data-ember-tint", "amber");
    expect(img).toHaveAttribute("data-ember-state", "working");

    rerender(withProviders(<LivingEmberMark size={32} tint="blue" state="offDuty" alt="Ember" />));
    expect(img).toHaveAttribute("data-ember-state", "offDuty");
  });
});
