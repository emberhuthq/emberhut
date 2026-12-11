import { createRequire } from "node:module";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FailoverHistoryPage, PoolsPage, PoolView, ProvidersPage } from "@/api";
import { FailoverHistoryScreen } from "./FailoverHistoryScreen";
import { FailoverTimeline } from "./FailoverTimeline";
import { demoFailoverHistory, demoPools, demoProviders } from "./fixtures";
import { PoolEditorScreen } from "./PoolEditorScreen";
import { ProviderDetailScreen } from "./ProviderDetailScreen";
import { ProvidersScreen } from "./ProvidersScreen";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup: (element: ReactNode) => string;
};

const mockState = vi.hoisted(() => ({
  providersPage: undefined as ProvidersPage | undefined,
  poolsPage: undefined as PoolsPage | undefined,
  poolDetail: undefined as PoolView | undefined,
  failoverPage: undefined as FailoverHistoryPage | undefined,
  pressables: new Map<string, () => void>(),
  createPoolSpy: vi.fn(),
  updatePoolSpy: vi.fn(),
  deletePoolSpy: vi.fn(),
}));

vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(async () => undefined),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T) => styles,
    hairlineWidth: 1,
  },
  ActivityIndicator: () => <span data-spinner="true" />,
  Alert: { alert: vi.fn() },
  Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) => (visible ? <dialog open>{children}</dialog> : null),
  Pressable: ({
    children,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => {
    if (accessibilityLabel && onPress && !disabled) mockState.pressables.set(accessibilityLabel, onPress);
    return (
      <button type="button" aria-label={accessibilityLabel} disabled={disabled}>
        {children}
      </button>
    );
  },
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  TextInput: ({ placeholder, value }: { placeholder?: string; value?: string }) => <input placeholder={placeholder} defaultValue={value} />,
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}));

vi.mock("react-native-svg", () => ({
  default: ({ children }: { children?: ReactNode }) => <svg>{children}</svg>,
  Circle: () => <circle />,
  SvgUri: ({ uri }: { uri: string }) => <svg data-svg-uri={uri} />,
}));

vi.mock("@tanstack/react-query", () => ({
  QueryClient: class {},
  useQueryClient: () => ({ setQueryData: vi.fn(), invalidateQueries: vi.fn(async () => undefined) }),
}));

vi.mock("@/log", () => ({
  inBackground: vi.fn(),
}));

vi.mock("@/services", () => ({
  api: { providers: { registry: vi.fn() } },
}));

vi.mock("@/theme", () => ({
  minTap: 44,
  useTheme: () => ({
    scheme: "dark",
    borderWidth: 1,
    colors: {
      background: "#0B0C0E",
      surface: "#111215",
      surfaceRaised: "#181A1F",
      border: "#262830",
      text: "#F2F3F5",
      textSecondary: "#9BA1AE",
      textTertiary: "#858C9B",
      accent: "#818CF8",
      accentSoft: "#262A44",
      onAccent: "#0B0C0E",
      controlFill: "#181A1F",
      danger: "#F87171",
      warning: "#F59E0B",
      done: "#4ADE80",
      statusErrorText: "#F87171",
    },
    spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
    radius: { sm: 8, md: 12, lg: 16, pill: 999 },
  }),
}));

vi.mock("@/ui", () => ({
  Button: ({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress?: () => void }) => {
    if (onPress && !disabled) mockState.pressables.set(`btn:${label}`, onPress);
    return (
      <button type="button" disabled={disabled}>
        {label}
      </button>
    );
  },
  Chip: ({ label, tone }: { label: string; tone?: string }) => (
    <span data-chip={label} data-tone={tone}>
      {label}
    </span>
  ),
  EmptyState: ({ title, message }: { title: string; message?: string }) => (
    <div>
      {title}
      {message}
    </div>
  ),
  ErrorState: ({ message }: { message: string }) => <div>{message}</div>,
  Icon: ({ name }: { name: string }) => <i data-icon={name} />,
  ListRow: ({ title, subtitle, trailing, onPress }: { title: string; subtitle?: string; trailing?: ReactNode; onPress?: () => void }) => {
    if (onPress) mockState.pressables.set(`row:${title}`, onPress);
    return (
      <div data-row={title}>
        <span>{title}</span>
        {subtitle ? <span>{subtitle}</span> : null}
        {trailing}
      </div>
    );
  },
  Loading: () => <div>Loading</div>,
  PickChip: ({ label, selected, onPress }: { label: string; selected?: boolean; onPress?: () => void }) => {
    if (onPress) mockState.pressables.set(`chip:${label}`, onPress);
    return (
      <button type="button" aria-pressed={selected}>
        {label}
      </button>
    );
  },
  Screen: ({ children }: { children?: ReactNode }) => <main>{children}</main>,
  Section: ({ title, children }: { title?: string; children?: ReactNode }) => (
    <section>
      {title ? <h2>{title}</h2> : null}
      {children}
    </section>
  ),
  SectionHeading: ({ children }: { children?: ReactNode }) => <h3>{children}</h3>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  TextField: ({ placeholder, value, accessibilityLabel }: { placeholder?: string; value?: string; accessibilityLabel?: string }) => (
    <input aria-label={accessibilityLabel} placeholder={placeholder} defaultValue={value} />
  ),
  Toggle: ({ label, value, disabled }: { label: string; value: boolean; disabled?: boolean }) => (
    <input type="checkbox" aria-label={label} defaultChecked={value} disabled={disabled} />
  ),
  usePullRefresh: () => ({ refreshing: false, onRefresh: vi.fn() }),
}));

vi.mock("./useNow", () => ({
  useNow: () => Date.parse("2026-12-10T10:05:00Z"),
}));

vi.mock("@/state/queries", () => ({
  useProviders: () => ({
    isPending: false,
    isError: false,
    data: mockState.providersPage,
    refetch: vi.fn(async () => undefined),
  }),
  usePools: () => ({
    isPending: false,
    isError: false,
    data: mockState.poolsPage,
    refetch: vi.fn(async () => undefined),
  }),
  usePool: () => ({
    isPending: false,
    isError: false,
    data: mockState.poolDetail,
    refetch: vi.fn(async () => undefined),
  }),
  useFailoverHistory: () => ({
    isPending: false,
    isError: false,
    data: mockState.failoverPage,
    refetch: vi.fn(async () => undefined),
  }),
  useCreatePool: () => ({ isPending: false, isError: false, error: null, mutate: mockState.createPoolSpy }),
  useUpdatePool: () => ({ isPending: false, isError: false, error: null, mutate: mockState.updatePoolSpy }),
  useDeletePool: () => ({ isPending: false, isError: false, error: null, mutate: mockState.deletePoolSpy }),
  usePatchProvider: () => ({ isPending: false, isError: false, error: null, mutate: vi.fn() }),
  useRemoveProvider: () => ({ isPending: false, isError: false, error: null, mutate: vi.fn() }),
  useAcpRegistry: () => ({ isPending: false, isLoading: false, isError: false, error: null, data: undefined, refetch: vi.fn() }),
  useInstallRegistryProvider: () => ({ isPending: false, isError: false, error: null, mutate: vi.fn() }),
  useUpdateRegistryProvider: () => ({ isPending: false, isError: false, error: null, mutate: vi.fn() }),
}));

describe("Failover pools and history UI", () => {
  beforeEach(() => {
    mockState.providersPage = demoProviders;
    mockState.poolsPage = demoPools;
    mockState.poolDetail = demoPools.pools[0];
    mockState.failoverPage = demoFailoverHistory;
    mockState.pressables.clear();
    mockState.createPoolSpy.mockClear();
    mockState.updatePoolSpy.mockClear();
    mockState.deletePoolSpy.mockClear();
  });

  it("renders Failover pools, Exhausted chip, Add pool, and Recent failovers in ProvidersScreen", () => {
    const exhaustedPools: PoolsPage = {
      pools: [
        {
          ...demoPools.pools[0]!,
          members: demoPools.pools[0]!.members.map((m) => ({
            ...m,
            canWork: false,
            limitedUntil: "2026-12-10T10:30:00Z",
          })),
        },
      ],
    };
    mockState.poolsPage = exhaustedPools;

    const nav = { navigate: vi.fn() } as unknown as Parameters<typeof ProvidersScreen>[0]["navigation"];
    const route = { key: "Providers", name: "Providers" } as unknown as Parameters<typeof ProvidersScreen>[0]["route"];
    const html = renderToStaticMarkup(<ProvidersScreen navigation={nav} route={route} />);

    expect(html).toContain("<h2>Failover pools</h2>");
    expect(html).toContain("Home Claude");
    expect(html).toContain('data-chip="Exhausted"');
    expect(html).toContain("Add pool");
    expect(html).toContain("<h2>Recent failovers</h2>");
    expect(html).toContain("View failover history");
    expect(html).toContain("Personal Claude");
    expect(html).toContain("Team Max");
  });

  it("renders pool membership, continuation family, and history in ProviderDetailScreen", () => {
    const nav = { navigate: vi.fn(), goBack: vi.fn() } as unknown as Parameters<typeof ProviderDetailScreen>[0]["navigation"];
    const route = {
      key: "ProviderDetail",
      name: "ProviderDetail",
      params: { device: "Home (PC)", id: "personal", label: "Personal Claude" },
    } as unknown as Parameters<typeof ProviderDetailScreen>[0]["route"];
    const html = renderToStaticMarkup(<ProviderDetailScreen navigation={nav} route={route} />);

    expect(html).toContain("Continuation family");
    expect(html).toContain("claude");
    expect(html).toContain("<h2>Failover pools</h2>");
    expect(html).toContain("#1 in pool");
    expect(html).toContain("Create failover pool");
    expect(html).toContain("<h2>Failover history</h2>");
  });

  it("renders PoolEditorScreen in edit mode with ordered members and saves payload", () => {
    const nav = { navigate: vi.fn(), goBack: vi.fn() } as unknown as Parameters<typeof PoolEditorScreen>[0]["navigation"];
    const route = {
      key: "PoolEditor",
      name: "PoolEditor",
      params: { id: "home-claude" },
    } as unknown as Parameters<typeof PoolEditorScreen>[0]["route"];
    const html = renderToStaticMarkup(<PoolEditorScreen navigation={nav} route={route} />);

    expect(html).toContain("Home Claude");
    expect(html).toContain("Members (2)");
    expect(html).toContain("Personal Claude");
    expect(html).toContain("Team Max");
    expect(html).toContain("Add compatible member");
    expect(html).toContain("Team Max 4");
    expect(html).toContain("Save pool");
    expect(html).toContain("Delete pool");

    mockState.pressables.get("btn:Save pool")?.();
    expect(mockState.updatePoolSpy).toHaveBeenCalledTimes(1);
    const call = mockState.updatePoolSpy.mock.calls[0]?.[0] as { id: string; body: { members: { instanceId: string }[] } };
    expect(call.id).toBe("home-claude");
    expect(call.body.members.map((m) => m.instanceId)).toEqual(["personal", "team"]);
  });

  it("renders PoolEditorScreen in create mode and creates new pool", () => {
    mockState.poolDetail = undefined;
    const nav = { navigate: vi.fn(), goBack: vi.fn() } as unknown as Parameters<typeof PoolEditorScreen>[0]["navigation"];
    const route = {
      key: "PoolEditor",
      name: "PoolEditor",
      params: { seedInstanceId: "personal", seedDevice: "Home (PC)" },
    } as unknown as Parameters<typeof PoolEditorScreen>[0]["route"];
    const html = renderToStaticMarkup(<PoolEditorScreen navigation={nav} route={route} />);

    expect(html).toContain("Personal Claude pool");
    expect(html).toContain("Create pool");
    mockState.pressables.get("btn:Create pool")?.();
    expect(mockState.createPoolSpy).toHaveBeenCalledTimes(1);
  });

  it("renders FailoverTimeline and FailoverHistoryScreen filters, outcomes, and Load earlier pagination", () => {
    mockState.failoverPage = { ...demoFailoverHistory, hasMore: true };
    const nav = { navigate: vi.fn() } as unknown as Parameters<typeof FailoverHistoryScreen>[0]["navigation"];
    const route = {
      key: "FailoverHistory",
      name: "FailoverHistory",
    } as unknown as Parameters<typeof FailoverHistoryScreen>[0]["route"];
    const html = renderToStaticMarkup(<FailoverHistoryScreen navigation={nav} route={route} />);

    expect(html).toContain("All pools");
    expect(html).toContain("All outcomes");
    expect(html).toContain("Relinked");
    expect(html).toContain("Exhausted");
    expect(html).toContain("Today");
    expect(html).toContain("Yesterday");
    expect(html).toContain("Relinked transcript");
    expect(html).toContain("Pool exhausted");
    expect(html).toContain("Home Claude · Home (PC) · Room #1");
    expect(html).toContain("Load earlier events");

    const emptyTimeline = renderToStaticMarkup(<FailoverTimeline events={[]} emptyMessage="Quiet here" />);
    expect(emptyTimeline).toContain("Quiet here");
  });
});
