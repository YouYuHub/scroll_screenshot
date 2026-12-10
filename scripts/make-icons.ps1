$ErrorActionPreference = 'Stop'
& node (Join-Path $PSScriptRoot 'make-icons.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Icon export failed. Install the development dependencies with npm install and verify Edge is available.' }