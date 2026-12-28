<#
.SYNOPSIS
  One-time switch of the daily run from the dev checkout to released code. Dry run by default.

.DESCRIPTION
  Before: run-daily.bat runs whatever branch is checked out in C:\Users\<user>\clearlist, and the
  store lives in clearlist\data. After: it runs <Root>\current (installed by update.ps1) and the
  store lives in <DataDir>. Steps, each recorded in <DataDir>\cutover\<stamp>\manifest.json:
    1. Save the scheduled task's settings, the current run-daily.bat, the node_modules\clearlist
       link target and the CLEARLIST_DATA user variable, so -Rollback can put them back.
    2. COPY the store into <DataDir> (VACUUM INTO, integrity check, equal row counts). The old
       store is never moved or changed. settings.json and labels are copied too.
    3. Write run-daily.bat from scripts\deploy\run-daily.bat.template.
    4. Point resume-copilot\node_modules\clearlist at <Root>\current.
    5. Set CLEARLIST_DATA for the user, so Resume Copilot's other commands read the same store.
    6. Task settings: wake the PC to run, run as soon as possible after a missed start, run on battery.
    7. Verify the new store read-only.

.EXAMPLE
  powershell -NoProfile -File cutover.ps1                    # dry run: print the plan, change nothing
  powershell -NoProfile -File cutover.ps1 -Apply             # do it
  powershell -NoProfile -File cutover.ps1 -Rollback <dir>    # undo, from that run's manifest folder
#>
[CmdletBinding()]
param(
  [switch]$Apply,
  [string]$Rollback,
  [string]$Root = (Join-Path $env:USERPROFILE 'clearlist-releases'),
  [string]$DataDir = (Join-Path $env:USERPROFILE 'clearlist-data'),
  [string]$SourceDataDir = (Join-Path $env:USERPROFILE 'clearlist\data'),
  [string]$CopilotDir = (Join-Path $env:USERPROFILE 'resume-copilot'),
  [string]$TaskName = 'ResumeCopilot-Daily',
  [string]$Node = 'C:\Program Files\nodejs\node.exe',
  [string]$BusyPattern = 'clearlist|resume-copilot',
  [string]$ProfilePath = (Join-Path $env:USERPROFILE 'resume-copilot\data\match-profile.json'),
  [string]$StartupDir = [Environment]::GetFolderPath('Startup'),
  [string]$StartMenuDir = [Environment]::GetFolderPath('Programs'),
  # Sandbox tests only: do not start the page server.
  [switch]$NoStart,
  # Sandbox tests only: leave the scheduled task and the user environment alone.
  [switch]$SkipTask,
  [switch]$SkipUserEnv
)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

$current = Join-Path $Root 'current'
$bat = Join-Path $CopilotDir 'run-daily.bat'
$link = Join-Path $CopilotDir 'node_modules\clearlist'
$liveDb = Join-Path $DataDir 'sourcing.db'

function Get-LinkTarget([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $null }
  return [string]((Get-Item -LiteralPath $path -Force).Target | Select-Object -First 1)
}
function Set-Junction([string]$path, [string]$target) {
  if (Test-Path -LiteralPath $path) {
    $item = Get-Item -LiteralPath $path -Force
    if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "$path is a real folder, not a link; refusing to replace it" }
    [IO.Directory]::Delete($path, $false) # removes the link only, never the target
  }
  $null = cmd /c mklink /J "`"$path`"" "`"$target`"" 2>&1
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $path)) { throw "could not create junction $path -> $target" }
}
function Invoke-Node([string[]]$argv) {
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $out = & $Node @argv 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE; $ErrorActionPreference = $eap
  if ($code -ne 0) { throw "node $($argv -join ' ') failed: $($out -join ' ')" }
  return $out
}


if ($Rollback) {
  $manifest = Get-Content (Join-Path $Rollback 'manifest.json') -Raw | ConvertFrom-Json
  Write-Host "Rolling back the cutover from $Rollback"
  Copy-Item -Force (Join-Path $Rollback 'run-daily.bat') $bat
  Write-Host "  restored $bat"
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match 'daily-server\.mjs' -and $_.CommandLine -match [regex]::Escape($Root) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host "  stopped the daily page (pid $($_.ProcessId))" }
  foreach ($p in @('startupEntry', 'startMenuLink' | ForEach-Object { if ($manifest.PSObject.Properties[$_]) { $manifest.$_ } })) {
    if ($p -and (Test-Path -LiteralPath $p)) { Remove-Item -LiteralPath $p -Force; Write-Host "  removed $p" }
  }
  if ($manifest.PSObject.Properties['profilePathSet'] -and $manifest.profilePathSet) {
    try {
      Invoke-Node @((Join-Path $current 'scripts\deploy\set-profile.mjs'), $DataDir, 'clear') | Out-Null
      Write-Host '  profilePath cleared (cutover had set it)'
    } catch {
      Write-Host "  warning: could not clear profilePath ($($_.Exception.Message)); edit $DataDir\settings.json by hand" -ForegroundColor Yellow
    }
  }
  if ($manifest.linkTarget) { Set-Junction $link $manifest.linkTarget; Write-Host "  $link -> $($manifest.linkTarget)" }
  if (-not $SkipUserEnv) {
    [Environment]::SetEnvironmentVariable('CLEARLIST_DATA', $manifest.userEnv, 'User')
    Write-Host "  CLEARLIST_DATA (user) restored to '$($manifest.userEnv)'"
  }
  $xml = Join-Path $Rollback 'task.xml'
  if (-not $SkipTask -and (Test-Path $xml)) {
    Register-ScheduledTask -TaskName $TaskName -Xml (Get-Content $xml -Raw) -Force | Out-Null
    Write-Host "  task restored from task.xml (all settings)"
  }
  Write-Host "Done. The store copy in $DataDir was left in place; the original in $SourceDataDir was never changed."
  Write-Host "Runs made after the cutover wrote to $DataDir only."
  Rename-Item -LiteralPath $Rollback -NewName ((Split-Path $Rollback -Leaf) + '.rolled-back')
  exit 0
}

# ---- plan ----
$problems = @()
if (-not (Test-Path $current)) { $problems += "no release installed: run update.ps1 first ($current is missing)" }
if (-not (Test-Path $bat)) { $problems += "$bat not found" }
if (-not (Test-Path (Join-Path $SourceDataDir 'sourcing.db')) -and -not (Test-Path $liveDb)) { $problems += "no store in $SourceDataDir or $DataDir" }
$busy = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -match $BusyPattern })
if ($busy.Count) { $problems += "Clearlist or Resume Copilot is running (pid $($busy[0].ProcessId)); stop it first" }
$earlier = @(Get-ChildItem -Directory (Join-Path $DataDir 'cutover') -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike '*.rolled-back' })
if ((Test-Path $bat) -and ((Get-Content $bat -Raw) -match 'CLEARLIST_CURRENT')) {
  $problems += "already cut over ($bat runs released code). To redo it, roll back first with the OLDEST manifest: $(if ($earlier.Count) { ($earlier | Sort-Object Name | Select-Object -First 1).FullName } else { '<none found>' })"
} elseif ($earlier.Count) {
  $problems += "an earlier cutover manifest exists ($(($earlier | Sort-Object Name | Select-Object -First 1).FullName)); roll back from it before applying again"
}
$task = $null
if (-not $SkipTask) {
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if (-not $task) { $problems += "scheduled task '$TaskName' not found" }
  elseif ($task.State -eq 'Running') { $problems += "scheduled task '$TaskName' is running" }
}

Write-Host 'Cutover plan'
Write-Host "  release      $current -> $(Get-LinkTarget $current)"
Write-Host "  store        copy $SourceDataDir\sourcing.db -> $liveDb $(if (Test-Path $liveDb) { '(already there: kept)' })"
Write-Host "  daily task   rewrite $bat from the template"
Write-Host "  link         $link -> $current (now: $(Get-LinkTarget $link))"
Write-Host "  user env     CLEARLIST_DATA=$DataDir $(if ($SkipUserEnv) { '(skipped)' })"
Write-Host "  task         wake to run, start when available, run on battery $(if ($SkipTask) { '(skipped)' })"
Write-Host "  profile      settings.json profilePath -> $ProfilePath $(if (-not (Test-Path $ProfilePath)) { '(file not found: will skip)' } else { '(only if not set)' })"
Write-Host "  page         start at logon: $StartupDir\Clearlist page.cmd; link: $StartMenuDir\Clearlist.url"
Write-Host '  rollback     cutover.ps1 -Rollback <manifest folder> restores all of the above; the old store is never changed'
if ($problems.Count) { $problems | ForEach-Object { Write-Host "  BLOCKED: $_" -ForegroundColor Yellow } }
if (-not $Apply) { Write-Host 'Dry run: nothing changed. Re-run with -Apply.'; exit ($(if ($problems.Count) { 1 } else { 0 })) }
if ($problems.Count) { Write-Host 'Not applied.'; exit 1 }

# ---- apply ----
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$mdir = Join-Path $DataDir "cutover\$stamp"
New-Item -ItemType Directory -Force -Path $mdir | Out-Null
Copy-Item $bat (Join-Path $mdir 'run-daily.bat')
$manifest = [ordered]@{
  at = (Get-Date).ToUniversalTime().ToString('o'); linkTarget = (Get-LinkTarget $link)
  userEnv = [Environment]::GetEnvironmentVariable('CLEARLIST_DATA', 'User'); task = $null; storeCopied = $false
  startupEntry = $null; startMenuLink = $null; profilePathSet = $false
}
if ($task) {
  $manifest.task = [ordered]@{ WakeToRun = $task.Settings.WakeToRun; StartWhenAvailable = $task.Settings.StartWhenAvailable
    DisallowStartIfOnBatteries = $task.Settings.DisallowStartIfOnBatteries; StopIfGoingOnBatteries = $task.Settings.StopIfGoingOnBatteries }
  Export-ScheduledTask -TaskName $TaskName | Set-Content (Join-Path $mdir 'task.xml') -Encoding Unicode
}
function Save-Manifest { $manifest | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $mdir 'manifest.json') -Encoding UTF8 }
Save-Manifest
Write-Host "Saved the current setup to $mdir"

try {
  New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
  if (-not (Test-Path $liveDb)) {
    $out = Invoke-Node @((Join-Path $current 'scripts\deploy\copy-store.mjs'), (Join-Path $SourceDataDir 'sourcing.db'), $liveDb)
    $manifest.storeCopied = $true
    Save-Manifest
    Write-Host "  store copied, row counts equal: $($out | Select-Object -Last 1)"
  }
  foreach ($name in 'settings.json', 'labels') {
    $from = Join-Path $SourceDataDir $name; $to = Join-Path $DataDir $name
    if ((Test-Path $from) -and -not (Test-Path $to)) { Copy-Item -Recurse $from $to; Write-Host "  copied $name" }
  }

  $template = Get-Content (Join-Path $current 'scripts\deploy\run-daily.bat.template') -Raw
  $text = $template.Replace('{{DATA_DIR}}', $DataDir).Replace('{{RELEASES_DIR}}', $Root).Replace('{{NODE}}', $Node)
  [IO.File]::WriteAllText($bat, $text, [Text.Encoding]::ASCII)
  Write-Host "  wrote $bat"

  Set-Junction $link $current
  Write-Host "  $link -> $current"

  if (-not $SkipUserEnv) { [Environment]::SetEnvironmentVariable('CLEARLIST_DATA', $DataDir, 'User'); Write-Host "  CLEARLIST_DATA=$DataDir (user)" }

  if ($task) {
    # Change only these flags; every other setting of the task stays as it was.
    $task.Settings.WakeToRun = $true
    $task.Settings.StartWhenAvailable = $true
    $task.Settings.DisallowStartIfOnBatteries = $false
    $task.Settings.StopIfGoingOnBatteries = $false
    Set-ScheduledTask -InputObject $task | Out-Null
    Write-Host '  task: wake to run, start when available, run on battery'
  }

  if (Test-Path $ProfilePath) {
    $r = Invoke-Node @((Join-Path $current 'scripts\deploy\set-profile.mjs'), $DataDir, 'set', $ProfilePath) | Select-Object -Last 1
    $manifest.profilePathSet = ($r -eq 'set')
    Save-Manifest
    Write-Host "  profilePath: $r"
  } else {
    Write-Host "  warning: no profile at $ProfilePath; set profilePath in $DataDir\settings.json to see matches" -ForegroundColor Yellow
  }

  New-Item -ItemType Directory -Force -Path $StartupDir, $StartMenuDir | Out-Null
  $starter = Join-Path $current 'scripts\deploy\start-page.ps1'
  $entry = Join-Path $StartupDir 'Clearlist page.cmd'
  $cmd = "@echo off`r`nREM Starts the Clearlist daily page at logon. Written by clearlist\scripts\cutover.ps1; removed by -Rollback.`r`n" +
    "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File `"$starter`" -Root `"$Root`" -DataDir `"$DataDir`" -Node `"$Node`"`r`n"
  [IO.File]::WriteAllText($entry, $cmd, [Text.Encoding]::ASCII)
  $manifest.startupEntry = $entry
  Save-Manifest
  $menuLink = Join-Path $StartMenuDir 'Clearlist.url'
  [IO.File]::WriteAllText($menuLink, "[InternetShortcut]`r`nURL=http://127.0.0.1:4318/`r`n", [Text.Encoding]::ASCII)
  $manifest.startMenuLink = $menuLink
  Save-Manifest
  Write-Host "  page starts at logon ($entry); Start menu link: Clearlist"
  Invoke-Node @((Join-Path $current 'scripts\smoke.mjs'), '--verify-live', $liveDb) | Out-Null
  Write-Host '  new store verified'
  if (-not $NoStart) {
    # Detached, for the same reason as in update.ps1: never hold the page server on our pipe.
    Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', "`"$starter`"", '-Root', "`"$Root`"", '-DataDir', "`"$DataDir`"", '-Node', "`"$Node`"") | Out-Null
    Write-Host '  daily page starting: http://127.0.0.1:4318'
  }
  $manifest | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $mdir 'manifest.json') -Encoding UTF8
  Write-Host "Cutover done. To undo: powershell -NoProfile -File `"$PSCommandPath`" -Rollback `"$mdir`""
  exit 0
} catch {
  Write-Host "Cutover FAILED: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Undo with: powershell -NoProfile -File `"$PSCommandPath`" -Rollback `"$mdir`""
  exit 1
}
