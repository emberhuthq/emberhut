import { StyleSheet, View } from "react-native";
import { useTheme } from "@/theme";
import { Text } from "./Text";

/** The product's stage beside the app's version (`Alpha`): small and calm, outlined in the secondary ink, never the accent. */
export function StageTag({ word }: { word: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.tag, { borderColor: colors.textSecondary }]} accessibilityLabel={word}>
      <Text tone="secondary" weight="500" style={styles.word}>
        {word}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 5 },
  word: { fontSize: 11, lineHeight: 15, fontVariant: ["small-caps"] },
});
