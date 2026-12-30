# Agent Replay Demo Video

Video demo StepUp Hackathon untuk Agent Replay.

## Output

- File: `out/agent-replay-demo.mp4`
- Narrated file: `../release/agent-replay-demo-narrated.mp4`
- Duration: 112 seconds
- Resolution: 1920×1080
- Frame rate: 30 fps
- Codec: H.264 / yuv420p
- Audio: none; English captions are burned into the video

The narrated version uses the local Windows voice `Microsoft Zira Desktop`
(en-US). See [narration/README.md](narration/README.md).

## Commands

```bash
npm install
npm run lint
npx remotion studio
npx remotion render AgentReplayDemo out/agent-replay-demo.mp4 \
  --codec=h264 --crf=18 --pixel-format=yuv420p --concurrency=4
```

## Storyboard

See [STORYBOARD.md](STORYBOARD.md). The video uses actual Step 5 CLI trace data
and actual product screenshots.
