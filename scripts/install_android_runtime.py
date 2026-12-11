from __future__ import annotations

from pathlib import Path
import shutil

source_root = Path("android-runtime/src/main/java/com/apihub/client")
if not source_root.is_dir():
    raise SystemExit(f"Android runtime source directory is missing: {source_root}")

target_root = Path("android/app/src/main/java/com/apihub/client")
target_root.mkdir(parents=True, exist_ok=True)

sources = sorted(source_root.glob("*.java"))
if not sources:
    raise SystemExit("No Android runtime Java sources were found.")

for source in sources:
    target = target_root / source.name
    shutil.copyfile(source, target)
    if not target.read_text(encoding="utf-8").startswith("package com.apihub.client;"):
        raise SystemExit(f"Generated Android runtime has an unexpected Java package: {source.name}")

print(f"Installed {len(sources)} Android runtime Java source files into {target_root}")
