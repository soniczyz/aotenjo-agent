param([Parameter(Mandatory=$true)][string]$Source,[switch]$CloseOnly,[switch]$ProbeOnly)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
$OutputEncoding=[Console]::OutputEncoding
$gameRoot='D:/SteamLibrary/steamapps/common/Aotenjo'
$executable=[System.IO.Path]::GetFullPath((Join-Path $gameRoot 'Aotenjo.exe'))
$processes=@(Get-Process -Name Aotenjo -ErrorAction SilentlyContinue)
if($processes.Count -gt 1){throw '多个游戏进程，停止切换。'}
if($ProbeOnly){[pscustomobject]@{running=($processes.Count -eq 1)} | ConvertTo-Json -Compress;exit 0}
if($processes.Count -eq 1){
  $gameProcess=$processes[0]
  if([System.IO.Path]::GetFullPath($gameProcess.Path) -ne $executable){throw '游戏进程路径不匹配。'}
  if(-not $gameProcess.CloseMainWindow()){throw '游戏拒绝正常退出。'}
  if(-not $gameProcess.WaitForExit(20000)){throw '游戏尚未退出，不替换模组。'}
}
if($CloseOnly){exit 0}
$installer=Join-Path ([System.IO.Path]::GetFullPath($Source)) 'scripts/install.ps1'
if(-not(Test-Path -LiteralPath $installer -PathType Leaf)){throw '缺少冻结版安装脚本。'}
& $installer -GameDir $gameRoot -Update
Start-Process -FilePath $executable -WorkingDirectory $gameRoot -WindowStyle Normal
