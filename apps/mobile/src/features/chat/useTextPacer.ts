import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "react-native-reanimated";

const MIN_DT_MS = 4;
const MAX_DT_MS = 50;
const INITIAL_DT_MS = 16;
const BASE_CHARS_PER_SEC = 96;
const CATCH_UP_GAIN = 6.5;

export interface TextPacerResult {
  visibleText: string;
  isCatchingUp: boolean;
}

/**
 * Adaptive 60fps text reveal hook: smooths bursty SSE chunks into steady frame-paced reveals,
 * speeding up automatically when buffered backlog grows, and snapping immediately under Reduce Motion.
 */
export function useTextPacer(turnId: number | null | undefined, targetText: string): TextPacerResult {
  const reducedMotion = useReducedMotion();
  const [pacer, setPacer] = useState<{
    turnId: number | null | undefined;
    target: string;
    shown: number;
  }>(() => ({
    turnId,
    target: targetText,
    shown: reducedMotion ? targetText.length : 0,
  }));

  const prefixMatches =
    pacer.turnId === turnId && pacer.shown <= targetText.length && pacer.target.slice(0, pacer.shown) === targetText.slice(0, pacer.shown);
  const activeShown = reducedMotion ? targetText.length : prefixMatches ? pacer.shown : 0;

  if (pacer.turnId !== turnId || pacer.target !== targetText || pacer.shown !== activeShown) {
    setPacer({ turnId, target: targetText, shown: activeShown });
  }

  const done = reducedMotion || activeShown >= targetText.length;

  const stateRef = useRef<{ turnId: number | null | undefined; targetText: string; shown: number }>({
    turnId,
    targetText,
    shown: activeShown,
  });

  useEffect(() => {
    stateRef.current.turnId = turnId;
    stateRef.current.targetText = targetText;
    if (activeShown === 0 || activeShown > stateRef.current.shown || stateRef.current.shown > targetText.length) {
      stateRef.current.shown = activeShown;
    }
  }, [turnId, targetText, activeShown]);

  useEffect(() => {
    if (done) return;
    let rafId = 0;
    let prevTime: number | null = null;

    const step = (now: number) => {
      const { turnId: liveTurn, targetText: liveTarget, shown: current } = stateRef.current;
      if (current >= liveTarget.length) return;
      const dtMs = prevTime === null ? INITIAL_DT_MS : Math.min(MAX_DT_MS, Math.max(MIN_DT_MS, now - prevTime));
      prevTime = now;

      const remaining = liveTarget.length - current;
      const rate = BASE_CHARS_PER_SEC + remaining * CATCH_UP_GAIN;
      const chars = Math.max(1, Math.ceil((rate * dtMs) / 1000));
      let next = Math.min(liveTarget.length, current + chars);

      // Avoid splitting a surrogate pair.
      if (next > 0) {
        const code = liveTarget.charCodeAt(next - 1);
        if (code >= 0xd800 && code <= 0xdbff && next < liveTarget.length) {
          next += 1;
        }
      }

      stateRef.current.shown = next;
      setPacer((prev) => (prev.turnId === liveTurn ? { ...prev, shown: Math.min(next, prev.target.length) } : prev));

      if (next < liveTarget.length) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [done, turnId]);

  return {
    visibleText: targetText.slice(0, activeShown),
    isCatchingUp: !done,
  };
}
