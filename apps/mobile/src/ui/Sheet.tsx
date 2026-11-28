import type { ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { minTap, useTheme } from "@/theme";
import { Text } from "./Text";

export interface SheetButton {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Bold: the sheet's main action. */
  strong?: boolean;
}

export interface SheetProps {
  visible: boolean;
  title: string;
  /** A tap outside, the back button or a swipe: what Cancel does. */
  onClose: () => void;
  /** The header's left and right buttons ("Clear", "Save"). */
  left?: SheetButton;
  right?: SheetButton;
  /** Under the content, above the home indicator: the sheet's buttons. */
  footer?: ReactNode;
  /** Of the screen's height, at most. */
  maxHeight?: number;
  children: ReactNode;
}

/**
 * A sheet from the bottom of the screen with a header (a button, the title, a button), its content and a footer; a tap
 * outside closes it. The keyboard pushes it up, so a text box in it stays in view.
 */
export function Sheet({ visible, title, onClose, left, right, footer, maxHeight = 0.88, children }: SheetProps) {
  const { colors, radius, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const button = (b: SheetButton | undefined, align: "left" | "right") =>
    b ? (
      <Pressable
        onPress={b.onPress}
        disabled={b.disabled}
        accessibilityRole="button"
        accessibilityState={{ disabled: b.disabled === true }}
        hitSlop={8}
        style={[styles.headerButton, { alignItems: align === "left" ? "flex-start" : "flex-end", opacity: b.disabled ? 0.4 : 1 }]}
      >
        <Text tone="accent" weight={b.strong ? "600" : "400"} numberOfLines={1}>
          {b.label}
        </Text>
      </Pressable>
    ) : (
      <View style={styles.headerButton} />
    );
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button" />
        <View
          accessibilityViewIsModal
          style={{
            maxHeight: height * maxHeight,
            backgroundColor: colors.background,
            borderTopLeftRadius: radius.lg,
            borderTopRightRadius: radius.lg,
            paddingBottom: insets.bottom + spacing.sm,
          }}
        >
          <View style={[styles.handle, { backgroundColor: colors.border, marginTop: spacing.sm }]} />
          <View style={[styles.header, { paddingHorizontal: spacing.lg, gap: spacing.sm }]}>
            {button(left, "left")}
            <Text variant="headline" accessibilityRole="header" numberOfLines={1} style={styles.title}>
              {title}
            </Text>
            {button(right, "right")}
          </View>
          <View style={styles.body}>{children}</View>
          {footer ? <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm }}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  handle: { alignSelf: "center", width: 36, height: 5, borderRadius: 3 },
  header: { minHeight: minTap + 8, flexDirection: "row", alignItems: "center" },
  headerButton: { flex: 1, minHeight: minTap, justifyContent: "center" },
  title: { flex: 2, textAlign: "center" },
  body: { flexShrink: 1 },
});
