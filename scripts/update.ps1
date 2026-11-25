<#
.SYNOPSIS
  Installs the newest Clearlist release (or -Version) and switches to it only if it passes.

.DESCRIPTION
  Layout (see docs/DEPLOY.md):
    <Root>\_repo.git     bare mirror of the GitHub repo; the only thing that uses the network
    <Root>\vX.Y.Z\       one folder per release, extracted from its tag (no .git)
    <Root>\current       junction to the release the daily run uses
    <DataDir>\           sourcing.db, settings.json, backups\, logs\, update-status.json

  Steps: lock -> fetch tags -> pick target -> extract -> offline smoke test against a copy of the
  store -> defer if Clearlist is running -> back up -> switch the junction -> verify -> prune.
  Any failure leaves `current` where it was. Exit codes: 0 updated / up to date, 1 failed,
  2 deferred (busy or locked). The result is always written to <DataDir>\update-status.json.

.EXAMPLE
  powershell -NoProfile -File update.ps1                 # newest release
  powershell -NoProfile -File update.ps1 -Version v0.1.0 # pin or roll back
  powershell -NoProfile -File update.ps1 -DryRun         # say what would happen
#>
[CmdletBinding()]
param(
  [string]$Root = (Join-Path $env:USERPROFILE 'clearlist-releases'),
  [string]$DataDir = (Join-Path $env:USERPROFILE 'clearlist-data'),
  [string]$Remote = 'https://github.com/tylerbishop991/clearlist.git',
  [string]$Version,
  [switch]$DryRun,
  [int]$KeepReleases = 5,
  [string]$Node = 'node',
  [string]$Npm = 'npm.cmd',
  # The port the daily page is restarted on (tests use a spare one: the live page holds 4318).
  [int]$PagePort = 4318,
  # Command lines that mean a release is in use (a run must never lose its files mid-switch).
  # Default: any node process running code from under -Root. Resume Copilot's own server loads
  # Clearlist once at start, so a switch does not disturb it.
  [string]$BusyPattern
)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$logDir = Join-Path $DataDir 'logs'
New-Item -ItemType Directory -Force -Path $logDir, $Root | Out-Null
$log = Join-Path $logDir "update-$stamp.log"
$repo = Join-Path $Root '_repo.git'
$current = Join-Path $Root 'current'
$statusFile = Join-Path $DataDir 'update-status.json'
$liveDb = Join-Path $DataDir 'sourcing.db'
if (-not $BusyPattern) { $BusyPattern = [regex]::Escape((Resolve-Path $Root).Path) }
# Never let git or its credential manager wait for a person inside the scheduled task.
$gitEnv = @{ GIT_TERMINAL_PROMPT = '0'; GCM_INTERACTIVE = 'never' }

function Write-Log([string]$msg) {
  $line = '{0} {1}' -f (Get-Date).ToUniversalTime().ToString('o'), $msg
  Add-Content -Path $log -Value $line -Encoding UTF8
  Write-Host $msg
}

# Run a native command, send its output to the log, throw on a non-zero exit code.
# PowerShell 5.1 turns native stderr into errors under 'Stop', so it is relaxed locally.
function Invoke-Native([string]$exe, [string[]]$argv, [hashtable]$envVars = @{}) {
  $saved = @{}
  foreach ($k in $envVars.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $envVars[$k]) }
  $eap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $exe @argv 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $eap
    foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
  }
  if ($out) { Add-Content -Path $log -Value $out -Encoding UTF8 }
  if ($code -ne 0) { throw "$exe $($argv -join ' ') exited with $code" }
  return $out
}

function Get-JunctionTarget([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $null }
  $item = Get-Item -LiteralPath $path -Force
  if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "$path exists and is not a junction" }
  return [string]($item.Target | Select-Object -First 1)
}

function Set-Junction([string]$path, [string]$target) {
  if (Test-Path -LiteralPath $path) {
    # Directory.Delete(non-recursive) removes the link itself. Remove-Item on a junction in
    # PowerShell 5.1 can recurse into the target, so it is never used here.
    [IO.Directory]::Delete($path, $false)
  }
  $null = cmd /c mklink /J "`"$path`"" "`"$target`"" 2>&1
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $path)) { throw "could not create junction $path -> $target" }
}

$status = [ordered]@{
  schema = 1; checkedAt = (Get-Date).ToUniversalTime().ToString('o'); result = 'failed'
  current = $null; previous = $null; target = $null; failedStep = $null; error = $null; deferredSince = $null
  fetchOk = $null; smoke = $null; backupFile = $null; pageRestarted = $false; log = "logs/update-$stamp.log"; lastGood = $null
}
$step = 'start'
$exitCode = 1
$lock = $null

try {
  if (Test-Path $statusFile) {
    try {
      $prev = Get-Content $statusFile -Raw | ConvertFrom-Json
      $status.lastGood = $prev.lastGood
      $status.current = $prev.current
      if ($prev.PSObject.Properties['deferredSince']) { $status.deferredSince = $prev.deferredSince }
    } catch { }
  }

  $step = 'lock'
  try {
    $lock = [IO.File]::Open((Join-Path $DataDir 'update.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
  } catch {
    $status.result = 'deferred'; $status.error = 'another update is running'; $exitCode = 2
    throw [System.OperationCanceledException]::new('locked')
  }

  $step = 'fetch'
  try {
    if (-not (Test-Path $repo)) { Invoke-Native git @('clone', '--bare', '--quiet', $Remote, $repo) $gitEnv | Out-Null }
    # Fetch from -Remote itself, not the mirror's saved origin, so -Remote always means what it says.
    else { Invoke-Native git @('--git-dir', $repo, 'fetch', '--prune', '--quiet', $Remote, '+refs/tags/*:refs/tags/*') $gitEnv | Out-Null }
    $status.fetchOk = $true
  } catch {
    $status.fetchOk = $false
    Write-Log "warning: could not fetch from $Remote ($($_.Exception.Message)); using tags already here"
    if (-not (Test-Path $repo)) { throw 'no local copy of the repository and the remote is unreachable' }
  }

  $step = 'target'
  $tags = @(Invoke-Native git @('--git-dir', $repo, 'tag', '--list', 'v*') | Where-Object { $_ -match '^v\d+\.\d+\.\d+$' })
  if (-not $tags.Count) { throw 'no release tags (vX.Y.Z) found' }
  $target = if ($Version) { $Version } else { ($tags | Sort-Object { [version]$_.Substring(1) } | Select-Object -Last 1) }
  if ($tags -notcontains $target) { throw "release $target not found (have: $($tags -join ', '))" }
  $status.target = $target
  $currentDir = Get-JunctionTarget $current
  $currentTag = if ($currentDir) { Split-Path $currentDir -Leaf } else { $null }
  $status.current = $currentTag
  if ($currentTag -eq $target) {
    $status.result = 'up-to-date'; $exitCode = 0; $status.deferredSince = $null
    Write-Log "already on $target"
    throw [System.OperationCanceledException]::new('up-to-date')
  }
  Write-Log "target $target (current: $(if ($currentTag) { $currentTag } else { 'none' }))"
  if ($DryRun) {
    $status.result = 'dry-run'; $exitCode = 0
    Write-Log "dry run: would extract $target, smoke-test it, back up the store and switch current"
    throw [System.OperationCanceledException]::new('dry-run')
  }

  $step = 'extract'
  $releaseDir = Join-Path $Root $target
  if (-not (Test-Path $releaseDir)) {
    $tmp = Join-Path $Root '_tmp'
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $zip = Join-Path $tmp "$target.zip"
    $partial = "$releaseDir.partial"
    if (Test-Path $partial) { Remove-Item -Recurse -Force $partial }
    Invoke-Native git @('--git-dir', $repo, 'archive', '--format=zip', '-o', $zip, $target) | Out-Null
    Expand-Archive -Path $zip -DestinationPath $partial -Force
    Remove-Item $zip -Force
    $pkg = Get-Content (Join-Path $partial 'package.json') -Raw | ConvertFrom-Json
    if ("v$($pkg.version)" -ne $target) { throw "package.json says $($pkg.version) but the tag is $target" }
    # The release runs from this folder, so it needs its own libraries (the AI steps use the
    # Anthropic SDK). Exactly the locked versions, no install scripts, cache first.
    $step = 'dependencies'
    try {
      Invoke-Native $Npm @('ci', '--prefix', $partial, '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline') | Out-Null
    } catch { throw "could not install $target's libraries (npm ci): $($_.Exception.Message)" }
    if (-not (Test-Path (Join-Path $partial 'node_modules/@anthropic-ai/sdk/package.json'))) { throw "$target's libraries did not install: node_modules/@anthropic-ai/sdk is missing" }
    $step = 'extract'
    Rename-Item -Path $partial -NewName $target
  }

  $step = 'smoke'
  $smokeArgs = @((Join-Path $releaseDir 'scripts\smoke.mjs'), '--from', $liveDb, '--work', (Join-Path $DataDir "smoke\$target"))
  if ($currentDir -and (Test-Path (Join-Path $currentDir 'scripts\coverage-report.mjs'))) { $smokeArgs += @('--previous', $currentDir) }
  if (-not (Test-Path $smokeArgs[0])) { throw "$target has no scripts\smoke.mjs" }
  try {
    $smokeOut = Invoke-Native $Node $smokeArgs
  } catch {
    $detail = Get-Content $log -Tail 5 | Where-Object { $_ -match '^\{' } | Select-Object -Last 1
    if ($detail) { throw "smoke test failed: $(($detail | ConvertFrom-Json).error)" }
    throw
  }
  $json = @($smokeOut | Where-Object { $_ -match '^\{' }) | Select-Object -Last 1
  $status.smoke = if ($json) { $json | ConvertFrom-Json } else { $null }
  Write-Log "smoke ok: $json"

  $step = 'busy'
  # The daily page server runs from the release too, but it is restarted after the switch, so
  # it never blocks one.
  $busy = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -match $BusyPattern -and $_.CommandLine -notmatch 'daily-server\.mjs' })
  if ($busy.Count) {
    $status.result = 'deferred'; $status.error = "a Clearlist release is in use (pid $($busy[0].ProcessId)); will switch next time"; $exitCode = 2
    if (-not $status.deferredSince) { $status.deferredSince = (Get-Date).ToUniversalTime().ToString('o') }
    Write-Log $status.error
    throw [System.OperationCanceledException]::new('busy')
  }

  $step = 'backup'
  if (Test-Path $liveDb) {
    $bout = Invoke-Native $Node @((Join-Path $releaseDir 'scripts\backup.mjs')) @{ CLEARLIST_DATA = $DataDir }
    $m = $bout | Select-String -Pattern 'backup ok: (.+?) \(' | Select-Object -First 1
    $status.backupFile = if ($m) { $m.Matches[0].Groups[1].Value } else { $null }
  }

  $restore = {
    if ($currentDir) { Set-Junction $current $currentDir }
    elseif (Test-Path -LiteralPath $current) { [IO.Directory]::Delete($current, $false) }
  }
  $step = 'switch'
  try {
    Set-Junction $current $releaseDir
  } catch {
    & $restore
    throw
  }

  $step = 'verify'
  try {
    if (Test-Path $liveDb) { Invoke-Native $Node @((Join-Path $current 'scripts\smoke.mjs'), '--verify-live', $liveDb) | Out-Null }
  } catch {
    & $restore
    throw
  }

  $status.previous = $currentTag
  $status.current = $target
  $status.deferredSince = $null
  $older = $currentTag -and ([version]$target.Substring(1) -lt [version]$currentTag.Substring(1))
  $status.result = if ($older) { 'rolled-back' } else { 'updated' }
  $status.lastGood = [ordered]@{ version = $target; at = (Get-Date).ToUniversalTime().ToString('o') }
  $exitCode = 0
  Write-Log "$($status.result) to $target"

  # The switch is done: from here on a problem is a warning, never a failed update.
  $step = 'page'
  try {
    $pages = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -and $_.CommandLine -match 'daily-server\.mjs' -and $_.CommandLine -match [regex]::Escape($Root) })
    if ($pages.Count) {
      $pages | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
      foreach ($p in $pages) { Wait-Process -Id $p.ProcessId -Timeout 10 -ErrorAction SilentlyContinue }
      $starter = Join-Path $current 'scripts\deploy\start-page.ps1'
      if (Test-Path $starter) {
        # Detached: the page server must not inherit (and hold open) this script's output pipe.
        Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', "`"$starter`"", '-Root', "`"$Root`"", '-DataDir', "`"$DataDir`"", '-Node', "`"$Node`"", '-Port', $PagePort) | Out-Null
        $status.pageRestarted = $true
        Write-Log 'restarted the daily page on the new release'
      }
    }
  } catch {
    Write-Log "warning: could not restart the daily page: $($_.Exception.Message)"
  }
  $step = 'prune'
  try {
    $keep = @($target, $currentTag) | Where-Object { $_ }
    $releases = @(Get-ChildItem -Directory $Root | Where-Object { $_.Name -match '^v\d+\.\d+\.\d+$' } | Sort-Object { [version]$_.Name.Substring(1) } -Descending)
    $releases | Select-Object -Skip $KeepReleases | Where-Object { $keep -notcontains $_.Name } | ForEach-Object {
      Remove-Item -Recurse -Force $_.FullName
      Write-Log "removed old release $($_.Name)"
    }
  } catch {
    Write-Log "warning: could not prune old releases: $($_.Exception.Message)"
  }
} catch [System.OperationCanceledException] {
  # Normal early exits (up to date, dry run, deferred): status already set.
} catch {
  $status.result = 'failed'; $status.failedStep = $step; $status.error = $_.Exception.Message; $exitCode = 1
  Write-Log "FAILED at $step`: $($_.Exception.Message) (current left on $($status.current))"
} finally {
  if ($lock) {
    $tmpStatus = "$statusFile.tmp"
    ($status | ConvertTo-Json -Depth 5) | Set-Content -Path $tmpStatus -Encoding UTF8
    Move-Item -Force $tmpStatus $statusFile
    $lock.Dispose()
  } else {
    Write-Log "deferred: another update holds the lock"
  }
}
exit $exitCode
