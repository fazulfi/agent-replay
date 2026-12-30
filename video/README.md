# Agent Replay Demo Video

Video demo StepUp Hackathon untuk Agent Replay.

## Published demo

- YouTube: [NN6EhQJI5ww](https://youtu.be/NN6EhQJI5ww)
- Thumbnail: `../release/agent-replay-thumbnail.png`
- Thumbnail generator: `make_thumbnail.py`

## Output

- File: `out/agent-replay-demo.mp4`
- Narrated file: `../release/agent-replay-demo-narrated.mp4`
- StepFun-specific render: `../release/agent-replay-demo-stepfun-tts.mp4`
- Duration: 112 seconds
- Resolution: 1920×1080
- Frame rate: 30 fps
- Codec: H.264 / yuv420p
- Base audio: none; English captions are burned into the video
- Narrated audio: AAC, 48 kHz, stereo

The narrated version uses StepFun StepAudio 3 TTS through Step Plan with the
`vibrant-youth` voice. See [narration/README.md](narration/README.md).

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
