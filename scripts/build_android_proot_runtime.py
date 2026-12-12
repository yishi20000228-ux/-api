from __future__ import annotations

import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "android-runtime" / "src" / "main" / "assets" / "proot-arm64"
REPO = "https://packages.termux.dev/apt/termux-main"
INDEX = REPO + "/dists/stable/main/binary-aarch64/Packages.gz"
PINNED = {
    "proot": "5.1.107.105",
    "libtalloc": "2.5.0",
    "libandroid-shmem": "0.7",
}


def fetch(url: str, target: Path) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": "API-Hub-Android-Runtime/1.0"})
    with urllib.request.urlopen(request, timeout=90) as response, target.open("wb") as stream:
        shutil.copyfileobj(response, stream)


def parse_index(raw: bytes) -> dict[str, dict[str, str]]:
    text = gzip.decompress(raw).decode("utf-8")
    result: dict[str, dict[str, str]] = {}
    for stanza in text.split("\n\n"):
        fields: dict[str, str] = {}
        for line in stanza.splitlines():
            if line.startswith((" ", "\t")) or ":" not in line:
                continue
            key, value = line.split(":", 1)
            fields[key] = value.strip()
        name = fields.get("Package")
        if name:
            result[name] = fields
    return result


def verify_aarch64_elf(path: Path) -> None:
    header = path.read_bytes()[:20]
    if len(header) < 20 or header[:4] != b"\x7fELF":
        raise SystemExit(f"{path.name} is not an ELF binary")
    byte_order = "little" if header[5] == 1 else "big" if header[5] == 2 else None
    if byte_order is None or int.from_bytes(header[18:20], byte_order) != 183:
        raise SystemExit(f"{path.name} is not an AArch64 ELF binary")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    patchelf = shutil.which("patchelf")
    if not patchelf:
        # GitHub's ubuntu-latest runner is disposable; install the small ELF
        # editor needed to rewrite DT_NEEDED before JNI packaging.
        subprocess.run(["sudo", "apt-get", "update", "-qq"], check=True)
        subprocess.run(["sudo", "apt-get", "install", "-y", "-qq", "patchelf"], check=True)
        patchelf = shutil.which("patchelf")
    if not patchelf:
        raise SystemExit("patchelf installation failed; refusing to package unresolved PRoot dependencies")
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="api-hub-termux-") as temp_name:
        temp = Path(temp_name)
        index_file = temp / "Packages.gz"
        fetch(INDEX, index_file)
        packages = parse_index(index_file.read_bytes())
        records: dict[str, dict[str, str]] = {}
        extracted = temp / "root"
        extracted.mkdir()
        for name, version in PINNED.items():
            entry = packages.get(name)
            if not entry:
                raise SystemExit(f"Termux ARM64 package index has no {name} package")
            if entry.get("Version") != version:
                raise SystemExit(
                    f"{name} version drift: expected {version}, repository has {entry.get('Version')}. "
                    "Review the Termux build recipe and update the pin deliberately."
                )
            filename = entry.get("Filename")
            expected = entry.get("SHA256")
            if not filename or not expected or len(expected) != 64:
                raise SystemExit(f"{name} package index entry is missing Filename/SHA256")
            deb = temp / (name + ".deb")
            fetch(REPO + "/" + filename, deb)
            actual = sha256(deb)
            if actual.lower() != expected.lower():
                raise SystemExit(f"{name} .deb SHA-256 mismatch")
            subprocess.run(["dpkg-deb", "-x", str(deb), str(extracted)], check=True)
            records[name] = {"version": version, "filename": filename, "sha256": actual}

        proot = extracted / "data/data/com.termux/files/usr/bin/proot"
        loader = extracted / "data/data/com.termux/files/usr/libexec/proot/loader"
        lib_dir = extracted / "data/data/com.termux/files/usr/lib"
        if not proot.is_file() or not loader.is_file():
            raise SystemExit("Termux PRoot package layout changed: proot executable or loader missing")
        shutil.copy2(proot, OUT / "proot")
        shutil.copy2(loader, OUT / "loader")
        os.chmod(OUT / "proot", 0o755)
        os.chmod(OUT / "loader", 0o755)
        verify_aarch64_elf(OUT / "proot")
        verify_aarch64_elf(OUT / "loader")

        # Android's JNI packaging accepts .so payloads, not Termux's versioned
        # symlink names such as libtalloc.so.2. Copy the real ELF under a stable
        # .so filename and rewrite DT_NEEDED to that exact packaged filename.
        libs_out = OUT / "lib"
        libs_out.mkdir(exist_ok=True)
        dependency_map = {
            "libtalloc.so.2": ("libtalloc.so*", "libtalloc.so"),
            "libandroid-shmem.so": ("libandroid-shmem.so*", "libandroid-shmem.so"),
        }
        for needed, (pattern, packaged_name) in dependency_map.items():
            candidates = [p for p in lib_dir.glob(pattern) if p.is_file()]
            if not candidates:
                raise SystemExit(f"Required Termux dependency missing: {pattern}")
            # Resolve the versioned symlink to its real ELF payload.
            source = max(candidates, key=lambda p: len(p.name))
            target = libs_out / packaged_name
            shutil.copy2(source.resolve(), target)
            verify_aarch64_elf(target)

        for binary in (OUT / "proot", OUT / "loader"):
            dynamic = subprocess.run(["readelf", "-d", str(binary)], text=True, capture_output=True)
            if dynamic.returncode != 0:
                raise SystemExit(f"Could not inspect {binary.name} dynamic section: {dynamic.stderr}")
            if "There is no dynamic section" in dynamic.stdout:
                # Termux ships the PRoot loader as a static ELF; it has no DT_NEEDED entries.
                print(f"{binary.name} is statically linked; no shared dependencies to rewrite")
                continue
            needed = subprocess.check_output([patchelf, "--print-needed", str(binary)], text=True).splitlines()
            for old_name, (_, packaged_name) in dependency_map.items():
                if old_name in needed:
                    subprocess.run(
                        [patchelf, "--replace-needed", old_name, packaged_name, str(binary)],
                        check=True,
                    )
            remaining = subprocess.check_output([patchelf, "--print-needed", str(binary)], text=True).splitlines()
            unresolved = [name for name in remaining if name.startswith(("libtalloc.so.", "libandroid-shmem.so."))]
            if unresolved:
                raise SystemExit(f"{binary.name} retains unpackageable versioned dependencies: {unresolved}")
            print(f"{binary.name} DT_NEEDED: {', '.join(remaining)}")

        files = {}
        for path in [OUT / "proot", OUT / "loader", *sorted(libs_out.iterdir())]:
            files[str(path.relative_to(OUT))] = sha256(path)
        manifest = {
            "format": "api-hub-proot-runtime-v2",
            "architecture": "aarch64",
            "source": REPO,
            "packages": records,
            "files": files,
            "dependency_normalization": dependency_map,
        }
        (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        print("Prepared hash-pinned Termux ARM64 PRoot runtime assets with Android-compatible dependency names:")
        for name, record in records.items():
            print(f"  {name} {record['version']} {record['sha256']}")
        print(f"Output: {OUT}")


if __name__ == "__main__":
    main()
