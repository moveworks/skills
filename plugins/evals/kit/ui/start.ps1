# Opens the Moveworks Evals window on Windows: finds Node, starts server.mjs, prints the link.
# On macOS and Linux, use start.sh beside this file. Run it like this, which relaxes the script
# policy for this one process only:
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File start.ps1 [-Download] [-Work DIR] [-Suite NAME] [-Port N] [-NoOpen]
#   powershell -NoProfile -ExecutionPolicy Bypass -File start.ps1 -Stop
#
# -Download  allowed to fetch Node 22 from nodejs.org into ~\.moveworks\runtime\ when this computer
#            has no Node 18 or later. Only pass it after the user said yes.
#
# The last line of output starts with one of these words, and the exit code matches it:
#   0 OPEN <link>       the window is running (started now, or already running for this suite)
#   3 NEEDS_RUNTIME     no Node 18 or later here. Ask the user, then run again with -Download
#   4 NO_SUITE          no suite in the work folder yet, or the one named does not exist
#   5 PORT_IN_USE       the port and the next one are both taken
#   6 DOWNLOAD_FAILED   nodejs.org could not be reached or the download stopped
#   7 CHECKSUM_FAILED   the download did not match its published SHA-256, so it was deleted
#   8 BLOCKED           Node is here but this computer does not let it run
#   9 START_FAILED      the helper stopped while starting; the log is printed above
#  10 CHANGED           a file of the window was changed, added or removed (see MANIFEST)
#
# Never asks for a password, never runs as administrator, never changes PATH, the system-wide
# script policy or the registry, and never runs an installer.
param(
  [switch]$Download,
  [switch]$Stop,
  [switch]$NoOpen,
  [string]$Work = "",
  [string]$Suite = "",
  [int]$Port = 0
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"   # the progress bar makes downloads in Windows PowerShell 5.1 very slow

$NodeVersion = "v22.24.0"
$Runtime = Join-Path $HOME ".moveworks\runtime"
$UiState = Join-Path $HOME ".moveworks\ui"
$SessionFile = Join-Path $UiState "session.json"
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path

function Finish([int]$Code, [string]$Line) { Write-Output $Line; exit $Code }

function Read-Session {
  if (Test-Path $SessionFile) { try { return Get-Content $SessionFile -Raw | ConvertFrom-Json } catch { } }
  return $null
}

if ($Stop) {
  $s = Read-Session
  if ($s) { Stop-Process -Id $s.pid -ErrorAction SilentlyContinue; Remove-Item $SessionFile -ErrorAction SilentlyContinue; Finish 0 "STOPPED" }
  Finish 0 "STOPPED (nothing was running)"
}

# --- find Node: on PATH, then one we downloaded before
function Test-Node([string]$Exe) {
  try { & $Exe -e "process.exit(+process.versions.node.split('.')[0] >= 18 ? 0 : 1)" 2>$null | Out-Null; return $LASTEXITCODE -eq 0 } catch { return $false }
}
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
$name = "node-$NodeVersion-win-$arch"
$localNode = Join-Path $Runtime "$name\node.exe"

$node = $null
$onPath = Get-Command node -ErrorAction SilentlyContinue
if ($onPath -and (Test-Node $onPath.Source)) { $node = $onPath.Source }
elseif (Test-Path $localNode) {
  if (-not (Test-Node $localNode)) { Finish 8 "BLOCKED: Node is in $Runtime but this computer does not let it run." }
  $node = $localNode
}

# --- download it, only with the user's yes
if (-not $node) {
  if (-not $Download) { Finish 3 "NEEDS_RUNTIME: this computer has no Node 18 or later." }
  # SHA-256 values from https://nodejs.org/dist/v22.24.0/SHASUMS256.txt
  $sums = @{
    "x64"   = "4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366"
    "arm64" = "05f458a6f16a9f035b1ee8e007416892b081fc3e3ce89f8f60feba99a8efae61"
  }
  New-Item -ItemType Directory -Force -Path $Runtime | Out-Null
  $zip = Join-Path $Runtime "$name.zip.part"
  Write-Output "Downloading Node $NodeVersion for win-$arch (about 30 MB) into $Runtime"
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 600 -Uri "https://nodejs.org/dist/$NodeVersion/$name.zip" -OutFile $zip
  } catch {
    Remove-Item $zip -ErrorAction SilentlyContinue
    Finish 6 "DOWNLOAD_FAILED: could not download from nodejs.org."
  }
  if ((Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower() -ne $sums[$arch]) {
    Remove-Item $zip -ErrorAction SilentlyContinue
    Finish 7 "CHECKSUM_FAILED: the download did not match its published checksum, so it was deleted."
  }
  try {
    $final = Join-Path $Runtime "$name.zip"
    Move-Item -Force $zip $final
    Expand-Archive -Force -Path $final -DestinationPath $Runtime
    Remove-Item $final -ErrorAction SilentlyContinue
  } catch { Finish 6 "DOWNLOAD_FAILED: the download could not be unpacked." }
  if (-not (Test-Node $localNode)) { Finish 8 "BLOCKED: Node downloaded, but this computer does not let it run." }
  $node = $localNode
}

# --- already running? Reuse it for the same suite; replace it for another one.
function Get-Health([int]$P) {
  try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "http://127.0.0.1:$P/health").Content } catch { return $null }
}
function Open-Link([string]$Url) { if (-not $NoOpen) { try { Start-Process $Url } catch { } } }

$s = Read-Session
if ($s) {
  $running = Get-Health $s.port
  if ($running) {
    if (-not $Suite -or ($running | ConvertFrom-Json).suite -like "*$Suite") { Open-Link $s.url; Finish 0 "OPEN $($s.url)" }
    Stop-Process -Id $s.pid -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
  }
}

# --- start the helper hidden, and wait for its link. The helper opens no browser itself here;
# this script does, so the window opens the same way on every Windows setup.
New-Item -ItemType Directory -Force -Path $UiState | Out-Null
$log = Join-Path $UiState "server.log"
$errLog = Join-Path $UiState "server.err.log"
$argv = @("`"$(Join-Path $Here "server.mjs")`"", "--no-open")
if ($Work) { $argv += @("--work", "`"$Work`"") }
if ($Suite) { $argv += @("--suite", "`"$Suite`"") }
if ($Port -gt 0) { $argv += @("--port", "$Port") }
$startArgs = @{ FilePath = $node; ArgumentList = $argv; WorkingDirectory = (Get-Location).Path; PassThru = $true
  RedirectStandardOutput = $log; RedirectStandardError = $errLog }
if ($env:OS -eq "Windows_NT") { $startArgs.WindowStyle = "Hidden" }   # PowerShell on macOS and Linux has no window styles
try { $proc = Start-Process @startArgs } catch { Finish 8 "BLOCKED: this computer did not let Node start." }

for ($i = 0; $i -lt 60; $i++) {
  $out = if (Test-Path $log) { Get-Content $log -ErrorAction SilentlyContinue } else { @() }
  $line = $out | Where-Object { $_ -like "OPEN *" } | Select-Object -First 1
  if ($line) { Open-Link $line.Substring(5); Finish 0 $line }
  if ($proc.HasExited) {
    $err = if (Test-Path $errLog) { Get-Content $errLog -ErrorAction SilentlyContinue } else { @() }
    $why = $err | Where-Object { $_ -like "NO_SUITE*" -or $_ -like "PORT_IN_USE*" -or $_ -like "CHANGED*" } | Select-Object -First 1
    if ($why -like "NO_SUITE*") { Finish 4 $why }
    if ($why -like "PORT_IN_USE*") { Finish 5 $why }
    if ($why -like "CHANGED*") { Finish 10 $why }
    $err | Select-Object -Last 5 | ForEach-Object { Write-Output $_ }
    Finish 9 "START_FAILED: the helper stopped while starting. Log: $errLog"
  }
  Start-Sleep -Milliseconds 250
}
Finish 9 "START_FAILED: the helper did not answer within 15 seconds. Log: $errLog"
