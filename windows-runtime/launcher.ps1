$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$node = Join-Path $root "runtime\node.exe"
$server = Join-Path $root "windows-runtime\server.mjs"
if (!(Test-Path $node)) { throw "Bundled Node runtime is missing: $node" }
if (!(Test-Path $server)) { throw "API Hub runtime is missing: $server" }

$dataDir = Join-Path $env:LOCALAPPDATA "APIHub"
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$stdoutLog = Join-Path $dataDir "server.out.log"
$stderrLog = Join-Path $dataDir "server.err.log"
$existing = Get-NetTCPConnection -LocalAddress "127.0.0.1" -LocalPort 3456 -State Listen -ErrorAction SilentlyContinue
if ($existing) {
    $isApiHub = $false
    try {
        $health = Invoke-RestMethod "http://127.0.0.1:3456/health" -TimeoutSec 2
        $isApiHub = $health.runtime -eq "windows-local"
    } catch {}
    if (!$isApiHub) { throw "Port 3456 is already in use by another application." }
}
if (!$existing) {
    Start-Process -FilePath $node -ArgumentList ('"' + $server + '"') -WorkingDirectory (Join-Path $root "windows-runtime") -WindowStyle Hidden -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog
    $ready = $false
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $response = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:3456/health" -TimeoutSec 2
            if ($response.StatusCode -eq 200) { $ready = $true; break }
        } catch {}
    }
    if (!$ready) { throw "API Hub did not start. Check logs at $stdoutLog and $stderrLog" }
}
$edgeCandidates = @(
    (Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe"),
    (Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"),
    (Join-Path $env:LOCALAPPDATA "Microsoft\Edge\Application\msedge.exe")
)
$edge = $edgeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($edge) {
    Start-Process -FilePath $edge -ArgumentList @("--app=http://127.0.0.1:3456", "--no-first-run")
} else {
    Start-Process "http://127.0.0.1:3456"
}
