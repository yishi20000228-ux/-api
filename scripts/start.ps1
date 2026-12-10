$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker Desktop is required. Install and start Docker Desktop, then rerun this script."
}
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    throw "Python 3.11+ is required for local configuration and model setup. Install Python, then rerun this script."
}
if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env. Configure at least one model provider (or enable the local model), then run again. Local service keys are generated automatically." -ForegroundColor Yellow
    exit 2
}

$envValues = @{}
Get-Content ".env" | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
        $envValues[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
    }
}
function New-LocalSecret {
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] 32
    $rng.GetBytes($bytes)
    $rng.Dispose()
    return "sk-" + [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

$envLines = @(Get-Content ".env")
$secretsChanged = $false
foreach ($name in @("API_HUB_KEY", "LITELLM_MASTER_KEY", "MEMORY_API_KEY")) {
    $value = $envValues[$name]
    if ([string]::IsNullOrWhiteSpace($value) -or $value -match "change-this" -or $value.Length -lt 24) {
        $value = New-LocalSecret
        $envValues[$name] = $value
        $found = $false
        for ($i = 0; $i -lt $envLines.Count; $i++) {
            if ($envLines[$i] -match ("^" + [regex]::Escape($name) + "=")) {
                $envLines[$i] = "$name=$value"
                $found = $true
            }
        }
        if (-not $found) { $envLines += "$name=$value" }
        $secretsChanged = $true
    }
}
if ($secretsChanged) {
    $utf8NoBom = New-Object System.Text.UTF8Encoding -ArgumentList $false
    [System.IO.File]::WriteAllLines((Join-Path (Get-Location) ".env"), $envLines, $utf8NoBom)
    Write-Host "Generated strong local service keys and saved them to .env." -ForegroundColor Green
}
Write-Host "API Hub client key (use this in UI, Android and port 4010): $($envValues['API_HUB_KEY'])" -ForegroundColor Cyan

python "scripts/generate_config.py"
if ($LASTEXITCODE -ne 0) {
    throw "Provider configuration failed. Set PROVIDER_n_BASE_URL, PROVIDER_n_API_KEY and PROVIDER_n_MODEL, or enable the local model."
}

# Kurolace is optional at runtime, but install its small CPU models on first start.
# If GitHub is unavailable, continue with the built-in SQLite FTS/keyword fallback.
python "scripts/download_kurolace_models.py"
if ($LASTEXITCODE -ne 0) {
    Write-Warning "Kurolace models are unavailable; memory search will use keyword fallback until models are installed."
}

if ($envValues["ENABLE_LOCAL_MODEL"] -match "^(?i:true|1|yes)$") {
    docker compose --profile local-model up -d --build
} else {
    docker compose up -d --build
}
if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose failed. Run 'docker compose logs' to inspect the error."
}

Write-Host "Waiting for the API and memory services..."
$servicesReady = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    try {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 3
        if ($health.status -eq "ok" -and $health.litellm -eq "reachable" -and $health.memory -eq "reachable") {
            $servicesReady = $true
            break
        }
    } catch {
        # Containers may still be starting; retry for up to one minute.
    }
    Start-Sleep -Seconds 2
}
if ($servicesReady) {
    Write-Host "API and memory services are ready." -ForegroundColor Green
} else {
    Write-Warning "Containers were started, but health checks did not pass within one minute. Run 'docker compose logs -f' to inspect."
}

Write-Host ""
Write-Host "Standalone AI API Hub is starting."
Write-Host "Web UI: http://127.0.0.1:8080"
Write-Host "Model API (direct): http://127.0.0.1:4000/v1"
Write-Host "Model API (with memory): http://127.0.0.1:4010/v1"
Write-Host "Memory API: http://127.0.0.1:8010"
Write-Host "No TFG, Edge CDP, OCS, or existing local adapters are required."
