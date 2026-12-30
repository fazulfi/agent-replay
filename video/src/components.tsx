import React from "react";
import type { CSSProperties } from "react";
import type { Caption } from "@remotion/captions";
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export const colors = {
  bg: "#08110d",
  surface: "#111b16",
  surface2: "#18241d",
  text: "#edf3ef",
  muted: "#a9b5ad",
  accent: "#74e2b8",
  accentDark: "#08251a",
  danger: "#ff9d96",
  warning: "#f2c66d",
  line: "#354139",
};

const sans = '"Segoe UI", Arial, sans-serif';
const mono = '"Cascadia Code", Consolas, monospace';

export const SceneShell: React.FC<{
  readonly children: React.ReactNode;
  readonly captions: readonly Caption[];
  readonly index: number;
  readonly total: number;
  readonly durationInFrames: number;
}> = ({ children, captions, index, total, durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = interpolate(frame, [0, 18], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  const leave = interpolate(frame, [durationInFrames - 16, durationInFrames], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const timeMs = (frame / fps) * 1000;
  const active = captions.find((caption) => timeMs >= caption.startMs && timeMs < caption.endMs);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: colors.bg,
        backgroundImage:
          "linear-gradient(rgba(116,226,184,.045) 1px, transparent 1px), linear-gradient(90deg, rgba(116,226,184,.045) 1px, transparent 1px)",
        backgroundSize: "84px 84px",
        backgroundPosition: `${frame * 0.18}px ${frame * 0.1}px`,
        color: colors.text,
        fontFamily: sans,
        opacity: enter * leave,
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 64,
          left: 100,
          display: "flex",
          alignItems: "center",
          gap: 14,
          fontSize: 26,
          fontWeight: 750,
          letterSpacing: -0.5,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            gap: 3,
            width: 30,
            height: 30,
            padding: 4,
            border: `1px solid ${colors.line}`,
            borderRadius: 5,
          }}
        >
          {[10, 18, 13].map((height, barIndex) => (
            <div key={barIndex} style={{ width: 4, height, background: colors.accent }} />
          ))}
        </div>
        Agent Replay
      </div>
      <div
        style={{
          position: "absolute",
          top: 70,
          right: 100,
          color: colors.muted,
          fontSize: 24,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {String(index + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
      </div>

      {children}

      {active ? (
        <div
          style={{
            position: "absolute",
            bottom: 104,
            left: "50%",
            width: "min(1500px, 82vw)",
            translate: "-50% 0px",
            padding: "20px 30px",
            border: `1px solid ${colors.line}`,
            borderLeft: `5px solid ${colors.accent}`,
            borderRadius: 12,
            background: "rgba(10,18,14,.94)",
            boxShadow: "0 20px 60px rgba(0,0,0,.35)",
            color: colors.text,
            fontSize: 40,
            lineHeight: 1.25,
            textAlign: "center",
          }}
        >
          {active.text}
        </div>
      ) : null}

      <div style={{ position: "absolute", left: 0, bottom: 0, height: 6, width: "100%", background: colors.surface2 }}>
        <div
          style={{
            width: `${((index * durationInFrames + frame) / (total * durationInFrames)) * 100}%`,
            height: "100%",
            background: colors.accent,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};

export const Pill: React.FC<{ readonly children: React.ReactNode; readonly tone?: "accent" | "danger" | "muted" }> = ({
  children,
  tone = "accent",
}) => {
  const palette = {
    accent: { background: "rgba(116,226,184,.14)", color: colors.accent, border: "rgba(116,226,184,.42)" },
    danger: { background: "rgba(255,157,150,.13)", color: colors.danger, border: "rgba(255,157,150,.42)" },
    muted: { background: "rgba(169,181,173,.1)", color: colors.muted, border: colors.line },
  }[tone];
  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "8px 14px",
        border: `1px solid ${palette.border}`,
        borderRadius: 999,
        background: palette.background,
        color: palette.color,
        fontSize: 22,
        fontWeight: 750,
        letterSpacing: 0.2,
      }}
    >
      {children}
    </div>
  );
};

export const TerminalLine: React.FC<{
  readonly children: React.ReactNode;
  readonly delay: number;
  readonly color?: string;
  readonly prefix?: string;
}> = ({ children, delay, color = colors.text, prefix = "" }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = spring({ frame: frame - delay, fps, config: { damping: 200, stiffness: 180 } });
  return (
    <div
      style={{
        display: "flex",
        gap: 14,
        opacity: progress,
        translate: `0px ${interpolate(progress, [0, 1], [12, 0])}px`,
        color,
        fontFamily: mono,
        fontSize: 30,
        lineHeight: 1.45,
        whiteSpace: "pre-wrap",
      }}
    >
      {prefix ? <span style={{ color: colors.accent }}>{prefix}</span> : null}
      <span>{children}</span>
    </div>
  );
};

export const TerminalWindow: React.FC<{
  readonly title: string;
  readonly children: React.ReactNode;
  readonly style?: CSSProperties;
}> = ({ title, children, style }) => (
  <div
    style={{
      overflow: "hidden",
      border: `1px solid ${colors.line}`,
      borderRadius: 18,
      background: "rgba(9,16,12,.96)",
      boxShadow: "0 34px 90px rgba(0,0,0,.42)",
      ...style,
    }}
  >
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        height: 66,
        padding: "0 22px",
        borderBottom: `1px solid ${colors.line}`,
        background: colors.surface,
        color: colors.muted,
        fontSize: 23,
      }}
    >
      {["#ff9d96", "#f2c66d", "#74e2b8"].map((color) => (
        <div key={color} style={{ width: 15, height: 15, borderRadius: "50%", background: color }} />
      ))}
      <div style={{ marginLeft: 12 }}>{title}</div>
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: 28 }}>{children}</div>
  </div>
);

export const ScreenshotFrame: React.FC<{
  readonly src: string;
  readonly url?: string;
  readonly children?: React.ReactNode;
  readonly style?: CSSProperties;
}> = ({ src, url = "127.0.0.1 · Agent Replay", children, style }) => (
  <div
    style={{
      position: "relative",
      overflow: "hidden",
      border: `1px solid ${colors.line}`,
      borderRadius: 20,
      background: colors.surface,
      boxShadow: "0 40px 110px rgba(0,0,0,.48)",
      ...style,
    }}
  >
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        height: 62,
        padding: "0 20px",
        borderBottom: `1px solid ${colors.line}`,
        background: colors.surface2,
      }}
    >
      {["#ff9d96", "#f2c66d", "#74e2b8"].map((color) => (
        <div key={color} style={{ width: 14, height: 14, borderRadius: "50%", background: color }} />
      ))}
      <div
        style={{
          marginLeft: 12,
          padding: "7px 16px",
          borderRadius: 8,
          background: colors.bg,
          color: colors.muted,
          fontFamily: mono,
          fontSize: 20,
        }}
      >
        {url}
      </div>
    </div>
    <Img src={staticFile(src)} style={{ display: "block", width: "100%", height: "auto" }} />
    {children}
  </div>
);

export const MetricCard: React.FC<{
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
  readonly delay?: number;
}> = ({ value, label, detail, delay = 0 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = spring({ frame: frame - delay, fps, config: { damping: 200, stiffness: 160 } });
  return (
    <div
      style={{
        display: "flex",
        minHeight: 170,
        flexDirection: "column",
        justifyContent: "center",
        padding: 24,
        border: `1px solid ${colors.line}`,
        borderRadius: 16,
        background: colors.surface,
        opacity: progress,
        translate: `0px ${interpolate(progress, [0, 1], [18, 0])}px`,
      }}
    >
      <div style={{ color: colors.accent, fontSize: 48, fontWeight: 800, letterSpacing: -1 }}>{value}</div>
      <div style={{ marginTop: 8, color: colors.text, fontSize: 27, fontWeight: 700 }}>{label}</div>
      {detail ? <div style={{ marginTop: 6, color: colors.muted, fontSize: 21 }}>{detail}</div> : null}
    </div>
  );
};

export const HashMatch: React.FC<{ readonly before: string; readonly restored: string }> = ({ before, restored }) => (
  <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 22, border: `1px solid ${colors.line}`, borderRadius: 14, background: colors.surface }}>
    <div style={{ display: "flex", alignItems: "center", gap: 12, color: colors.accent, fontSize: 26, fontWeight: 800 }}>
      <span style={{ display: "grid", width: 34, height: 34, borderRadius: "50%", background: colors.accent, color: colors.accentDark, placeItems: "center" }}>✓</span>
      Hash verified
    </div>
    <div style={{ color: colors.muted, fontFamily: mono, fontSize: 21 }}>before&nbsp;&nbsp; {before}</div>
    <div style={{ color: colors.muted, fontFamily: mono, fontSize: 21 }}>restored {restored}</div>
  </div>
);
