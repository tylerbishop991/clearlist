<#
  Sandbox test for scripts/update.ps1. Everything lives under a temp folder: a fake GitHub remote
  (bare repo) with releases v0.1.0, v0.1.1 and a deliberately broken v0.1.2, a fake data folder
  with a small store, and a fake releases root. Never touches the live folders or the network.
    powershell -NoProfile -File test/deploy/update.tests.ps1 [-KeepSandbox]
  Exit code 1 on the first failed check.
#>
param([switch]$KeepSandbox, [string]$StoreFrom)
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$sandbox = Join-Path ([IO.Path]::GetTempPath()) ("clearlist-update-test-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$work = Join-Path $sandbox 'work'
$bare = Join-Path $sandbox 'remote.git'
$root = Join-Path $sandbox 'releases'
$data = Join-Path $sandbox 'data'
New-Item -ItemType Directory -Force -Path $sandbox, $data | Out-Null
$failures = 0

function Check([bool]$ok, [string]$what) {
  if ($ok) { Write-Host "  ok   $what" } else { Write-Host "  FAIL $what" -ForegroundColor Red; $script:failures++ }
}
function Invoke-TestGit([string[]]$a) {
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $out = & git @a 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE; $ErrorActionPreference = $eap
  if ($code -ne 0) { throw "git $($a -join ' ') failed: $out" }
  $out
}
function Release([string]$version, [scriptblock]$change) {
  $pkgFile = Join-Path $work 'package.json'
  $pkg = Get-Content $pkgFile -Raw
  $pkg = $pkg -replace '"version":\s*"[^"]+"', "`"version`": `"$version`""
  [IO.File]::WriteAllText($pkgFile, $pkg)
  if ($change) { & $change }
  Invoke-TestGit @('-C', $work, 'add', '-A') | Out-Null
  Invoke-TestGit @('-C', $work, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', "release $version") | Out-Null
  Invoke-TestGit @('-C', $work, 'tag', "v$version") | Out-Null
  Invoke-TestGit @('-C', $work, 'push', '-q', 'origin', 'HEAD', "v$version") | Out-Null
}
function Update([string[]]$extra, [string]$remote = $bare) {
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $args2 = @('-NoProfile', '-File', (Join-Path $work 'scripts\update.ps1'), '-Root', $root, '-DataDir', $data, '-Remote', $remote, '-BusyPattern', 'no-such-process-zz', '-PagePort', '4396') + $extra
  $out = & powershell @args2 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE; $ErrorActionPreference = $eap
  $status = Get-Content (Join-Path $data 'update-status.json') -Raw | ConvertFrom-Json
  return @{ code = $code; status = $status; out = ($out -join "`n") }
}
function CurrentTag { $t = (Get-Item (Join-Path $root 'current') -Force).Target | Select-Object -First 1; Split-Path $t -Leaf }
function Counts { & node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});console.log(JSON.stringify(['employers','sourced_jobs'].map(t=>d.prepare('SELECT count(*) n FROM '+t).get().n)))" (Join-Path $data 'sourcing.db') }

try {
  Write-Host "sandbox $sandbox"
  # The working tree as it is (committed or not) becomes the fake remote's history.
  New-Item -ItemType Directory -Force -Path $work | Out-Null
  # /XF .git: in a git worktree .git is a file, and copying it would point the sandbox at the real repo.
  robocopy $repoRoot $work /E /XD .git node_modules data /XF .git /NFL /NDL /NJH /NJS /NP | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $work 'data') | Out-Null
  robocopy (Join-Path $repoRoot 'data\seeds') (Join-Path $work 'data\seeds') /E /NFL /NDL /NJH /NJS /NP | Out-Null
  Invoke-TestGit @('init', '-q', '--bare', $bare) | Out-Null
  Invoke-TestGit @('init', '-q', $work) | Out-Null
  Invoke-TestGit @('-C', $work, 'remote', 'add', 'origin', $bare) | Out-Null

  # A small live store (or a copy of a real one with -StoreFrom).
  if ($StoreFrom) {
    & node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});d.prepare('VACUUM INTO ?').run(process.argv[2])" $StoreFrom (Join-Path $data 'sourcing.db')
  } else {
    & node -e "import('file:///' + process.argv[1].replace(/\\/g,'/') + '/server/sourcing/store.js').then(({openStore})=>{const s=openStore(process.argv[2]);s.upsertEmployer({slug:'acme',name:'Acme'});s.close();})" $work (Join-Path $data 'sourcing.db')
  }
  $countsBefore = Counts
  Check ([string]$countsBefore -match '^\[\d+,\d+\]$') "store row counts readable ($countsBefore)"

  Write-Host '1. first install'
  Release '0.1.0' $null
  $r = Update @()
  Check ($r.code -eq 0 -and $r.status.result -eq 'updated' -and (CurrentTag) -eq 'v0.1.0') "v0.1.0 installed (exit $($r.code), $($r.status.result))"
  Check (Test-Path (Join-Path $root 'v0.1.0/node_modules/@anthropic-ai/sdk/package.json')) 'the release has its own copy of the AI library'

  Write-Host '2. update'
  Release '0.1.1' $null
  $r = Update @()
  Check ($r.code -eq 0 -and $r.status.result -eq 'updated' -and (CurrentTag) -eq 'v0.1.1') "v0.1.1 installed (exit $($r.code), $($r.status.result))"
  Check ([bool]$r.status.backupFile -and (Test-Path $r.status.backupFile)) 'backup taken before the switch'
  Check ((Counts) -eq $countsBefore) 'row counts unchanged'

  Write-Host '3. broken release is refused'
  $liveHash = (Get-FileHash (Join-Path $data 'sourcing.db')).Hash
  Release '0.1.2' {
    $store = Join-Path $work 'server\sourcing\store.js'
    $src = [IO.File]::ReadAllText($store)
    # Append a migration after the last real one, whatever its number.
    $next = 1 + (([regex]::Matches($src, '\{ version: (\d+), name:') | ForEach-Object { [int]$_.Groups[1].Value }) | Measure-Object -Maximum).Maximum
    $at = $src.IndexOf('];', $src.IndexOf('export const MIGRATIONS = ['))
    $src = $src.Insert($at, "  { version: $next, name: 'broken', sql: 'ALTER TABLE no_such_table ADD COLUMN x TEXT;' },`n")
    [IO.File]::WriteAllText($store, $src)
  }
  $r = Update @()
  Check ($r.code -eq 1 -and $r.status.result -eq 'failed' -and $r.status.failedStep -eq 'smoke') "v0.1.2 refused at smoke (exit $($r.code), $($r.status.result), $($r.status.failedStep))"
  Check ((CurrentTag) -eq 'v0.1.1') 'current still v0.1.1'
  Check ((Get-FileHash (Join-Path $data 'sourcing.db')).Hash -eq $liveHash) 'live store untouched'

  Write-Host '4. rollback'
  $r = Update @('-Version', 'v0.1.0')
  Check ($r.code -eq 0 -and $r.status.result -eq 'rolled-back' -and (CurrentTag) -eq 'v0.1.0') "rolled back to v0.1.0 (exit $($r.code), $($r.status.result))"
  Check ((Counts) -eq $countsBefore) 'no data lost'

  Write-Host '5. lock held -> deferred'
  $lock = [IO.File]::Open((Join-Path $data 'update.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
  try { $r = Update @('-Version', 'v0.1.1') } finally { $lock.Dispose() }
  # The run that holds the lock owns update-status.json; a locked-out run leaves it alone.
  Check ($r.code -eq 2 -and $r.status.result -eq 'rolled-back' -and $r.out -match 'another update holds the lock' -and (CurrentTag) -eq 'v0.1.0') "deferred while locked, status untouched (exit $($r.code))"

  Write-Host '6. busy -> deferred (default pattern: a node process running code from under -Root)'
  $fake = Start-Process -FilePath (Get-Command node).Source -ArgumentList @('-e', 'setTimeout(()=>{},120000)', (Join-Path $root 'current\server\sourcing\cli.js')) -PassThru -WindowStyle Hidden
  try {
    Start-Sleep -Milliseconds 500
    $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $null = & powershell -NoProfile -File (Join-Path $work 'scripts\update.ps1') -Root $root -DataDir $data -Remote $bare -Version v0.1.1 2>&1
    $code = $LASTEXITCODE; $ErrorActionPreference = $eap
  } finally { Stop-Process -Id $fake.Id -Force -ErrorAction SilentlyContinue }
  $st = Get-Content (Join-Path $data 'update-status.json') -Raw | ConvertFrom-Json
  Check ($code -eq 2 -and $st.result -eq 'deferred' -and $st.deferredSince -and (CurrentTag) -eq 'v0.1.0') "deferred while a release is running (exit $code, $($st.result))"

  Write-Host '6b. the daily page server does not block an update and is restarted on the new release'
  $page = Start-Process -FilePath (Get-Command node).Source -ArgumentList @('-e', 'setTimeout(()=>{},120000)', (Join-Path $root 'current\scripts\daily-server.mjs')) -PassThru -WindowStyle Hidden
  Start-Sleep -Milliseconds 500
  $r = Update @('-Version', 'v0.1.1')
  $old = Get-Process -Id $page.Id -ErrorAction SilentlyContinue
  $new = @()
  for ($i = 0; $i -lt 20 -and -not $new.Count; $i++) {
    Start-Sleep -Milliseconds 500
    $new = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'daily-server\.mjs' -and $_.CommandLine -match [regex]::Escape($root) -and $_.ProcessId -ne $page.Id })
  }
  Check ($r.code -eq 0 -and $r.status.result -eq 'updated' -and $r.status.pageRestarted -and -not $old -and $new.Count -ge 1) "updated with the page running; page restarted (exit $($r.code), $($r.status.result), restarted $($r.status.pageRestarted))"
  $new | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($old) { Stop-Process -Id $page.Id -Force -ErrorAction SilentlyContinue }
  Update @('-Version', 'v0.1.0') | Out-Null

  Write-Host '7. remote unreachable'
  $r = Update @('-Version', 'v0.1.0') (Join-Path $sandbox 'no-such-remote.git')
  Check ($r.code -eq 0 -and $r.status.fetchOk -eq $false -and $r.status.result -eq 'up-to-date') "offline still works (exit $($r.code), fetchOk $($r.status.fetchOk), $($r.status.result))"

  Write-Host '8. dry run changes nothing'
  $r = Update @('-Version', 'v0.1.1', '-DryRun')
  Check ($r.code -eq 0 -and $r.status.result -eq 'dry-run' -and (CurrentTag) -eq 'v0.1.0') "dry run (exit $($r.code), $($r.status.result))"

  Write-Host '9. a destructive migration that keeps row counts is refused'
  Release '0.1.3' {
    $store = Join-Path $work 'server\sourcing\store.js'
    $src = [IO.File]::ReadAllText($store)
    $src = $src.Replace("sql: 'ALTER TABLE no_such_table ADD COLUMN x TEXT;'", "sql: 'ALTER TABLE employers DROP COLUMN city;'")
    [IO.File]::WriteAllText($store, $src)
  }
  $r = Update @()
  Check ($r.code -eq 1 -and $r.status.failedStep -eq 'smoke' -and $r.status.error -match 'not additive' -and (CurrentTag) -eq 'v0.1.0') "v0.1.3 refused: $($r.status.error)"
} catch {
  Write-Host "ERROR $($_.Exception.Message)" -ForegroundColor Red
  $failures++
} finally {
  $cur = Join-Path $root 'current'
  if (Test-Path $cur) { [IO.Directory]::Delete($cur, $false) }
  if (-not $KeepSandbox) { Remove-Item -Recurse -Force $sandbox -ErrorAction SilentlyContinue }
}
if ($failures) { Write-Host "$failures check(s) failed"; exit 1 }
Write-Host 'all update checks passed'
exit 0
