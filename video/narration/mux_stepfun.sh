#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
FFMPEG="$ROOT/video/node_modules/@remotion/compositor-win32-x64-msvc/ffmpeg.exe"
INPUT="$ROOT/video/out/agent-replay-demo.mp4"
OUTPUT="$ROOT/release/agent-replay-demo-stepfun-tts.mp4"
CANONICAL_OUTPUT="$ROOT/release/agent-replay-demo-narrated.mp4"
WAV_DIR="$ROOT/video/narration/wav-stepfun"

"$FFMPEG" -y \
  -i "$INPUT" \
  -i "$WAV_DIR/scene-01.wav" \
  -i "$WAV_DIR/scene-02.wav" \
  -i "$WAV_DIR/scene-03.wav" \
  -i "$WAV_DIR/scene-04.wav" \
  -i "$WAV_DIR/scene-05.wav" \
  -i "$WAV_DIR/scene-06.wav" \
  -i "$WAV_DIR/scene-07.wav" \
  -filter_complex "\
[1:a]aresample=48000,aformat=channel_layouts=stereo,adelay=0|0[a1];\
[2:a]aresample=48000,aformat=channel_layouts=stereo,adelay=8000|8000[a2];\
[3:a]aresample=48000,aformat=channel_layouts=stereo,adelay=20000|20000[a3];\
[4:a]aresample=48000,aformat=channel_layouts=stereo,adelay=42000|42000[a4];\
[5:a]aresample=48000,aformat=channel_layouts=stereo,adelay=62000|62000[a5];\
[6:a]aresample=48000,aformat=channel_layouts=stereo,adelay=86000|86000[a6];\
[7:a]aresample=48000,aformat=channel_layouts=stereo,adelay=100000|100000[a7];\
[a1][a2][a3][a4][a5][a6][a7]amix=inputs=7:duration=longest:dropout_transition=0,loudnorm=I=-16:TP=-1.5:LRA=11:offset=-2.78,apad=whole_dur=112,atrim=duration=112[aout]" \
  -map 0:v:0 -map "[aout]" \
  -c:v copy -c:a aac -b:a 192k -ar 48000 -ac 2 \
  -movflags +faststart \
  -metadata title="Agent Replay Demo — StepFun TTS" \
  "$OUTPUT"

cp "$OUTPUT" "$CANONICAL_OUTPUT"
