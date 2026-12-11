$ErrorActionPreference = "SilentlyContinue"
$target = Join-Path $env:LOCALAPPDATA "Programs\API Hub"
$desktop = [Environment]::GetFolderPath("Desktop")
Remove-Item (Join-Path $desktop "API Hub.lnk") -Force
Remove-Item (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\API Hub") -Recurse -Force
if (Test-Path $target) {
    $stop = Join-Path $target "stop.ps1"
    if (Test-Path $stop) { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $stop }
    Remove-Item $target -Recurse -Force
}
Write-Host "API Hub application removed. Local provider profile and API key were kept under %LOCALAPPDATA%\APIHub."
