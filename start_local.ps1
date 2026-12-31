[CmdletBinding()]
param(
    [switch]$Dev,
    [switch]$Check
)
$ErrorActionPreference = 'Stop'
$offline = Join-Path $PSScriptRoot 'standalone\SpanAudit.html'
if ($Dev) {
    Push-Location -LiteralPath $PSScriptRoot
    try {
        if (-not (Test-Path -LiteralPath 'node_modules\.bin\vite.cmd')) {
            npm.cmd ci --no-fund --no-audit
            if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
        }
        npm.cmd run dev -- --host 127.0.0.1 --open
        if ($LASTEXITCODE -ne 0) { throw 'Unable to start Vite' }
    } finally {
        Pop-Location
    }
} else {
    if (-not (Test-Path -LiteralPath $offline -PathType Leaf)) {
        throw 'Missing standalone/SpanAudit.html. Run npm run build:offline first.'
    }
    if ($Check) {
        $html = Get-Content -LiteralPath $offline -Raw -Encoding UTF8
        if ($html -match '<script[^>]*\ssrc=' -or $html -match '<link[^>]*rel="stylesheet"' -or $html -notmatch 'SpanAudit') {
            throw 'Unexpected external dependency or invalid standalone file.'
        }
        Write-Output "Offline file OK: $offline"
    } else {
        Invoke-Item -LiteralPath $offline
    }
}
