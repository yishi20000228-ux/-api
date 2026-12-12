from __future__ import annotations

from pathlib import Path
import re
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

# NanoHTTPD is the embedded loopback HTTP transport used by the phone-local API service.
gradle = Path("android/app/build.gradle")
if not gradle.is_file():
    raise SystemExit("Generated Android app/build.gradle was not found.")
gradle_text = gradle.read_text(encoding="utf-8")

# Extract packaged JNI payloads to nativeLibraryDir, the Android-approved
# executable location. AGP requires this Gradle DSL instead of the manifest
# android:extractNativeLibs attribute.
if "useLegacyPackaging" not in gradle_text:
    android_match = re.search(r"android\s*\{", gradle_text)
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


manifest.write_text(manifest_text, encoding="utf-8")
print(f"Installed {len(sources)} Android runtime Java source files, NanoHTTPD dependency and foreground services for the local API service.")
