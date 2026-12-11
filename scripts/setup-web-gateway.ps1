$ErrorActionPreference = "Stop"

Write-Host "API Hub - Web-to-API Gateway setup" -ForegroundColor Cyan
Write-Host "This installs the upstream adapter; it does not install or export account credentials."
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "Node.js/npm is required. Install the current Node.js LTS, then rerun this script."
}
if (-not (Get-Command chrome -ErrorAction SilentlyContinue) -and
    -not (Test-Path "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") -and
    -not (Test-Path "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe")) {
    Write-Warning "Chrome/Chromium was not found on PATH or in common install locations. Install Chrome or Chromium before authorization."
}
if (-not (Get-Command token-free-gateway -ErrorAction SilentlyContinue)) {
    Write-Host "Installing Token-Free Gateway from its official npm package..."
    npm install --global token-free-gateway
}
Write-Host ""
Write-Host "Next: run 'token-free-gateway webauth' and sign in to the providers you own."
Write-Host "Set TFG_ENABLED=true in %APPDATA%\\APIHub\\.env, then run .\\scripts\\start.ps1; API Hub starts the adapter and generates its internal key."
Write-Host "TFG may listen on all host interfaces: keep Windows Firewall enabled and do not add a public inbound rule for port 3456."
Write-Host "Chrome CDP port 9222 must remain loopback-only and must never be exposed."
Write-Host "API Hub integration settings are documented in docs/WEB-TO-API-GATEWAY.md."
