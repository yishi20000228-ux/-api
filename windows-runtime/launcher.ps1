$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$node = Join-Path $root "runtime\node.exe"
$server = Join-Path $root "windows-runtime\server.mjs"
if (!(Test-Path $node)) { throw "Bundled Node runtime is missing: $node" }
if (!(Test-Path $server)) { throw "API Hub runtime is missing: $server" }

$existing = Get-NetTCPConnection -LocalAddress "127.0.0.1" -LocalPort 3456 -State Listen -ErrorAction SilentlyContinue
if (!$existing) {
    Start-Process -FilePath $node -ArgumentList $server -WorkingDirectory (Join-Path $root "windows-runtime") -WindowStyle Hidden
    Start-Sleep -Seconds 2
}
Start-Process "http://127.0.0.1:3456"
