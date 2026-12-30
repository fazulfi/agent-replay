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
- Size: 15,635,458 bytes
- SHA-256: `95b7009811366a6aaea99563f7587eac2cae97d4030edd9e544fb9ac005b8497`
- Duration: 112 seconds
- Audio: AAC, 48 kHz, stereo
- Voice: Microsoft Zira Desktop (en-US), local Windows TTS
- Peak: -1.41 dBFS
- RMS: -18.03 dBFS
- Clipped samples: 0

`silencedetect` confirmed narration in every scene. Decoded per-scene RMS levels
were all above -21 dBFS, with no silent scene.

## Validation

`ffprobe` confirmed duration, resolution, frame rate, codec, and frame count.
Frames extracted at 2, 10, 25, 45, 70, 90, and 105 seconds were visually
inspected and matched the intended scenes.

## Pending

Upload the MP4 to YouTube as public or unlisted, verify playback while signed
out, then place the link near the top of the repository README before 2027-01-06
15:00 UTC.
