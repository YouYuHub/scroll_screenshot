$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$taskRoot = Split-Path -Parent $PSScriptRoot
$outputDirectory = Join-Path $taskRoot 'dist'
New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null

# Extension package contents. Everything not listed here stays out of the zip,
# so keep this list explicit: build scripts, tests and store assets must not ship.
$entries = @('manifest.json', 'background.js', 'content.js', 'popup.html', 'popup.js',
    'result.html', 'result.js', 'support.html', 'styles.css', 'lib', 'icons', '_locales', 'support')
$files = @()
foreach ($entry in $entries) {
    $path = Join-Path $taskRoot $entry
    if (-not (Test-Path $path)) { throw "Missing package entry: $entry" }
    if (Test-Path $path -PathType Container) {
        $files += Get-ChildItem -Path $path -Recurse -File
    } else {
        $files += Get-Item -Path $path
    }
}

$archivePath = Join-Path $outputDirectory 'yt-scrollshot-edge.zip'
if (Test-Path $archivePath) { Remove-Item $archivePath -Force }

# Build the archive by hand: Compress-Archive writes entry names with backslashes,
# which is not valid for extensions - Edge then reports the manifest as missing.
# Zip entry names must always use forward slashes.
$archive = [System.IO.Compression.ZipFile]::Open($archivePath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in $files) {
        $relative = $file.FullName.Substring($taskRoot.Length + 1) -replace '\\', '/'
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $archive, $file.FullName, $relative,
            [System.IO.Compression.CompressionLevel]::Optimal)
    }
} finally {
    $archive.Dispose()
}

# Fail loudly if the archive is unusable as an extension package.
$check = [System.IO.Compression.ZipFile]::OpenRead($archivePath)
try {
    $names = $check.Entries | ForEach-Object { $_.FullName }
    if ($names -contains 'manifest.json' -eq $false) { throw 'manifest.json is not at the archive root' }
    $bad = $names | Where-Object { $_ -match '\\' }
    if ($bad) { throw "Entry names contain backslashes: $($bad -join ', ')" }
    $locales = $names | Where-Object { $_ -match '^_locales/[^/]+/messages\.json$' }
    Write-Output ("entries: {0} | locales: {1}" -f $names.Count, $locales.Count)
} finally {
    $check.Dispose()
}

Write-Output $archivePath
