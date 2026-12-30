from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "video/public/screenshots/timeline-desktop.png"
OUTPUT = ROOT / "release/agent-replay-thumbnail.png"

WIDTH, HEIGHT = 1280, 720
BG = "#0b100d"
PANEL = "#151d18"
TEXT = "#f4f8f5"
MUTED = "#a9b5ad"
GREEN = "#74e2b8"
RED = "#ff9d96"
BORDER = "#354139"

FONT_BOLD = "C:/Windows/Fonts/arialbd.ttf"
FONT_REGULAR = "C:/Windows/Fonts/segoeui.ttf"


def font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_BOLD if bold else FONT_REGULAR, size)


def rounded_paste(base: Image.Image, image: Image.Image, xy: tuple[int, int], radius: int) -> None:
    mask = Image.new("L", image.size, 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, image.width - 1, image.height - 1), radius, fill=255)
    base.paste(image, xy, mask)


def main() -> None:
    canvas = Image.new("RGB", (WIDTH, HEIGHT), BG)
    draw = ImageDraw.Draw(canvas)

    for y in range(HEIGHT):
        blend = y / HEIGHT
        color = (
            int(11 + 8 * blend),
            int(16 + 13 * blend),
            int(13 + 10 * blend),
        )
        draw.line((0, y, WIDTH, y), fill=color)

    draw.rounded_rectangle((52, 54, 272, 100), 23, fill="#193d30")
    draw.text((74, 64), "AGENT REPLAY", font=font(24), fill=GREEN)

    draw.text((52, 154), "BAD AI EDIT?", font=font(64), fill=TEXT)
    draw.text((52, 244), "UNDO ONE", font=font(76), fill=TEXT)
    draw.text((52, 336), "FILE.", font=font(96), fill=GREEN)

    draw.text((56, 474), "Step Code plugin for safe, selective restore", font=font(23, False), fill=MUTED)
    draw.text((56, 512), "StepUp Hackathon 2026", font=font(20, False), fill=MUTED)

    draw.rounded_rectangle((52, 594, 326, 650), 16, fill="#18251e", outline=BORDER, width=2)
    draw.ellipse((72, 612, 90, 630), fill=GREEN)
    draw.text((104, 606), "1 FILE. NOT THE WORKSPACE.", font=font(18), fill=TEXT)

    screenshot = Image.open(SOURCE).convert("RGB")
    screenshot = screenshot.resize((700, 438), Image.Resampling.LANCZOS)

    shadow = Image.new("RGBA", (740, 478), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow)
    shadow_draw.rounded_rectangle((20, 20, 720, 458), 26, fill=(0, 0, 0, 180))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18))
    canvas.paste(shadow, (500, 104), shadow)

    draw.rounded_rectangle((520, 124, 1240, 582), 24, fill=PANEL, outline=BORDER, width=2)
    rounded_paste(canvas, screenshot, (530, 134), 16)

    draw.rounded_rectangle((986, 104, 1240, 154), 18, fill="#3a1d1b", outline="#6f3430", width=2)
    draw.text((1008, 115), "RESTORE 1 FILE", font=font(22), fill=RED)

    draw.rounded_rectangle((530, 606, 1240, 662), 16, fill="#111914", outline=BORDER, width=2)
    draw.text((552, 618), "CHECKPOINT  →  DIFF  →  CONFIRM  →  RESTORE", font=font(20), fill=MUTED)

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(OUTPUT, optimize=True)
    print(OUTPUT)


if __name__ == "__main__":
    main()
