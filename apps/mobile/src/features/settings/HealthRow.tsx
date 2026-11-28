import { Linking } from "react-native";
import { why } from "@/health/sharing";
import { inBackground } from "@/log";
import { healthStore } from "@/services";
import { useHealth } from "@/state/hooks";
import { ListRow, Toggle } from "@/ui";
import { healthLine } from "./healthLine";

/** Share Health: whether this phone's daily Health summaries go to your ember, and when they last did. */
export function HealthRow() {
  const available = useHealth((s) => s.available);
  const on = useHealth((s) => s.on);
  const sending = useHealth((s) => s.sending);
  const sentAt = useHealth((s) => s.sentAt);
  const error = useHealth((s) => s.error);
  if (!available) return null;
  const toggle = (next: boolean) => {
    const health = healthStore.getState();
    inBackground(next ? health.turnOn() : health.turnOff(), "HealthRow: toggle");
  };
  // Health never shows its sheet twice: once it was answered, access changes in the Health app, which the row opens.
  const blocked = on && error === why.empty;
  return (
    <ListRow
      icon="heart-outline"
      title="Share Health"
      subtitle={healthLine(on, sending, sentAt, error)}
      onPress={blocked ? () => inBackground(Linking.openURL("x-apple-health://"), "HealthRow: openHealth") : undefined}
      trailing={<Toggle value={on} onChange={toggle} label="Share Health with your ember" />}
    />
  );
}
