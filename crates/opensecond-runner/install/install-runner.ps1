# Installs the OpenSecond runner on Windows, pairs it with a server and starts it as a Windows
# service. Pairing and the service need an administrator PowerShell:
#
#   $env:OPENSECOND_SERVER = "https://..."; $env:OPENSECOND_PAIR_CODE = "..."
#   irm https://github.com/opensecond/opensecond/releases/latest/download/install-runner.ps1 | iex
#
# or, saved as a file:
#   .\install-runner.ps1 -Server URL -Pair CODE [-Version V] [-Prefix DIR] [-InstallAgents all|claude|acp] [-AcpInstallCmd CMD]
#
# It downloads the release's Windows build, checks it against the release's SHA256SUMS, unpacks
# it into <prefix>\versions\<version> (default prefix: %LOCALAPPDATA%\Programs\OpenSecond Runner),
# points <prefix>\current at it and puts that folder on this user's PATH. With -InstallAgents it
# also installs missing coding-agent CLIs (Claude Code and/or agy). With a server and a
# code it then runs `opensecond-runner install --server URL --pair CODE`, which pairs the runner and
# starts its service through <prefix>\current, so a later upgrade only moves that link.
#
# The service runs as LocalSystem until another account is set in its properties (Log On); the
# agent has to be signed in as the account the service runs as.
#
# OPENSECOND_RUNNER_DOWNLOADS replaces https://github.com/opensecond/opensecond/releases/download, for
# a mirror holding the same v<version>/ folders.
param(
  [string]$Server = $env:OPENSECOND_SERVER,
  [string]$Pair = $env:OPENSECOND_PAIR_CODE,
  [string]$Version = "",
  [string]$Prefix = $env:OPENSECOND_RUNNER_PREFIX,
  [string]$InstallAgents = $env:OPENSECOND_INSTALL_AGENTS,
  [string]$AcpInstallCmd = $env:OPENSECOND_ACP_INSTALL_CMD
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$Repo = "opensecond/opensecond"
# The release workflow writes its version here; empty means the latest release.
$ScriptVersion = ""

if (-not $Version) { $Version = $ScriptVersion }
if (-not $Prefix) { $Prefix = Join-Path $env:LOCALAPPDATA "Programs\OpenSecond Runner" }
$Downloads = if ($env:OPENSECOND_RUNNER_DOWNLOADS) { $env:OPENSECOND_RUNNER_DOWNLOADS } else { "https://github.com/$Repo/releases/download" }
$ClaudeUrl = if ($env:OPENSECOND_CLAUDE_INSTALL_URL) { $env:OPENSECOND_CLAUDE_INSTALL_URL } else { "https://claude.ai/install.ps1" }
$AcpUrl = if ($env:OPENSECOND_ACP_INSTALL_URL) { $env:OPENSECOND_ACP_INSTALL_URL } else { "https://antigravity.google/cli/install.ps1" }

if ($InstallAgents) {
  switch ($InstallAgents.ToLowerInvariant()) {
    { $_ -in @("1", "true", "all") } { $InstallAgents = "all" }
    "claude" { $InstallAgents = "claude" }
    "acp" { $InstallAgents = "acp" }
    default { throw "Unknown -InstallAgents value '$InstallAgents' (expected all, claude, or acp)." }
  }
}

$HomeDir = if ($env:USERPROFILE) { $env:USERPROFILE } elseif ($env:HOME) { $env:HOME } else { [Environment]::GetFolderPath("UserProfile") }
$LocalBin = Join-Path $HomeDir ".local\bin"
$AgentSearchDirs = @($LocalBin)
if ($env:LOCALAPPDATA) {
  $AgentSearchDirs += (Join-Path $env:LOCALAPPDATA "agy\bin")
}

function Find-AgentBinary {
  param(
    [string]$Name,
    [string[]]$ExtraDirs
  )
  $cmd = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source -PathType Leaf)) {
    return $cmd.Source
  }
  $exts = if ([System.IO.Path]::HasExtension($Name)) { @("") } else { @(".exe", ".cmd", "") }
  foreach ($dir in $ExtraDirs) {
    if (-not $dir) { continue }
    foreach ($ext in $exts) {
      $candidate = Join-Path $dir "$Name$ext"
      if (Test-Path $candidate -PathType Leaf) {
        return $candidate
      }
    }
  }
  return $null
}

function Show-AgentStatus {
  $claudePath = Find-AgentBinary -Name "claude" -ExtraDirs $AgentSearchDirs
  $acpPath = Find-AgentBinary -Name "agy" -ExtraDirs $AgentSearchDirs
  Write-Host "Agent CLIs:"
  if ($claudePath) {
    Write-Host "  claude  installed ($claudePath)"
  } else {
    Write-Host "  claude  missing (install: irm https://claude.ai/install.ps1 | iex)"
  }
  if ($acpPath) {
    Write-Host "  acp     installed ($acpPath)"
  } else {
    Write-Host "  acp     missing (install: irm https://antigravity.google/cli/install.ps1 | iex)"
  }
  if (-not $claudePath -or -not $acpPath) {
    Write-Host "Or re-run this installer with -InstallAgents all (or `$env:OPENSECOND_INSTALL_AGENTS='all') to install missing agents automatically."
  }
}
$Arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if ($Arch -ne "AMD64") { throw "There is no runner build for $Arch on Windows (x64 only)." }
$Target = "windows-x64"

if (-not $Version) {
  $Latest = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -UseBasicParsing
  $Version = $Latest.tag_name
  if (-not $Version) { throw "Can't find the latest release; name one with -Version." }
}
$Version = $Version.TrimStart("v")
if ($Version -notmatch '^[0-9A-Za-z.-]+$') { throw "Not a version: $Version" }

$Base = "$Downloads/v$Version"
$File = "opensecond-runner-$Version-$Target.zip"
$Tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("opensecond-runner-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $Tmp | Out-Null
try {
  Write-Host "Downloading opensecond-runner $Version for $Target..."
  Invoke-WebRequest -Uri "$Base/SHA256SUMS" -OutFile "$Tmp\SHA256SUMS" -UseBasicParsing
  $Want = $null
  foreach ($Line in Get-Content "$Tmp\SHA256SUMS") {
    $Hash, $Name = $Line -split '\s+', 2
    if ($Name -eq $File -or $Name -eq "*$File") { $Want = $Hash.ToLowerInvariant(); break }
  }
  if (-not $Want) { throw "Release v$Version has no runner build for $Target." }
  Invoke-WebRequest -Uri "$Base/$File" -OutFile "$Tmp\$File" -UseBasicParsing
  $Got = (Get-FileHash -Algorithm SHA256 "$Tmp\$File").Hash.ToLowerInvariant()
  if ($Got -ne $Want) { throw "$File's SHA-256 is $Got, not the $Want the release lists." }

  Expand-Archive -Path "$Tmp\$File" -DestinationPath "$Tmp\x"
  $Unpacked = Join-Path "$Tmp\x" "opensecond-runner-$Version-$Target"
  if (-not (Test-Path (Join-Path $Unpacked "opensecond-runner.exe"))) { throw "$File holds no opensecond-runner.exe." }
  $Dest = Join-Path $Prefix "versions\$Version"
  New-Item -ItemType Directory -Force -Path (Split-Path $Dest) | Out-Null
  if (Test-Path $Dest) { Remove-Item -Recurse -Force $Dest }
  Move-Item $Unpacked $Dest
  $Current = Join-Path $Prefix "current"
  # A junction: removing it leaves the folder it points at alone.
  if (Test-Path $Current) { (Get-Item $Current).Delete() }
  New-Item -ItemType Junction -Path $Current -Target $Dest | Out-Null
  $Runner = Join-Path $Current "opensecond-runner.exe"
  # The service runs the runner through "current", which stays the same across upgrades.
  $env:OPENSECOND_RUNNER_LAUNCHER = $Runner
  Write-Host "Installed opensecond-runner $Version in $Dest."

  $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not (($UserPath -split ';') -contains $Current)) {
    $NewPath = if ($UserPath) { "$UserPath;$Current" } else { $Current }
    [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
    Write-Host "Added $Current to your PATH (new terminals see it)."
  }

  $AgentsNewlyInstalled = $false
  if ($InstallAgents) {
    $HadClaude = [bool](Find-AgentBinary -Name "claude" -ExtraDirs $AgentSearchDirs)
    $HadAcp = [bool](Find-AgentBinary -Name "agy" -ExtraDirs $AgentSearchDirs)

    $AgentsScript = $null
    if ($MyInvocation.MyCommand.Path) {
      $Sibling = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "install-agents.ps1"
      if (Test-Path $Sibling -PathType Leaf) { $AgentsScript = $Sibling }
    }
    if (-not $AgentsScript) {
      $FetchedAgents = Join-Path $Tmp "install-agents.ps1"
      try {
        Invoke-WebRequest -Uri "$Base/install-agents.ps1" -OutFile $FetchedAgents -UseBasicParsing
        if (Test-Path $FetchedAgents -PathType Leaf) { $AgentsScript = $FetchedAgents }
      } catch {
        $AgentsScript = $null
      }
    }

    if ($AgentsScript) {
      $AgentArgs = @{
        Agents = $InstallAgents
        BinDir = $LocalBin
      }
      if ($AcpInstallCmd) { $AgentArgs["AcpInstallCmd"] = $AcpInstallCmd }
      & $AgentsScript @AgentArgs
    } else {
      $PwshExe = (Get-Process -Id $PID).Path
      $FallbackClaude = $false
      $FallbackAcp = $false
      if (($InstallAgents -in @("all", "claude")) -and -not $HadClaude) {
        Write-Host "Installing Claude Code from $ClaudeUrl..."
        $ClaudeScript = Join-Path $Tmp "install-claude.ps1"
        Invoke-WebRequest -Uri $ClaudeUrl -OutFile $ClaudeScript -UseBasicParsing
        & $PwshExe -NoProfile -ExecutionPolicy Bypass -File $ClaudeScript
        if ($LASTEXITCODE -ne 0) { throw "Claude Code installer failed with exit code $LASTEXITCODE." }
        $FallbackClaude = $true
      }
      if (($InstallAgents -in @("all", "acp")) -and -not $HadAcp) {
        if ($AcpInstallCmd) {
          Write-Host "Installing ACP agent (agy)..."
          & $PwshExe -NoProfile -Command $AcpInstallCmd
          if ($LASTEXITCODE -ne 0) { throw "ACP agent installer failed with exit code $LASTEXITCODE." }
        } else {
          New-Item -ItemType Directory -Force -Path $LocalBin | Out-Null
          Write-Host "Installing ACP agent (agy) from $AcpUrl..."
          $AcpScript = Join-Path $Tmp "install-acp.ps1"
          Invoke-WebRequest -Uri $AcpUrl -OutFile $AcpScript -UseBasicParsing
          & $PwshExe -NoProfile -ExecutionPolicy Bypass -File $AcpScript -d $LocalBin
          if ($LASTEXITCODE -ne 0) { throw "ACP agent installer failed with exit code $LASTEXITCODE." }
        }
        $FallbackAcp = $true
      }
      if ($FallbackClaude -or $FallbackAcp) {
        Write-Host "Next steps for newly installed agents:"
        if ($FallbackClaude) {
          Write-Host "  - Claude Code: opensecond-runner accounts login default (or: claude auth login)"
        }
        if ($FallbackAcp) {
          Write-Host "  - ACP (agy): run 'agy' in a terminal to complete sign-in"
        }
      }
    }

    $HasClaudeNow = [bool](Find-AgentBinary -Name "claude" -ExtraDirs $AgentSearchDirs)
    $HasAcpNow = [bool](Find-AgentBinary -Name "agy" -ExtraDirs $AgentSearchDirs)
    if ((-not $HadClaude -and $HasClaudeNow) -or (-not $HadAcp -and $HasAcpNow)) {
      $AgentsNewlyInstalled = $true
    }
  }

  $Admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)

  if ($Server -and $Pair) {
    if (-not $Admin) { throw "Installing the service needs an administrator: run this again from an administrator PowerShell." }
    & $Runner install --server $Server --pair $Pair
    if ($LASTEXITCODE -ne 0) { throw "opensecond-runner install failed." }
  } else {
    $IsPaired = $false
    try {
      & $Runner paired 2>&1 | Out-Null
      if ($LASTEXITCODE -eq 0) { $IsPaired = $true }
    } catch {
      $IsPaired = $false
    }
    if ($AgentsNewlyInstalled -and $IsPaired) {
      if ($Admin) {
        try {
          & $Runner service restart 2>&1 | Out-Null
          if ($LASTEXITCODE -eq 0) {
            Write-Host "Restarted the opensecond-runner service so it picks up the newly installed agents."
          } else {
            Write-Host "If the runner service is installed, restart it to pick up the new agents: opensecond-runner service restart"
          }
        } catch {
          Write-Host "If the runner service is installed, restart it to pick up the new agents: opensecond-runner service restart"
        }
      } else {
        Write-Host "If the runner service is installed, restart it from an administrator PowerShell: opensecond-runner service restart"
      }
    }
    if (-not $IsPaired) {
      Write-Host "To pair it with your server and start its service, get a code from the app's Machines page, then run in an administrator PowerShell:"
      Write-Host "  opensecond-runner install --server <your server> --pair <code>"
    }
    Write-Host "If its service was installed before, restart it to run this version: opensecond-runner service restart"
  }

  if (-not $InstallAgents) {
    Show-AgentStatus
  }
} finally {
  Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
}
