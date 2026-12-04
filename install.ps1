# claude-perfect-ui installer for Windows (PowerShell 5.1+).
#
#   irm https://raw.githubusercontent.com/hpakdaman/claude-perfect-ui/main/install.ps1 | iex
#   .\install.ps1                 (from a local clone: uses the clone, no network)
#
# With flags from the web:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/hpakdaman/claude-perfect-ui/main/install.ps1))) -Uninstall
#
# Re-run it to update. Flags:
#   -Yes          no questions (there are none on Windows; kept for parity)
#   -NoHook       don't add the Claude Code hook
#   -NoAliases    don't add rtl / rtl-log / rtl-restart to your PowerShell profile
#   -Uninstall    remove tasks, hook, profile functions and runtime files
#   -Purge        with -Uninstall: also delete session data and ~\.claude-perfect-ui
#   -DryRun       write files but don't touch tasks/processes or open anything
#
# Code comes from GitHub only. Env: CLAUDE_RTL_DIR (default ~\.claude-perfect-ui).
# This file is ASCII on purpose (Windows PowerShell 5.1 reads BOM-less files as ANSI).
param(
    [switch]$Yes,
    [switch]$NoHook,
    [switch]$NoAliases,
    [switch]$NoApp,
    [switch]$Uninstall,
    [switch]$Purge,
    [switch]$DryRun
)

$script:RtlSelfDir = $PSScriptRoot

function Invoke-ClaudeRtl {
    param($Opt)

    $RepoUrl   = 'https://github.com/hpakdaman/claude-perfect-ui'
    $Url       = 'http://127.0.0.1:8787'
    $CodeDir   = if ($env:CLAUDE_RTL_DIR) { $env:CLAUDE_RTL_DIR } else { Join-Path $HOME '.claude-perfect-ui' }
    $ClaudeDir = Join-Path $HOME '.claude'
    $Runtime   = Join-Path $ClaudeDir 'claude-perfect-ui'
    $Settings  = Join-Path $ClaudeDir 'settings.json'
    $Linked    = @('index.html', 'watcher.py', 'server.py', 'extract.py', 'css', 'js', 'assets')
    $Services  = @('server', 'watcher')
    $TaskPath  = '\claude-perfect-ui\'
    $StartupCmd = Join-Path ([Environment]::GetFolderPath('Startup')) 'claude-perfect-ui.cmd'
    $MarkBegin = '# >>> claude-perfect-ui >>>'
    $MarkEnd   = '# <<< claude-perfect-ui <<<'
    # old names (the project was called claude-rtl): migrated on install
    $OldRuntime  = Join-Path $ClaudeDir 'claude-rtl-viewer'
    $OldCodeDir  = Join-Path $HOME '.claude-rtl'
    $OldTaskPath = '\claude-rtl\'
    $OldStartupCmd = Join-Path ([Environment]::GetFolderPath('Startup')) 'claude-rtl.cmd'
    $Dry       = [bool]$Opt.DryRun -or ($env:CLAUDE_RTL_DRY_RUN -eq '1')

    $C = [char]0x2714   # check mark
    function Ok($m)   { Write-Host "  $C " -ForegroundColor Green -NoNewline; Write-Host $m }
    function Info($m) { Write-Host '  - ' -ForegroundColor Cyan -NoNewline; Write-Host $m }
    function Warn($m) { Write-Host '  ! ' -ForegroundColor Yellow -NoNewline; Write-Host $m }
    function Fail($m) { Write-Host '  x ' -ForegroundColor Red -NoNewline; Write-Host $m; throw 'claude-perfect-ui: stopped' }

    function Find-Python {
        $cands = @(@('py', '-3'), @('python'), @('python3'))
        foreach ($c in $cands) {
            $exe = $c[0]
            $pre = @($c | Select-Object -Skip 1)
            if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { continue }
            try {
                $out = & $exe @pre -c "import sys; print(sys.executable if sys.version_info >= (3, 8) else '')" 2>$null
            } catch { continue }
            if ($LASTEXITCODE -ne 0 -or -not $out) { continue }
            $p = ([string]($out | Select-Object -First 1)).Trim()
            if ($p -and (Test-Path -LiteralPath $p)) { return $p }
        }
        return $null
    }

    function Get-RtlProcs {
        # pythonw/python processes running our watcher/server (never the hook)
        Get-CimInstance Win32_Process -Filter "Name LIKE 'python%'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and ($_.CommandLine -like '*claude-perfect-ui*' -or $_.CommandLine -like '*claude-rtl-viewer*') -and
                ($_.CommandLine -like '*launch.pyw*' -or $_.CommandLine -like '*watcher.py*' -or $_.CommandLine -like '*server.py*') }
    }

    function Stop-Rtl {
        if ($Dry) { Info '[dry-run] stop running claude-perfect-ui processes'; return }
        foreach ($s in $Services) {
            $t = Get-ScheduledTask -TaskPath $TaskPath -TaskName $s -ErrorAction SilentlyContinue
            if ($t) { Stop-ScheduledTask -TaskPath $TaskPath -TaskName $s -ErrorAction SilentlyContinue }
        }
        Get-RtlProcs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    }

    function Remove-Block($file) {
        if (-not (Test-Path -LiteralPath $file)) { return $false }
        $lines = [IO.File]::ReadAllLines($file)
        if (-not ($lines -contains $MarkBegin)) { return $false }
        $out = New-Object System.Collections.Generic.List[string]
        $skip = $false
        foreach ($l in $lines) {
            if ($l -eq $MarkBegin) { $skip = $true; continue }
            if ($l -eq $MarkEnd) { $skip = $false; continue }
            if (-not $skip) { $out.Add($l) }
        }
        [IO.File]::WriteAllLines($file, $out, (New-Object System.Text.UTF8Encoding($true)))
        return $true
    }

    function Remove-RuntimeItem($p) {
        # remove a link (only the link, never its target) or a copy we made
        $item = Get-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue
        if (-not $item) { return }
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            if ($item.PSIsContainer) { [IO.Directory]::Delete($p) } else { [IO.File]::Delete($p) }
        } elseif ($item.PSIsContainer) {
            Remove-Item -LiteralPath $p -Recurse -Force
        } else {
            Remove-Item -LiteralPath $p -Force
        }
    }

    function Find-HookScript {
        foreach ($d in @($script:RtlSelfDir, $CodeDir)) {
            if ($d -and (Test-Path -LiteralPath (Join-Path $d 'system\settings_hook.py'))) { return (Join-Path $d 'system\settings_hook.py') }
        }
        return $null
    }

    # ---------------- uninstall ----------------
    if ($Opt.Uninstall) {
        Write-Host ''; Write-Host 'Removing claude-perfect-ui'
        Stop-Rtl
        if (-not $Dry) {
            foreach ($s in $Services) {
                Unregister-ScheduledTask -TaskPath $TaskPath -TaskName $s -Confirm:$false -ErrorAction SilentlyContinue
            }
        }
        Remove-Item -LiteralPath $StartupCmd -Force -ErrorAction SilentlyContinue
        Ok 'Services stopped and removed'
        $py = Find-Python
        $hp = Find-HookScript
        if ($py -and $hp -and (Test-Path -LiteralPath $Settings)) {
            $r = & $py $hp remove $Settings
            if ($LASTEXITCODE -ne 0) { Warn 'Could not edit ~\.claude\settings.json. Remove the extract.py hooks by hand.' }
            elseif ($r -eq 'removed') { Ok 'Hook removed from ~\.claude\settings.json (backup saved)' }
            else { Ok 'No hook to remove' }
        }
        if (Remove-Block $PROFILE) { Ok "Functions removed from $PROFILE" }
        foreach ($f in ($Linked + 'launch.pyw')) { Remove-RuntimeItem (Join-Path $Runtime $f) }
        Ok 'Runtime files removed'
        if ($Opt.Purge) {
            Remove-Item -LiteralPath $Runtime -Recurse -Force -ErrorAction SilentlyContinue; Ok "Deleted $Runtime"
            if (Test-Path -LiteralPath $CodeDir) { Remove-Item -LiteralPath $CodeDir -Recurse -Force; Ok "Deleted $CodeDir" }
        } else {
            Info "Session data kept in $Runtime (use -Purge to delete)"
        }
        Write-Host ''; Write-Host 'Done.'
        return
    }

    Write-Host ''; Write-Host 'Installing claude-perfect-ui'

    # ---------------- 1. checks ----------------
    $py = Find-Python
    if (-not $py) { Fail 'Python 3.8+ not found. Install it from https://www.python.org (tick "Add to PATH") and run this again.' }
    $ver = & $py -c 'import platform; print(platform.python_version())'
    Ok "Python: $py ($ver)"
    $pyw = Join-Path (Split-Path -Parent $py) 'pythonw.exe'
    if (-not (Test-Path -LiteralPath $pyw)) { $pyw = $py; Warn 'pythonw.exe not found; services will show a console window.' }
    if (-not (Test-Path -LiteralPath $ClaudeDir)) { Fail '~\.claude not found. Install Claude Code and run it once first: https://claude.com/claude-code' }
    Ok 'Claude Code folder found'

    # ---------------- 1b. migrate an old claude-rtl install ----------------
    if (((Test-Path -LiteralPath $OldRuntime) -or (Test-Path -LiteralPath $OldCodeDir)) -and -not $Dry) {
        Info 'Found an old claude-rtl install. Moving it to claude-perfect-ui.'
        foreach ($s in $Services) {
            $t = Get-ScheduledTask -TaskPath $OldTaskPath -TaskName $s -ErrorAction SilentlyContinue
            if ($t) {
                Stop-ScheduledTask -TaskPath $OldTaskPath -TaskName $s -ErrorAction SilentlyContinue
                Unregister-ScheduledTask -TaskPath $OldTaskPath -TaskName $s -Confirm:$false -ErrorAction SilentlyContinue
            }
        }
        if (Test-Path -LiteralPath $OldStartupCmd) { Remove-Item -LiteralPath $OldStartupCmd -Force -ErrorAction SilentlyContinue }
        Get-RtlProcs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Milliseconds 500
        if ((Test-Path -LiteralPath $OldCodeDir) -and -not (Test-Path -LiteralPath $CodeDir) -and -not $env:CLAUDE_RTL_DIR) {
            Move-Item -LiteralPath $OldCodeDir -Destination $CodeDir
            if ((Test-Path -LiteralPath (Join-Path $CodeDir '.git')) -and (Get-Command git -ErrorAction SilentlyContinue)) {
                & git -C $CodeDir remote set-url origin "$RepoUrl.git" 2>$null
            }
            Ok "Moved code: $OldCodeDir -> $CodeDir"
        }
        if ((Test-Path -LiteralPath $OldRuntime) -and -not (Test-Path -LiteralPath $Runtime)) {
            Move-Item -LiteralPath $OldRuntime -Destination $Runtime
            Ok "Moved session data: $OldRuntime -> $Runtime"
        } elseif (Test-Path -LiteralPath $OldRuntime) {
            Warn "Both $OldRuntime and $Runtime exist. Old data was left in $OldRuntime."
        }
    }

    # ---------------- 2. get the code ----------------
    $self = $script:RtlSelfDir
    $Src = $null
    $git = Get-Command git -ErrorAction SilentlyContinue
    if ($self -and (Test-Path -LiteralPath (Join-Path $self 'watcher.py')) -and (Test-Path -LiteralPath (Join-Path $self 'index.html'))) {
        $Src = $self
        Ok "Using local copy: $Src"
    } elseif ((Test-Path -LiteralPath (Join-Path $CodeDir '.git')) -and $git) {
        & git -C $CodeDir pull --ff-only -q
        if ($LASTEXITCODE -ne 0) { Warn 'git pull failed - keeping the current version' }
        $Src = $CodeDir; Ok "Updated code in $CodeDir"
    }
    if (-not $Src -and $git) {
        $tmp = "$CodeDir.tmp"
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
        $cloned = $false
        try { & git clone -q --depth 1 "$RepoUrl.git" $tmp; $cloned = ($LASTEXITCODE -eq 0) } catch { $cloned = $false }
        if ($cloned) {
            Remove-Item -LiteralPath $CodeDir -Recurse -Force -ErrorAction SilentlyContinue
            Move-Item -LiteralPath $tmp -Destination $CodeDir
            $Src = $CodeDir; Ok "Downloaded code to $CodeDir"
        } else {
            Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
            Warn 'git clone failed - trying the zip download instead'
        }
    }
    if (-not $Src) {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $tmp = Join-Path ([IO.Path]::GetTempPath()) ('claude-perfect-ui-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $tmp | Out-Null
        try {
            $zip = Join-Path $tmp 'src.zip'
            Invoke-WebRequest -UseBasicParsing -Uri "$RepoUrl/archive/refs/heads/main.zip" -OutFile $zip
            Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
            $dir = Get-ChildItem -LiteralPath $tmp -Directory | Where-Object { $_.Name -like 'claude-perfect-ui-*' } | Select-Object -First 1
            if (-not $dir) { Fail 'The download looks wrong (no claude-perfect-ui folder inside).' }
            Remove-Item -LiteralPath $CodeDir -Recurse -Force -ErrorAction SilentlyContinue
            Move-Item -LiteralPath $dir.FullName -Destination $CodeDir
        } catch {
            Fail "Download failed. Check your network. ($($_.Exception.Message))"
        } finally {
            Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
        }
        $Src = $CodeDir; Ok "Downloaded code to $CodeDir (no git; re-run to update)"
    }
    foreach ($f in ($Linked + 'config.json' + 'system\settings_hook.py')) {
        if (-not (Test-Path -LiteralPath (Join-Path $Src $f))) { Fail "Missing $f in $Src" }
    }

    # ---------------- 3. runtime files ----------------
    # File symlinks need admin or Developer Mode. Without them we copy, and re-running
    # this script copies the new versions again (that is the update).
    New-Item -ItemType Directory -Path $Runtime -Force | Out-Null
    Stop-Rtl   # running pythonw keeps the files locked
    $copied = $false
    foreach ($f in $Linked) {
        $dst = Join-Path $Runtime $f
        $srcf = Join-Path $Src $f
        Remove-RuntimeItem $dst
        $isDir = Test-Path -LiteralPath $srcf -PathType Container
        try {
            # folders: a junction needs no admin rights; files: a symlink does
            $kind = if ($isDir) { 'Junction' } else { 'SymbolicLink' }
            New-Item -ItemType $kind -Path $dst -Target $srcf -ErrorAction Stop | Out-Null
        } catch {
            Copy-Item -LiteralPath $srcf -Destination $dst -Recurse -Force
            $copied = $true
        }
    }
    $cfg = Join-Path $Runtime 'config.json'
    $hadCfg = Test-Path -LiteralPath $cfg
    if (-not $hadCfg) { Copy-Item -LiteralPath (Join-Path $Src 'config.json') -Destination $cfg }
    $launcher = @'
# claude-perfect-ui launcher for Windows (written by install.ps1).
# Runs watcher.py or server.py under pythonw and sends output to <name>.log.
import os, runpy, sys
name = sys.argv[1]
base = os.path.dirname(os.path.abspath(__file__))
log = open(os.path.join(base, name + ".log"), "a", buffering=1, encoding="utf-8", errors="replace")
sys.stdout = sys.stderr = log
script = os.path.join(base, name + ".py")
sys.argv = [script]
runpy.run_path(script, run_name="__main__")
'@
    [IO.File]::WriteAllText((Join-Path $Runtime 'launch.pyw'), $launcher, (New-Object System.Text.UTF8Encoding($false)))
    $how = if ($copied) { 'Copied' } else { 'Linked' }
    $kept = if ($hadCfg) { ' (kept your config.json)' } else { '' }
    Ok "$how files into $Runtime$kept"

    # ---------------- 4. services ----------------
    $launch = Join-Path $Runtime 'launch.pyw'
    $mode = 'task'
    if ($Dry) {
        Info '[dry-run] would register scheduled tasks \claude-perfect-ui\server and \claude-perfect-ui\watcher'
    } else {
        try {
            $user = "$env:USERDOMAIN\$env:USERNAME"
            foreach ($s in $Services) {
                $action = New-ScheduledTaskAction -Execute $pyw -Argument "`"$launch`" $s" -WorkingDirectory $Runtime
                $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
                $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
                    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
                    -MultipleInstances IgnoreNew
                $prin = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
                Register-ScheduledTask -TaskPath $TaskPath -TaskName $s -Action $action -Trigger $trigger `
                    -Settings $set -Principal $prin -Force -ErrorAction Stop | Out-Null
            }
            foreach ($s in $Services) { Start-ScheduledTask -TaskPath $TaskPath -TaskName $s }
            Remove-Item -LiteralPath $StartupCmd -Force -ErrorAction SilentlyContinue
            Ok 'Services running (Task Scheduler: \claude-perfect-ui\server, \claude-perfect-ui\watcher)'
        } catch {
            # no rights for Task Scheduler -> Startup folder + start now
            $mode = 'startup'
            foreach ($s in $Services) { Unregister-ScheduledTask -TaskPath $TaskPath -TaskName $s -Confirm:$false -ErrorAction SilentlyContinue }
            $lines = @('@echo off')
            foreach ($s in $Services) { $lines += "start `"`" `"$pyw`" `"$launch`" $s" }
            [IO.File]::WriteAllLines($StartupCmd, [string[]]$lines)
            foreach ($s in $Services) { Start-Process -FilePath $pyw -ArgumentList "`"$launch`" $s" -WorkingDirectory $Runtime -WindowStyle Hidden }
            Ok 'Services running (started from your Startup folder at login)'
        }
    }

    # ---------------- 5. Claude Code hook ----------------
    if ($Opt.NoHook) {
        Info 'Skipped the Claude Code hook (-NoHook)'
    } else {
        $r = & $py (Join-Path $Src 'system\settings_hook.py') add $Settings $py (Join-Path $Runtime 'extract.py')
        if ($LASTEXITCODE -ne 0) { Warn 'Could not edit ~\.claude\settings.json (is it valid JSON?). Skipped the hook.' }
        elseif ($r -eq 'added') { Ok 'Hook set in ~\.claude\settings.json (backup saved)' }
        else { Ok 'Hook already in ~\.claude\settings.json' }
    }

    # ---------------- 6. PowerShell profile functions ----------------
    if ($Opt.NoAliases) {
        Info 'Skipped PowerShell functions (-NoAliases)'
    } else {
        $q = { param($s) "'" + ($s -replace "'", "''") + "'" }   # PowerShell single-quote
        if ($mode -eq 'task') {
            $restart = "foreach (`$s in 'watcher','server') { Stop-ScheduledTask -TaskPath '$TaskPath' -TaskName `$s -ErrorAction SilentlyContinue; Start-ScheduledTask -TaskPath '$TaskPath' -TaskName `$s }"
        } else {
            $restart = "Get-CimInstance Win32_Process -Filter `"Name LIKE 'python%'`" | Where-Object { `$_.CommandLine -like '*claude-perfect-ui*launch.pyw*' } | ForEach-Object { Stop-Process -Id `$_.ProcessId -Force }; " +
                       "foreach (`$s in 'watcher','server') { Start-Process -FilePath $(& $q $pyw) -ArgumentList ('`"' + $(& $q $launch) + '`" ' + `$s) -WindowStyle Hidden }"
        }
        $block = @(
            $MarkBegin,
            "# claude-perfect-ui - RTL viewer for Claude Code ($Url). Managed by install.ps1.",
            "function rtl { Start-Process '$Url' }",
            "function rtl-log { Get-Content -LiteralPath (Join-Path `$HOME '.claude\claude-perfect-ui\watcher.log') -Tail 40 -Wait }",
            "function rtl-restart { $restart; 'claude-perfect-ui restarted' }",
            $MarkEnd
        )
        $prof = $PROFILE
        New-Item -ItemType Directory -Path (Split-Path -Parent $prof) -Force | Out-Null
        $existed = Remove-Block $prof
        $nb = $MarkBegin; $ne = $MarkEnd   # also drop the old claude-rtl block
        $MarkBegin = '# >>> claude-rtl >>>'; $MarkEnd = '# <<< claude-rtl <<<'
        if (Remove-Block $prof) { $existed = $true }
        $MarkBegin = $nb; $MarkEnd = $ne
        $old = @()
        if (Test-Path -LiteralPath $prof) { $old = [IO.File]::ReadAllLines($prof) }
        [IO.File]::WriteAllLines($prof, [string[]]($old + $block), (New-Object System.Text.UTF8Encoding($true)))
        if ($existed) { Ok "Functions updated in $prof" } else { Ok "Functions added to $prof (rtl, rtl-log, rtl-restart)" }
        $pol = Get-ExecutionPolicy -Scope CurrentUser
        if ($pol -eq 'Undefined') { $pol = Get-ExecutionPolicy }
        if ($pol -eq 'Restricted' -or $pol -eq 'AllSigned') {
            Warn "PowerShell won't load your profile (policy: $pol). To use rtl, run:"
            Info 'Set-ExecutionPolicy -Scope CurrentUser RemoteSigned'
        }
    }

    # ---------------- 7. health check ----------------
    if ($Dry) { Info '[dry-run] skipped the health check'; Write-Host ''; Write-Host 'Dry run done.'; return }
    $up = $false
    for ($i = 0; $i -lt 20; $i++) {
        try { Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 1 | Out-Null; $up = $true; break }
        catch { Start-Sleep -Milliseconds 250 }
    }
    if ($up) {
        Ok "Viewer is up at $Url"
        Start-Process $Url
        Write-Host ''; Write-Host 'Done. Open a new PowerShell window to use: rtl, rtl-log, rtl-restart'
    } else {
        Warn "The viewer did not answer at $Url. Last log lines:"
        foreach ($s in $Services) {
            $log = Join-Path $Runtime "$s.log"
            if (Test-Path -LiteralPath $log) { Write-Host "  --- $s.log"; Get-Content -LiteralPath $log -Tail 10 | ForEach-Object { Write-Host "  $_" } }
        }
        throw 'claude-perfect-ui: the viewer did not start'
    }
}

# Run. No 'exit' here: under 'irm | iex' that would close the user's window.
$__eap = $ErrorActionPreference
$ErrorActionPreference = 'Stop'
try {
    Invoke-ClaudeRtl -Opt @{ Yes = $Yes; NoHook = $NoHook; NoAliases = $NoAliases; NoApp = $NoApp
                             Uninstall = $Uninstall; Purge = $Purge; DryRun = $DryRun }
} catch {
    if ("$_" -notlike 'claude-perfect-ui:*') { Write-Host "  x $_" -ForegroundColor Red }
} finally {
    $ErrorActionPreference = $__eap
}
