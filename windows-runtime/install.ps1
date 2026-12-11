$ErrorActionPreference = "Stop"
$source = $PSScriptRoot
$target = Join-Path $env:LOCALAPPDATA "Programs\API Hub"
New-Item -ItemType Directory -Force -Path $target | Out-Null
Get-ChildItem -LiteralPath $source -Force | Copy-Item -Destination $target -Recurse -Force
$wsh = New-Object -ComObject WScript.Shell
$desktop = [Environment]::GetFolderPath("Desktop")
$shortcut = $wsh.CreateShortcut((Join-Path $desktop "API Hub.lnk"))
$shortcut.TargetPath = Join-Path $target "start.cmd"
$shortcut.WorkingDirectory = $target
$shortcut.Description = "API Hub local OpenAI-compatible gateway"
$shortcut.Save()
$menu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\API Hub"
New-Item -ItemType Directory -Force -Path $menu | Out-Null
$menuShortcut = $wsh.CreateShortcut((Join-Path $menu "API Hub.lnk"))
$menuShortcut.TargetPath = Join-Path $target "start.cmd"
$menuShortcut.WorkingDirectory = $target
$menuShortcut.Description = "API Hub local OpenAI-compatible gateway"
$menuShortcut.Save()
Start-Process (Join-Path $target "start.cmd")
Write-Host "API Hub installed to $target"
