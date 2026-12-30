# Narration

The narrated demo uses the local Windows TTS voice `Microsoft Zira Desktop`
(en-US). No API key or paid service is required.

## Regenerate

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File video/narration/synthesize.ps1 -Rate 0
bash video/narration/mux.sh
```

Outputs:

- `video/narration/wav/scene-01.wav` through `scene-07.wav`
- `release/agent-replay-demo-narrated.mp4`

Generated WAV files are ignored by Git.
