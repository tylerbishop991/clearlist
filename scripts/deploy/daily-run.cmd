@echo off
REM One daily run from THIS release. run-daily.bat (written once by cutover.ps1) calls it after
REM update.ps1, so changes to these steps ship with releases. Every step runs even when an earlier
REM one failed; exit codes are recorded in %CLEARLIST_DATA%\logs\daily-run-<date>.json.
REM   daily-run.cmd <path to node.exe>       (RC_UPDATE may be set by the caller)
setlocal
set "HERE=%~dp0..\.."
set "NODE=%~1"
if "%NODE%"=="" set "NODE=node"
if "%RC_UPDATE%"=="" set "RC_UPDATE=skipped"

REM Mark the run as started, so a run that dies before the end does not leave yesterday's "ok".
"%NODE%" "%HERE%\scripts\daily-summary.mjs" --step update=%RC_UPDATE% --step sourcing=running --step jsearch=running --step national=running --step backup=running --step match=running --step verify=running

echo [clearlist] %DATE% %TIME% sourcing
"%NODE%" "%HERE%\server\sourcing\cli.js" --quiet --max-minutes 40
set "RC_SOURCING=%ERRORLEVEL%"
REM A collection that stops early (a crash leaves no message) is tried once more; the time budget
REM keeps both within the morning. Its exit code is in the log either way.
if not "%RC_SOURCING%"=="0" (
  echo [clearlist] %DATE% %TIME% sourcing stopped with exit code %RC_SOURCING%, trying once more
  "%NODE%" "%HERE%\server\sourcing\cli.js" --quiet --max-minutes 30
)
if not "%RC_SOURCING%"=="0" set "RC_SOURCING=%ERRORLEVEL%"

REM JSearch feed: 4 searches a day under the free plan's monthly cap; does nothing without a key.
echo [clearlist] %DATE% %TIME% jsearch
"%NODE%" "%HERE%\scripts\jsearch-run.mjs" --max-requests 4
set "RC_JSEARCH=%ERRORLEVEL%"

REM National boards (data/seeds/national-employers.json and boards the feed found): lean, 20 minutes at most.
echo [clearlist] %DATE% %TIME% national
"%NODE%" "%HERE%\server\sourcing\cli.js" --quiet --kind national --max-minutes 20
set "RC_NATIONAL=%ERRORLEVEL%"

echo [clearlist] %DATE% %TIME% backup
"%NODE%" "%HERE%\scripts\backup.mjs"
set "RC_BACKUP=%ERRORLEVEL%"

echo [clearlist] %DATE% %TIME% match
"%NODE%" "%HERE%\scripts\match-run.mjs"
set "RC_MATCH=%ERRORLEVEL%"

REM Check that the postings on the list are still up; dead ones drop off before anyone opens Today.
echo [clearlist] %DATE% %TIME% verify
"%NODE%" "%HERE%\scripts\verify-run.mjs"
set "RC_VERIFY=%ERRORLEVEL%"

"%NODE%" "%HERE%\scripts\daily-summary.mjs" --step update=%RC_UPDATE% --step sourcing=%RC_SOURCING% --step jsearch=%RC_JSEARCH% --step national=%RC_NATIONAL% --step backup=%RC_BACKUP% --step match=%RC_MATCH% --step verify=%RC_VERIFY%
endlocal
