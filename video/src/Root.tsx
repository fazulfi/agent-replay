import { Composition } from "remotion";
import { AgentReplayDemo } from "./AgentReplayDemo";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="AgentReplayDemo"
        component={AgentReplayDemo}
        durationInFrames={3360}
        fps={30}
        width={1920}
        height={1080}
      />
    </>
  );
};
