<#
  Starts the Clearlist daily page (http://127.0.0.1:4318) in the background, with no window.
  Run at logon from the Startup folder entry that cutover.ps1 writes, and by update.ps1 after
  it switches releases. Does nothing if the page is already running.
#>
param(
  [string]$Root = (Join-Path $env:USERPROFILE 'clearlist-releases'),
  [string]$DataDir = (Join-Path $env:USERPROFILE 'clearlist-data'),
  [string]$Node = 'node',
  [int]$Port = 4318
)
$ErrorActionPreference = 'Stop'
$server = Join-Path $Root 'current\scripts\daily-server.mjs'
$running = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine -match 'daily-server\.mjs' -and $_.CommandLine -match [regex]::Escape($Root) })
if ($running.Count) { Write-Host "page already running (pid $($running[0].ProcessId))"; exit 0 }
if (-not (Test-Path $server)) { Write-Host "no release installed at $server"; exit 1 }
$env:CLEARLIST_DATA = $DataDir
$log = Join-Path $DataDir 'logs\daily-page.log'
New-Item -ItemType Directory -Force -Path (Split-Path $log) | Out-Null
Start-Process -FilePath $Node -ArgumentList @("`"$server`"", '--port', $Port) -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError "$log.err" | Out-Null
Write-Host "page started: http://127.0.0.1:$Port"
