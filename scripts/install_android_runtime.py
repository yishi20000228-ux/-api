from __future__ import annotations

from pathlib import Path
import re
import shutil

source_root = Path("android-runtime/src/main/java/com/apihub/client")
if not source_root.is_dir():
    raise SystemExit(f"Android runtime source directory is missing: {source_root}")

target_root = Path("android/app/src/main/java/com/apihub/client")
target_root.mkdir(parents=True, exist_ok=True)

# Copy the generated, hash-pinned Android ARM64 PRoot runtime into the APK assets.
runtime_assets = Path("android-runtime/src/main/assets/proot-arm64")
if not (runtime_assets / "manifest.json").is_file():
    raise SystemExit("Android ARM64 PRoot assets are missing. Run scripts/build_android_proot_runtime.py first.")
# Original MIT-licensed generic PRoot desktop compatibility helpers (no QQ payload or SnowLuma library).
desktop_assets = Path("android-runtime/src/main/assets/desktop")
if not (desktop_assets / "guest-compat").is_file():
    raise SystemExit("Linux desktop compatibility assets are missing.")
target_desktop_assets = Path("android/app/src/main/assets/desktop")
if target_desktop_assets.exists():
    shutil.rmtree(target_desktop_assets)
shutil.copytree(desktop_assets, target_desktop_assets)

target_assets = Path("android/app/src/main/assets/proot-arm64")
if target_assets.exists():
    shutil.rmtree(target_assets)
shutil.copytree(runtime_assets, target_assets)

# Android 15+ restricts execute permission on ordinary writable app-data files.
# Package PRoot and its loader as native libraries so PackageManager extracts
# them into nativeLibraryDir (apk_data_file), the supported executable location.
jni_root = Path("android/app/src/main/jniLibs/arm64-v8a")
if jni_root.exists():
    shutil.rmtree(jni_root)
jni_root.mkdir(parents=True, exist_ok=True)
shutil.copy2(runtime_assets / "proot", jni_root / "libapi_hub_proot.so")
shutil.copy2(runtime_assets / "loader", jni_root / "libapi_hub_proot_loader.so")
for library in (runtime_assets / "lib").glob("*.so*"):
    if library.is_file():
        shutil.copy2(library, jni_root / library.name)

sources = sorted(source_root.glob("*.java"))
if not sources:
    raise SystemExit("No Android runtime Java sources were found.")

for source in sources:
    target = target_root / source.name
    shutil.copyfile(source, target)
    if not target.read_text(encoding="utf-8").startswith("package com.apihub.client;"):
        raise SystemExit(f"Generated Android runtime has an unexpected Java package: {source.name}")

# NanoHTTPD is the embedded loopback HTTP transport used by the phone-local API service.
gradle = Path("android/app/build.gradle")
if not gradle.is_file():
    raise SystemExit("Generated Android app/build.gradle was not found.")
gradle_text = gradle.read_text(encoding="utf-8")

# Extract packaged JNI payloads to nativeLibraryDir, the Android-approved
# executable location. AGP requires this Gradle DSL instead of the manifest
# android:extractNativeLibs attribute.
if "useLegacyPackaging" not in gradle_text:
    android_match = re.search(r"android\\s*\\{", gradle_text)
    if not android_match:
        raise SystemExit("Could not locate android block in generated Android build.gradle.")
    packaging = """
    packagingOptions {
        jniLibs {
            useLegacyPackaging = true
        }
    }
"""
    gradle_text = gradle_text[:android_match.end()] + chr(10) + packaging + gradle_text[android_match.end():]
dependencies = [
    "implementation 'org.nanohttpd:nanohttpd:2.3.1'",
    "implementation 'org.apache.commons:commons-compress:1.27.1'",
    "implementation 'org.tukaani:xz:1.10'",
]
missing = [dependency for dependency in dependencies if dependency not in gradle_text]
if missing:
    match = re.search(r"dependencies\s*\{", gradle_text)
    if not match:
        raise SystemExit("Could not locate dependencies block in generated Android build.gradle.")
    gradle_text = gradle_text[:match.end()] + chr(10) + "    " + chr(10).join(missing) + gradle_text[match.end():]
    gradle.write_text(gradle_text, encoding="utf-8")

# A user-enabled local HTTP gateway is a foreground service on modern Android.
manifest = Path("android/app/src/main/AndroidManifest.xml")
manifest_text = manifest.read_text(encoding="utf-8")

permissions = [
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
    "android.permission.POST_NOTIFICATIONS",
]
for permission in permissions:
    if permission not in manifest_text:
        manifest_text = manifest_text.replace(
            "<manifest ",
            "<manifest ",
            1
        )
        manifest_text = manifest_text.replace(
            "<application",
            f'<uses-permission android:name="{permission}" />' + chr(10) + "    <application",
            1
        )

service_name = "com.apihub.client.ApiGatewayService"
if service_name not in manifest_text:
    service = """
        <service
            android:name="com.apihub.client.ApiGatewayService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="User-enabled local OpenAI-compatible API gateway" />
        </service>
"""
    manifest_text = manifest_text.replace("</application>", service + "    </application>", 1)


# The PRoot-backed AstrBot supervisor owns only the process it starts.
astrbot_service = "com.apihub.client.AstrBotRuntimeService"
if astrbot_service not in manifest_text:
    if "android.permission.FOREGROUND_SERVICE_SPECIAL_USE" not in manifest_text:
        manifest_text = manifest_text.replace(
            "<application",
            '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />' + chr(10) + "    <application",
            1
        )
    service = """
        <service
            android:name="com.apihub.client.AstrBotRuntimeService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="User-started local AstrBot and OneBot runtime" />
        </service>
"""
    manifest_text = manifest_text.replace("</application>", service + "    </application>", 1)


# The personal QQ protocol runtime is supervised independently from AstrBot.
snowluma_service = "com.apihub.client.SnowLumaRuntimeService"
if snowluma_service not in manifest_text:
    service = """
        <service
            android:name="com.apihub.client.SnowLumaRuntimeService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="User-started local personal QQ protocol runtime" />
        </service>
"""
    manifest_text = manifest_text.replace("</application>", service + "    </application>", 1)


# The local Linux QQ desktop is supervised independently from AstrBot and SnowLuma.
desktop_service = "com.apihub.client.LinuxDesktopRuntimeService"
if desktop_service not in manifest_text:
    service = """
        <service
            android:name="com.apihub.client.LinuxDesktopRuntimeService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="User-started local Linux desktop and QQ client for QR login" />
        </service>
"""
    manifest_text = manifest_text.replace("</application>", service + "    </application>", 1)

manifest.write_text(manifest_text, encoding="utf-8")
print(f"Installed {len(sources)} Android runtime Java source files, NanoHTTPD dependency and foreground services including Linux QQ desktop.")
