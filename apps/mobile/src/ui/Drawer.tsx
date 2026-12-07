import { useEffect, useState, type ReactNode } from "react";
import { Animated, Easing, Modal, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { drawerWidthFor, shellChrome, useTheme } from "@/theme";

export interface DrawerProps {
  visible: boolean;
  /** A tap on the scrim, the back button, or a row that navigates. */
  onClose: () => void;
  accessibilityLabel?: string;
  children: ReactNode;
}

/**
 * The phone's navigation drawer: 288px from the left edge over a black/80 scrim, in 500ms and out in 300ms. Its
 * surface is the theme's solid tone, with no blur on any platform, and only a hairline on its open edge.
 */
export function Drawer({ visible, onClose, accessibilityLabel = "Navigation", children }: DrawerProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const width = drawerWidthFor(screenWidth);
  const [progress] = useState(() => new Animated.Value(0));
  const [mounted, setMounted] = useState(visible);
  // Opening mounts the modal at once; closing keeps it until the slide out has finished.
  if (visible && !mounted) setMounted(true);

  useEffect(() => {
    if (visible) {
      Animated.timing(progress, {
        toValue: 1,
        duration: shellChrome.drawerInMs,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }).start();
    } else {
      Animated.timing(progress, {
        toValue: 0,
        duration: shellChrome.drawerOutMs,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setMounted(false);
      });
    }
  }, [progress, visible]);

  const translateX = progress.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] });

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: shellChrome.drawerScrim, opacity: progress }]}>
          <Pressable style={styles.fill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close navigation" />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          accessibilityLabel={accessibilityLabel}
          style={[
            styles.panel,
            {
              width,
              paddingTop: insets.top,
              paddingBottom: insets.bottom,
              backgroundColor: colors.surface,
              borderRightColor: colors.border,
              transform: [{ translateX }],
            },
          ]}
        >
          {children}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  panel: { position: "absolute", top: 0, bottom: 0, left: 0, borderRightWidth: StyleSheet.hairlineWidth },
});
