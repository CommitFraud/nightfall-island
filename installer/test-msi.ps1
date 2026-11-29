param([Parameter(Mandatory)] [string]$Package)

$ErrorActionPreference = 'Stop'
$Package = (Resolve-Path -LiteralPath $Package).Path
$game = Join-Path $env:LOCALAPPDATA 'NightfallIsland'
$state = Join-Path $env:RUNNER_TEMP 'nightfall-msi-test'
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$programs = [Environment]::GetFolderPath('Programs')
$server = $null
$installed = $false
if (Test-Path -LiteralPath $game) { throw 'The test requires a fresh Windows profile.' }
New-Item -ItemType Directory -Path $state | Out-Null

function Invoke-Msi([string]$Operation, [string]$Log) {
    $process = Start-Process msiexec.exe -ArgumentList "$Operation `"$Package`" /qn /norestart /l*v `"$Log`"" -Wait -PassThru
    if ($process.ExitCode -ne 0) {
        Get-Content -LiteralPath $Log -Tail 55 -ErrorAction SilentlyContinue
        throw "Windows Installer exited with code $($process.ExitCode)."
    }
}

try {
    Invoke-Msi '/i' (Join-Path $state 'install.log')
    $installed = $true
    $launcher = Join-Path $game 'NightfallIsland.exe'
    $shell = New-Object -ComObject WScript.Shell
    foreach ($directory in @($desktop, $programs)) {
        $link = Join-Path $directory 'Nightfall Island.lnk'
        if (!(Test-Path -LiteralPath $link) -or $shell.CreateShortcut($link).TargetPath -ne $launcher) {
            throw "Invalid shortcut at $link"
        }
    }
    $python = Join-Path $game 'python/python.exe'
    $arguments = "server.py --no-browser --skip-startup-update --launcher-dir `"$state`""
    $server = Start-Process $python -ArgumentList $arguments -WorkingDirectory $game -WindowStyle Hidden -PassThru
    $ready = Join-Path $state 'ready'
    for ($i = 0; $i -lt 80 -and !(Test-Path -LiteralPath $ready); $i++) {
        if ($server.HasExited) { throw 'The bundled Python server exited during startup.' }
        Start-Sleep -Milliseconds 250
    }
    if (!(Test-Path -LiteralPath $ready)) { throw 'Timed out waiting for the server.' }
    $url = (Get-Content -LiteralPath $ready -Raw).Trim()
    $info = Invoke-RestMethod ($url + 'api/launcher') -TimeoutSec 5
    $version = (Get-Content -LiteralPath (Join-Path $game 'VERSION') -Raw).Trim()
    if ($info.version -ne $version) { throw 'Launcher returned an unexpected game version.' }
    $entry = Invoke-WebRequest ($url + 'js/launch.js') -TimeoutSec 5
    if ($entry.StatusCode -ne 200) { throw 'Game entry script was unavailable.' }
    $worlds = Join-Path $game 'worlds'
    New-Item -ItemType Directory -Path $worlds | Out-Null
    Set-Content -LiteralPath (Join-Path $worlds 'qa-save.txt') -Value 'unmanaged save'
}
finally {
    if ($null -ne $server -and !$server.HasExited) {
        New-Item -ItemType File -Path (Join-Path $state 'stop') | Out-Null
        if (!$server.WaitForExit(10000)) { Stop-Process -Id $server.Id }
    }
    if ($installed) { Invoke-Msi '/x' (Join-Path $state 'uninstall.log') }
}

if (Test-Path -LiteralPath $launcher) { throw 'Uninstall left the installed launcher behind.' }
foreach ($directory in @($desktop, $programs)) {
    if (Test-Path -LiteralPath (Join-Path $directory 'Nightfall Island.lnk')) {
        throw 'Uninstall left a shortcut behind.'
    }
}
if (!(Test-Path -LiteralPath (Join-Path $worlds 'qa-save.txt'))) { throw 'Uninstall removed user saves.' }
Write-Output 'Verified install, shortcuts, local server, game files, uninstall, and save retention.'
