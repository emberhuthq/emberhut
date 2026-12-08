import {
  Icon,
  IconButton,
  Popover,
  QUIET_PALETTES,
  QUIET_THEME_OPTIONS,
  SegmentedControl,
  cn,
  useTheme,
  type QuietThemeOption,
  type Appearance,
  type ChatStyle,
  type ContrastMode,
  type EmberTintId,
} from "@/design-system/index.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

/** Quick theme popover synced bidirectionally with `ThemeProvider` and `POST /api/theme`. */
export function ThemePopover() {
  const store = useWorkspaceStoreApi();
  const { choice, quietTheme, tints, contrast, chatStyle, setPreset, setAppearance, setEmberTint, setContrast, setChatStyle } = useTheme();

  const handleAppearance = (next: Appearance) => {
    setAppearance(next);
    store
      .getState()
      .syncThemeToServer({ appearance: next })
      .catch(() => undefined);
  };

  const handleTheme = (option: QuietThemeOption) => {
    setPreset(option.preset);
    setAppearance(option.appearance);
    store
      .getState()
      .syncThemeToServer({ preset: option.preset, appearance: option.appearance })
      .catch(() => undefined);
  };

  const handleTint = (nextTint: EmberTintId) => {
    setEmberTint(nextTint);
    store
      .getState()
      .syncThemeToServer({ emberTint: nextTint })
      .catch(() => undefined);
  };

  const handleChatStyle = (nextStyle: ChatStyle) => {
    setChatStyle(nextStyle);
    store
      .getState()
      .syncThemeToServer({ chatStyle: nextStyle })
      .catch(() => undefined);
  };

  const handleContrast = (nextContrast: ContrastMode) => {
    setContrast(nextContrast);
    store
      .getState()
      .syncThemeToServer({ contrast: nextContrast })
      .catch(() => undefined);
  };

  return (
    <Popover
      align="end"
      trigger={({ toggle, ...aria }) => (
        <IconButton
          size="sm"
          variant="ghost"
          aria-label="Theme & appearance"
          tooltip="Theme & appearance"
          onClick={toggle}
          icon={<Icon name="palette" className="h-3.5 w-3.5" />}
          {...aria}
        />
      )}
    >
      <div className="flex w-[328px] flex-col gap-3 p-1">
        <div>
          <div className="mb-1.5 text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">Appearance</div>
          <SegmentedControl<Appearance>
            size="sm"
            fullWidth
            aria-label="Appearance mode"
            value={choice.appearance}
            onChange={handleAppearance}
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
              { value: "system", label: "System" },
            ]}
          />
        </div>

        <div>
          <div className="mb-1.5 text-micro font-medium uppercase tracking-[0.06em] text-[var(--eh-text-faint)]">Theme</div>
          <div role="radiogroup" aria-label="Theme" className="grid grid-cols-2 gap-1.5">
            {QUIET_THEME_OPTIONS.map((option) => {
              const selected = quietTheme === option.id;
              const p = QUIET_PALETTES[option.id];
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => handleTheme(option)}
                  className={cn(
                    "flex h-8 items-center gap-2 whitespace-nowrap rounded-[var(--eh-radius-field)] border px-2.5 text-left text-caption font-medium transition-colors",
                    "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--eh-focus-ring)]",
                    selected
                      ? "border-[var(--eh-selected-border)] bg-[var(--eh-selected-bg)] text-[var(--eh-text)]"
                      : "border-[var(--eh-border-default)] text-[var(--eh-text-muted)] hover:bg-[var(--eh-nav-hover)] hover:text-[var(--eh-text)]",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ background: p.bgPrimary, boxShadow: `inset 0 0 0 1px ${p.borderHeavy}, inset 0 0 0 4px ${p.brand}` }}
                  />
                  <span className="truncate">{option.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <div className="mb-1 text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">Chat style</div>
            <SegmentedControl<ChatStyle>
              size="sm"
              fullWidth
              aria-label="Quick chat style"
              value={chatStyle}
              onChange={handleChatStyle}
              options={[
                { value: "open", label: "Open" },
                { value: "bubbles", label: "Bubbles" },
              ]}
            />
          </div>
          <div>
            <div className="mb-1 text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">Contrast</div>
            <SegmentedControl<ContrastMode>
              size="sm"
              fullWidth
              aria-label="Quick contrast"
              value={contrast}
              onChange={handleContrast}
              options={[
                { value: "standard", label: "Standard" },
                { value: "high", label: "High" },
              ]}
            />
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-micro font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">Ember Tint</div>
          <div className="grid grid-cols-4 gap-1.5">
            {tints.map((t) => {
              const selected = (choice.emberTint ?? "ember") === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleTint(t.id)}
                  aria-pressed={selected}
                  className={cn(
                    "whitespace-nowrap rounded-[var(--eh-radius-sm)] border px-1.5 py-1 text-caption font-medium transition-colors",
                    selected
                      ? "border-[var(--eh-selected-border)] bg-[var(--eh-selected-bg)] text-[var(--eh-text)]"
                      : "border-[var(--eh-border)] bg-[var(--eh-surface)] text-[var(--eh-text-muted)] hover:bg-[var(--eh-hover)]",
                  )}
                >
                  {t.name}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Popover>
  );
}
