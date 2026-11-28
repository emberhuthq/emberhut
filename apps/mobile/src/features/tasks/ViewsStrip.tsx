import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View, type ScrollViewInstance } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import type { TaskView } from "@/api";
import { useTheme } from "@/theme";
import { PickChip } from "@/ui";

/**
 * The views strip under the search: All, the built-in smart views, then the pinned saved ones, each with its count. The
 * picked one is filled and scrolled into view; its right edge fades into the screen. A long press on a saved view
 * offers Rename, Unpin and Delete.
 */
export function ViewsStrip({
  views,
  all,
  picked,
  onPick,
  onMenu,
}: {
  views: readonly TaskView[];
  /** All's count: the open tasks. */
  all: number;
  picked: string | null;
  onPick: (view: TaskView | null) => void;
  onMenu: (view: TaskView) => void;
}) {
  const { colors, spacing } = useTheme();
  const scroll = useRef<ScrollViewInstance>(null);
  const places = useRef(new Map<string, { x: number; width: number }>());
  const width = useRef(0);
  const [height, setHeight] = useState(0);
  const key = picked ?? "";
  useEffect(() => {
    const place = places.current.get(key);
    if (place) scroll.current?.scrollTo({ x: Math.max(0, place.x - (width.current - place.width) / 2), animated: true });
  }, [key]);
  const chip = (id: string, view: TaskView | null) => (
    <View
      key={id}
      onLayout={(e) => {
        places.current.set(id, { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width });
        if (id === key && e.nativeEvent.layout.x > width.current - 40)
          scroll.current?.scrollTo({ x: e.nativeEvent.layout.x - spacing.lg, animated: false });
      }}
    >
      <PickChip
        label={view?.name ?? "All"}
        count={view?.count ?? all}
        selected={id === key}
        icon={view && !view.builtin ? "bookmark-outline" : undefined}
        onPress={() => onPick(view)}
        onLongPress={view && !view.builtin ? () => onMenu(view) : undefined}
        accessibilityLabel={`${view?.name ?? "All tasks"}, ${view?.count ?? all}`}
        accessibilityHint={view && !view.builtin ? "Long-press to rename, unpin or delete" : undefined}
      />
    </View>
  );
  return (
    <View
      onLayout={(e) => {
        width.current = e.nativeEvent.layout.width;
        setHeight(e.nativeEvent.layout.height);
      }}
      style={{ marginHorizontal: -spacing.lg }}
    >
      <ScrollView
        ref={scroll}
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        accessibilityLabel="Views"
        contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.lg }}
      >
        {chip("", null)}
        {views.map((v) => chip(v.id, v))}
      </ScrollView>
      {height > 0 ? (
        <Svg pointerEvents="none" width={40} height={height} style={styles.fade}>
          <Defs>
            <LinearGradient id="fade" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={colors.background} stopOpacity={0} />
              <Stop offset="1" stopColor={colors.background} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width={40} height={height} fill="url(#fade)" />
        </Svg>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fade: { position: "absolute", right: 0, top: 0 },
});
