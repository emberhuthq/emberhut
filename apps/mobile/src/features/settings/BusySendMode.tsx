import { View } from "react-native";
import type { BusySendMode } from "@/api";
import { useApplySettings, useOpenSecondState } from "@/state/queries";
import { useTheme } from "@/theme";
import { Section, Segmented } from "@/ui";

const options: readonly { value: BusySendMode; label: string }[] = [
  { value: "queue", label: "Queue" },
  { value: "interrupt", label: "Interrupt" },
];

/** Configures whether sending a message while working queues behind the turn or interrupts it. */
export function BusySendModeSection() {
  const { spacing } = useTheme();
  const state = useOpenSecondState();
  const apply = useApplySettings();
  const mode: BusySendMode = state.data?.busySendMode ?? "queue";
  const footer = apply.error
    ? `Not saved: ${apply.error.message}`
    : mode === "interrupt"
      ? "Cleanly stop the current reply and start your new message right away. Syncs across devices."
      : "Queue messages in order until the current reply finishes. Syncs across devices.";

  return (
    <Section title="Sending while working" footer={footer}>
      <View style={{ padding: spacing.md }}>
        <Segmented
          options={options}
          value={mode}
          onChange={(next) => apply.mutate({ busySendMode: next })}
          accessibilityLabel="Sending while working"
        />
      </View>
    </Section>
  );
}
