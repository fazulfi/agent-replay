param(
  [string]$VoiceName = "Microsoft Zira Desktop",
  [int]$Rate = -1
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech

$scenes = [ordered]@{
  "scene-01" = "Agent Replay gives Step five a workspace timeline, so a bad edit never means losing your work."
  "scene-02" = "Step Code's built-in undo is useful, but it only handles the latest turn and tracked edits. Agent Replay adds durable checkpoints, visual diffs, and selective restore."
  "scene-03" = "First, ask Step five to checkpoint the workspace before a risky refactor. It calls replay begin, makes the edit, then records the after-state with replay checkpoint. This is the actual Step Code trace."
  "scene-04" = "The timeline shows every checkpoint and the files that changed. Open a file to inspect the before and after diff, then choose exactly which file to restore."
  "scene-05" = "Next, ask Step five to show the diff and restore the file after confirmation. It checks integrity, captures the expected hash, asks you to confirm the exact file and checkpoint, then restores only that file. The final hash matches the original."
  "scene-06" = "Every restore uses a safety checkpoint, conflict detection, encrypted storage, secret exclusion, and crash-safe journaling. Fifty-one tests pass, and C I is green on Node twenty and twenty-two."
  "scene-07" = "Agent Replay is built for Step Code and verified with Step five. Install the Z I P, run slash replay, and keep control of every agent edit."
}

$outDir = Join-Path $PSScriptRoot "wav"
New-Item -ItemType Directory -Path $outDir -Force | Out-Null

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $voice = $synth.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Name -eq $VoiceName } | Select-Object -First 1
  if ($null -eq $voice) {
    throw "Voice not found: $VoiceName"
  }

  $synth.SelectVoice($VoiceName)
  $synth.Rate = $Rate
  $synth.Volume = 100

  foreach ($scene in $scenes.GetEnumerator()) {
    $output = Join-Path $outDir ($scene.Key + ".wav")
    $synth.SetOutputToWaveFile($output)
    $synth.Speak($scene.Value)
    $synth.SetOutputToNull()
    Write-Output ("{0} -> {1}" -f $scene.Key, $output)
  }
} finally {
  $synth.Dispose()
}
