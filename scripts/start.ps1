$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker Desktop is required. Install/start Docker Desktop, then rerun this script."
}
if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env. Set three separate strong keys, then run this script again." -ForegroundColor Yellow
    exit 2
}

python "scripts/sync_tfg_models.py"
if ($LASTEXITCODE -ne 0) {
    throw "Model sync failed. Start Token-Free Gateway, authorize at least one provider, and check TFG_API_KEY."
}

docker compose up -d --build
if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose failed. Run 'docker compose logs' to inspect the error."
}

Write-Host ""
Write-Host "AI API Hub is starting."
Write-Host "Model API: http://127.0.0.1:4000/v1"
Write-Host "Memory API: http://127.0.0.1:8010"
Write-Host "Use LITELLM_MASTER_KEY from .env as the OpenAI-compatible API key."
