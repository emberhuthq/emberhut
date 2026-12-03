import { Palette } from "lucide-react";
import { IconButton, Popover, SegmentedControl, cn, useTheme, type Appearance, type EmberTintId } from "@/design-system/index.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

/** Quick theme popover synced bidirectionally with `ThemeProvider` and `POST /api/theme`. */
export function ThemePopover() {
  const store = useWorkspaceStoreApi();
  const { choice, presets, tints, setPreset, setAppearance, setEmberTint } = useTheme();

  const handleAppearance = (next: Appearance) => {
    setAppearance(next);
    store
      .getState()
      .syncThemeToServer({ appearance: next })
      .catch(() => undefined);
  };

  const handlePreset = (nextPreset: string) => {
    setPreset(nextPreset);
    store
      .getState()
      .syncThemeToServer({ preset: nextPreset })
      .catch(() => undefined);
  };

  const handleTint = (nextTint: EmberTintId) => {
    setEmberTint(nextTint);
    store
      .getState()
      .syncThemeToServer({ emberTint: nextTint })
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
          icon={<Palette className="h-3.5 w-3.5" />}
          {...aria}
        />
      )}
    >
      <div className="flex w-[328px] flex-col gap-3 p-1">
        <div>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">Appearance</div>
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
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">Preset</div>
          <div role="radiogroup" aria-label="Color preset" className="grid grid-cols-3 gap-1.5">
            {presets.map((p) => {
              const selected = choice.preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => handlePreset(p.id)}
                  className={cn(
                    "whitespace-nowrap rounded-[7px] border px-1.5 py-1 text-[11.5px] font-medium transition-colors",
                    "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--eh-accent)]",
                    selected
                      ? "border-[var(--eh-accent)] bg-[var(--eh-accent-soft)] text-[var(--eh-text)]"
                      : "border-[var(--eh-border)] bg-[var(--eh-surface)] text-[var(--eh-text-muted)] hover:bg-[var(--eh-hover)] hover:text-[var(--eh-text)]",
                  )}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--eh-text-faint)]">Ember Tint</div>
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
                    "whitespace-nowrap rounded-[7px] border px-1.5 py-1 text-[11.5px] font-medium transition-colors",
                    selected
                      ? "border-[var(--eh-accent)] bg-[var(--eh-accent-soft)] text-[var(--eh-text)]"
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
