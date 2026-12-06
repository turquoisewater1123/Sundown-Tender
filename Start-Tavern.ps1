$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$node = Join-Path $root 'runtime\node\node.exe'
$tavern = Join-Path $root 'SillyTavern'
$logs = Join-Path $root 'logs'

$env:SILLYTAVERN_LISTEN = 'false'
$env:SILLYTAVERN_PORT = '8000'

if (-not (Test-Path (Join-Path $tavern 'node_modules'))) {
    throw 'SillyTavern source or dependencies are missing.'
}

New-Item -ItemType Directory -Path $logs -Force | Out-Null
Write-Host 'SillyTavern: http://127.0.0.1:8000'
Push-Location -LiteralPath $tavern
try {
    & $node server.js
    if ($LASTEXITCODE -ne 0) { throw "SillyTavern exited with code $LASTEXITCODE." }
} finally {
    Pop-Location
}
