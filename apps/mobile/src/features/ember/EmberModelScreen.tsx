import { View } from "react-native";
import { inBackground } from "@/log";
import { useChooseModel, useEmberModel } from "@/state/queries";
import { useProviderBadges } from "@/features/providers/useProviderBadges";
import { useTheme } from "@/theme";
import { Button, ErrorState, ListRow, Loading, Screen, Section, Text, usePullRefresh } from "@/ui";
import { changeFor, defaultRows, ownRooms, type ModelRow } from "./model";
import { ModelRows } from "./ModelRows";

/**
 * Your ember's model: the one that thinks in every room without its own, then the rooms that chose their own, each
 * with "Use default". A room picks its own from the model chip in its header.
 */
export function EmberModelScreen() {
  const { spacing } = useTheme();
  const model = useEmberModel();
  const choose = useChooseModel();
  const badges = useProviderBadges();
  const pull = usePullRefresh(model.refetch);
  if (model.isPending) return <Loading />;
  if (model.isError)
    return <ErrorState message={model.error.message} onRetry={() => inBackground(model.refetch(), "EmberModel: refetch")} />;
  const own = ownRooms(model.data);
  const pick = (row: ModelRow) => {
    const change = changeFor(row);
    if (change) choose.mutate(change);
  };
  return (
    <Screen scroll {...pull}>
      <View style={{ gap: spacing.lg }}>
        <Section title="Every room" subtitle="Thinks in each room without a model of its own. A change answers from the next message.">
          <ModelRows
            key="default"
            rows={defaultRows(model.data)}
            onChoose={pick}
            busy={choose.isPending}
            badgeFor={(row) => (row.choice ? badges.forModel(row.choice.model, row.choice.provider) : undefined)}
          />
        </Section>
        {choose.isError ? (
          <Text variant="footnote" tone="danger">
            {choose.error.message}
          </Text>
        ) : null}
        <Section title="Rooms with their own" footer="A room picks its own from the model under its name, at the top of its chat.">
          {own.length === 0 ? (
            <ListRow key="none" title="None" subtitle={`Every room uses ${model.data.label}`} />
          ) : (
            own.map((room) => (
              <ListRow
                key={room.room}
                icon="pin-outline"
                title={room.name}
                subtitle={room.label}
                trailing={
                  <Button
                    label="Use default"
                    variant="plain"
                    disabled={choose.isPending}
                    accessibilityLabel={`${room.name}: use the default, ${model.data.label}`}
                    onPress={() => choose.mutate({ room: room.room, choice: null })}
                  />
                }
              />
            ))
          )}
        </Section>
      </View>
    </Screen>
  );
}
