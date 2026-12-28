param(
    [Parameter(Mandatory)]
    [ValidateSet('Fresh', 'Upgrade', 'Bootstrap')]
    [string]$Mode,
    [Parameter(Mandatory)]
    [string]$CurrentInstaller,
    [Parameter(Mandatory)]
    [string]$CurrentVersion,
    [Parameter(Mandatory)]
    [string]$CurrentChecksumFile,
    [string]$PreviousInstaller,
    [string]$PreviousVersion,
    [string]$PreviousChecksumFile,
    [string]$BootstrapPath
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($env:GITHUB_ACTIONS -ne 'true') {
    throw 'This destructive installer smoke script only runs on an ephemeral GitHub Actions runner.'
}

# Thư mục cài KHÔNG đoán được, phải hỏi Windows.
#
# Lane nâng cấp cài bản nền trước — bản đó phát hành trước khi đổi tên nên nằm ở thư mục cũ.
# Rồi cài bản mới đè lên: vì AppId giữ nguyên và .iss đặt UsePreviousAppDir=yes, Inno cài vào
# ĐÚNG THƯ MỤC CŨ chứ không phải DefaultDirName mới. Đó là hành vi cố ý và đúng đắn — nó giữ
# cho dữ liệu người dùng không bị bỏ lại — nhưng nó khiến mọi đường dẫn ghim cứng ở đây sai.
# Inno ghi InstallLocation vào khoá gỡ cài đặt; đọc từ đó là nguồn sự thật duy nhất.
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{E729344A-643D-4B99-98B4-455B79060530}_is1'
$thuMucCoThe = @(
    (Join-Path $env:LOCALAPPDATA 'AffiliateReport'),
    (Join-Path $env:LOCALAPPDATA 'TikTokAffiliateReport')
)
$tenExeCoThe = @('TikTokAffiliateReport.exe', 'AffiliateReport.exe')

function Get-InstallDir() {
    try {
        $noi = (Get-ItemProperty -LiteralPath $uninstallKey -ErrorAction Stop).InstallLocation
        if ($noi) { return $noi.TrimEnd('\') }
    } catch { }
    foreach ($d in $thuMucCoThe) { if (Test-Path -LiteralPath $d) { return $d } }
    return $thuMucCoThe[0]
}

function Get-AppExe() {
    $d = Get-InstallDir
    foreach ($ten in $tenExeCoThe) {
        $duongDan = Join-Path $d $ten
        if (Test-Path -LiteralPath $duongDan -PathType Leaf) { return $duongDan }
    }
    return (Join-Path $d $tenExeCoThe[0])
}

$installDir = Get-InstallDir
$appExe = Get-AppExe
$routes = @('/', '/accounts', '/analytics', '/imports', '/orders', '/targets', '/settings/update')

function Assert-Version([string]$Version) {
    if ($Version -notmatch '^\d+\.\d+\.\d+$') {
        throw "Invalid version: $Version"
    }
}

function Assert-Installer([string]$Path, [string]$Version, [string]$ChecksumFile) {
    Assert-Version $Version
    if (!(Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Installer not found: $Path"
    }
    if (!(Test-Path -LiteralPath $ChecksumFile -PathType Leaf)) {
        throw "Checksum file not found: $ChecksumFile"
    }

    # Bản phát hành TRƯỚC khi đổi thương hiệu mang tên cũ, và tên đó là vĩnh viễn — asset trên
    # GitHub không đổi tên được. Nên chấp nhận cả hai, rồi kiểm checksum theo đúng tên thật của
    # tệp đang cầm. Vẫn không nhận bừa: tên phải khớp trọn một trong hai dạng, kèm đúng phiên bản.
    $tenHopLe = @("TikTokAffiliateReportSetup-v$Version.exe", "AffiliateReportSetup-v$Version.exe")
    $actualName = Split-Path -Leaf $Path
    if ($tenHopLe -notcontains $actualName) {
        throw "Installer filename is $actualName, expected one of: $($tenHopLe -join ', ')"
    }
    $expectedName = $actualName

    $escapedName = [regex]::Escape($expectedName)
    $matches = @(Get-Content -LiteralPath $ChecksumFile | Where-Object { $_ -match "^([A-Fa-f0-9]{64})\s+\*?$escapedName$" })
    if ($matches.Count -ne 1) {
        throw "Checksum file must contain exactly one SHA-256 entry for $expectedName."
    }

    $expected = ([regex]::Match($matches[0], '^([A-Fa-f0-9]{64})').Groups[1].Value).ToUpperInvariant()
    $actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
    if ($actual -ne $expected) {
        throw "v$Version installer SHA-256 mismatch: $actual"
    }
}

function Install-App([string]$Path) {
    Write-Host "Installing $(Split-Path -Leaf $Path)..."
    $process = Start-Process -FilePath $Path -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-' -PassThru
    if (!$process.WaitForExit(120000)) {
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
        throw "Installer timed out after 120 seconds: $Path"
    }
    if ($process.ExitCode -ne 0) {
        throw "Installer exited with code $($process.ExitCode): $Path"
    }
    # Tính lại sau khi cài: lần cài đầu tiên mới tạo khoá registry, và bản nâng cấp có thể nằm
    # ở thư mục của bản trước.
    $script:installDir = Get-InstallDir
    $script:appExe = Get-AppExe
    if (!(Test-Path -LiteralPath $appExe -PathType Leaf)) {
        throw "Installed app not found: $appExe (install dir: $installDir)"
    }
}

function Write-SmokePhase([string]$Name) {
    Write-Host "[$([DateTime]::UtcNow.ToString('o'))] $Name"
}

function Assert-InstalledVersion([string]$Version) {
    $actual = (Get-ItemProperty -LiteralPath $uninstallKey).DisplayVersion
    if ($actual -ne $Version) {
        throw "Installed version is $actual, expected $Version"
    }
}

function Get-TrayStartCount {
    $log = Join-Path $installDir 'data\launcher.log'
    if (!(Test-Path -LiteralPath $log)) { return 0 }
    return @(Get-Content -LiteralPath $log | Select-String -SimpleMatch 'System tray started.').Count
}

function Start-App([int]$Port, [switch]$RequireTray) {
    Write-Host "Starting installed app on port $Port..."
    # The log is appended to by every launch, so only a new line proves this one.
    $trayStarts = Get-TrayStartCount
    $env:API_PORT = "$Port"
    try {
        Start-Process -FilePath $appExe -WorkingDirectory $installDir | Out-Null
    } finally {
        Remove-Item Env:\API_PORT -ErrorAction SilentlyContinue
    }

    $baseUrl = "http://127.0.0.1:$Port"
    $healthy = $false
    for ($attempt = 1; $attempt -le 120 -and !$healthy; $attempt++) {
        try {
            $health = Invoke-RestMethod "$baseUrl/health" -TimeoutSec 2
            $healthy = $health.status -eq 'ok'
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }
    if (!$healthy) { throw "App did not become healthy on $baseUrl" }
    if ($RequireTray) {
        # The icon is shown from its own thread, so the line can follow the first healthy answer.
        for ($attempt = 1; (Get-TrayStartCount) -le $trayStarts; $attempt++) {
            if ($attempt -gt 60) { throw 'The tray icon did not start: no new "System tray started." line in launcher.log.' }
            Start-Sleep -Milliseconds 500
        }
    }
    return $baseUrl
}

function Stop-App {
    Write-SmokePhase "Stopping installed app: $appExe"
    for ($attempt = 1; $attempt -le 20; $attempt++) {
        $tenTienTrinh = Split-Path -Leaf $appExe
        $processes = @(Get-CimInstance Win32_Process -Filter "Name = '$tenTienTrinh'" |
            Where-Object { $_.ExecutablePath -and [IO.Path]::GetFullPath($_.ExecutablePath) -eq [IO.Path]::GetFullPath($appExe) })
        if ($processes.Count -eq 0) { return }
        $processes | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Milliseconds 500
    }
    throw 'Installed app processes did not stop within 10 seconds.'
}

function Assert-Routes([string]$BaseUrl, [switch]$Current) {
    $expectedRoutes = @($routes)
    if ($Current) { $expectedRoutes += '/settings/preferences', '/settings/cloud', '/login' }
    foreach ($route in $expectedRoutes) {
        $response = Invoke-WebRequest -UseBasicParsing "$BaseUrl$route" -TimeoutSec 10
        if ($response.StatusCode -ne 200 -or $response.Content -notmatch '<html') {
            throw "Static route failed: $route"
        }
    }
    return Invoke-RestMethod "$BaseUrl/api/v1/meta" -TimeoutSec 10
}

# The cloud-only app serves no business data: its meta carries the version and whether old local data still waits for
# v3.1.0 to move it.
function Assert-CurrentMeta($Meta, [bool]$Unmigrated) {
    if ($Meta.app_version -ne $CurrentVersion) { throw "Meta app_version is $($Meta.app_version), expected $CurrentVersion." }
    if ($Meta.capabilities.legacy_unmigrated -ne $Unmigrated) { throw "Meta legacy_unmigrated is $($Meta.capabilities.legacy_unmigrated), expected $Unmigrated." }
    if ($Meta.PSObject.Properties.Name -contains 'accounts') { throw 'Meta still serves business data (accounts).' }
}

function Set-Target([string]$BaseUrl, [string]$Account, [string]$Month, [int64]$Value) {
    Write-SmokePhase "Writing target marker for $Account/$Month"
    $body = @{ daily_target_commission = $Value } | ConvertTo-Json -Compress
    Invoke-RestMethod "$BaseUrl/api/v1/targets/$Account/$Month" -Method Put -ContentType 'application/json' -Body $body -TimeoutSec 15 | Out-Null
}

function Assert-Target([string]$BaseUrl, [string]$Account, [string]$Month, [int64]$Value) {
    $targets = Invoke-RestMethod "$BaseUrl/api/v1/targets?account=$Account&month=$Month" -TimeoutSec 10
    $match = @($targets.items | Where-Object { $_.account -eq $Account -and [int64]$_.daily_target_commission -eq $Value })
    if ($match.Count -ne 1) {
        throw "Target marker was not preserved for $Account/$Month."
    }
}

# SHA-256 of every SQLite file in the app's data folder (the database and any journal it left behind).
function Get-DatabaseHashes {
    $hashes = @{}
    $dataDir = Join-Path $installDir 'data'
    if (Test-Path -LiteralPath $dataDir) {
        Get-ChildItem -LiteralPath $dataDir -File | Where-Object { $_.Name -match '\.db(-wal|-journal)?$' } | ForEach-Object {
            $hashes[$_.FullName] = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
        }
    }
    return $hashes
}

# The cloud-only app never modifies, moves or deletes the old database.
function Assert-DatabasesUnchanged([hashtable]$Before) {
    foreach ($path in $Before.Keys) {
        if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw "Old database is gone: $path" }
        $after = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
        if ($after -ne $Before[$path]) { throw "Old database changed: $path ($($Before[$path]) -> $after)" }
    }
}

$daCo = @($thuMucCoThe | Where-Object { Test-Path -LiteralPath $_ })
if ($daCo.Count -gt 0 -or (Test-Path -LiteralPath $uninstallKey)) {
    throw "Runner is not clean: $($daCo -join ', ') already exists."
}

Assert-Installer $CurrentInstaller $CurrentVersion $CurrentChecksumFile
if ($Mode -eq 'Upgrade') {
    foreach ($name in 'PreviousInstaller', 'PreviousVersion', 'PreviousChecksumFile') {
        if (!(Get-Variable -Name $name -ValueOnly)) { throw "$name is required for upgrade smoke." }
    }
    Assert-Installer $PreviousInstaller $PreviousVersion $PreviousChecksumFile
    if ([version]$PreviousVersion -ge [version]$CurrentVersion) {
        throw "PreviousVersion must be lower than CurrentVersion for upgrade smoke."
    }
}
if ($Mode -eq 'Bootstrap') {
    if (!(Test-Path -LiteralPath $BootstrapPath -PathType Leaf)) { throw 'BootstrapPath is required for bootstrap smoke.' }
    $bootstrapName = Split-Path -Leaf $BootstrapPath
    $bootstrapMatch = [regex]::Match($bootstrapName, '^TikTokAffiliateUpdater-v(\d+\.\d+\.\d+)\.ps1$')
    if (!$bootstrapMatch.Success) { throw "Invalid updater bootstrap filename: $bootstrapName" }
    $bootstrapLine = @(Get-Content -LiteralPath $CurrentChecksumFile | Where-Object { $_ -match ([regex]::Escape($bootstrapName) + '$') })
    if ($bootstrapLine.Count -ne 1) { throw 'Bootstrap checksum entry is missing.' }
    $bootstrapExpected = ([regex]::Match($bootstrapLine[0], '^([A-Fa-f0-9]{64})').Groups[1].Value).ToUpperInvariant()
    if ((Get-FileHash -LiteralPath $BootstrapPath -Algorithm SHA256).Hash -ne $bootstrapExpected) { throw 'Bootstrap SHA-256 mismatch.' }
}

try {
    if ($Mode -eq 'Fresh') {
        Write-SmokePhase "Beginning fresh-install smoke for v$CurrentVersion"
        Install-App $CurrentInstaller
        Assert-InstalledVersion $CurrentVersion
        $baseUrl = Start-App 43120 -RequireTray
        Assert-CurrentMeta (Assert-Routes $baseUrl -Current) $false
        Stop-App
        $created = Get-DatabaseHashes
        if ($created.Count -ne 0) { throw "Fresh v$CurrentVersion created a database: $($created.Keys -join ', ')" }

        Write-SmokePhase 'Restarting the fresh install'
        $baseUrl = Start-App 43121 -RequireTray
        Assert-CurrentMeta (Assert-Routes $baseUrl -Current) $false
    } elseif ($Mode -eq 'Upgrade') {
        Write-SmokePhase "Beginning upgrade smoke v$PreviousVersion -> v$CurrentVersion"
        Install-App $PreviousInstaller
        Assert-InstalledVersion $PreviousVersion
        $baseUrl = Start-App 43122
        Write-SmokePhase "Checking v$PreviousVersion routes and metadata"
        $meta = Assert-Routes $baseUrl
        if ('SMOKE' -notin @($meta.accounts)) {
            Write-SmokePhase "Creating marker account on v$PreviousVersion"
            $body = @{ code = 'SMOKE'; display_name = 'Smoke Account'; display_order = 1 } | ConvertTo-Json -Compress
            Invoke-RestMethod "$baseUrl/api/v1/accounts" -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 15 | Out-Null
        }
        Set-Target $baseUrl 'SMOKE' '2099-12' 987654321
        Assert-Target $baseUrl 'SMOKE' '2099-12' 987654321
        Stop-App
        $before = Get-DatabaseHashes
        if ($before.Count -eq 0) { throw "v$PreviousVersion left no database in $(Join-Path $installDir 'data')." }
        Write-SmokePhase "Old database: $(($before.GetEnumerator() | ForEach-Object { "$($_.Key) $($_.Value)" }) -join '; ')"

        Write-SmokePhase "Installing candidate v$CurrentVersion over v$PreviousVersion"
        Install-App $CurrentInstaller
        Assert-InstalledVersion $CurrentVersion
        $baseUrl = Start-App 43123 -RequireTray
        Assert-CurrentMeta (Assert-Routes $baseUrl -Current) $true
        Stop-App
        Assert-DatabasesUnchanged $before
    } else {
        Write-SmokePhase "Beginning bootstrap runtime smoke for v$CurrentVersion"
        Install-App $CurrentInstaller
        Assert-InstalledVersion $CurrentVersion
        $baseUrl = Start-App 43124 -RequireTray
        Assert-CurrentMeta (Assert-Routes $baseUrl -Current) $false
        Stop-App

        $dataDir = Join-Path $installDir 'data'
        $runtimeDir = Join-Path $dataDir "updates\v$CurrentVersion-bootstrap-runtime"
        New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
        $statusPath = Join-Path $dataDir 'update-status.json'
        $ackPath = Join-Path $runtimeDir 'bootstrap-ack.json'
        $updaterLog = Join-Path $dataDir 'updater.log'
        $installerLog = Join-Path $runtimeDir 'installer.log'
        $installerHash = (Get-FileHash -LiteralPath $CurrentInstaller -Algorithm SHA256).Hash
        $bootstrapVersion = [regex]::Match((Split-Path -Leaf $BootstrapPath), '^TikTokAffiliateUpdater-v(\d+\.\d+\.\d+)\.ps1$').Groups[1].Value
        $attemptId = 'c' * 32
        $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $arguments = @(
            '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', "`"$BootstrapPath`"",
            '-ParentPid', '2147483647', '-Installer', "`"$CurrentInstaller`"", '-ExpectedSha256', $installerHash,
            '-AppExe', "`"$appExe`"", '-LogPath', "`"$updaterLog`"", '-InstallerLog', "`"$installerLog`"",
            '-StatusPath', "`"$statusPath`"", '-TargetVersion', $CurrentVersion,
            '-InstallerSize', ([string](Get-Item -LiteralPath $CurrentInstaller).Length),
            '-InstanceStatePath', "`"$(Join-Path $dataDir 'instance.json')`"", '-BootstrapProtocol', '1',
            '-BootstrapVersion', $bootstrapVersion, '-AttemptId', $attemptId, '-AckPath', "`"$ackPath`""
        )
        $bootstrapProcess = Start-Process -FilePath $powershell -ArgumentList $arguments -PassThru -WindowStyle Hidden
        if (!$bootstrapProcess.WaitForExit(180000)) {
            Stop-Process -Id $bootstrapProcess.Id -Force -ErrorAction SilentlyContinue
            throw 'Updater bootstrap runtime smoke timed out.'
        }
        if ($bootstrapProcess.ExitCode -ne 0) { throw "Updater bootstrap exited with code $($bootstrapProcess.ExitCode)." }
        $status = Get-Content -LiteralPath $statusPath -Raw | ConvertFrom-Json
        if ($status.phase -ne 'installed' -or $status.target_version -ne $CurrentVersion -or $status.error) { throw 'Updater bootstrap did not reach a clean installed state.' }
        $ack = Get-Content -LiteralPath $ackPath -Raw | ConvertFrom-Json
        if ($ack.attempt_id -ne $attemptId -or $ack.bootstrap_version -ne $bootstrapVersion -or $ack.phase -ne 'ready') { throw 'Updater bootstrap ACK is invalid.' }
        Assert-InstalledVersion $CurrentVersion
        $instance = Get-Content -LiteralPath (Join-Path $dataDir 'instance.json') -Raw | ConvertFrom-Json
        $health = Invoke-RestMethod "$($instance.url)/health" -TimeoutSec 10
        if ($health.status -ne 'ok' -or $health.app_version -ne $CurrentVersion) { throw 'Relaunched target health/version proof failed.' }
        Assert-CurrentMeta (Invoke-RestMethod "$($instance.url)/api/v1/meta" -TimeoutSec 10) $false
        # Cùng cuộc đua như trong windows_updater_ui_smoke.ps1: chưa cắn ở lane này nhưng cùng
        # một lý do, nên đợi có giới hạn thay vì kiểm một phát.
        $orphanWait = [System.Diagnostics.Stopwatch]::StartNew()
        do {
            $orphans = @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine -match 'TikTokAffiliateUpdater-v\d+\.\d+\.\d+\.ps1' })
            if ($orphans.Count -eq 0) { break }
            Start-Sleep -Milliseconds 500
        } while ($orphanWait.ElapsedMilliseconds -lt 30000)
        if ($orphans.Count -ne 0) { throw 'Updater bootstrap process remained after successful runtime smoke.' }
    }

    Write-Host "$Mode installer smoke passed."
} catch {
    $log = Join-Path $installDir 'data\launcher.log'
    if (Test-Path -LiteralPath $log) {
        Write-Host '=== launcher.log ==='
        Get-Content -LiteralPath $log -Tail 200
    }
    throw
} finally {
    Stop-App
}
