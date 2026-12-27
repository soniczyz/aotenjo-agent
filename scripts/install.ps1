[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [Parameter(Mandatory = $true)]
    [string]$GameDir,
    [switch]$Update,
    [switch]$StageForNextLaunch
)
$ErrorActionPreference = 'Stop'
$gameRoot = [System.IO.Path]::GetFullPath($GameDir)
$executable = Join-Path $gameRoot 'Aotenjo.exe'
$assets = Join-Path $gameRoot 'Aotenjo_Data\StreamingAssets'
if (-not (Test-Path -LiteralPath $executable -PathType Leaf) -or
    -not (Test-Path -LiteralPath $assets -PathType Container)) {
    throw 'GameDir must contain Aotenjo.exe and Aotenjo_Data\StreamingAssets.'
}
$running = [bool](Get-Process -Name 'Aotenjo' -ErrorAction SilentlyContinue)
if ($StageForNextLaunch -and -not $Update) {
    throw '-StageForNextLaunch requires -Update.'
}
if ($running -and -not $StageForNextLaunch) {
    throw 'Close Aotenjo before installing, or use -Update -StageForNextLaunch for the next launch.'
}
$source = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\mod\aotenjo_agent')).Path
$target = Join-Path (Join-Path $assets 'mods') 'aotenjo_agent'
$exists = Test-Path -LiteralPath $target
if ($exists) {
    $manifestPath = Join-Path $target 'modinfo.json'
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
        throw 'Existing target has no manifest. Installation stopped.'
    }
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($manifest.modID -ne 'aotenjo_agent') { throw 'Existing target has a different mod ID.' }
    if (-not $Update) { throw 'The mod is already installed. Use -Update to back it up and update it.' }
}
$files = @('script\init.lua', 'script\aotenjo_agent\json.lua', 'script\aotenjo_agent\bridge.lua', 'script\aotenjo_agent\search.lua', 'script\aotenjo_agent\menus.lua', 'script\aotenjo_agent\flow.lua', 'script\aotenjo_agent\inventory.lua', 'script\aotenjo_agent\knowledge.lua', 'script\aotenjo_agent\observations.lua', 'modinfo.json')
foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath (Join-Path $source $file) -PathType Leaf)) {
        throw "Missing source file: $file"
    }
}
if ($PSCmdlet.ShouldProcess($target, 'Install Aotenjo Agent mod')) {
    if ($exists) {
        $backupRoot = Join-Path $env:LOCALAPPDATA 'AotenjoAgent\backups'
        New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
        $backup = Join-Path $backupRoot ([Guid]::NewGuid().ToString('N'))
        Copy-Item -LiteralPath $target -Destination $backup -Recurse
        Write-Output "Backup: $backup"
    }
    foreach ($file in $files) {
        $destination = Join-Path $target $file
        New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
        $temporary = $destination + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
        Copy-Item -LiteralPath (Join-Path $source $file) -Destination $temporary
        try {
            if (Test-Path -LiteralPath $destination -PathType Leaf) {
                [System.IO.File]::Replace($temporary, $destination, [System.Management.Automation.Language.NullString]::Value)
            } else {
                [System.IO.File]::Move($temporary, $destination)
            }
        } finally {
            if (Test-Path -LiteralPath $temporary -PathType Leaf) { Remove-Item -LiteralPath $temporary }
        }
    }
    Write-Output "Installed: $target"
}


