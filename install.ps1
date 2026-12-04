# claude-perfect-ui installer for Windows (PowerShell 5.1+).
#
#   irm https://raw.githubusercontent.com/pakdamanit/claude-perfect-ui/main/install.ps1 | iex
#   .\install.ps1                 (from a local clone: builds the clone with Go when Go is installed)
#
# With flags from the web:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/pakdamanit/claude-perfect-ui/main/install.ps1))) -Uninstall
#
# Installs one small program (no Python, no Node) and starts it at login. Re-run it to update.
#   -Yes          no questions (there are none on Windows; kept for parity)
#   -NoAliases    don't add rtl / rtl-log / rtl-restart to your PowerShell profile
#   -FromSource   build with Go instead of downloading the release program
#   -Uninstall    remove the task, profile functions and program
#   -Purge        with -Uninstall: also delete session data (~\.claude\claude-perfect-ui)
#   -DryRun       show what would happen, change nothing important
#
# Env: CLAUDE_PERFECT_UI_VERSION=v1.2.3 to install one release (default: the latest).
# This file is ASCII on purpose (Windows PowerShell 5.1 reads BOM-less files as ANSI).
param(
    [switch]$Yes,
    [switch]$NoHook,
    [switch]$NoAliases,
    [switch]$NoApp,
    [switch]$FromSource,
    [switch]$Uninstall,
    [switch]$Purge,
    [switch]$DryRun
)

$script:RtlSelfDir = $PSScriptRoot

function Invoke-ClaudePerfectUi {
    param($Opt)

    $Repo      = 'pakdamanit/claude-perfect-ui'
    $RepoUrl   = "https://github.com/$Repo"
    $Port      = if ($env:RTL_VIEWER_PORT) { $env:RTL_VIEWER_PORT } else { '8787' }
    $Url       = "http://127.0.0.1:$Port"
    $ClaudeDir = Join-Path $HOME '.claude'
    $Runtime   = Join-Path $ClaudeDir 'claude-perfect-ui'
    $BinDir    = Join-Path $Runtime 'bin'
    $Exe       = Join-Path $BinDir 'claude-perfect-ui.exe'
    $Log       = Join-Path $Runtime 'claude-perfect-ui.log'
    $TaskPath  = '\claude-perfect-ui\'
    $TaskName  = 'claude-perfect-ui'
    $StartupCmd = Join-Path ([Environment]::GetFolderPath('Startup')) 'claude-perfect-ui.cmd'
    $MarkBegin = '# >>> claude-perfect-ui >>>'
    $MarkEnd   = '# <<< claude-perfect-ui <<<'
    # older installs (the Python version, and the claude-rtl name before it): migrated
    $OldFiles    = @('index.html', 'watcher.py', 'server.py', 'extract.py', 'css', 'js', 'assets', 'launch.pyw',
                     '__pycache__', 'server.log', 'watcher.log')
    $OldTasks    = @(@('\claude-perfect-ui\', 'server'), @('\claude-perfect-ui\', 'watcher'),
                     @('\claude-rtl\', 'server'), @('\claude-rtl\', 'watcher'))
    $OldRuntime  = Join-Path $ClaudeDir 'claude-rtl-viewer'
    $OldCodeDirs = @((Join-Path $HOME '.claude-perfect-ui'), (Join-Path $HOME '.claude-rtl'))
    $OldStartupCmd = Join-Path ([Environment]::GetFolderPath('Startup')) 'claude-rtl.cmd'
    $Dry       = [bool]$Opt.DryRun -or ($env:CLAUDE_RTL_DRY_RUN -eq '1')

    $C = [char]0x2714   # check mark
    function Ok($m)   { Write-Host "  $C " -ForegroundColor Green -NoNewline; Write-Host $m }
    function Info($m) { Write-Host '  - ' -ForegroundColor Cyan -NoNewline; Write-Host $m }
    function Warn($m) { Write-Host '  ! ' -ForegroundColor Yellow -NoNewline; Write-Host $m }
    function Fail($m) { Write-Host '  x ' -ForegroundColor Red -NoNewline; Write-Host $m; throw 'claude-perfect-ui: stopped' }

    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    function Get-Arch {
        $a = $env:PROCESSOR_ARCHITEW6432
        if (-not $a) { $a = $env:PROCESSOR_ARCHITECTURE }
        switch ($a) { 'AMD64' { 'amd64' } 'ARM64' { 'arm64' } default { $null } }
    }

    function Find-Go {
        $cands = @()
        $g = Get-Command go -ErrorAction SilentlyContinue
        if ($g) { $cands += $g.Source }
        $cands += @('C:\Program Files\Go\bin\go.exe', (Join-Path $HOME 'go\bin\go.exe'), (Join-Path $HOME 'sdk\go\bin\go.exe'))
        foreach ($c in $cands) {
            if ($c -and (Test-Path -LiteralPath $c)) {
                try { & $c version *> $null; if ($LASTEXITCODE -eq 0) { return $c } } catch { }
            }
        }
        return $null
    }

    function Get-OurProcs {
        # the program itself, plus pythonw/python running the old watcher/server
        $a = @(Get-CimInstance Win32_Process -Filter "Name = 'claude-perfect-ui.exe'" -ErrorAction SilentlyContinue)
        $b = @(Get-CimInstance Win32_Process -Filter "Name LIKE 'python%'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -and ($_.CommandLine -like '*claude-perfect-ui*' -or $_.CommandLine -like '*claude-rtl-viewer*') -and
                ($_.CommandLine -like '*launch.pyw*' -or $_.CommandLine -like '*watcher.py*' -or $_.CommandLine -like '*server.py*') })
        return @($a + $b)
    }

    function Stop-All {
        if ($Dry) { Info '[dry-run] stop running claude-perfect-ui processes'; return }
        foreach ($t in (@(, @($TaskPath, $TaskName)) + $OldTasks)) {
            if (Get-ScheduledTask -TaskPath $t[0] -TaskName $t[1] -ErrorAction SilentlyContinue) {
                Stop-ScheduledTask -TaskPath $t[0] -TaskName $t[1] -ErrorAction SilentlyContinue
            }
        }
        Get-OurProcs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Milliseconds 500   # let Windows release the .exe file
    }

    function Remove-OldServices {
        foreach ($t in $OldTasks) {
            if (Get-ScheduledTask -TaskPath $t[0] -TaskName $t[1] -ErrorAction SilentlyContinue) {
                if (-not $Dry) { Unregister-ScheduledTask -TaskPath $t[0] -TaskName $t[1] -Confirm:$false -ErrorAction SilentlyContinue }
                Ok ("Removed old task " + $t[0] + $t[1])
            }
        }
        foreach ($f in @($OldStartupCmd)) {
            if (Test-Path -LiteralPath $f) { if (-not $Dry) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }; Ok "Removed old startup file $f" }
        }
    }

    function Remove-Block($file, $mb, $me) {
        if (-not (Test-Path -LiteralPath $file)) { return $false }
        $lines = [IO.File]::ReadAllLines($file)
        if (-not ($lines -contains $mb)) { return $false }
        $out = New-Object System.Collections.Generic.List[string]
        $skip = $false
        foreach ($l in $lines) {
            if ($l -eq $mb) { $skip = $true; continue }
            if ($l -eq $me) { $skip = $false; continue }
            if (-not $skip) { $out.Add($l) }
        }
        [IO.File]::WriteAllLines($file, $out, (New-Object System.Text.UTF8Encoding($true)))
        return $true
    }

    function Remove-RuntimeItem($p) {
        # remove a link (only the link, never its target) or an old copy
        $item = Get-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue
        if (-not $item) { return }
        if ($Dry) { Info "[dry-run] remove $p"; return }
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            if ($item.PSIsContainer) { [IO.Directory]::Delete($p) } else { [IO.File]::Delete($p) }
        } elseif ($item.PSIsContainer) {
            Remove-Item -LiteralPath $p -Recurse -Force
        } else {
            Remove-Item -LiteralPath $p -Force
        }
    }

    function Invoke-Unhook($exe) {
        if (-not (Test-Path -LiteralPath $exe)) { return }
        if ($Dry) { Info "[dry-run] $exe unhook"; return }
        $r = & $exe unhook 2>&1
        if ($LASTEXITCODE -ne 0) { Warn "Could not check ~\.claude\settings.json for the old hook ($r)" }
        elseif ("$r".Trim() -eq 'removed') { Ok 'Removed the old hook from ~\.claude\settings.json (backup saved)' }
    }

    # ---------------- uninstall ----------------
    if ($Opt.Uninstall) {
        Write-Host ''; Write-Host 'Removing claude-perfect-ui'
        Stop-All
        Remove-OldServices
        if (-not $Dry) { Unregister-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue }
        if (-not $Dry) { Remove-Item -LiteralPath $StartupCmd -Force -ErrorAction SilentlyContinue }
        Ok 'Task stopped and removed'
        Invoke-Unhook $Exe
        if (Remove-Block $PROFILE $MarkBegin $MarkEnd) { Ok "Functions removed from $PROFILE" }
        foreach ($f in $OldFiles) { Remove-RuntimeItem (Join-Path $Runtime $f) }
        Remove-RuntimeItem $BinDir
        Ok 'Program removed'
        if ($Opt.Purge) {
            if (-not $Dry) { Remove-Item -LiteralPath $Runtime -Recurse -Force -ErrorAction SilentlyContinue }
            Ok "Deleted $Runtime"
        } else {
            Info "Session data kept in $Runtime (use -Purge to delete)"
        }
        foreach ($d in $OldCodeDirs) { if (Test-Path -LiteralPath $d) { Info "Old code folder $d is not used any more. You can delete it." } }
        Write-Host ''; Write-Host 'Done.'
        return
    }

    Write-Host ''; Write-Host 'Installing claude-perfect-ui'
    if (-not (Test-Path -LiteralPath $ClaudeDir)) { Fail '~\.claude not found. Install Claude Code and run it once first: https://claude.com/claude-code' }
    Ok 'Claude Code folder found'
    $arch = Get-Arch
    if (-not $arch) { Fail "Unsupported CPU: $env:PROCESSOR_ARCHITECTURE (supported: x64, ARM64)" }
    Ok "Windows on $arch"

    # ---------------- 2. get the program ----------------
    $self = $script:RtlSelfDir
    $isClone = [bool]($self -and (Test-Path -LiteralPath (Join-Path $self 'go.mod')) -and
                      (Test-Path -LiteralPath (Join-Path $self 'cmd\claude-perfect-ui\main.go')))
    $Tmp = Join-Path ([IO.Path]::GetTempPath()) ('claude-perfect-ui-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $Tmp | Out-Null
    $NewExe = Join-Path $Tmp 'claude-perfect-ui.exe'

    function Build-From($dir) {
        $go = Find-Go
        if (-not $go) { return $false }
        $ver = 'dev'
        if (Get-Command git -ErrorAction SilentlyContinue) {
            $v = & git -C $dir describe --tags --always --dirty 2>$null
            if ($LASTEXITCODE -eq 0 -and $v) { $ver = "$v".Trim() }
        }
        Info ("Building with " + ((& $go version) -split ' ')[2] + ' ...')
        $env:CGO_ENABLED = '0'
        Push-Location $dir
        try {
            & $go build -trimpath -ldflags "-s -w -H windowsgui -X github.com/$Repo/internal/app.Version=$ver" -o $NewExe ./cmd/claude-perfect-ui | Out-Host
            return ($LASTEXITCODE -eq 0)
        } finally { Pop-Location }
    }

    function Get-Source {
        $zip = Join-Path $Tmp 'src.zip'
        Invoke-WebRequest -UseBasicParsing -Uri "$RepoUrl/archive/refs/heads/main.zip" -OutFile $zip
        Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $Tmp 'src') -Force
        $d = Get-ChildItem -LiteralPath (Join-Path $Tmp 'src') -Directory | Select-Object -First 1
        if (-not $d) { Fail 'The source download looks wrong.' }
        return $d.FullName
    }

    function Get-Release {
        $asset = "claude-perfect-ui-windows-$arch.exe"
        $base = if ($env:CLAUDE_PERFECT_UI_VERSION) { "$RepoUrl/releases/download/$($env:CLAUDE_PERFECT_UI_VERSION)" } else { "$RepoUrl/releases/latest/download" }
        try { Invoke-WebRequest -UseBasicParsing -Uri "$base/$asset" -OutFile $NewExe } catch { return $false }
        $sums = Join-Path $Tmp 'checksums.txt'
        $haveSums = $true
        try { Invoke-WebRequest -UseBasicParsing -Uri "$base/checksums.txt" -OutFile $sums } catch { $haveSums = $false }
        if ($haveSums) {
            $want = $null
            foreach ($l in [IO.File]::ReadAllLines($sums)) {
                $p = $l -split '\s+'
                if ($p.Count -ge 2 -and ($p[1] -eq $asset -or $p[1] -eq "*$asset")) { $want = $p[0].ToLower() }
            }
            $got = (Get-FileHash -LiteralPath $NewExe -Algorithm SHA256).Hash.ToLower()
            if ($want -and $want -ne $got) { Fail "Checksum mismatch for $asset (download damaged or changed). Nothing was installed." }
            if ($want) { Ok 'Checksum verified' }
        } else {
            Warn 'No checksums.txt in the release; skipped the checksum check'
        }
        return $true
    }

    if ($isClone -and (Find-Go)) {
        if (-not (Build-From $self)) { Fail 'Build failed (see above).' }
        Ok "Built from your clone: $self"
    } elseif ($Opt.FromSource) {
        if (-not (Find-Go)) { Fail '-FromSource needs Go (https://go.dev/dl). Or run without it to download the program.' }
        if (-not (Build-From (Get-Source))) { Fail 'Build failed (see above).' }
        Ok 'Built from the latest source'
    } else {
        if ($isClone) { Info 'Go not found, so downloading the release instead of building your clone' }
        if (Get-Release) {
            Ok "Downloaded claude-perfect-ui (windows/$arch)"
        } elseif (Find-Go) {
            Warn "No release download for windows/$arch; building from source with Go"
            if (-not (Build-From (Get-Source))) { Fail 'Build failed (see above).' }
        } else {
            Fail "Could not download the program from $RepoUrl/releases. Check your network, or install Go and use -FromSource."
        }
    }
    $Version = "$(& $NewExe version 2>$null)".Trim()
    if (-not $Version) { $Version = 'unknown version' }

    # ---------------- 3. migrate older installs ----------------
    Stop-All
    Remove-OldServices
    if ((Test-Path -LiteralPath $OldRuntime) -and -not (Test-Path -LiteralPath $Runtime)) {
        if (-not $Dry) { Move-Item -LiteralPath $OldRuntime -Destination $Runtime }
        Ok "Moved session data: $OldRuntime -> $Runtime"
    } elseif (Test-Path -LiteralPath $OldRuntime) {
        Warn "Both $OldRuntime and $Runtime exist. Old data was left in $OldRuntime."
    }
    if (Remove-Block $PROFILE '# >>> claude-rtl >>>' '# <<< claude-rtl <<<') { Ok "Removed the old claude-rtl functions from $PROFILE" }

    # ---------------- 4. install the program ----------------
    New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
    if ($Dry) { Info "[dry-run] install $Exe" }
    else {
        $ok = $false
        for ($i = 0; $i -lt 10 -and -not $ok; $i++) {   # the old .exe may still be closing
            try { Copy-Item -LiteralPath $NewExe -Destination $Exe -Force -ErrorAction Stop; $ok = $true }
            catch { Start-Sleep -Milliseconds 500 }
        }
        if (-not $ok) { Fail "Could not replace $Exe (is it still running?)" }
    }
    Ok "Installed $Exe ($Version)"
    # leftovers of the Python version. The web files are built into the program.
    foreach ($f in $OldFiles) { Remove-RuntimeItem (Join-Path $Runtime $f) }
    $cfg = Join-Path $Runtime 'config.json'
    if (Test-Path -LiteralPath $cfg) { Ok 'Kept your config.json' } else { Info 'config.json will be created on first start' }
    Invoke-Unhook $Exe   # the program reads transcripts itself; the old hook only costs time

    # ---------------- 5. start at login ----------------
    $runArgs = "--log `"$Log`" run"
    $mode = 'task'
    if ($Dry) {
        Info "[dry-run] would register the scheduled task $TaskPath$TaskName"
    } else {
        try {
            $user = "$env:USERDOMAIN\$env:USERNAME"
            $action = New-ScheduledTaskAction -Execute $Exe -Argument $runArgs -WorkingDirectory $Runtime
            $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
            $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
                -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
                -MultipleInstances IgnoreNew
            $prin = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
            Register-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -Action $action -Trigger $trigger `
                -Settings $set -Principal $prin -Force -ErrorAction Stop | Out-Null
            Start-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName
            Remove-Item -LiteralPath $StartupCmd -Force -ErrorAction SilentlyContinue
            Ok "Running (Task Scheduler: $TaskPath$TaskName)"
        } catch {
            # no rights for Task Scheduler -> Startup folder + start now
            $mode = 'startup'
            Unregister-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
            [IO.File]::WriteAllLines($StartupCmd, [string[]]@('@echo off', "start `"`" `"$Exe`" $runArgs"))
            Start-Process -FilePath $Exe -ArgumentList $runArgs -WorkingDirectory $Runtime -WindowStyle Hidden
            Ok 'Running (started from your Startup folder at login)'
        }
    }

    # ---------------- 6. PowerShell profile functions ----------------
    if ($Opt.NoAliases) {
        Info 'Skipped PowerShell functions (-NoAliases)'
    } elseif ($Dry) {
        Info "[dry-run] add rtl, rtl-log, rtl-restart to $PROFILE"
    } else {
        $q = { param($s) "'" + ($s -replace "'", "''") + "'" }   # PowerShell single-quote
        if ($mode -eq 'task') {
            $restart = "Stop-ScheduledTask -TaskPath '$TaskPath' -TaskName '$TaskName' -ErrorAction SilentlyContinue; Get-Process claude-perfect-ui -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Milliseconds 500; Start-ScheduledTask -TaskPath '$TaskPath' -TaskName '$TaskName'"
        } else {
            $restart = "Get-Process claude-perfect-ui -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Milliseconds 500; " +
                       "Start-Process -FilePath $(& $q $Exe) -ArgumentList $(& $q $runArgs) -WindowStyle Hidden"
        }
        $block = @(
            $MarkBegin,
            "# claude-perfect-ui - Claude Code sessions in your browser ($Url). Managed by install.ps1.",
            "function rtl { Start-Process '$Url' }",
            "function rtl-log { Get-Content -LiteralPath $(& $q $Log) -Tail 40 -Wait }",
            "function rtl-restart { $restart; 'claude-perfect-ui restarted' }",
            $MarkEnd
        )
        $prof = $PROFILE
        New-Item -ItemType Directory -Path (Split-Path -Parent $prof) -Force | Out-Null
        $existed = Remove-Block $prof $MarkBegin $MarkEnd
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
    foreach ($d in $OldCodeDirs) {
        if ((Test-Path -LiteralPath $d) -and $d -ne $self) { Info "Old code folder $d is not used any more. You can delete it." }
    }
    Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue

    # ---------------- 7. health check ----------------
    if ($Dry) { Info '[dry-run] skipped the health check'; Write-Host ''; Write-Host 'Dry run done.'; return }
    $up = $false
    for ($i = 0; $i -lt 40; $i++) {
        try { Invoke-WebRequest -UseBasicParsing -Uri "$Url/token" -TimeoutSec 1 | Out-Null; $up = $true; break }
        catch { Start-Sleep -Milliseconds 250 }
    }
    if ($up) {
        Ok "Viewer is up at $Url"
        Start-Process $Url
        Write-Host ''; Write-Host 'Done. Open a new PowerShell window to use: rtl, rtl-log, rtl-restart'
    } else {
        Warn "The viewer did not answer at $Url. Last log lines:"
        if (Test-Path -LiteralPath $Log) { Get-Content -LiteralPath $Log -Tail 15 | ForEach-Object { Write-Host "  $_" } }
        throw 'claude-perfect-ui: the viewer did not start'
    }
}

# Run. No 'exit' here: under 'irm | iex' that would close the user's window.
$__eap = $ErrorActionPreference
$ErrorActionPreference = 'Stop'
try {
    Invoke-ClaudePerfectUi -Opt @{ Yes = $Yes; NoAliases = $NoAliases; FromSource = $FromSource
                                   Uninstall = $Uninstall; Purge = $Purge; DryRun = $DryRun }
} catch {
    if ("$_" -notlike 'claude-perfect-ui:*') { Write-Host "  x $_" -ForegroundColor Red }
} finally {
    $ErrorActionPreference = $__eap
}
