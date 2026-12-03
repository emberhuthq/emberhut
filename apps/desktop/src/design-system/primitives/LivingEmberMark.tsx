import { useId } from "react";
import { useTheme } from "../theme/ThemeProvider.tsx";
import type { EmberTintId } from "../theme/types.ts";
import { cn } from "../utils/cn.ts";

export type EmberMarkState = "idle" | "working" | "offDuty";

export interface LivingEmberMarkProps {
  size?: number;
  tint?: EmberTintId;
  state?: EmberMarkState;
  reducedMotion?: boolean;
  alt?: string;
  className?: string;
}

interface EmberPaletteStops {
  glowCenter: string;
  glowOuter: string;
  stop0: string;
  stop30: string;
  stop62: string;
  stop88: string;
  stop100: string;
  crustTop: string;
  crustBottom: string;
  rimStroke: string;
  emberCrack: string;
  cheek: string;
}

const TINT_PALETTES: Record<string, EmberPaletteStops> = {
  ember: {
    glowCenter: "rgba(255, 179, 92, 0.58)",
    glowOuter: "rgba(255, 138, 61, 0)",
    stop0: "#FFE4A0",
    stop30: "#FFB24E",
    stop62: "#FB7E2E",
    stop88: "#E0501E",
    stop100: "#C23C16",
    crustTop: "#4A403B",
    crustBottom: "#231D1B",
    rimStroke: "#FFC870",
    emberCrack: "#FF9A48",
    cheek: "#E2453A",
  },
  amber: {
    glowCenter: "rgba(255, 212, 138, 0.58)",
    glowOuter: "rgba(232, 146, 45, 0)",
    stop0: "#FFF1B8",
    stop30: "#FFD06B",
    stop62: "#F59E2D",
    stop88: "#D46E14",
    stop100: "#A84E0D",
    crustTop: "#493E33",
    crustBottom: "#241D17",
    rimStroke: "#FFE08A",
    emberCrack: "#FFB84D",
    cheek: "#E86A38",
  },
  coral: {
    glowCenter: "rgba(255, 181, 167, 0.58)",
    glowOuter: "rgba(240, 106, 94, 0)",
    stop0: "#FFE6DE",
    stop30: "#FFA899",
    stop62: "#F06A5E",
    stop88: "#CF433E",
    stop100: "#A62A2D",
    crustTop: "#4A3A3A",
    crustBottom: "#24191A",
    rimStroke: "#FFC0B5",
    emberCrack: "#FF8B7E",
    cheek: "#F24957",
  },
  blue: {
    glowCenter: "rgba(147, 197, 253, 0.6)",
    glowOuter: "rgba(59, 130, 246, 0)",
    stop0: "#E0F2FE",
    stop30: "#7DD3FC",
    stop62: "#3B82F6",
    stop88: "#1D4ED8",
    stop100: "#1E3A8A",
    crustTop: "#334155",
    crustBottom: "#172030",
    rimStroke: "#93C5FD",
    emberCrack: "#60A5FA",
    cheek: "#38BDF8",
  },
};

const EMBER_SHAPE =
  "M-70.07,28.96 Q-76,18.24 -73.72,5.47 L-70.68,-11.55 Q-68.4,-24.32 -59.74,-33.67 L-48.18,-46.13 Q-39.52,-55.48 -26.3,-57.76 L-8.66,-60.8 Q4.56,-63.08 17.33,-60.34 L34.35,-56.7 Q47.12,-53.96 54.64,-44.61 L64.68,-32.15 Q72.2,-22.8 73.8,-9.8 L75.92,7.52 Q77.52,20.52 70.91,30.55 L62.09,43.93 Q55.48,53.96 38.84,56.01 L16.64,58.75 Q0,60.8 -16.87,58.75 L-39.37,56.01 Q-56.24,53.96 -62.17,43.24 Z";

/** Brand emblem matching Desktop and Mobile across all four ember tints (`ember`, `amber`, `coral`, `blue`). */
export function LivingEmberMark({ size = 24, tint, state = "idle", reducedMotion: reducedProp, alt, className }: LivingEmberMarkProps) {
  const uid = useId().replace(/:/g, "");
  const theme = useTheme();
  const activeTint = tint ?? theme.choice.emberTint ?? "ember";
  const palette = TINT_PALETTES[activeTint] ?? TINT_PALETTES.ember!;
  const reducedMotion = reducedProp ?? theme.reducedMotion;

  const working = state === "working";
  const offDuty = state === "offDuty";

  const bodyGradId = `eb-body-${uid}`;
  const crustGradId = `eb-crust-${uid}`;
  const clipId = `eb-clip-${uid}`;

  return (
    <span
      role={alt ? "img" : undefined}
      aria-label={alt}
      aria-hidden={alt ? undefined : true}
      data-ember-state={state}
      data-ember-tint={activeTint}
      style={{ width: `${size}px`, height: `${size}px` }}
      className={cn("relative inline-flex shrink-0 select-none items-center justify-center", offDuty && "opacity-55 grayscale", className)}
    >
      {working && (
        <span
          aria-hidden="true"
          style={{
            background: `radial-gradient(closest-side, ${palette.glowCenter}, ${palette.glowOuter} 100%)`,
          }}
          className={cn("pointer-events-none absolute -inset-[28%] rounded-full", !reducedMotion && "eh-ember-glow-working")}
        />
      )}
      <svg
        viewBox="0 0 200 200"
        width={size}
        height={size}
        className={cn(
          "relative block h-full w-full",
          !offDuty && !reducedMotion && (working ? "eh-ember-body-working" : "eh-ember-body-idle"),
        )}
      >
        <defs>
          <radialGradient id={bodyGradId} gradientUnits="userSpaceOnUse" cx="0" cy="3.8" r="82.08">
            <stop offset="0" stopColor={palette.stop0} />
            <stop offset="0.3" stopColor={palette.stop30} />
            <stop offset="0.62" stopColor={palette.stop62} />
            <stop offset="0.88" stopColor={palette.stop88} />
            <stop offset="1" stopColor={palette.stop100} />
          </radialGradient>
          <linearGradient id={crustGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={palette.crustTop} />
            <stop offset="1" stopColor={palette.crustBottom} />
          </linearGradient>
          <clipPath id={clipId}>
            <path d={EMBER_SHAPE} transform="translate(100,100.76)" />
          </clipPath>
        </defs>

        <path
          d={EMBER_SHAPE}
          transform="translate(100,100.76)"
          fill="#F6E6D2"
          stroke="#F6E6D2"
          strokeWidth="17.48"
          strokeLinejoin="round"
        />
        <path d={EMBER_SHAPE} transform="translate(100,100.76)" fill={`url(#${bodyGradId})`} />

        <g clipPath={`url(#${clipId})`}>
          <path d="M16.4,88.6 L34.64,81 L42.24,64.28 L58.96,56.68 L66.56,41.48 L77.2,24.76 L16.4,24.76 Z" fill={`url(#${crustGradId})`} />
          <path
            d="M16.4,88.6 L34.64,81 L42.24,64.28 L58.96,56.68 L66.56,41.48 L77.2,24.76 L16.4,24.76 Z"
            fill="none"
            stroke={palette.rimStroke}
            strokeWidth="3.42"
            strokeLinejoin="round"
          />
          <path
            d="M107.6,24.76 L112.16,47.56 L131.92,53.64 L141.04,67.32 L160.8,70.36 L168.4,88.6 L183.6,91.64 L183.6,24.76 Z"
            fill={`url(#${crustGradId})`}
          />
          <path
            d="M107.6,24.76 L112.16,47.56 L131.92,53.64 L141.04,67.32 L160.8,70.36 L168.4,88.6 L183.6,91.64 L183.6,24.76 Z"
            fill="none"
            stroke={palette.rimStroke}
            strokeWidth="3.42"
            strokeLinejoin="round"
          />
          <path
            d="M8.8,136.48 L45.28,138.76 L77.2,131.92 L112.16,138 L145.6,131.92 L191.2,136.48 V191.96 H8.8 Z"
            fill={`url(#${crustGradId})`}
          />
          <path
            d="M8.8,136.48 L45.28,138.76 L77.2,131.92 L112.16,138 L145.6,131.92 L191.2,136.48"
            fill="none"
            stroke={palette.rimStroke}
            strokeWidth="4.56"
            strokeLinejoin="round"
          />
          <path
            d="M46.8,145.6 L60.48,149.4 L71.12,145.6 M116.72,149.4 L130.4,145.6 L142.56,148.64"
            fill="none"
            stroke={palette.emberCrack}
            strokeWidth="3.42"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        <path d={EMBER_SHAPE} transform="translate(100,100.76)" fill="none" stroke="#2A2220" strokeWidth="8.36" strokeLinejoin="round" />

        {offDuty ? (
          <>
            <path d="M65,103 Q75,109 85,103" fill="none" stroke="#2A2220" strokeWidth="5.2" strokeLinecap="round" />
            <path d="M115,103 Q125,109 135,103" fill="none" stroke="#2A2220" strokeWidth="5.2" strokeLinecap="round" />
          </>
        ) : (
          <>
            <ellipse cx="74.92" cy="102.28" rx="7.98" ry="9.18" fill="#2A2220" />
            <circle cx="77.71" cy="98.69" r="2.87" fill="#FFFFFF" />
            <ellipse cx="125.08" cy="102.28" rx="7.98" ry="9.18" fill="#2A2220" />
            <circle cx="127.87" cy="98.69" r="2.87" fill="#FFFFFF" />
          </>
        )}

        <ellipse cx="55.92" cy="121.28" rx="8.36" ry="4.56" fill={palette.cheek} opacity="0.26" />
        <ellipse cx="144.08" cy="121.28" rx="8.36" ry="4.56" fill={palette.cheek} opacity="0.26" />
        <path
          d={offDuty ? "M92,120 Q100,122 108,120" : "M90.88,118.24 Q100,127.36 109.12,118.24"}
          fill="none"
          stroke="#2A2220"
          strokeWidth="5.7"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}
