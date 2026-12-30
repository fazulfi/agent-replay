import React from "react";
import { Sequence, useVideoConfig } from "remotion";
import {
  CheckpointScene,
  CtaScene,
  HookScene,
  ProblemScene,
  RestoreScene,
  SafetyScene,
  TimelineScene,
} from "./scenes";

export const AgentReplayDemo: React.FC = () => {
  const { fps } = useVideoConfig();
  const scenes = [
    { component: HookScene, seconds: 8 },
    { component: ProblemScene, seconds: 12 },
    { component: CheckpointScene, seconds: 22 },
    { component: TimelineScene, seconds: 20 },
    { component: RestoreScene, seconds: 24 },
    { component: SafetyScene, seconds: 14 },
    { component: CtaScene, seconds: 12 },
  ];

  let from = 0;
  return (
    <>
      {scenes.map(({ component: Scene, seconds }) => {
        const durationInFrames = seconds * fps;
        const start = from;
        from += durationInFrames;
        return (
          <Sequence key={start} from={start} durationInFrames={durationInFrames} layout="none">
            <Scene durationInFrames={durationInFrames} />
          </Sequence>
        );
      })}
    </>
  );
};
