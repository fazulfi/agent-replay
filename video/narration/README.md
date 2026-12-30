# Narration

The narrated demo uses StepFun StepAudio 3 TTS through Step Plan.

- Model: `stepaudio-3-tts`
- Voice: `vibrant-youth`
- Endpoint: `https://api.stepfun.ai/step_plan/v1/audio/speech`
- Authentication: local Step Code OAuth bearer token, read at runtime and never
  printed or stored

## Regenerate StepFun narration

```powershell
python video/narration/synthesize_stepfun.py
bash video/narration/mux_stepfun.sh
```

Outputs:

- `video/narration/wav-stepfun/scene-01.wav` through `scene-07.wav`
- `release/agent-replay-demo-stepfun-tts.mp4`
- `release/agent-replay-demo-narrated.mp4`

Generated WAV files are ignored by Git.

## Legacy local fallback

The Windows System.Speech script remains for offline fallback only. It is not
used for the final demo.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File video/narration/synthesize.ps1 -Rate 0
bash video/narration/mux.sh
```

This writes `video/narration/wav/scene-01.wav` through `scene-07.wav` and
overwrites `release/agent-replay-demo-narrated.mp4` with the local voice.
