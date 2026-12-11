$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
$dataRoot = Join-Path $env:APPDATA "APIHub"
$envFile = Join-Path $dataRoot ".env"
if (-not (Test-Path $envFile) -and (Test-Path (Join-Path (Get-Location) ".env"))) {
    $dataRoot = Get-Location
    $envFile = Join-Path $dataRoot ".env"
}
if (-not (Test-Path $envFile)) { throw "API Hub settings were not found." }
$env:API_HUB_DATA_DIR = $dataRoot
docker compose --env-file $envFile down
