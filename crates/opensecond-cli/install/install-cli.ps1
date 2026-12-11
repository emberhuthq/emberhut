# Installs the OpenSecond command line for this user on Windows, from a release's own copy of this
# script (TAG: the release, e.g. v0.1.0-alpha.2):
#
#   irm https://github.com/opensecond/opensecond/releases/download/TAG/install-cli.ps1 | iex
#
# or, saved as a file: .\install-cli.ps1 [-Version V] [-Bin DIR]
#
# It downloads the release's Windows build, checks it against the release's SHA256SUMS, puts
# opensecond.exe in the bin folder (default: %LOCALAPPDATA%\Programs\OpenSecond) and that folder on
# this user's PATH. Nothing needs an administrator.
#
# OPENSECOND_CLI_DOWNLOADS replaces https://github.com/opensecond/opensecond/releases/download, for a
# mirror holding the same v<version>/ folders.
param(
  [string]$Version = "",
  [string]$Bin = $env:OPENSECOND_CLI_BIN
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$Repo = "opensecond/opensecond"
# The release workflow writes its version here; empty means the newest release, a pre-release
# included (GitHub's "latest" is the newest stable one only).
$ScriptVersion = ""

if (-not $Version) { $Version = $ScriptVersion }
if (-not $Bin) { $Bin = Join-Path $env:LOCALAPPDATA "Programs\OpenSecond" }
$Downloads = if ($env:OPENSECOND_CLI_DOWNLOADS) { $env:OPENSECOND_CLI_DOWNLOADS } else { "https://github.com/$Repo/releases/download" }
$Arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if ($Arch -ne "AMD64") { throw "There is no opensecond build for $Arch on Windows (x64 only)." }
$Target = "windows-x64"

if (-not $Version) {
  # Newest first; an anonymous request never sees drafts.
  $Releases = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases?per_page=10" -UseBasicParsing
  $Newest = $Releases | Where-Object { -not $_.draft } | Select-Object -First 1
  $Version = $Newest.tag_name
  if (-not $Version) { throw "Can't find a published release; name one with -Version." }
}
$Version = $Version.TrimStart("v")
if ($Version -notmatch '^[0-9A-Za-z.-]+$') { throw "Not a version: $Version" }

$Base = "$Downloads/v$Version"
$File = "opensecond-$Version-$Target.zip"
$Tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("opensecond-cli-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $Tmp | Out-Null
try {
  Write-Host "Downloading opensecond $Version for $Target..."
  Invoke-WebRequest -Uri "$Base/SHA256SUMS" -OutFile "$Tmp\SHA256SUMS" -UseBasicParsing
  $Want = $null
  foreach ($Line in Get-Content "$Tmp\SHA256SUMS") {
    $Hash, $Name = $Line -split '\s+', 2
    if ($Name -eq $File -or $Name -eq "*$File") { $Want = $Hash.ToLowerInvariant(); break }
  }
  if (-not $Want) { throw "Release v$Version has no opensecond build for $Target." }
  Invoke-WebRequest -Uri "$Base/$File" -OutFile "$Tmp\$File" -UseBasicParsing
  $Got = (Get-FileHash -Algorithm SHA256 "$Tmp\$File").Hash.ToLowerInvariant()
  if ($Got -ne $Want) { throw "$File's SHA-256 is $Got, not the $Want the release lists." }

  Expand-Archive -Path "$Tmp\$File" -DestinationPath "$Tmp\x"
  $Exe = Join-Path (Join-Path "$Tmp\x" "opensecond-$Version-$Target") "opensecond.exe"
  if (-not (Test-Path $Exe)) { throw "$File holds no opensecond.exe." }
  New-Item -ItemType Directory -Force -Path $Bin | Out-Null
  Copy-Item -Force $Exe (Join-Path $Bin "opensecond.exe")
  Write-Host "Installed opensecond $Version in $Bin."

  $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not (($UserPath -split ';') -contains $Bin)) {
    $NewPath = if ($UserPath) { "$UserPath;$Bin" } else { $Bin }
    [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
    Write-Host "Added $Bin to your PATH (new terminals see it)."
  }
  Write-Host "Next: opensecond login"
} finally {
  Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
}
