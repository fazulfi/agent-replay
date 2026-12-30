# Demo Video Evidence

- Validated: 2026-12-30
- File: `release/agent-replay-demo.mp4`
- Size: 13,817,760 bytes
- SHA-256: `ed80480962bf2f4d5e839e2f00a8636866d9addeb255e1f97f1e2945ecfff200`
- Duration: 112 seconds
- Resolution: 1920×1080
- Frame rate: 30 fps
- Frames: 3360
- Codec: H.264
- Pixel format: yuv420p
- Audio: none; English captions are burned in

## Narrated version

- File: `release/agent-replay-demo-narrated.mp4`
- StepFun-specific render: `release/agent-replay-demo-stepfun-tts.mp4`
- Size: 15,876,378 bytes
- SHA-256: `f393daa7261de4acdce5c375b167c87f2eeb7dad891c7ec28a5135a937d3daae`
- Duration: 112 seconds
- Video: H.264, 1920×1080, 30 fps; copied unchanged from the validated base
- Audio: AAC, 48 kHz, stereo, 141 kb/s
- Voice: StepFun StepAudio 3 TTS, `vibrant-youth`, through Step Plan
- Integrated loudness: -15.91 LUFS
- True peak: -1.42 dBTP
- Loudness range: 7.2 LU
- Sample peak: -1.44 dBFS
- RMS: -20.29 dBFS
- Clipped samples: 0

`silencedetect` confirmed narration in every scene. The detected narration
windows were 0.00–5.88, 8.16–19.07, 20.16–33.46, 42.14–51.61, 62.19–78.44,
86.19–98.58, and 100.15–109.66 seconds. Decoded per-scene RMS levels ranged from
-23.14 to -16.97 dBFS, with no silent scene.

The audio decoded successfully to PCM for waveform analysis. `ffprobe` confirmed
both streams and the 112-second duration.

## Validation

`ffprobe` confirmed duration, resolution, frame rate, codec, and frame count.
Frames extracted at 2, 10, 25, 45, 70, 90, and 105 seconds were visually
inspected and matched the intended scenes.

## YouTube submission

- URL: [NN6EhQJI5ww](https://youtu.be/NN6EhQJI5ww)
- Title: Agent Replay — Undo One File, Not Your Whole Workspace | StepUp
  Hackathon 2026
- Channel: FaZulfi M
- YouTube oEmbed confirmed the video is publicly accessible on 2026-12-30.
- Thumbnail: `release/agent-replay-thumbnail.png`, 1280×720 PNG, 88,732 bytes.
