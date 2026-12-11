# Checks for and installs coding-agent CLIs (Claude Code and the default ACP agent, agy) on
# Windows for opensecond-runner:
#
#   irm https://github.com/opensecond/opensecond/releases/latest/download/install-agents.ps1 | iex
#
# or saved as a file:
#   .\install-agents.ps1 [-Agents all|claude|acp] [-Check] [-BinDir DIR] [-AcpInstallCmd CMD] [-AcpBinary NAME]
#
# Environment variables:
#   OPENSECOND_INSTALL_AGENTS   all, claude, or acp (default: all)
#   OPENSECOND_CHECK            1/true for dry-run check mode
#   OPENSECOND_BIN_DIR          destination directory for ACP install (default: %USERPROFILE%\.local\bin)
#   OPENSECOND_ACP_INSTALL_CMD  custom PowerShell command to install an alternative ACP agent
#   OPENSECOND_ACP_BINARY       ACP executable name to detect (default: agy)
#
# Official installers invoked by default:
#   Claude Code: https://claude.ai/install.ps1
#   ACP (agy):   https://antigravity.google/cli/install.ps1
param(
  [string]$Agents = $env:OPENSECOND_INSTALL_AGENTS,
  [switch]$Check,
  [string]$BinDir = $env:OPENSECOND_BIN_DIR,
  [string]$AcpInstallCmd = $env:OPENSECOND_ACP_INSTALL_CMD,
  [string]$AcpBinary = $env:OPENSECOND_ACP_BINARY,
  [switch]$Help
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Show-Usage {
  @"
Usage: install-agents.ps1 [-Agents all|claude|acp] [-Check] [-BinDir DIR]
                          [-AcpInstallCmd CMD] [-AcpBinary NAME] [-Help]

  -Agents MODE          which agents to check or install: all, claude, or acp
                        (default: all; or OPENSECOND_INSTALL_AGENTS)
  -Check                dry-run: show installed vs missing agents without changes
                        (or OPENSECOND_CHECK=1)
  -BinDir DIR           destination directory for ACP install
                        (default: %USERPROFILE%\.local\bin; or OPENSECOND_BIN_DIR)
  -AcpInstallCmd CMD    custom PowerShell command to install an alternative ACP agent
                        (or OPENSECOND_ACP_INSTALL_CMD)
  -AcpBinary NAME       ACP executable name to detect (default: agy;
                        or OPENSECOND_ACP_BINARY)

Official installers used by default:
  claude  irm https://claude.ai/install.ps1 | iex
  acp     irm https://antigravity.google/cli/install.ps1 | iex
"@ | Write-Host
}

if ($Help) {
  Show-Usage
  return
}

$HomeDir = if ($env:USERPROFILE) { $env:USERPROFILE } elseif ($env:HOME) { $env:HOME } else { [Environment]::GetFolderPath("UserProfile") }
$DefaultLocalBin = Join-Path $HomeDir ".local\bin"
if (-not $BinDir) { $BinDir = $DefaultLocalBin }
if (-not $Agents) { $Agents = "all" }
if (-not $AcpBinary) { $AcpBinary = "agy" }
if (-not $Check -and ($env:OPENSECOND_CHECK -in @("1", "true", "yes"))) { $Check = $true }

switch ($Agents.ToLowerInvariant()) {
  { $_ -in @("1", "true", "all") } { $Agents = "all" }
  "claude" { $Agents = "claude" }
  "acp" { $Agents = "acp" }
  default { throw "Unknown -Agents value '$Agents' (expected all, claude, or acp)." }
}

$WantClaude = $Agents -in @("all", "claude")
$WantAcp = $Agents -in @("all", "acp")

$ClaudeUrl = if ($env:OPENSECOND_CLAUDE_INSTALL_URL) { $env:OPENSECOND_CLAUDE_INSTALL_URL } else { "https://claude.ai/install.ps1" }
$AcpUrl = if ($env:OPENSECOND_ACP_INSTALL_URL) { $env:OPENSECOND_ACP_INSTALL_URL } else { "https://antigravity.google/cli/install.ps1" }

$SearchDirs = @($BinDir, $DefaultLocalBin)
if ($env:LOCALAPPDATA) {
  $SearchDirs += (Join-Path $env:LOCALAPPDATA "agy\bin")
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

$PwshExe = (Get-Process -Id $PID).Path
$Tmp = $null
$InstalledClaude = $false
$InstalledAcp = $false

try {
  if ($WantClaude) {
    $ClaudePath = Find-AgentBinary -Name "claude" -ExtraDirs $SearchDirs
    if ($ClaudePath) {
      Write-Host "claude: already installed ($ClaudePath)"
    } elseif ($Check) {
      Write-Host "claude: missing (would run: irm $ClaudeUrl | iex)"
    } else {
      if (-not $Tmp) {
        $Tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("opensecond-agents-" + [guid]::NewGuid())
        New-Item -ItemType Directory -Path $Tmp | Out-Null
      }
      $ClaudeScript = Join-Path $Tmp "install-claude.ps1"
      Write-Host "Installing Claude Code from $ClaudeUrl..."
      Invoke-WebRequest -Uri $ClaudeUrl -OutFile $ClaudeScript -UseBasicParsing
      & $PwshExe -NoProfile -ExecutionPolicy Bypass -File $ClaudeScript
      if ($LASTEXITCODE -ne 0) { throw "Claude Code installer failed with exit code $LASTEXITCODE." }
      $ClaudePath = Find-AgentBinary -Name "claude" -ExtraDirs $SearchDirs
      if ($ClaudePath) {
        Write-Host "claude: installed ($ClaudePath)"
      } else {
        Write-Host "claude: installed (open a new terminal or add $DefaultLocalBin to PATH)"
      }
      $InstalledClaude = $true
    }
  }

  if ($WantAcp) {
    $AcpPath = Find-AgentBinary -Name $AcpBinary -ExtraDirs $SearchDirs
    if ($AcpPath) {
      Write-Host "acp ($AcpBinary): already installed ($AcpPath)"
    } elseif ($Check) {
      if ($AcpInstallCmd) {
        Write-Host "acp ($AcpBinary): missing (would run: $AcpInstallCmd)"
      } else {
        Write-Host "acp ($AcpBinary): missing (would run: $AcpUrl -d $BinDir)"
      }
    } else {
      if ($AcpInstallCmd) {
        Write-Host "Installing ACP agent ($AcpBinary)..."
        & $PwshExe -NoProfile -Command $AcpInstallCmd
        if ($LASTEXITCODE -ne 0) { throw "ACP agent installer failed with exit code $LASTEXITCODE." }
      } else {
        if (-not $Tmp) {
          $Tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("opensecond-agents-" + [guid]::NewGuid())
          New-Item -ItemType Directory -Path $Tmp | Out-Null
        }
        New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
        $AcpScript = Join-Path $Tmp "install-acp.ps1"
        Write-Host "Installing ACP agent ($AcpBinary) from $AcpUrl..."
        Invoke-WebRequest -Uri $AcpUrl -OutFile $AcpScript -UseBasicParsing
        & $PwshExe -NoProfile -ExecutionPolicy Bypass -File $AcpScript -d $BinDir
        if ($LASTEXITCODE -ne 0) { throw "ACP agent installer failed with exit code $LASTEXITCODE." }
      }
      $AcpPath = Find-AgentBinary -Name $AcpBinary -ExtraDirs $SearchDirs
      if ($AcpPath) {
        Write-Host "acp ($AcpBinary): installed ($AcpPath)"
      } else {
        Write-Host "acp ($AcpBinary): installer finished (verify $AcpBinary is in $BinDir or on PATH)"
      }
      $InstalledAcp = $true
    }
  }

  if (-not $Check -and ($InstalledClaude -or $InstalledAcp)) {
    if ($env:OS -eq "Windows_NT" -and (Test-Path $BinDir)) {
      $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
      $Parts = if ($UserPath) { $UserPath -split ';' } else { @() }
      if (-not ($Parts -contains $BinDir)) {
        $NewPath = if ($UserPath) { "$UserPath;$BinDir" } else { $BinDir }
        [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
        Write-Host "Added $BinDir to your PATH (new terminals see it)."
      }
    }
    Write-Host ""
    Write-Host "Next steps:"
    if ($InstalledClaude) {
      Write-Host "  - Sign in to Claude Code: opensecond-runner accounts login default (or: claude auth login)"
    }
    if ($InstalledAcp) {
      Write-Host "  - Sign in to your ACP agent: run '$AcpBinary' in a terminal to complete sign-in"
    }
    Write-Host "  - If opensecond-runner is already running as a service, restart it so it picks up the new agents:"
    Write-Host "      opensecond-runner service restart"
  }
} finally {
  if ($Tmp) {
    Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
  }
}
