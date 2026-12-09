import { useState } from "react";
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { TaskArtifact } from "@/api";
import { Video } from "@/features/files/FileScreen";
import { ServerImage } from "@/features/files/ServerImage";
import { useTheme } from "@/theme";
import { Icon, Text } from "@/ui";
import { mediaKind } from "./threadState";

const isVideo = (a: TaskArtifact) => mediaKind(a) === "video";
const label = (a: TaskArtifact) => a.caption?.trim() || a.name;

/** A picture, or a video's poster with a play badge (a dark frame when it has none). */
function Still({ item, width, height, radius }: { item: TaskArtifact; width: number | "100%"; height: number; radius: number }) {
  const video = isVideo(item);
  const still = video ? item.thumb : (item.thumb ?? item.url);
  return (
    <View style={{ width, height, borderRadius: radius, overflow: "hidden", backgroundColor: "#000000" }}>
      {still ? <ServerImage path={still} style={StyleSheet.absoluteFill} resizeMode={video ? "cover" : "contain"} /> : null}
      {video ? (
        <View testID="thread-media-play" style={[StyleSheet.absoluteFill, styles.center]}>
          <View style={[styles.badge, { width: height > 80 ? 52 : 26, height: height > 80 ? 52 : 26 }]}>
            <Icon name="play" size={height > 80 ? 24 : 13} color="#FFFFFF" />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * A task's pictures and videos as a gallery: one featured (tap it for fullscreen), a filmstrip to switch, and a fullscreen
 * viewer to swipe through them all, where a video plays.
 */
export function MediaGallery({ items }: { items: readonly TaskArtifact[] }) {
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  return (
    <MediaGalleryView
      items={items}
      index={index}
      open={open}
      onIndex={setIndex}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
    />
  );
}

/** The gallery as drawn for an index, and whether the fullscreen viewer is open. */
export function MediaGalleryView({
  items,
  index,
  open,
  onIndex,
  onOpen,
  onClose,
}: {
  items: readonly TaskArtifact[];
  index: number;
  open: boolean;
  onIndex: (i: number) => void;
  onOpen: () => void;
  onClose: () => void;
}) {
  const { colors, radius, spacing } = useTheme();
  if (items.length === 0) return null;
  const at = Math.min(index, items.length - 1);
  const item = items[at]!;
  const videos = items.filter(isVideo).length;
  const count = [
    items.length - videos ? `${items.length - videos} ${items.length - videos === 1 ? "image" : "images"}` : "",
    videos ? `${videos} ${videos === 1 ? "video" : "videos"}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View testID="thread-media-gallery" style={{ gap: spacing.sm }}>
      <View style={styles.row}>
        <Text variant="footnote" weight="600" tone="secondary" style={styles.flex}>
          Media
        </Text>
        <Text variant="footnote" tone="tertiary">
          {count}
        </Text>
      </View>
      <Pressable
        testID="thread-media-stage"
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`${isVideo(item) ? "Play" : "Open"} ${label(item)} fullscreen`}
      >
        <Still item={item} width="100%" height={220} radius={radius.lg} />
      </Pressable>
      <View style={[styles.row, { gap: spacing.sm }]}>
        <Text variant="callout" weight="600" numberOfLines={1} style={styles.flex}>
          {label(item)}
        </Text>
        <Text testID="thread-media-counter" variant="footnote" tone="tertiary">
          {`${at + 1} / ${items.length}`}
        </Text>
      </View>
      {items.length > 1 ? (
        <ScrollView
          testID="thread-media-filmstrip"
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: spacing.sm }}
        >
          {items.map((a, i) => (
            <Pressable
              key={a.id}
              testID={`thread-media-thumb-${a.id}`}
              onPress={() => onIndex(i)}
              accessibilityRole="button"
              accessibilityLabel={`Show ${label(a)}`}
              accessibilityState={{ selected: i === at }}
              style={{ borderRadius: radius.md, borderWidth: 2, borderColor: i === at ? colors.focal : "transparent" }}
            >
              <Still item={a} width={84} height={56} radius={radius.sm} />
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {open ? <MediaViewer items={items} index={at} onIndex={onIndex} onClose={onClose} /> : null}
    </View>
  );
}

/** Fullscreen: swipe between the pictures and videos; the one in view plays when it's a video. */
export function MediaViewer({
  items,
  index,
  onIndex,
  onClose,
}: {
  items: readonly TaskArtifact[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const item = items[index]!;
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]}>
      <View testID="thread-media-viewer" style={[styles.viewer, { paddingTop: insets.top }]}>
        <View style={[styles.row, styles.viewerBar]}>
          <Text variant="callout" weight="600" numberOfLines={1} style={[styles.flex, { color: "#FFFFFF" }]}>
            {label(item)}
          </Text>
          <Text variant="footnote" style={{ color: "#FFFFFFB3" }}>
            {`${index + 1} / ${items.length}`}
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10}>
            <Icon name="close" size={26} color="#FFFFFF" />
          </Pressable>
        </View>
        <FlatList
          data={items as TaskArtifact[]}
          keyExtractor={(a) => String(a.id)}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={index}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          onMomentumScrollEnd={(e) => onIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
          renderItem={({ item: a, index: i }) => (
            <View style={{ width, height: height - insets.top - 64 }}>
              {isVideo(a) && i === index ? (
                <Video path={a.url} />
              ) : isVideo(a) ? (
                <Still item={a} width={width} height={height - insets.top - 64} radius={0} />
              ) : (
                <ServerImage path={a.url} style={styles.fill} resizeMode="contain" accessibilityLabel={label(a)} />
              )}
            </View>
          )}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  flex: { flex: 1 },
  fill: { flex: 1 },
  center: { alignItems: "center", justifyContent: "center" },
  badge: { borderRadius: 999, backgroundColor: "#000000B3", alignItems: "center", justifyContent: "center" },
  viewer: { flex: 1, backgroundColor: "#000000" },
  viewerBar: { gap: 12, paddingHorizontal: 16, height: 64 },
});
