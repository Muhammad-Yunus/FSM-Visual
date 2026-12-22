<#
.SYNOPSIS
    Comprehensive Windows installer, validator, and safe launcher for FSM Visual (Teensy 4.1).

.DESCRIPTION
    Performs strict prerequisite checks, installs missing dependencies (Node.js LTS,
    arduino-cli, PJRC Teensyduino core teensy:avr, and npm packages), validates TypeScript
    and optional production build, verifies port availability and health readiness, and
    safely launches FSM Visual with full structured tracing logs.

.PARAMETER Mode
    Launch mode: 'dev' (default, runs Vite middleware via tsx) or 'prod' (builds dist/ and
    serves with NODE_ENV=production).

.PARAMETER SkipTeensy
    Skip installing/verifying arduino-cli and teensy:avr core (UI & simulator still work).

.PARAMETER SkipLaunch
    Only install and verify all requirements without starting the server.

.PARAMETER NoBrowser
    Start the server without automatically opening the default browser.

.PARAMETER Clean
    Clean existing dist/, build/, and node_modules/ before installing and building.

.PARAMETER ForceReinstallDeps
    Force npm dependency reinstallation even if node_modules checks pass.

.PARAMETER Port
    TCP port for the FSM Visual server (default: 3000, must match server.ts).

.PARAMETER VerboseLogs
    Print DEBUG-level tracing lines to the console in addition to the log file.
#>

[CmdletBinding()]
param(
    [ValidateSet('dev', 'prod')]
    [string]$Mode = 'dev',

    [switch]$SkipTeensy,
    [switch]$SkipLaunch,
    [switch]$NoBrowser,
    [switch]$Clean,
    [switch]$ForceReinstallDeps,

    [ValidateRange(1, 65535)]
    [int]$Port = 3000,

    [switch]$VerboseLogs
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Ensure TLS 1.2 for HTTPS downloads on Windows PowerShell 5.1
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {
    # Ignore if runtime manages TLS automatically (e.g., newer .NET)
}

# ---------------------------------------------------------------------------
# Paths, Run Metadata & Structured Logging
# ---------------------------------------------------------------------------
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
$LogDir = Join-Path $RepoRoot 'logs'
$Timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$RunId = "win_$(Get-Date -Format 'HHmmss')_$([guid]::NewGuid().ToString('N').Substring(0, 6))"
$LogFile = Join-Path $LogDir "install-windows-$Timestamp.log"
$LatestLogFile = Join-Path $LogDir 'install-windows-latest.log'
$ServerLogFile = Join-Path $LogDir "server-$Timestamp.log"
$ServerErrLogFile = Join-Path $LogDir "server-$Timestamp.err.log"

$TeensyBoardIndexUrl = 'https://www.pjrc.com/teensy/package_teensy_index.json'
$MinNodeMajor = 20
$MinFreeDiskGbNoTeensy = 1.0
$MinFreeDiskGbWithTeensy = 2.5
$RecommendedFreeDiskGb = 4.0
$CurrentStep = 'INIT'
$ScriptStartWatch = [System.Diagnostics.Stopwatch]::StartNew()
$ServerProcess = $null
$WarningsList = New-Object System.Collections.Generic.List[string]
$StepSummary = New-Object System.Collections.Generic.List[pscustomobject]

if (-not (Test-Path -LiteralPath $LogDir)) {
    New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}

function Write-LogFileLine {
    param([string]$Line)
    try {
        [System.IO.File]::AppendAllText($LogFile, "$Line`r`n", [System.Text.Encoding]::UTF8)
    } catch {
        # Fallback silently only if disk/file lock blocks log append
    }
}

function Write-Log {
    param(
        [ValidateSet('DEBUG', 'INFO', 'WARN', 'ERROR', 'SUCCESS', 'STEP')]
        [string]$Level = 'INFO',
        [string]$Scope = $CurrentStep,
        [Parameter(Mandatory = $true)]
        [string]$Message,
        [hashtable]$Meta = $null
    )

    $ts = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
    $metaStr = ''
    if ($null -ne $Meta -and $Meta.Count -gt 0) {
        try {
            $metaStr = ' ' + ($Meta | ConvertTo-Json -Compress -Depth 4)
        } catch {
            $metaStr = ' {meta_serialize_error}'
        }
    }

    $formatted = "[$ts] [$RunId] [$Level] [$Scope] $Message$metaStr"
    Write-LogFileLine -Line $formatted

    if ($Level -eq 'WARN') {
        $WarningsList.Add("[$Scope] $Message")
    }

    if ($Level -eq 'DEBUG' -and -not $VerboseLogs) {
        return
    }

    switch ($Level) {
        'STEP'    { Write-Host "`n==> [$Scope] $Message" -ForegroundColor Cyan }
        'SUCCESS' { Write-Host "[OK]    [$Scope] $Message" -ForegroundColor Green }
        'WARN'    { Write-Host "[WARN]  [$Scope] $Message" -ForegroundColor Yellow }
        'ERROR'   { Write-Host "[ERROR] [$Scope] $Message" -ForegroundColor Red }
        'DEBUG'   { Write-Host "[DEBUG] [$Scope] $Message" -ForegroundColor DarkGray }
        default   { Write-Host "[INFO]  [$Scope] $Message" -ForegroundColor Gray }
    }
}

function Invoke-Step {
    param(
        [Parameter(Mandatory = $true)] [string]$Name,
        [Parameter(Mandatory = $true)] [string]$Description,
        [Parameter(Mandatory = $true)] [scriptblock]$Action
    )
    $script:CurrentStep = $Name
    Write-Log -Level STEP -Scope $Name -Message $Description
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        & $Action
        $sw.Stop()
        $StepSummary.Add([pscustomobject]@{
            Step     = $Name
            Status   = 'PASS'
            Duration = ('{0:N2}s' -f $sw.Elapsed.TotalSeconds)
        })
        Write-Log -Level DEBUG -Scope $Name -Message 'Step completed' -Meta @{ durationMs = [int]$sw.ElapsedMilliseconds }
    } catch {
        $sw.Stop()
        $StepSummary.Add([pscustomobject]@{
            Step     = $Name
            Status   = 'FAIL'
            Duration = ('{0:N2}s' -f $sw.Elapsed.TotalSeconds)
        })
        Write-Log -Level ERROR -Scope $Name -Message "Step failed: $($_.Exception.Message)" -Meta @{
            durationMs = [int]$sw.ElapsedMilliseconds
            errorType  = $_.Exception.GetType().FullName
        }
        throw
    }
}

function Sync-LatestLog {
    try {
        if (Test-Path -LiteralPath $LogFile) {
            Copy-Item -LiteralPath $LogFile -Destination $LatestLogFile -Force
        }
    } catch {
        # Best effort only
    }
}

# ---------------------------------------------------------------------------
# Helpers: PATH Refresh, Command Runner, Retry, Connectivity
# ---------------------------------------------------------------------------
function Refresh-SessionPath {
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $combined = (@($machinePath, $userPath) | Where-Object { $_ }) -join ';'
    $dedup = New-Object System.Collections.Generic.List[string]
    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

    foreach ($part in ($combined -split ';')) {
        $trimmed = $part.Trim()
        if ($trimmed -and $seen.Add($trimmed)) {
            $dedup.Add($trimmed)
        }
    }

    # Preserve any session-only additions (such as fallback install dir)
    foreach ($part in ($env:Path -split ';')) {
        $trimmed = $part.Trim()
        if ($trimmed -and $seen.Add($trimmed)) {
            $dedup.Add($trimmed)
        }
    }

    $env:Path = $dedup -join ';'
    Write-Log -Level DEBUG -Scope 'PATH' -Message 'Refreshed session PATH' -Meta @{ entries = $dedup.Count }
}

function Add-ToSessionPath {
    param([Parameter(Mandatory = $true)] [string]$Directory)
    $resolved = [System.IO.Path]::GetFullPath($Directory).TrimEnd('\')
    # Only prepend to the current process session PATH so global Windows User/Machine PATH is never modified.
    $sessionParts = @($env:Path -split ';' | ForEach-Object { $_.Trim().TrimEnd('\') } | Where-Object { $_ })
    if (-not ($sessionParts | Where-Object { $_.Equals($resolved, [System.StringComparison]::OrdinalIgnoreCase) })) {
        $env:Path = "$resolved;$env:Path"
        Write-Log -Level DEBUG -Scope 'PATH' -Message "Prepended directory to session PATH only (global PATH untouched): $resolved"
    }
}

function Find-Executable {
    param(
        [Parameter(Mandatory = $true)] [string]$Name,
        [string[]]$CandidatePaths = @()
    )
    $cmd = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source) {
        return $cmd.Source
    }
    foreach ($candidate in $CandidatePaths) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }
    return $null
}

function Invoke-External {
    param(
        [Parameter(Mandatory = $true)] [string]$FilePath,
        [string[]]$Arguments = @(),
        [string]$WorkingDirectory = $RepoRoot,
        [int]$TimeoutSec = 300,
        [switch]$StreamOutput,
        [switch]$AllowNonZero
    )

    $argDisplay = ($Arguments | ForEach-Object {
        if ($_ -match '\s') { "`"$_`"" } else { $_ }
    }) -join ' '
    Write-Log -Level DEBUG -Scope $CurrentStep -Message "Exec: $FilePath $argDisplay" -Meta @{
        cwd        = $WorkingDirectory
        timeoutSec = $TimeoutSec
    }

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $psi.Arguments = $argDisplay
    $psi.WorkingDirectory = $WorkingDirectory
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi

    $outList = New-Object System.Collections.Generic.List[string]
    $errList = New-Object System.Collections.Generic.List[string]

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    if (-not $proc.Start()) {
        throw "Failed to start process: $FilePath"
    }

    $outTask = $proc.StandardOutput.ReadToEndAsync()
    $errTask = $proc.StandardError.ReadToEndAsync()

    $timedOut = $false
    if (-not $proc.WaitForExit($TimeoutSec * 1000)) {
        $timedOut = $true
        try { $proc.Kill() } catch {}
    } else {
        $proc.WaitForExit()
    }
    $sw.Stop()

    $stdout = ''
    $stderr = ''
    try { $stdout = $outTask.GetAwaiter().GetResult() } catch {}
    try { $stderr = $errTask.GetAwaiter().GetResult() } catch {}

    foreach ($line in ($stdout -split "`r?`n")) {
        if ($line.Length -gt 0) {
            $outList.Add($line)
            Write-LogFileLine -Line "    [stdout] $line"
            if ($StreamOutput) { Write-Host "    $line" -ForegroundColor DarkGray }
        }
    }
    foreach ($line in ($stderr -split "`r?`n")) {
        if ($line.Length -gt 0) {
            $errList.Add($line)
            Write-LogFileLine -Line "    [stderr] $line"
            if ($StreamOutput) { Write-Host "    [stderr] $line" -ForegroundColor DarkYellow }
        }
    }

    $exitCode = if ($timedOut) { -1 } else { $proc.ExitCode }
    Write-Log -Level DEBUG -Scope $CurrentStep -Message "Process finished" -Meta @{
        exe        = (Split-Path -Leaf $FilePath)
        exitCode   = $exitCode
        timedOut   = $timedOut
        durationMs = [int]$sw.ElapsedMilliseconds
    }

    if ($timedOut) {
        throw "Command timed out after ${TimeoutSec}s: $FilePath $argDisplay"
    }
    if (-not $AllowNonZero -and $exitCode -ne 0) {
        $snippet = ''
        if ($errList.Count -gt 0) {
            $snippet = ($errList | Select-Object -Last 6) -join ' | '
        } elseif ($outList.Count -gt 0) {
            $snippet = ($outList | Select-Object -Last 6) -join ' | '
        }
        throw "Command exited with code $exitCode : $FilePath $argDisplay. Details: $snippet"
    }

    return [pscustomobject]@{
        ExitCode = $exitCode
        StdOut   = $stdout
        StdErr   = $stderr
        LinesOut = $outList
        LinesErr = $errList
    }
}

function Invoke-WithRetry {
    param(
        [Parameter(Mandatory = $true)] [string]$Label,
        [int]$MaxAttempts = 3,
        [int]$DelaySeconds = 4,
        [Parameter(Mandatory = $true)] [scriptblock]$ScriptBlock
    )
    $attempt = 0
    while ($true) {
        $attempt++
        try {
            return (& $ScriptBlock)
        } catch {
            if ($attempt -ge $MaxAttempts) {
                throw
            }
            Write-Log -Level WARN -Scope $CurrentStep -Message "$Label failed (attempt $attempt/$MaxAttempts): $($_.Exception.Message). Retrying in ${DelaySeconds}s..."
            Start-Sleep -Seconds $DelaySeconds
        }
    }
}

function Test-HttpReachable {
    param(
        [Parameter(Mandatory = $true)] [string]$Url,
        [int]$TimeoutSec = 6
    )
    try {
        $req = [System.Net.WebRequest]::Create($Url)
        $req.Method = 'HEAD'
        $req.Timeout = $TimeoutSec * 1000
        $resp = $req.GetResponse()
        $resp.Close()
        return $true
    } catch {
        # Some endpoints disallow HEAD; fall back to GET with small timeout
        try {
            $req2 = [System.Net.WebRequest]::Create($Url)
            $req2.Method = 'GET'
            $req2.Timeout = $TimeoutSec * 1000
            $resp2 = $req2.GetResponse()
            $resp2.Close()
            return $true
        } catch {
            Write-Log -Level DEBUG -Scope 'NET' -Message "Endpoint unreachable: $Url ($($_.Exception.Message))"
            return $false
        }
    }
}

function Get-NodeVersionInfo {
    param([string]$NodeExe)
    if (-not $NodeExe) { return $null }
    $res = Invoke-External -FilePath $NodeExe -Arguments @('-v') -AllowNonZero -TimeoutSec 15
    if ($res.ExitCode -ne 0) { return $null }
    $raw = $res.StdOut.Trim()
    if ($raw -match '^v?(\d+)\.(\d+)\.(\d+)') {
        return [pscustomobject]@{
            Raw   = $raw
            Major = [int]$matches[1]
            Minor = [int]$matches[2]
            Patch = [int]$matches[3]
            Path  = $NodeExe
        }
    }
    return $null
}

function Get-PortOwner {
    param([int]$TargetPort)
    try {
        $conns = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue
        if ($conns) {
            $ownerPid = ($conns | Select-Object -First 1).OwningProcess
            $proc = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
            return [pscustomobject]@{
                InUse = $true
                Pid   = $ownerPid
                Name  = if ($proc) { $proc.ProcessName } else { 'unknown' }
            }
        }
    } catch {
        # Fallback for environments where NetTCPIP cmdlet is unavailable
        try {
            $client = New-Object System.Net.Sockets.TcpClient
            $async = $client.BeginConnect('127.0.0.1', $TargetPort, $null, $null)
            $connected = $async.AsyncWaitHandle.WaitOne(500, $false)
            if ($connected -and $client.Connected) {
                $client.Close()
                return [pscustomobject]@{ InUse = $true; Pid = 0; Name = 'unknown' }
            }
            $client.Close()
        } catch {}
    }
    return [pscustomobject]@{ InUse = $false; Pid = 0; Name = '' }
}

function Test-FsmServerReady {
    param([int]$TargetPort)
    # Fast non-blocking health endpoint (does not spawn arduino-cli)
    foreach ($endpoint in @('/api/health', '/api/ports')) {
        $timeout = if ($endpoint -eq '/api/health') { 2 } else { 5 }
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$TargetPort$endpoint" -UseBasicParsing -TimeoutSec $timeout -ErrorAction Stop
            if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 300) {
                return $true
            }
        } catch {
            # Continue to fallback endpoint or retry next tick
        }
    }
    return $false
}

function Write-FailureDiagnostics {
    param(
        [System.Exception]$Exception,
        [string]$ScriptStackTrace = ''
    )
    Write-Log -Level ERROR -Scope 'DIAG' -Message '========== INSTALLATION / LAUNCH FAILURE DIAGNOSTICS =========='
    Write-Log -Level ERROR -Scope 'DIAG' -Message "Failed step    : $CurrentStep"
    Write-Log -Level ERROR -Scope 'DIAG' -Message "Exception type : $($Exception.GetType().FullName)"
    Write-Log -Level ERROR -Scope 'DIAG' -Message "Message        : $($Exception.Message)"
    Write-Log -Level ERROR -Scope 'DIAG' -Message "Run ID         : $RunId"
    Write-Log -Level ERROR -Scope 'DIAG' -Message "Log file       : $LogFile"
    if ($ScriptStackTrace) {
        Write-LogFileLine -Line "    [stack] $ScriptStackTrace"
    }
    $pathHits = @($env:Path -split ';' | Where-Object { $_ -match 'node|npm|arduino|teensy' })
    Write-Log -Level ERROR -Scope 'DIAG' -Message "Relevant PATH  : $($pathHits -join ' | ')"
    if (Test-Path -LiteralPath $ServerLogFile) {
        $outTail = Get-Content -LiteralPath $ServerLogFile -Tail 20 -ErrorAction SilentlyContinue
        if ($outTail) {
            Write-Log -Level ERROR -Scope 'DIAG' -Message "Last server stdout lines:"
            foreach ($l in $outTail) {
                Write-LogFileLine -Line "    [server-out] $l"
                Write-Host "    [server-out] $l" -ForegroundColor DarkGray
            }
        }
    }
    if (Test-Path -LiteralPath $ServerErrLogFile) {
        $tail = Get-Content -LiteralPath $ServerErrLogFile -Tail 20 -ErrorAction SilentlyContinue
        if ($tail) {
            Write-Log -Level ERROR -Scope 'DIAG' -Message "Last server stderr lines:"
            foreach ($l in $tail) {
                Write-LogFileLine -Line "    [server-err] $l"
                Write-Host "    [server-err] $l" -ForegroundColor DarkRed
            }
        }
    }
    Write-Log -Level ERROR -Scope 'DIAG' -Message 'Tip: Share the log file above when reporting an installation issue.'
}

function Write-RunSummary {
    $ScriptStartWatch.Stop()
    Write-Host "`n==================== FSM VISUAL SUMMARY ====================" -ForegroundColor Cyan
    foreach ($s in $StepSummary) {
        $color = if ($s.Status -eq 'PASS') { 'Green' } else { 'Red' }
        Write-Host ("  [{0,-4}] {1,-16} ({2})" -f $s.Status, $s.Step, $s.Duration) -ForegroundColor $color
    }
    $warnColor = if ($WarningsList.Count -gt 0) { 'Yellow' } else { 'Gray' }
    Write-Host ("  Node.js  : {0}" -f $(if ($NodeInfo) { $NodeInfo.Raw } else { 'not checked' })) -ForegroundColor Gray
    Write-Host ("  Teensy   : {0}" -f $(if ($SkipTeensy) { 'skipped (-SkipTeensy)' } elseif ($TeensyCoreOk) { 'ready (teensy:avr:teensy41)' } else { 'not verified' })) -ForegroundColor Gray
    Write-Host ("  Warnings : {0}" -f $WarningsList.Count) -ForegroundColor $warnColor
    Write-Host ("  Elapsed  : {0:N2}s" -f $ScriptStartWatch.Elapsed.TotalSeconds) -ForegroundColor Gray
    Write-Host ("  Log file : {0}" -f $LogFile) -ForegroundColor Gray
    Write-Host "============================================================`n" -ForegroundColor Cyan
}

# ---------------------------------------------------------------------------
# Main Execution Flow
# ---------------------------------------------------------------------------
$ExitCode = 0
$HasWinget = $false
$NodeInfo = $null
$ArduinoCliPath = $null
$TeensyCoreOk = $false

try {
    Write-Host "============================================================" -ForegroundColor DarkCyan
    Write-Host "  FSM Visual (Teensy 4.1) - Windows Installer & Launcher" -ForegroundColor White
    Write-Host "  Run ID : $RunId" -ForegroundColor Gray
    Write-Host "  Mode   : $Mode | Port: $Port | SkipTeensy: $SkipTeensy" -ForegroundColor Gray
    Write-Host "  Log    : $LogFile" -ForegroundColor Gray
    Write-Host "============================================================" -ForegroundColor DarkCyan

    # Step 1: Environment & System Diagnostics
    Invoke-Step -Name 'SYS_CHECK' -Description 'Inspecting Windows environment, disk space, and project integrity' -Action {
        $isRunningOnWindows = ($env:OS -eq 'Windows_NT') -or ($PSVersionTable.PSVersion.Major -ge 6 -and $IsWindows)
        if (-not $isRunningOnWindows) {
            throw 'This script is designed exclusively for Microsoft Windows.'
        }

        $osInfo = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue
        $arch = $env:PROCESSOR_ARCHITECTURE
        $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        $psVer = $PSVersionTable.PSVersion.ToString()
        $execPolicy = (Get-ExecutionPolicy).ToString()

        Write-Log -Level INFO -Message 'System snapshot captured' -Meta @{
            os         = if ($osInfo) { "$($osInfo.Caption) ($($osInfo.Version), build $($osInfo.BuildNumber))" } else { [Environment]::OSVersion.VersionString }
            arch       = $arch
            powershell = $psVer
            isAdmin    = $isAdmin
            execPolicy = $execPolicy
            repoRoot   = $RepoRoot
            user       = $env:USERNAME
            proxyHttp  = if ($env:HTTP_PROXY) { 'set' } else { 'none' }
            proxyHttps = if ($env:HTTPS_PROXY) { 'set' } else { 'none' }
        }

        if ($arch -ne 'AMD64') {
            Write-Log -Level WARN -Message "Non-x64 architecture detected ($arch). Teensyduino/arduino-cli binaries target Windows 64-bit (x64) and may require emulation."
        }

        # Verify required project files
        $requiredFiles = @('package.json', 'server.ts', 'index.html', 'vite.config.ts', 'src\App.tsx')
        foreach ($rel in $requiredFiles) {
            $full = Join-Path $RepoRoot $rel
            if (-not (Test-Path -LiteralPath $full)) {
                throw "Required project file missing: $full. Ensure you extracted the full FSM Visual repository."
            }
        }
        Write-Log -Level SUCCESS -Message 'Project structure verified.'

        # Check free disk space on repository drive
        $driveLetter = (Split-Path -Qualifier $RepoRoot).TrimEnd(':')
        $psDrive = Get-PSDrive -Name $driveLetter -ErrorAction SilentlyContinue
        if ($psDrive) {
            $freeGb = [math]::Round($psDrive.Free / 1GB, 2)
            $minRequired = if ($SkipTeensy) { $MinFreeDiskGbNoTeensy } else { $MinFreeDiskGbWithTeensy }
            Write-Log -Level INFO -Message "Free disk space on ${driveLetter}: = $freeGb GB (minimum: $minRequired GB)"
            if ($freeGb -lt $minRequired) {
                throw "Insufficient free disk space on ${driveLetter}: ($freeGb GB available, at least $minRequired GB required)."
            }
            if (-not $SkipTeensy -and $freeGb -lt $RecommendedFreeDiskGb) {
                Write-Log -Level WARN -Message "Low disk space ($freeGb GB). Recommended >= $RecommendedFreeDiskGb GB for comfortable Teensyduino caching."
            }
        }

        # Write-permission probe
        $probeTargets = @($LogDir, (Join-Path $RepoRoot 'workspace\sketch'), (Join-Path $RepoRoot 'build'))
        foreach ($dir in $probeTargets) {
            if (-not (Test-Path -LiteralPath $dir)) {
                New-Item -ItemType Directory -Path $dir -Force | Out-Null
            }
            $probeFile = Join-Path $dir ".write-probe-$RunId.tmp"
            [System.IO.File]::WriteAllText($probeFile, 'ok')
            Remove-Item -LiteralPath $probeFile -Force
        }
        Write-Log -Level SUCCESS -Message 'Workspace directories are writable.'

        # Detect winget availability
        $wingetExe = Find-Executable -Name 'winget.exe'
        $script:HasWinget = ($null -ne $wingetExe)
        Write-Log -Level INFO -Message "winget available: $script:HasWinget" -Meta @{ path = $wingetExe }

        # Network probes (warn only; allow offline mode when cached)
        $npmOnline = Test-HttpReachable -Url 'https://registry.npmjs.org/'
        Write-Log -Level INFO -Message "npm registry reachable: $npmOnline"
        if (-not $npmOnline) {
            Write-Log -Level WARN -Message 'Cannot reach registry.npmjs.org. Offline install will only succeed if node_modules are already present.'
        }
        if (-not $SkipTeensy) {
            $pjrcOnline = Test-HttpReachable -Url 'https://www.pjrc.com/teensy/package_teensy_index.json'
            Write-Log -Level INFO -Message "PJRC Teensy index reachable: $pjrcOnline"
            if (-not $pjrcOnline) {
                Write-Log -Level WARN -Message 'Cannot reach www.pjrc.com. Teensyduino core installation requires internet access if not already installed.'
            }
        }

        if ($Clean) {
            Write-Log -Level WARN -Message '-Clean flag enabled: removing dist/, build/, and node_modules/...'
            foreach ($dirName in @('dist', 'build', 'node_modules')) {
                $target = Join-Path $RepoRoot $dirName
                if (Test-Path -LiteralPath $target) {
                    Remove-Item -LiteralPath $target -Recurse -Force
                    Write-Log -Level INFO -Message "Removed $dirName/"
                }
            }
        }
    }

    # Step 2: Check / Install Node.js LTS (>= 20.x) & npm
    Invoke-Step -Name 'NODEJS' -Description "Checking Node.js (>= v$MinNodeMajor.x) and npm" -Action {
        $nodeCandidates = @(
            'C:\Program Files\nodejs\node.exe',
            'C:\Program Files (x86)\nodejs\node.exe',
            (Join-Path $env:LOCALAPPDATA 'Volta\bin\node.exe'),
            (Join-Path $env:USERPROFILE 'scoop\apps\nodejs-lts\current\node.exe'),
            (Join-Path $env:USERPROFILE 'scoop\apps\nodejs\current\node.exe'),
            'C:\ProgramData\chocolatey\bin\node.exe'
        )
        if ($env:NVM_SYMLINK) {
            $nodeCandidates += (Join-Path $env:NVM_SYMLINK 'node.exe')
        }
        $nodeExe = Find-Executable -Name 'node.exe' -CandidatePaths $nodeCandidates
        $script:NodeInfo = Get-NodeVersionInfo -NodeExe $nodeExe
        if ($null -ne $script:NodeInfo -and $script:NodeInfo.Major -ge $MinNodeMajor) {
            Write-Log -Level INFO -Message "Reusing existing Node.js installation (read-only, untouched): $($script:NodeInfo.Raw) at $($script:NodeInfo.Path)"
        }

        if ($null -eq $script:NodeInfo -or $script:NodeInfo.Major -lt $MinNodeMajor) {
            $foundDesc = if ($script:NodeInfo) { "$($script:NodeInfo.Raw) (< v$MinNodeMajor)" } else { 'not found' }
            Write-Log -Level WARN -Message "Node.js requirement not met ($foundDesc). Attempting installation of Node.js LTS..."

            if (-not $script:HasWinget) {
                throw "Node.js >= v$MinNodeMajor.x is required, and winget is unavailable to auto-install it. Install Node.js LTS from https://nodejs.org/ and re-run this script."
            }

            Invoke-WithRetry -Label 'winget install OpenJS.NodeJS.LTS' -MaxAttempts 2 -DelaySeconds 5 -ScriptBlock {
                Invoke-External -FilePath 'winget.exe' -Arguments @(
                    'install', '--id', 'OpenJS.NodeJS.LTS', '-e',
                    '--source', 'winget',
                    '--accept-package-agreements', '--accept-source-agreements',
                    '--silent'
                ) -TimeoutSec 600 -StreamOutput
            } | Out-Null

            Refresh-SessionPath
            $nodeExe = Find-Executable -Name 'node.exe' -CandidatePaths $nodeCandidates
            $script:NodeInfo = Get-NodeVersionInfo -NodeExe $nodeExe
            if ($null -eq $script:NodeInfo -or $script:NodeInfo.Major -lt $MinNodeMajor) {
                throw "Node.js installation completed, but a valid Node.js >= v$MinNodeMajor.x binary was still not detected. Restart Windows/terminal and re-run."
            }
        }

        if ($script:NodeInfo.Major % 2 -ne 0) {
            Write-Log -Level WARN -Message "Detected odd-numbered Node.js release ($($script:NodeInfo.Raw)). LTS (even major version) is recommended."
        }

        $nodeDir = Split-Path -Parent $script:NodeInfo.Path
        Add-ToSessionPath -Directory $nodeDir

        $npmExe = Find-Executable -Name 'npm.cmd' -CandidatePaths @(
            (Join-Path $nodeDir 'npm.cmd'),
            'C:\Program Files\nodejs\npm.cmd'
        )
        if (-not $npmExe) {
            throw "npm.cmd not found alongside Node.js at $nodeDir. Reinstall Node.js LTS."
        }
        $npmVerRes = Invoke-External -FilePath $npmExe -Arguments @('-v') -TimeoutSec 15
        Write-Log -Level SUCCESS -Message "Node.js $($script:NodeInfo.Raw) & npm v$($npmVerRes.StdOut.Trim()) ready." -Meta @{
            nodePath = $script:NodeInfo.Path
            npmPath  = $npmExe
        }
    }

    # Step 3: Check / Install arduino-cli & PJRC Teensyduino core (teensy:avr)
    if (-not $SkipTeensy) {
        Invoke-Step -Name 'ARDUINO_CLI' -Description 'Checking arduino-cli toolchain (read-only reuse if present)' -Action {
            $cliCandidates = @(
                (Join-Path $env:LOCALAPPDATA 'Programs\FSMVisual\arduino-cli\arduino-cli.exe'),
                (Join-Path $env:LOCALAPPDATA 'Programs\Arduino CLI\arduino-cli.exe'),
                (Join-Path $env:LOCALAPPDATA 'Programs\ArduinoCLI\arduino-cli.exe'),
                (Join-Path $env:LOCALAPPDATA 'Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe'),
                'C:\Program Files\Arduino CLI\arduino-cli.exe',
                'C:\Program Files\arduino-cli\arduino-cli.exe',
                'C:\Program Files\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe',
                'C:\ProgramData\chocolatey\bin\arduino-cli.exe',
                (Join-Path $env:USERPROFILE 'scoop\shims\arduino-cli.exe'),
                (Join-Path $env:USERPROFILE 'bin\arduino-cli.exe'),
                (Join-Path $env:USERPROFILE '.arduino-cli\arduino-cli.exe')
            )
            $script:ArduinoCliPath = Find-Executable -Name 'arduino-cli.exe' -CandidatePaths $cliCandidates

            if (-not $script:ArduinoCliPath) {
                Write-Log -Level WARN -Message 'arduino-cli not found in PATH or standard locations. Installing an isolated copy...'
                $installed = $false

                if ($script:HasWinget) {
                    try {
                        Invoke-WithRetry -Label 'winget install ArduinoSA.CLI' -MaxAttempts 2 -DelaySeconds 5 -ScriptBlock {
                            Invoke-External -FilePath 'winget.exe' -Arguments @(
                                'install', '--id', 'ArduinoSA.CLI', '-e',
                                '--source', 'winget',
                                '--accept-package-agreements', '--accept-source-agreements',
                                '--silent'
                            ) -TimeoutSec 300 -StreamOutput
                        } | Out-Null
                        Refresh-SessionPath
                        $script:ArduinoCliPath = Find-Executable -Name 'arduino-cli.exe' -CandidatePaths $cliCandidates
                        if ($script:ArduinoCliPath) { $installed = $true }
                    } catch {
                        Write-Log -Level WARN -Message "winget install ArduinoSA.CLI failed ($($_.Exception.Message)). Falling back to isolated ZIP download..."
                    }
                }

                if (-not $installed) {
                    # Isolated per-app location avoids colliding with or modifying any other app's arduino-cli
                    $installDir = Join-Path $env:LOCALAPPDATA 'Programs\FSMVisual\arduino-cli'
                    if (-not (Test-Path -LiteralPath $installDir)) {
                        New-Item -ItemType Directory -Path $installDir -Force | Out-Null
                    }
                    $zipPath = Join-Path $env:TEMP "arduino-cli-win64-$RunId.zip"
                    $downloadUrl = 'https://downloads.arduino.cc/arduino-cli/arduino-cli_latest_Windows_64bit.zip'

                    try {
                        Invoke-WithRetry -Label 'Download arduino-cli zip' -MaxAttempts 3 -DelaySeconds 4 -ScriptBlock {
                            Write-Log -Level INFO -Message "Downloading $downloadUrl ..."
                            Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath -UseBasicParsing -TimeoutSec 120
                        } | Out-Null

                        Write-Log -Level INFO -Message "Extracting isolated arduino-cli to $installDir ..."
                        Expand-Archive -LiteralPath $zipPath -DestinationPath $installDir -Force
                    } finally {
                        if (Test-Path -LiteralPath $zipPath) {
                            Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
                        }
                    }

                    $exeCandidate = Join-Path $installDir 'arduino-cli.exe'
                    if (-not (Test-Path -LiteralPath $exeCandidate)) {
                        throw "arduino-cli.exe not found after extracting archive to $installDir."
                    }
                    Add-ToSessionPath -Directory $installDir
                    $script:ArduinoCliPath = $exeCandidate
                }
            } else {
                # Reuse existing installation strictly read-only: only prepend to current session PATH so server.ts can spawn it
                $cliDir = Split-Path -Parent $script:ArduinoCliPath
                Add-ToSessionPath -Directory $cliDir
                Write-Log -Level INFO -Message "Reusing existing arduino-cli installation (read-only, global PATH untouched): $script:ArduinoCliPath"
            }

            $verRes = Invoke-External -FilePath $script:ArduinoCliPath -Arguments @('version') -TimeoutSec 20
            Write-Log -Level SUCCESS -Message "arduino-cli ready: $($verRes.StdOut.Trim())" -Meta @{ path = $script:ArduinoCliPath }
        }

        Invoke-Step -Name 'TEENSY_CORE' -Description 'Verifying teensy:avr core without modifying existing arduino-cli config' -Action {
            # Check read-only FIRST whether teensy:avr is already installed before touching any index or config.
            $coreListRes = Invoke-External -FilePath $script:ArduinoCliPath -Arguments @('core', 'list', '--format', 'json') -AllowNonZero -TimeoutSec 30
            $isInstalled = $false
            $installedVersion = ''
            if ($coreListRes.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($coreListRes.StdOut)) {
                try {
                    $parsed = $coreListRes.StdOut | ConvertFrom-Json
                    $platforms = if ($parsed -is [array]) { $parsed } elseif ($parsed.PSObject.Properties['platforms']) { $parsed.platforms } else { @() }
                    foreach ($p in $platforms) {
                        if ($p.id -eq 'teensy:avr') {
                            $isInstalled = $true
                            $installedVersion = if ($p.PSObject.Properties['installed_version']) { $p.installed_version } elseif ($p.PSObject.Properties['installed']) { $p.installed } else { 'unknown' }
                            break
                        }
                    }
                } catch {
                    $isInstalled = ($coreListRes.StdOut -match 'teensy:avr')
                }
            }

            if (-not $isInstalled) {
                # Do NOT call 'config init' or 'config add': pass --additional-urls per command so user's global arduino-cli.yaml stays untouched.
                Write-Log -Level INFO -Message 'teensy:avr core not installed yet. Updating index using transient --additional-urls (global arduino-cli.yaml untouched)...'
                Invoke-WithRetry -Label 'arduino-cli core update-index (teensy)' -MaxAttempts 3 -DelaySeconds 5 -ScriptBlock {
                    Invoke-External -FilePath $script:ArduinoCliPath -Arguments @(
                        'core', 'update-index',
                        '--additional-urls', $TeensyBoardIndexUrl
                    ) -TimeoutSec 180 -StreamOutput
                } | Out-Null

                Write-Log -Level INFO -Message 'Installing teensy:avr core (existing cores and arduino-cli.yaml remain untouched; this may take several minutes)...'
                Invoke-WithRetry -Label 'arduino-cli core install teensy:avr' -MaxAttempts 2 -DelaySeconds 8 -ScriptBlock {
                    Invoke-External -FilePath $script:ArduinoCliPath -Arguments @(
                        'core', 'install', 'teensy:avr',
                        '--additional-urls', $TeensyBoardIndexUrl
                    ) -TimeoutSec 900 -StreamOutput
                } | Out-Null
            } else {
                Write-Log -Level INFO -Message "teensy:avr core already installed (version: $installedVersion). Skipping update/install; existing config and other cores untouched."
            }

            # Strict read-only post-check: verify Teensy 4.1 FQBN details resolve cleanly
            $boardRes = Invoke-External -FilePath $script:ArduinoCliPath -Arguments @('board', 'details', '--fqbn', 'teensy:avr:teensy41') -TimeoutSec 30
            if ($boardRes.StdOut -notmatch 'Teensy 4\.1') {
                throw 'teensy:avr core check failed: board FQBN teensy:avr:teensy41 did not resolve to Teensy 4.1.'
            }
            $script:TeensyCoreOk = $true
            Write-Log -Level SUCCESS -Message 'Teensy 4.1 toolchain verified (teensy:avr:teensy41).'
        }
    } else {
        Write-Log -Level WARN -Scope 'TEENSY' -Message 'Skipping arduino-cli and teensy:avr checks (-SkipTeensy enabled). In-browser design & simulator remain available, while server .hex compilation will be unavailable.'
    }

    # Step 4: Install & Strictly Verify npm Dependencies
    Invoke-Step -Name 'NPM_DEPS' -Description 'Installing and verifying Node.js project dependencies' -Action {
        $npmExe = Find-Executable -Name 'npm.cmd' -CandidatePaths @('C:\Program Files\nodejs\npm.cmd')
        if (-not $npmExe) { throw 'npm.cmd not found on PATH.' }

        $requiredModules = @(
            'express',
            'vite',
            'react',
            'react-dom',
            'tsx',
            'typescript',
            '@xyflow\react',
            '@fluentui\react-components'
        )
        $modulesHealthy = -not $ForceReinstallDeps -and (Test-Path -LiteralPath (Join-Path $RepoRoot 'node_modules'))
        if ($modulesHealthy) {
            foreach ($mod in $requiredModules) {
                if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "node_modules\$mod"))) {
                    Write-Log -Level WARN -Message "Missing required module in node_modules: $mod"
                    $modulesHealthy = $false
                    break
                }
            }
        }

        if (-not $modulesHealthy) {
            $hasPackageLock = Test-Path -LiteralPath (Join-Path $RepoRoot 'package-lock.json')
            $npmArgs = if ($hasPackageLock) {
                @('ci', '--no-audit', '--no-fund')
            } else {
                @('install', '--no-audit', '--no-fund')
            }
            Write-Log -Level INFO -Message "Running npm $($npmArgs -join ' ') ..."
            Invoke-WithRetry -Label "npm $($npmArgs[0])" -MaxAttempts 2 -DelaySeconds 5 -ScriptBlock {
                Invoke-External -FilePath $npmExe -Arguments $npmArgs -TimeoutSec 900 -StreamOutput
            } | Out-Null
        } else {
            Write-Log -Level INFO -Message 'Existing node_modules passed integrity check. Skipping reinstall.'
        }

        # Re-verify required modules & tsx binary strictly
        foreach ($mod in $requiredModules) {
            if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "node_modules\$mod"))) {
                throw "Dependency verification failed: node_modules\$mod is missing after install."
            }
        }
        $tsxBin = Join-Path $RepoRoot 'node_modules\.bin\tsx.cmd'
        if (-not (Test-Path -LiteralPath $tsxBin)) {
            throw "Local tsx runner missing at $tsxBin."
        }
        $tsxVer = Invoke-External -FilePath $tsxBin -Arguments @('--version') -TimeoutSec 15
        Write-Log -Level SUCCESS -Message "All npm dependencies verified ($($requiredModules.Count) critical packages checked)." -Meta @{
            tsxVersion = ($tsxVer.StdOut.Trim() -replace '\r?\n', ' ')
        }
    }

    # Step 5: Static Typecheck & Production Build (when Mode=prod)
    Invoke-Step -Name 'VERIFY_BUILD' -Description "Running TypeScript validation (Mode: $Mode)" -Action {
        $npmExe = Find-Executable -Name 'npm.cmd' -CandidatePaths @('C:\Program Files\nodejs\npm.cmd')
        if (-not $npmExe) { throw 'npm.cmd not found on PATH.' }
        Write-Log -Level INFO -Message 'Running npm run lint (tsc --noEmit)...'
        Invoke-External -FilePath $npmExe -Arguments @('run', 'lint') -TimeoutSec 180 -StreamOutput | Out-Null
        Write-Log -Level SUCCESS -Message 'TypeScript validation passed with 0 errors.'

        if ($Mode -eq 'prod') {
            Write-Log -Level INFO -Message 'Building production bundle (npm run build)...'
            Invoke-External -FilePath $npmExe -Arguments @('run', 'build') -TimeoutSec 300 -StreamOutput | Out-Null
            $distIndex = Join-Path $RepoRoot 'dist\index.html'
            if (-not (Test-Path -LiteralPath $distIndex)) {
                throw "Production build finished but $distIndex was not generated."
            }
            Write-Log -Level SUCCESS -Message 'Production bundle verified (dist\index.html ready).'
        }
    }

    # Step 6: Safely Launch Server & Health Check
    if ($SkipLaunch) {
        Write-Log -Level SUCCESS -Scope 'LAUNCH' -Message 'Installation and verification complete (-SkipLaunch specified).'
    } else {
        Invoke-Step -Name 'LAUNCH' -Description "Safely launching FSM Visual server on http://localhost:$Port" -Action {
            $owner = Get-PortOwner -TargetPort $Port
            if ($owner.InUse) {
                if (Test-FsmServerReady -TargetPort $Port) {
                    Write-Log -Level WARN -Message "FSM Visual is already running and healthy on port $Port (PID $($owner.Pid), $($owner.Name)). Reusing existing instance."
                    if (-not $NoBrowser) {
                        Start-Process "http://localhost:$Port" | Out-Null
                    }
                    return
                }
                throw "Port $Port is already in use by PID $($owner.Pid) ($($owner.Name)) and did not respond to /api/ports. Close that process or pass -Port <other> (note: server.ts defaults to 3000)."
            }

            if ($Port -ne 3000) {
                Write-Log -Level WARN -Message "server.ts listens on port 3000 by default. Custom -Port $Port is used for health/browser checks only unless server.ts is configured."
            }

            $env:NODE_ENV = if ($Mode -eq 'prod') { 'production' } else { 'development' }
            $tsxCliRel = 'node_modules/tsx/dist/cli.mjs'
            $tsxCliFull = Join-Path $RepoRoot 'node_modules\tsx\dist\cli.mjs'
            if (-not (Test-Path -LiteralPath $tsxCliFull)) {
                throw "tsx CLI entry not found at $tsxCliFull."
            }

            Write-Log -Level INFO -Message "Starting server ($env:NODE_ENV)..." -Meta @{
                nodeExe      = $script:NodeInfo.Path
                tsxCli       = $tsxCliRel
                serverLog    = $ServerLogFile
                serverErrLog = $ServerErrLogFile
            }

            $script:ServerProcess = Start-Process `
                -FilePath $script:NodeInfo.Path `
                -ArgumentList @($tsxCliRel, 'server.ts') `
                -WorkingDirectory $RepoRoot `
                -RedirectStandardOutput $ServerLogFile `
                -RedirectStandardError $ServerErrLogFile `
                -NoNewWindow `
                -PassThru

            Write-Log -Level INFO -Message "Server process spawned (PID $($script:ServerProcess.Id)). Waiting for readiness..."

            $ready = $false
            $maxWaitSec = 90
            $nextProgressSec = 10
            $waitWatch = [System.Diagnostics.Stopwatch]::StartNew()
            while ($waitWatch.Elapsed.TotalSeconds -lt $maxWaitSec) {
                if ($script:ServerProcess.HasExited) {
                    $errSnippet = ''
                    if (Test-Path -LiteralPath $ServerErrLogFile) {
                        $errSnippet = (Get-Content -LiteralPath $ServerErrLogFile -Tail 15 -ErrorAction SilentlyContinue) -join ' | '
                    }
                    throw "Server exited prematurely with code $($script:ServerProcess.ExitCode). Details: $errSnippet"
                }
                if (Test-FsmServerReady -TargetPort $Port) {
                    $ready = $true
                    break
                }
                if ($waitWatch.Elapsed.TotalSeconds -ge $nextProgressSec) {
                    Write-Log -Level INFO -Message "Still waiting for server startup ($([math]::Round($waitWatch.Elapsed.TotalSeconds))s / ${maxWaitSec}s)..."
                    $nextProgressSec += 10
                }
                Start-Sleep -Milliseconds 500
            }

            if (-not $ready) {
                throw "Server did not become healthy on http://127.0.0.1:$Port/api/health within ${maxWaitSec}s. Inspect $ServerLogFile and $ServerErrLogFile"
            }

            Write-Log -Level SUCCESS -Message "FSM Visual is live at http://localhost:$Port (ready in $([math]::Round($waitWatch.Elapsed.TotalSeconds, 1))s)"
            Write-Host "`n>>> FSM Visual running at http://localhost:$Port" -ForegroundColor Green
            Write-Host ">>> Server log : $ServerLogFile" -ForegroundColor Gray
            Write-Host ">>> Press Ctrl+C to stop the server safely.`n" -ForegroundColor Gray

            if (-not $NoBrowser) {
                try {
                    Start-Process "http://localhost:$Port" | Out-Null
                    Write-Log -Level INFO -Message "Opened default browser to http://localhost:$Port"
                } catch {
                    Write-Log -Level WARN -Message "Could not auto-open browser: $($_.Exception.Message). Open http://localhost:$Port manually."
                }
            }

            # Keep watching server process until Ctrl+C or exit
            while (-not $script:ServerProcess.HasExited) {
                Start-Sleep -Milliseconds 400
            }
            if ($script:ServerProcess.ExitCode -ne 0) {
                Write-Log -Level WARN -Message "Server process exited with non-zero code $($script:ServerProcess.ExitCode)."
            }
        }
    }
} catch {
    $ExitCode = 1
    $stack = if ($_.PSObject.Properties['ScriptStackTrace']) { [string]$_.ScriptStackTrace } else { '' }
    Write-FailureDiagnostics -Exception $_.Exception -ScriptStackTrace $stack
} finally {
    if ($null -ne $script:ServerProcess -and -not $script:ServerProcess.HasExited) {
        Write-Log -Level INFO -Scope 'CLEANUP' -Message "Stopping FSM Visual server (PID $($script:ServerProcess.Id))..."
        try {
            & taskkill.exe /PID $script:ServerProcess.Id /T /F 2>&1 | Out-Null
            Write-Log -Level INFO -Scope 'CLEANUP' -Message 'Server process tree stopped cleanly.'
        } catch {
            try { $script:ServerProcess.Kill() } catch {}
        }
    }
    Write-RunSummary
    Sync-LatestLog
}

exit $ExitCode
