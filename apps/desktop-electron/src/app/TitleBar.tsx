import { Minus, Moon, Palette, PanelLeft, PlugZap, Search, Square, Sun, X } from "lucide-react";
import { Badge, IconButton, LivingEmberMark, SegmentedControl, useTheme } from "@/design-system/index.ts";
import type { PlatformInfo } from "@/shared/ipc.ts";

export type AppRoute = "workspace" | "connect" | "gallery";

export interface TitleBarProps {
  route: AppRoute;
  onRouteChange: (route: AppRoute) => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  platform: PlatformInfo;
  connectedLabel?: string | null;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
}

/** Frameless cross-platform title bar with macOS traffic-light clearance and route switcher. */
export function TitleBar({
  route,
  onRouteChange,
  sidebarOpen,
  onToggleSidebar,
  platform,
  connectedLabel,
  onMinimize,
  onToggleMaximize,
  onClose,
}: TitleBarProps) {
  const { scheme, setAppearance } = useTheme();
  const isMac = platform.platform === "darwin";
  const sidebarShortcut = isMac ? "⌃⌘S" : "Ctrl+Shift+S";

  return (
    <header className="eh-drag-region flex h-10 shrink-0 select-none items-center justify-between gap-3 border-b border-[var(--eh-border)] bg-[var(--eh-bg)] px-3">
      {/* Left cluster: macOS traffic lights inset + sidebar toggle + brand */}
      <div className="eh-no-drag flex items-center gap-2">
        {isMac && <div className="w-[68px] shrink-0" aria-hidden="true" />}
        {route === "workspace" && (
          <IconButton
            size="sm"
            variant="ghost"
            aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            tooltip={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            shortcut={sidebarShortcut}
            active={sidebarOpen}
            onClick={onToggleSidebar}
            icon={<PanelLeft className="h-4 w-4" />}
          />
        )}
        <div className="flex items-center gap-2 pl-0.5">
          <LivingEmberMark size={18} state={connectedLabel ? "working" : "idle"} />
          <span className="text-[13px] font-semibold tracking-[-0.015em] text-[var(--eh-text)]">Emberhut</span>
          {connectedLabel && (
            <Badge tone="success" dot className="hidden sm:inline-flex">
              {connectedLabel}
            </Badge>
          )}
        </div>
      </div>

      {/* Center cluster: route switcher & quick search trigger */}
      <div className="eh-no-drag flex items-center gap-2">
        <SegmentedControl<AppRoute>
          aria-label="Primary view"
          size="sm"
          value={route}
          onChange={onRouteChange}
          options={[
            { value: "workspace", label: "Workspace" },
            { value: "connect", label: "Connect", icon: <PlugZap className="h-3 w-3" /> },
            { value: "gallery", label: "Design System", icon: <Palette className="h-3 w-3" /> },
          ]}
        />
        <button
          type="button"
          aria-label="Quick search"
          onClick={() => onRouteChange("workspace")}
          className="hidden h-7 items-center gap-2 rounded-[8px] border border-[var(--eh-border)] bg-[var(--eh-surface)] px-2.5 text-[12px] text-[var(--eh-text-faint)] transition-colors hover:border-[var(--eh-outline)] hover:text-[var(--eh-text-muted)] md:inline-flex"
        >
          <Search className="h-3 w-3" aria-hidden="true" />
          <span>Jump to…</span>
          <kbd className="rounded border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-1 py-0.5 font-mono text-[10px] leading-none">
            {isMac ? "⌘K" : "Ctrl+K"}
          </kbd>
        </button>
      </div>

      {/* Right cluster: appearance quick toggle + native window controls on Linux/Windows Electron */}
      <div className="eh-no-drag flex items-center gap-1">
        <IconButton
          size="sm"
          variant="ghost"
          aria-label={scheme === "dark" ? "Switch to light appearance" : "Switch to dark appearance"}
          tooltip={scheme === "dark" ? "Light appearance" : "Dark appearance"}
          onClick={() => setAppearance(scheme === "dark" ? "light" : "dark")}
          icon={scheme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        />

        {platform.isElectron && !isMac && (
          <div className="ml-1 flex items-center gap-0.5 border-l border-[var(--eh-border-subtle)] pl-1.5">
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Minimize window"
              onClick={onMinimize}
              icon={<Minus className="h-3.5 w-3.5" />}
            />
            <IconButton
              size="sm"
              variant="ghost"
              aria-label={platform.isMaximized ? "Restore window" : "Maximize window"}
              onClick={onToggleMaximize}
              icon={<Square className="h-3 w-3" />}
            />
            <IconButton size="sm" variant="ghost" aria-label="Close window" onClick={onClose} icon={<X className="h-3.5 w-3.5" />} />
          </div>
        )}
      </div>
    </header>
  );
}
