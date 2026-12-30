import json
import pathlib
import subprocess
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT_DIR = pathlib.Path(__file__).resolve().parent / "wav-stepfun"
ENDPOINT = "https://api.stepfun.ai/step_plan/v1/audio/speech"
MODEL = "stepaudio-3-tts"
VOICE = "vibrant-youth"

SCENES = {
    "scene-01": "Agent Replay gives Step five a workspace timeline, so a bad edit never means losing your work.",
    "scene-02": "Step Code's built-in undo is useful, but it only handles the latest turn and tracked edits. Agent Replay adds durable checkpoints, visual diffs, and selective restore.",
    "scene-03": "First, ask Step five to checkpoint the workspace before a risky refactor. It calls replay begin, makes the edit, then records the after-state with replay checkpoint. This is the actual Step Code trace.",
    "scene-04": "The timeline shows every checkpoint and the files that changed. Open a file to inspect the before and after diff, then choose exactly which file to restore.",
    "scene-05": "Next, ask Step five to show the diff and restore the file after confirmation. It checks integrity, captures the expected hash, asks you to confirm the exact file and checkpoint, then restores only that file. The final hash matches the original.",
    "scene-06": "Every restore uses a safety checkpoint, conflict detection, encrypted storage, secret exclusion, and crash-safe journaling. Fifty-one tests pass, and C I is green on Node twenty and twenty-two.",
    "scene-07": "Agent Replay is built for Step Code and verified with Step five. Install the Z I P, run slash replay, and keep control of every agent edit.",
}


def get_token() -> str:
    result = subprocess.run(
        ["step", "auth", "print-bearer-token", "--provider", "step"],
        capture_output=True,
        text=True,
        check=False,
    )
    token = result.stdout.strip()
    if result.returncode != 0 or not token:
        raise RuntimeError("Step Code OAuth token is unavailable")
    return token


def synthesize(token: str, text: str, output: pathlib.Path) -> None:
    payload = json.dumps(
        {
            "model": MODEL,
            "input": text,
            "voice": VOICE,
            "language": "en",
            "response_format": "wav",
            "sample_rate": 24000,
            "speed": 1.0,
            "instruction": "Clear, confident, friendly technology demo narration.",
        }
    ).encode("utf-8")
    request = urllib.request.Request(
        ENDPOINT,
        data=payload,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=180) as response:
            body = response.read()
            content_type = response.headers.get("Content-Type", "")
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"StepFun TTS HTTP {error.code}: {detail}") from None
    if "audio/" not in content_type:
        raise RuntimeError(f"Unexpected StepFun TTS response: {content_type}")
    output.write_bytes(body)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    token = get_token()
    for name, text in SCENES.items():
        output = OUT_DIR / f"{name}.wav"
        synthesize(token, text, output)
        print(f"{name} -> {output}")


if __name__ == "__main__":
    main()
