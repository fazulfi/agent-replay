import React from "react";
import type { Caption } from "@remotion/captions";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  colors,
  HashMatch,
  MetricCard,
  Pill,
  ScreenshotFrame,
  SceneShell,
  TerminalLine,
  TerminalWindow,
} from "./components";

const mono = '"Cascadia Code", Consolas, monospace';

const caption = (text: string, endMs: number): Caption => ({
  text,
  startMs: 0,
  endMs,
  timestampMs: null,
  confidence: null,
});

const Headline: React.FC<{ readonly children: React.ReactNode; readonly delay?: number; readonly size?: number }> = ({
  children,
  delay = 0,
  size = 92,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = spring({ frame: frame - delay, fps, config: { damping: 200, stiffness: 150 } });
  return (
    <h1
      style={{
        margin: 0,
        color: colors.text,
        fontSize: size,
        lineHeight: 1.04,
        letterSpacing: -3.5,
        opacity: progress,
        translate: `0px ${interpolate(progress, [0, 1], [24, 0])}px`,
      }}
    >
      {children}
    </h1>
  );
};

const PromptCard: React.FC<{ readonly label: string; readonly children: React.ReactNode }> = ({ label, children }) => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      gap: 22,
      padding: "20px 26px",
      border: `1px solid ${colors.line}`,
      borderLeft: `5px solid ${colors.accent}`,
      borderRadius: 14,
      background: colors.surface,
    }}
  >
    <Pill>{label}</Pill>
    <div style={{ color: colors.text, fontSize: 34, fontWeight: 650 }}>{children}</div>
  </div>
);

const CodeCard: React.FC = () => {
  const frame = useCurrentFrame();
  const bad = interpolate(frame, [35, 60], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ padding: 22, border: `1px solid ${colors.line}`, borderRadius: 14, background: colors.surface }}>
        <div style={{ marginBottom: 12, color: colors.muted, fontFamily: mono, fontSize: 21 }}>greeting.txt · before</div>
        <div style={{ color: colors.accent, fontFamily: mono, fontSize: 27 }}>Hello from Agent Replay!</div>
      </div>
      <div
        style={{
          padding: 22,
          border: `1px solid rgba(255,157,150,.45)`,
          borderRadius: 14,
          background: "rgba(255,157,150,.07)",
          opacity: 0.35 + bad * 0.65,
          translate: `0px ${interpolate(bad, [0, 1], [10, 0])}px`,
        }}
      >
        <div style={{ marginBottom: 12, color: colors.danger, fontFamily: mono, fontSize: 21 }}>greeting.txt · bad edit</div>
        <div style={{ color: colors.danger, fontFamily: mono, fontSize: 27 }}>This greeting was changed by Step 5.</div>
      </div>
    </div>
  );
};

export const HookScene: React.FC<{ readonly durationInFrames: number }> = ({ durationInFrames }) => (
  <SceneShell index={0} total={7} durationInFrames={durationInFrames} captions={[caption("A bad agent edit should not mean losing your workspace.", durationInFrames * 1000 / 30)]}>
    <div style={{ position: "absolute", top: 180, left: 120, right: 120, display: "flex", alignItems: "center", gap: 90 }}>
      <div style={{ width: 900 }}>
        <Pill>STEP CODE PLUGIN</Pill>
        <div style={{ height: 26 }} />
        <Headline>
          Agents move fast.
          <br />
          <span style={{ color: colors.accent }}>Keep control.</span>
        </Headline>
        <div style={{ height: 30 }} />
        <div style={{ maxWidth: 820, color: colors.muted, fontSize: 40, lineHeight: 1.3 }}>
          Agent Replay gives Step 5 a workspace timeline and selective, one-file restore.
        </div>
      </div>
      <div style={{ flex: 1 }}>
        <CodeCard />
      </div>
    </div>
  </SceneShell>
);

export const ProblemScene: React.FC<{ readonly durationInFrames: number }> = ({ durationInFrames }) => {
  const cards = [
    { title: "Latest turn only", detail: "Built-in undo focuses on the most recent turn." },
    { title: "Tracked edits only", detail: "Shell writes and untracked changes are easy to miss." },
    { title: "No durable timeline", detail: "Real work spans multiple checkpoints and decisions." },
  ];
  return (
    <SceneShell index={1} total={7} durationInFrames={durationInFrames} captions={[caption("Step Code's built-in undo is useful—but it is not a durable multi-checkpoint timeline.", durationInFrames * 1000 / 30)]}>
      <div style={{ position: "absolute", top: 170, left: 120, right: 120 }}>
        <Pill tone="muted">THE PROBLEM</Pill>
        <div style={{ height: 24 }} />
        <Headline>Undo is not a timeline.</Headline>
        <div style={{ height: 54 }} />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 26 }}>
          {cards.map((card, index) => (
            <MetricCard key={card.title} value={`0${index + 1}`} label={card.title} detail={card.detail} delay={index * 10} />
          ))}
        </div>
        <div style={{ marginTop: 44, color: colors.accent, fontSize: 38, fontWeight: 750 }}>
          Agent Replay adds explicit checkpoints, visual diffs, and one-file restore.
        </div>
      </div>
    </SceneShell>
  );
};

export const CheckpointScene: React.FC<{ readonly durationInFrames: number }> = ({ durationInFrames }) => (
  <SceneShell index={2} total={7} durationInFrames={durationInFrames} captions={[caption("Input 1: Step 5 creates the before-state, makes the edit, then records the after-state.", durationInFrames * 1000 / 30)]}>
    <div style={{ position: "absolute", top: 160, left: 120, right: 120 }}>
      <PromptCard label="INPUT 1">“Checkpoint this workspace before a risky refactor.”</PromptCard>
      <div style={{ height: 34 }} />
      <div style={{ display: "flex", alignItems: "center", gap: 46 }}>
        <TerminalWindow title="Step Code CLI · actual Step 5 trace" style={{ width: 1320 }}>
          <TerminalLine delay={8} prefix="$">step -p --model step-5 …</TerminalLine>
          <TerminalLine delay={30} prefix="→">replay_begin(sessionId="clean2-e2e")</TerminalLine>
          <TerminalLine delay={52} color={colors.accent} prefix="✓">recording · run_fc0e5864…</TerminalLine>
          <TerminalLine delay={86} prefix="›">write_file("greeting.txt")</TerminalLine>
          <TerminalLine delay={120} prefix="→">replay_checkpoint(runId=…)</TerminalLine>
          <TerminalLine delay={145} color={colors.accent} prefix="✓">checkpointed · snap_7b36cb58…</TerminalLine>
        </TerminalWindow>
        <div style={{ display: "flex", flex: 1, flexDirection: "column", gap: 18 }}>
          <Pill>STEP 5 DECISION</Pill>
          <div style={{ color: colors.text, fontSize: 38, lineHeight: 1.25, fontWeight: 750 }}>Step 5 chooses when to checkpoint.</div>
          <div style={{ color: colors.muted, fontSize: 29, lineHeight: 1.35 }}>The agent uses the plugin tools as part of its normal coding workflow.</div>
        </div>
      </div>
    </div>
  </SceneShell>
);

export const TimelineScene: React.FC<{ readonly durationInFrames: number }> = ({ durationInFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const zoom = spring({ frame, fps, config: { damping: 200, stiffness: 90 } });
  return (
    <SceneShell index={3} total={7} durationInFrames={durationInFrames} captions={[caption("The timeline connects each checkpoint to the files and before/after diffs that changed.", durationInFrames * 1000 / 30)]}>
      <div style={{ position: "absolute", top: 150, left: 120, right: 120 }}>
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
          <div>
            <Pill>ACTUAL PRODUCT UI</Pill>
            <div style={{ height: 18 }} />
            <Headline size={78}>See exactly what changed.</Headline>
          </div>
          <div style={{ display: "flex", gap: 12, paddingBottom: 8 }}>
            <Pill>Checkpoint #2</Pill>
            <Pill>Before → after</Pill>
            <Pill>One-file restore</Pill>
          </div>
        </div>
        <div style={{ height: 30 }} />
        <ScreenshotFrame
          src="screenshots/timeline-desktop.png"
          style={{ width: 1680, margin: "0 auto", scale: interpolate(zoom, [0, 1], [0.965, 1]), transformOrigin: "center center" }}
        />
      </div>
    </SceneShell>
  );
};

export const RestoreScene: React.FC<{ readonly durationInFrames: number }> = ({ durationInFrames }) => (
  <SceneShell index={4} total={7} durationInFrames={durationInFrames} captions={[caption("Input 2: Step 5 explains the diff, asks for confirmation, then restores only the confirmed file.", durationInFrames * 1000 / 30)]}>
    <div style={{ position: "absolute", top: 155, left: 120, right: 120 }}>
      <PromptCard label="INPUT 2">“Show the diff and restore greeting.txt after I confirm.”</PromptCard>
      <div style={{ height: 30 }} />
      <div style={{ display: "flex", gap: 40, alignItems: "stretch" }}>
        <TerminalWindow title="Step Code CLI · actual restore trace" style={{ width: 1180 }}>
          <TerminalLine delay={8} prefix="→">replay_status()</TerminalLine>
          <TerminalLine delay={28} color={colors.accent} prefix="✓">integrity ok</TerminalLine>
          <TerminalLine delay={55} prefix="→">replay_diff(path="greeting.txt")</TerminalLine>
          <TerminalLine delay={82} color={colors.accent} prefix="✓">restorable · expected hash captured</TerminalLine>
          <TerminalLine delay={120} color={colors.warning} prefix="?">User confirms exact file + checkpoint</TerminalLine>
          <TerminalLine delay={160} prefix="→">replay_restore(...)</TerminalLine>
          <TerminalLine delay={195} color={colors.accent} prefix="✓">restored</TerminalLine>
          <TerminalLine delay={225} prefix="›">read_file → Hello from Agent Replay!</TerminalLine>
        </TerminalWindow>
        <div style={{ display: "flex", width: 470, flexDirection: "column", gap: 18, justifyContent: "center" }}>
          <Pill>VERIFIED RESULT</Pill>
          <HashMatch before="c31d5bfd…" restored="c31d5bfd…" />
          <div style={{ color: colors.muted, fontSize: 26, lineHeight: 1.35 }}>The restored file matches the before-state byte-for-byte.</div>
        </div>
      </div>
    </div>
  </SceneShell>
);

export const SafetyScene: React.FC<{ readonly durationInFrames: number }> = ({ durationInFrames }) => (
    <SceneShell index={5} total={7} durationInFrames={durationInFrames} captions={[caption("Safety checkpoint, conflict detection, encrypted storage, and verified recovery—before any destructive write.", durationInFrames * 1000 / 30)]}>
    <div style={{ position: "absolute", top: 155, left: 120, right: 120 }}>
      <Pill tone="danger">DESTRUCTIVE ACTION</Pill>
      <div style={{ height: 18 }} />
      <Headline size={78}>Guardrails by default.</Headline>
      <div style={{ height: 30 }} />
      <div>
        <ScreenshotFrame src="screenshots/restore-dialog.png" style={{ position: "absolute", left: 120, top: 340, width: 680 }} />
        <div style={{ position: "absolute", left: 860, top: 340, display: "grid", width: 940, gridTemplateColumns: "repeat(3, 1fr)", gap: 16 }}>
          <MetricCard value="AES" label="Encrypted at rest" detail="GCM + OS-protected key" delay={5} />
          <MetricCard value="0" label="Secrets persisted" detail="Sensitive files excluded" delay={12} />
          <MetricCard value="51" label="Tests passing" detail="Destructive paths included" delay={19} />
          <MetricCard value="20/22" label="CI green" detail="Windows Node matrix" delay={26} />
          <MetricCard value="fsync" label="Journal recovery" detail="Crash-safe restore phases" delay={33} />
          <MetricCard value="1 file" label="Selective restore" detail="No force bypass" delay={40} />
        </div>
      </div>
    </div>
  </SceneShell>
);

export const CtaScene: React.FC<{ readonly durationInFrames: number }> = ({ durationInFrames }) => (
  <SceneShell index={6} total={7} durationInFrames={durationInFrames} captions={[caption("Built for Step Code. Verified with Step 5. Ready for your workspace.", durationInFrames * 1000 / 30)]}>
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: "0 120px 90px" }}>
      <Pill>STEP CODE PLUGIN</Pill>
      <div style={{ height: 24 }} />
      <Headline size={112}>Agent Replay</Headline>
      <div style={{ height: 20 }} />
      <div style={{ color: colors.muted, fontSize: 42, textAlign: "center" }}>Workspace timeline and selective restore for Step 5 agents.</div>
      <div style={{ height: 44 }} />
      <div style={{ display: "flex", gap: 18 }}>
        {["Install ZIP", "Run /replay", "Review + restore"].map((step, index) => (
          <div key={step} style={{ display: "flex", alignItems: "center", gap: 12, padding: "16px 22px", border: `1px solid ${colors.line}`, borderRadius: 12, background: colors.surface, fontSize: 28, fontWeight: 700 }}>
            <span style={{ color: colors.accent, fontFamily: mono }}>0{index + 1}</span>
            {step}
          </div>
        ))}
      </div>
      <div style={{ height: 42 }} />
      <div style={{ padding: "18px 30px", border: `1px solid rgba(116,226,184,.45)`, borderRadius: 14, background: "rgba(116,226,184,.1)", color: colors.accent, fontFamily: mono, fontSize: 36, fontWeight: 750 }}>
        github.com/fazulfi/agent-replay
      </div>
    </AbsoluteFill>
  </SceneShell>
);
