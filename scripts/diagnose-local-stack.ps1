$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

function Test-TcpPort {
    param(
        [string]$Name,
        [string]$HostName = "127.0.0.1",
        [int]$Port
    )
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $async = $client.BeginConnect($HostName, $Port, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne(1800, $false)) {
            return [pscustomobject]@{ Name = $Name; Port = $Port; Status = "TIMEOUT" }
        }
        $client.EndConnect($async)
        return [pscustomobject]@{ Name = $Name; Port = $Port; Status = "OPEN" }
    }
    catch {
        return [pscustomobject]@{ Name = $Name; Port = $Port; Status = "CLOSED" }
    }
    finally {
        $client.Close()
    }
}

$ports = @(
    (Test-TcpPort -Name "Token-Free Gateway" -Port 3456),
    (Test-TcpPort -Name "OCS Adapter" -Port 8070),
    (Test-TcpPort -Name "Doubao API compatibility" -Port 8081),
    (Test-TcpPort -Name "Local question bank" -Port 8060)
)
$ports | Format-Table -AutoSize

$envFile = Join-Path (Get-Location) ".env"
$tfgKey = $env:TFG_API_KEY
if (-not $tfgKey -and (Test-Path $envFile)) {
    foreach ($line in Get-Content $envFile) {
        if ($line -match '^\s*TFG_API_KEY\s*=(.*)$') {
            $tfgKey = $matches[1].Trim().Trim('"').Trim("'")
            break
        }
    }
}

$tfgBase = if ($env:TFG_LOCAL_BASE_URL) { $env:TFG_LOCAL_BASE_URL.TrimEnd("/") } else { "http://127.0.0.1:3456/v1" }
if (($ports | Where-Object { $_.Name -eq "Token-Free Gateway" -and $_.Status -eq "OPEN" }).Count -eq 0) {
    Write-Host "TFG is not listening on 3456. Start the existing TFG service first." -ForegroundColor Yellow
    exit 2
}
if ([string]::IsNullOrWhiteSpace($tfgKey) -or $tfgKey -match "change-this") {
    Write-Host "TFG port is open, but TFG_API_KEY is missing from process environment and .env." -ForegroundColor Yellow
    Write-Host "No key was displayed. Set the same key that the existing TFG service expects."
    exit 3
}

try {
    $headers = @{ Authorization = "Bearer $tfgKey"; Accept = "application/json" }
    $models = Invoke-RestMethod -Uri "$tfgBase/models" -Headers $headers -Method Get -TimeoutSec 12
    $count = @($models.data).Count
    Write-Host "TFG API authentication: OK" -ForegroundColor Green
    Write-Host "Models advertised by TFG: $count"
    if ($count -gt 0) {
        $models.data | ForEach-Object { if ($_.id) { Write-Host ("  - " + $_.id) } }
    }
    else {
        Write-Host "TFG returned an empty model list. Check provider authorization in the existing browser session." -ForegroundColor Yellow
        exit 4
    }
}
catch {
    $statusCode = $null
    if ($_.Exception.Response) { $statusCode = [int]$_.Exception.Response.StatusCode }
    if ($statusCode -eq 401 -or $statusCode -eq 403) {
        Write-Host "TFG is reachable, but TFG_API_KEY was rejected. Check the existing service configuration." -ForegroundColor Red
    }
    else {
        Write-Host ("TFG HTTP check failed: " + $_.Exception.Message) -ForegroundColor Red
    }
    exit 5
}

Write-Host ""
Write-Host "Diagnostic complete. This script only checks connectivity; it does not restart or modify any existing service."
