$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

$modelRoot = Join-Path (Get-Location) "models"
$tempRoot = Join-Path $env:TEMP ("kurolace-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $modelRoot, $tempRoot | Out-Null

$assets = @(
    @{
        Name = "kurolace-embed-base-zh-v1"
        Url = "https://github.com/bxybfy-hash/kurolace-memory-models/releases/download/v1.0.0/kurolace-embed-base-zh-v1-onnx-int8.zip"
        Sha256 = "ed6753619e8f007f936beeefceaf5e8d3ccd28a3cb02e2855bc3ff6571897cfa"
    },
    @{
        Name = "kurolace-reranker-tiny-zh-v1"
        Url = "https://github.com/bxybfy-hash/kurolace-memory-models/releases/download/v1.0.0/kurolace-reranker-tiny-zh-v1-onnx-int8.zip"
        Sha256 = "d11be6d4b4f81a9aa090a4d576ad0adcef3e5754e20dadab3996bbd221b3a777"
    }
)

try {
    foreach ($asset in $assets) {
        $target = Join-Path $modelRoot $asset.Name
        $expectedModel = Join-Path $target "model_quantized.onnx"
        $expectedVocab = Join-Path $target "vocab.txt"
        if ((Test-Path $expectedModel) -and (Test-Path $expectedVocab)) {
            Write-Host "$($asset.Name) already installed; skipping."
            continue
        }

        $zip = Join-Path $tempRoot ($asset.Name + ".zip")
        $extract = Join-Path $tempRoot $asset.Name
        Write-Host "Downloading $($asset.Name)..."
        Invoke-WebRequest -Uri $asset.Url -OutFile $zip

        $actualHash = (Get-FileHash -Path $zip -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $asset.Sha256) {
            throw "SHA-256 mismatch for $($asset.Name). Expected $($asset.Sha256), got $actualHash."
        }

        Expand-Archive -Path $zip -DestinationPath $extract -Force
        $modelFile = Get-ChildItem -Path $extract -Filter "model_quantized.onnx" -File -Recurse | Select-Object -First 1
        $vocabFile = Get-ChildItem -Path $extract -Filter "vocab.txt" -File -Recurse | Select-Object -First 1
        if (-not $modelFile -or -not $vocabFile) {
            throw "Archive layout for $($asset.Name) did not contain model_quantized.onnx and vocab.txt."
        }

        New-Item -ItemType Directory -Force -Path $target | Out-Null
        Copy-Item -Path (Join-Path $modelFile.Directory.FullName "*") -Destination $target -Recurse -Force
        if (-not (Test-Path $expectedModel) -or -not (Test-Path $expectedVocab)) {
            throw "Installation validation failed for $($asset.Name)."
        }
        Write-Host "$($asset.Name) installed and SHA-256 verified." -ForegroundColor Green
    }

    Write-Host ""
    Write-Host "Kurolace models installed under .\models."
    Write-Host "Restart the stack with .\scripts\start.ps1, then check http://127.0.0.1:8010/health."
}
finally {
    Remove-Item -Path $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
}
