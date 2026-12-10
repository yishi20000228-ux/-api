$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker Desktop is required. Install and start Docker Desktop, then rerun this script."
}
if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env. Set three separate strong keys, then run this script again." -ForegroundColor Yellow
    exit 2
}

$envValues = @{}
Get-Content ".env" | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
        $envValues[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
    }
}
foreach ($name in @("LITELLM_MASTER_KEY", "TFG_API_KEY", "MEMORY_API_KEY")) {
    $value = $envValues[$name]
    if ([string]::IsNullOrWhiteSpace($value) -or $value -match "change-this" -or $value.Length -lt 24) {
        throw "$name in .env must be a separate random secret of at least 24 characters."
    }
}

python "scripts/sync_tfg_models.py"
if ($LASTEXITCODE -ne 0) {
    throw "Model sync failed. Start Token-Free Gateway, authorize at least one provider, and check TFG_API_KEY."
}

if ($envValues["ENABLE_LOCAL_MODEL"] -match "^(?i:true|1|yes)$") {
    docker compose --profile local-model up -d --build
} else {
    docker compose up -d --build
}
if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose failed. Run 'docker compose logs' to inspect the error."
}

Write-Host ""
Write-Host "AI API Hub is starting."
Write-Host "Model API (direct): http://127.0.0.1:4000/v1"
Write-Host "Model API (with memory): http://127.0.0.1:4010/v1"
Write-Host "Memory API: http://127.0.0.1:8010"
Write-Host "Use LITELLM_MASTER_KEY from .env as the OpenAI-compatible API key."
