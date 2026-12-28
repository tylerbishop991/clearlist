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
# A key saved as a user environment variable after this session started is not in our
# environment yet; read it from the registry so the page can run the AI steps. Never logged.
foreach ($name in @(
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN',
  'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY',
  'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'DEEPSEEK_API_KEY', 'XAI_API_KEY',
  'CLEARLIST_AI', 'CLEARLIST_AI_MODEL', 'CLEARLIST_AI_BASE_URL', 'CLEARLIST_AI_API_KEY'
)) {
  if (-not [Environment]::GetEnvironmentVariable($name, 'Process')) {
    $v = [Environment]::GetEnvironmentVariable($name, 'User')
    if ($v) { [Environment]::SetEnvironmentVariable($name, $v, 'Process') }
  }
}
Start-Process -FilePath $Node -ArgumentList @("`"$server`"", '--port', $Port) -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError "$log.err" | Out-Null
Write-Host "page started: http://127.0.0.1:$Port"
