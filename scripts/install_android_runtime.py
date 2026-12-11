from __future__ import annotations

from pathlib import Path
import shutil

source = Path("android-runtime/src/main/java/com/apihub/client/ProviderSessionWebView.java")
if not source.is_file():
    raise SystemExit(f"Android runtime source is missing: {source}")

root = Path("android/app/src/main/java/com/apihub/client")
root.mkdir(parents=True, exist_ok=True)
target = root / source.name
shutil.copyfile(source, target)

if not target.read_text(encoding="utf-8").startswith("package com.apihub.client;"):
    raise SystemExit("Generated Android runtime has an unexpected Java package.")

print(f"Installed app-owned provider WebView transport: {target}")
