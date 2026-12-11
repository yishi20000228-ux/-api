$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

# Keep secrets, generated config and downloaded models outside the source folder.
$dataRoot = Join-Path $env:APPDATA "APIHub"
New-Item -ItemType Directory -Force -Path $dataRoot | Out-Null
$envFile = Join-Path $dataRoot ".env"
$migratedLegacyEnv = $false
if (-not (Test-Path $envFile)) {
    if (Test-Path ".env") {
        Copy-Item ".env" $envFile
        $migratedLegacyEnv = $true
        Write-Host "Migrated the existing .env into $dataRoot" -ForegroundColor Yellow
    } else {
        Copy-Item ".env.example" $envFile
        Write-Host "Created $envFile. Configure a provider, then run again." -ForegroundColor Yellow
        exit 2
    }
}
$env:API_HUB_DATA_DIR = $dataRoot
$env:API_HUB_ENV_FILE = $envFile

$oldModels = Join-Path (Get-Location) "models"
$newModels = Join-Path $dataRoot "models"
if ((Test-Path $oldModels) -and -not (Test-Path $newModels)) {
    Copy-Item $oldModels $newModels -Recurse
}
New-Item -ItemType Directory -Force -Path $newModels | Out-Null

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker Desktop is required. Install and start Docker Desktop, then rerun this script."
}
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    throw "Python 3.11+ is required for local configuration and model setup. Install Python, then rerun this script."
}
$envValues = @{}
Get-Content $envFile | ForEach-Object {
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

$envLines = @(Get-Content $envFile)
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
    [System.IO.File]::WriteAllLines($envFile, $envLines, $utf8NoBom)
    Write-Host "Generated strong local service keys and saved them to AppData." -ForegroundColor Green
}
Write-Host "API Hub client key (use this in UI, Android and port 4010): $($envValues['API_HUB_KEY'])" -ForegroundColor Cyan

# Start the web-session adapter when explicitly enabled. The config generator
# discovers authorized model IDs from its real /v1/models endpoint.
if ($envValues["TFG_ENABLED"] -match "^(?i:true|1|yes)$") {
    if (-not (Get-Command token-free-gateway -ErrorAction SilentlyContinue)) {
        throw "Token-Free Gateway is enabled but not installed. Run .\\scripts\\setup-web-gateway.ps1 first."
    }
    if ([string]::IsNullOrWhiteSpace($envValues["TFG_API_KEY"]) -or $envValues["TFG_API_KEY"].Length -lt 32 -or $envValues["TFG_API_KEY"] -match "change-this") {
        $envValues["TFG_API_KEY"] = New-LocalSecret
        $foundTfgKey = $false
        for ($i = 0; $i -lt $envLines.Count; $i++) {
            if ($envLines[$i] -match '^TFG_API_KEY=') {
                $envLines[$i] = "TFG_API_KEY=$($envValues['TFG_API_KEY'])"
                $foundTfgKey = $true
            }
        }
        if (-not $foundTfgKey) { $envLines += "TFG_API_KEY=$($envValues['TFG_API_KEY'])" }
        $utf8NoBom = New-Object System.Text.UTF8Encoding -ArgumentList $false
        [System.IO.File]::WriteAllLines($envFile, $envLines, $utf8NoBom)
    }
    $env:TFG_API_KEY = $envValues["TFG_API_KEY"]
    token-free-gateway start
    if ($LASTEXITCODE -ne 0) { throw "Token-Free Gateway failed to start. Check Chrome and its local logs." }
    $tfgReady = $false
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        try {
            $null = Invoke-RestMethod -Uri "http://127.0.0.1:3456/health" -TimeoutSec 2
            $tfgReady = $true
            break
        } catch { Start-Sleep -Seconds 1 }
    }
    if (-not $tfgReady) { throw "Token-Free Gateway did not become ready on 127.0.0.1:3456." }
}

python "scripts/generate_config.py"
if ($LASTEXITCODE -ne 0) {
    throw "Provider configuration failed. Edit $envFile and set provider URL, key and model, or enable the local model."
}

# Kurolace is optional at runtime, but install its small CPU models on first start.
# If GitHub is unavailable, continue with the built-in SQLite FTS/keyword fallback.
python "scripts/download_kurolace_models.py"
if ($LASTEXITCODE -ne 0) {
    Write-Warning "Kurolace models are unavailable; memory search will use keyword fallback until models are installed."
}

if ($migratedLegacyEnv -and (Test-Path ".env")) {
    Remove-Item ".env" -Force
    Write-Host "Removed the old in-project .env after successful migration." -ForegroundColor Green
}
if ($envValues["ENABLE_LOCAL_MODEL"] -match "^(?i:true|1|yes)$") {
    docker compose --env-file $envFile --profile local-model up -d --build
} else {
    docker compose --env-file $envFile up -d --build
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
Write-Host "Web-session API routes are enabled when TFG_ENABLED=true and the adapter has authorized models."
