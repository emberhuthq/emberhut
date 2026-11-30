import { memo, useCallback, useMemo, useRef, type ReactNode } from "react";
import { Linking, View, type TextStyle } from "react-native";
import { inBackground } from "@/log";
import { useTheme, type TypeVariant } from "@/theme";
import { BlockView, Inline } from "./Markdown";
import { parseBlocks, type Block } from "./markdownParse";
import { balanceStreamingTail, findLastSafeBoundary } from "./streamingMarkdownParse";

export { balanceStreamingTail, findLastSafeBoundary };

export interface StreamingMarkdownProps {
  text: string;
  variant?: TypeVariant;
  color?: string;
  split?: boolean;
  breaks?: boolean;
  taskRefs?: boolean;
  onLink?: (url: string) => void;
  image?: (url: string, alt: string) => ReactNode;
  selectable?: boolean;
}

const SealedBlock = memo(function SealedBlock({
  block,
  inline,
  color,
  variant,
  image,
}: {
  block: Block;
  inline: (text: string, style?: TextStyle) => ReactNode;
  color: string;
  variant: TypeVariant;
  image?: (url: string, alt: string) => ReactNode;
}) {
  return <BlockView block={block} inline={inline} color={color} variant={variant} image={image} />;
});

/**
 * Split-block streaming markdown: seals completed `\n\n` blocks into memoized static chunks
 * and only re-parses the active trailing block with unclosed fences/delimiters auto-balanced.
 */
export const StreamingMarkdown = memo(function StreamingMarkdown({
  text,
  variant = "body",
  color,
  split = true,
  breaks = false,
  taskRefs = false,
  onLink = (url) => inBackground(Linking.openURL(url), "StreamingMarkdown: openURL"),
  image,
  selectable = false,
}: StreamingMarkdownProps) {
  const theme = useTheme();
  const sealRef = useRef<{ sealedLen: number; sealedBlocks: Block[]; lastText: string; split: boolean; breaks: boolean }>({
    sealedLen: 0,
    sealedBlocks: [],
    lastText: "",
    split,
    breaks,
  });

  const { sealedBlocks, tailBlocks } = useMemo(() => {
    const trimmed = text.trim();
    if (trimmed === "") {
      sealRef.current = { sealedLen: 0, sealedBlocks: [], lastText: "", split, breaks };
      return { sealedBlocks: [] as Block[], tailBlocks: [] as Block[] };
    }
    const cache = sealRef.current;
    const prefixOk =
      cache.split === split &&
      cache.breaks === breaks &&
      cache.sealedLen <= trimmed.length &&
      trimmed.slice(0, cache.sealedLen) === cache.lastText.slice(0, cache.sealedLen);
    if (!prefixOk) {
      cache.sealedLen = 0;
      cache.sealedBlocks = [];
      cache.split = split;
      cache.breaks = breaks;
    }

    const unsealed = trimmed.slice(cache.sealedLen);
    const boundary = findLastSafeBoundary(unsealed);
    if (boundary !== null && boundary > 0) {
      const newlySealed = unsealed.slice(0, boundary);
      cache.sealedBlocks = [...cache.sealedBlocks, ...parseBlocks(newlySealed, { split, breaks })];
      cache.sealedLen += boundary;
    }
    cache.lastText = trimmed;

    const tail = trimmed.slice(cache.sealedLen).replace(/^\n+/, "");
    const nextTail = tail === "" ? [] : parseBlocks(balanceStreamingTail(tail), { split, breaks });
    return { sealedBlocks: cache.sealedBlocks, tailBlocks: nextTail };
  }, [text, split, breaks]);

  const ink = color ?? theme.colors.text;
  const linkColor = color ?? theme.colors.accent;
  const inline = useCallback(
    (s: string, style?: TextStyle) => (
      <Inline
        text={s}
        taskRefs={taskRefs}
        color={ink}
        linkColor={linkColor}
        variant={variant}
        onLink={onLink}
        selectable={selectable}
        style={style}
      />
    ),
    [taskRefs, ink, linkColor, variant, onLink, selectable],
  );

  return (
    <View style={{ gap: theme.spacing.sm }}>
      {sealedBlocks.map((block, i) => (
        <SealedBlock key={`s-${i}`} block={block} inline={inline} color={ink} variant={variant} image={image} />
      ))}
      {tailBlocks.map((block, i) => (
        <BlockView key={`t-${i}`} block={block} inline={inline} color={ink} variant={variant} image={image} />
      ))}
    </View>
  );
});
