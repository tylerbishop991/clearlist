<#
  Sandbox test for scripts/cutover.ps1: a fake Resume Copilot folder (run-daily.bat and a
  node_modules\clearlist link), a fake source data folder with a store, and a releases root whose
  `current` points at this checkout. The scheduled task and user environment are skipped.
    powershell -NoProfile -File test/deploy/cutover.tests.ps1
#>
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$sandbox = Join-Path ([IO.Path]::GetTempPath()) ("clearlist-cutover-test-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$root = Join-Path $sandbox 'releases'; $data = Join-Path $sandbox 'data'; $src = Join-Path $sandbox 'old-data'
$copilot = Join-Path $sandbox 'copilot'; $oldTarget = Join-Path $sandbox 'old-clearlist'
$profileFile = Join-Path $sandbox 'profile.json'; $startup = Join-Path $sandbox 'Startup'; $startMenu = Join-Path $sandbox 'Programs'
$failures = 0
function Check([bool]$ok, [string]$what) { if ($ok) { Write-Host "  ok   $what" } else { Write-Host "  FAIL $what" -ForegroundColor Red; $script:failures++ } }
function Junction([string]$path, [string]$target) { $null = cmd /c mklink /J "`"$path`"" "`"$target`"" 2>&1 }
function Target([string]$path) { [string]((Get-Item -LiteralPath $path -Force).Target | Select-Object -First 1) }
function Cutover([string[]]$extra) {
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $a = @('-NoProfile', '-File', (Join-Path $repoRoot 'scripts\cutover.ps1'), '-Root', $root, '-DataDir', $data, '-SourceDataDir', $src,
    '-CopilotDir', $copilot, '-Node', (Get-Command node).Source, '-BusyPattern', 'no-such-process-zz', '-SkipTask', '-SkipUserEnv',
    '-ProfilePath', $profileFile, '-StartupDir', $startup, '-StartMenuDir', $startMenu, '-NoStart') + $extra
  $out = & powershell @a 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE; $ErrorActionPreference = $eap
  return @{ code = $code; out = ($out -join "`n") }
}

try {
  New-Item -ItemType Directory -Force -Path $root, $src, (Join-Path $copilot 'node_modules'), $oldTarget | Out-Null
  Junction (Join-Path $root 'current') $repoRoot
  Junction (Join-Path $copilot 'node_modules\clearlist') $oldTarget
  $origBat = "@echo off`r`nREM original`r`n"
  [IO.File]::WriteAllText((Join-Path $copilot 'run-daily.bat'), $origBat)
  & node -e "import('file:///' + process.argv[1].replace(/\\/g,'/') + '/server/sourcing/store.js').then(({openStore})=>{const s=openStore(process.argv[2]);s.upsertEmployer({slug:'acme',name:'Acme'});s.close();})" $repoRoot (Join-Path $src 'sourcing.db')
  '{"backup":{"keep":3}}' | Set-Content (Join-Path $src 'settings.json')
  $srcHash = (Get-FileHash (Join-Path $src 'sourcing.db')).Hash
  '{"targetFamilies":["qa_test"],"eligibleLocations":["dfw"],"skills":{}}' | Set-Content $profileFile

  Write-Host '1. dry run changes nothing'
  $r = Cutover @()
  Check ($r.code -eq 0 -and $r.out -match 'Dry run: nothing changed') "dry run (exit $($r.code))"
  Check (-not (Test-Path $data) -and ([IO.File]::ReadAllText((Join-Path $copilot 'run-daily.bat')) -eq $origBat)) 'no files written'

  Write-Host '2. apply'
  $r = Cutover @('-Apply')
  Check ($r.code -eq 0) "apply (exit $($r.code))"
  $bat = [IO.File]::ReadAllText((Join-Path $copilot 'run-daily.bat'))
  Check ($bat -match [regex]::Escape("CLEARLIST_DATA=$data") -and $bat -notmatch '\{\{') 'run-daily.bat written from the template'
  Check ((Target (Join-Path $copilot 'node_modules\clearlist')) -eq (Join-Path $root 'current')) 'node_modules\clearlist -> current'
  Check ((Test-Path (Join-Path $data 'sourcing.db')) -and (Test-Path (Join-Path $data 'settings.json'))) 'store and settings copied'
  Check ((Get-FileHash (Join-Path $src 'sourcing.db')).Hash -eq $srcHash) 'old store unchanged'
  Check ($bat -match 'scripts\\deploy\\daily-run\.cmd' -and $bat -match 'RC_UPDATE=%ERRORLEVEL%' -and $bat -notmatch 'exit /b') 'bat is a shim: update, then the release''s daily-run.cmd'
  $settings = Get-Content (Join-Path $data 'settings.json') -Raw | ConvertFrom-Json
  Check ($settings.profilePath -eq $profileFile -and $settings.backup.keep -eq 3) 'profilePath set, other settings kept'
  Check ((Test-Path (Join-Path $startup 'Clearlist page.cmd')) -and (Test-Path (Join-Path $startMenu 'Clearlist.url'))) 'Startup entry and Start menu link written'
  $mdir = (Get-ChildItem (Join-Path $data 'cutover') | Select-Object -First 1).FullName

  Write-Host '3. a second apply is refused (its manifest would record the switched state)'
  $r = Cutover @('-Apply')
  Check ($r.code -eq 1 -and $r.out -match 'already cut over' -and $r.out -match 'already there: kept') "second apply refused (exit $($r.code))"
  Check (@(Get-ChildItem (Join-Path $data 'cutover')).Count -eq 1) 'no second manifest written'

  Write-Host '4. rollback'
  $r = Cutover @('-Rollback', $mdir)
  Check ($r.code -eq 0) "rollback (exit $($r.code))"
  Check ([IO.File]::ReadAllText((Join-Path $copilot 'run-daily.bat')) -eq $origBat) 'run-daily.bat byte-identical'
  Check ((Target (Join-Path $copilot 'node_modules\clearlist')) -eq $oldTarget) 'link restored'
  Check ((Get-FileHash (Join-Path $src 'sourcing.db')).Hash -eq $srcHash) 'old store still unchanged'
  Check (-not (Test-Path (Join-Path $startup 'Clearlist page.cmd')) -and -not (Test-Path (Join-Path $startMenu 'Clearlist.url'))) 'Startup entry and link removed'
  Check ($null -eq (Get-Content (Join-Path $data 'settings.json') -Raw | ConvertFrom-Json).profilePath) 'profilePath cleared'

  Write-Host '5. after a rollback, a fresh apply is allowed again'
  Remove-Item -Force (Join-Path $data 'sourcing.db')
  $r = Cutover @('-Apply')
  Check ($r.code -eq 0) "re-apply after rollback (exit $($r.code))"
} catch {
  Write-Host "ERROR $($_.Exception.Message)" -ForegroundColor Red; $failures++
} finally {
  foreach ($j in (Join-Path $root 'current'), (Join-Path $copilot 'node_modules\clearlist')) { if (Test-Path $j) { [IO.Directory]::Delete($j, $false) } }
  Remove-Item -Recurse -Force $sandbox -ErrorAction SilentlyContinue
}
if ($failures) { Write-Host "$failures check(s) failed"; exit 1 }
Write-Host 'all cutover checks passed'
exit 0
