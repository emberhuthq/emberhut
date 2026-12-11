import { useState } from "react";
import { ScrollView, View } from "react-native";
import type { ContinuationOutcome, FailoverEventView } from "@/api";
import { inBackground } from "@/log";
import type { RootScreenProps } from "@/navigation/types";
import { useFailoverHistory, usePools, useProviders } from "@/state/queries";
import { useTheme } from "@/theme";
import { Button, ErrorState, Loading, PickChip, Screen, Text, usePullRefresh } from "@/ui";
import { FailoverTimeline } from "./FailoverTimeline";
import { filterFailoverEvents } from "./failover";
import { readError } from "./list";

const OUTCOME_FILTERS: readonly { value: ContinuationOutcome | "all"; label: string }[] = [
  { value: "all", label: "All outcomes" },
  { value: "relinked", label: "Relinked" },
  { value: "resumed_shared", label: "Resumed" },
  { value: "started_afresh", label: "Fresh" },
  { value: "exhausted", label: "Exhausted" },
  { value: "manual_reset", label: "Reset" },
];

const PAGE_SIZE = 30;

/**
 * Full failover history timeline across pools and provider instances, with pool/outcome/instance
 * filter chips, pull-to-refresh, and incremental earlier-page loading.
 */
export function FailoverHistoryScreen({ navigation, route }: RootScreenProps<"FailoverHistory">) {
  const { spacing } = useTheme();
  const [poolFilter, setPoolFilter] = useState<string | undefined>(route.params?.pool);
  const [instanceFilter, setInstanceFilter] = useState<string | undefined>(route.params?.instance);
  const [outcomeFilter, setOutcomeFilter] = useState<ContinuationOutcome | "all">("all");
  const [limit, setLimit] = useState(PAGE_SIZE);

  const pools = usePools();
  const providers = useProviders();
  const history = useFailoverHistory({
    ...(poolFilter ? { pool: poolFilter } : {}),
    ...(instanceFilter ? { instance: instanceFilter } : {}),
    limit,
  });

  const pull = usePullRefresh(() => Promise.all([history.refetch(), pools.refetch()]));

  if (history.isPending) return <Loading />;
  if (history.isError) {
    return <ErrorState message={readError(history.error)} onRetry={() => inBackground(history.refetch(), "FailoverHistory: refetch")} />;
  }

  const allPools = pools.data?.pools ?? [];
  const instances = providers.data?.instances ?? [];
  const filteredEvents: FailoverEventView[] = filterFailoverEvents(history.data.events, {
    pool: poolFilter,
    instance: instanceFilter,
    ...(outcomeFilter !== "all" ? { outcome: outcomeFilter } : {}),
  });

  return (
    <Screen scroll {...pull}>
      <View style={{ gap: spacing.md }}>
        {allPools.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.xs }}>
            <PickChip
              key="pool-all"
              label="All pools"
              selected={!poolFilter}
              accessibilityLabel="Filter all pools"
              onPress={() => {
                setPoolFilter(undefined);
                setLimit(PAGE_SIZE);
              }}
            />
            {allPools.map((pool) => (
              <PickChip
                key={pool.id}
                label={pool.label}
                selected={poolFilter === pool.id}
                accessibilityLabel={`Filter pool ${pool.label}`}
                onPress={() => {
                  setPoolFilter(pool.id);
                  setLimit(PAGE_SIZE);
                }}
              />
            ))}
          </ScrollView>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.xs }}>
          {OUTCOME_FILTERS.map((opt) => (
            <PickChip
              key={opt.value}
              label={opt.label}
              selected={outcomeFilter === opt.value}
              accessibilityLabel={`Filter outcome ${opt.label}`}
              onPress={() => setOutcomeFilter(opt.value)}
            />
          ))}
        </ScrollView>

        {instanceFilter ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs }}>
            <Text variant="caption" tone="secondary">
              Filtered to provider:
            </Text>
            <PickChip
              label={`${instanceFilter} ×`}
              selected
              accessibilityLabel={`Clear provider filter ${instanceFilter}`}
              onPress={() => {
                setInstanceFilter(undefined);
                setLimit(PAGE_SIZE);
              }}
            />
          </View>
        ) : null}

        <FailoverTimeline
          events={filteredEvents}
          pools={allPools}
          instances={instances}
          onPressEvent={(event) => {
            if (event.poolId) navigation.navigate("PoolEditor", { id: event.poolId });
          }}
        />

        {history.data.hasMore ? (
          <Button label="Load earlier events" variant="secondary" block onPress={() => setLimit((prev) => prev + PAGE_SIZE)} />
        ) : null}
      </View>
    </Screen>
  );
}
