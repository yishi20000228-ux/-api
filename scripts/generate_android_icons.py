from __future__ import annotations

from pathlib import Path
import cairosvg

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "ui" / "icon.svg"
RES = ROOT / "android" / "app" / "src" / "main" / "res"

if not SOURCE.is_file() or not RES.is_dir():
    raise SystemExit("Expected ui/icon.svg and generated Android resources.")

sizes = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
for density, size in sizes.items():
    folder = RES / f"mipmap-{density}"
    folder.mkdir(parents=True, exist_ok=True)
    output = folder / "ic_launcher.png"
    foreground = folder / "ic_launcher_foreground.png"
    cairosvg.svg2png(url=str(SOURCE), write_to=str(output), output_width=size, output_height=size)
    cairosvg.svg2png(url=str(SOURCE), write_to=str(foreground), output_width=size, output_height=size)

# Android 8+ adaptive launcher icon. Keep the same mark and palette across launchers.
adaptive = RES / "mipmap-anydpi-v26"
adaptive.mkdir(parents=True, exist_ok=True)
(adaptive / "ic_launcher.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n'
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
    '    <background android:drawable="@color/ic_launcher_background"/>\n'
    '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
    '</adaptive-icon>\n',
    encoding="utf-8",
)
values = RES / "values"
values.mkdir(parents=True, exist_ok=True)
(values / "ic_launcher_background.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\\n'
    '<resources><color name="ic_launcher_background">#F3EFFF</color></resources>\\n',
    encoding="utf-8",
)
print("Generated matching Android launcher icons for mdpi through xxxhdpi.")
