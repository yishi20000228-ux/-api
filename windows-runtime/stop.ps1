$ErrorActionPreference = "Stop"
$configPath = Join-Path $env:LOCALAPPDATA "APIHub\config.json"
if (!(Test-Path $configPath)) { Write-Host "API Hub config not found."; exit 0 }
$config = Get-Content $configPath -Raw | ConvertFrom-Json
if (!$config.apiKey) { Write-Host "API Hub key not found."; exit 0 }
try {
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:3456/api/runtime/shutdown" -Headers @{ Authorization = "Bearer $($config.apiKey)" } | Out-Null
    Write-Host "API Hub stopped."
} catch { Write-Host "API Hub is not running." }
