<#
Installs or upgrades the U-Vision engine on a Windows server without Docker.

Run it from the extracted zip in an elevated PowerShell:   .\install.ps1

- The program goes to  <ProgramRoot>\app  and is replaced as a whole on an upgrade; the previous one is kept in app.previous.
- Everything the engine keeps goes to  <DataRoot>\data , and its settings to  <DataRoot>\.env . An upgrade changes neither.
- The engine runs as LOCAL SERVICE from a scheduled task that starts it with the machine and again within a minute if it ends.
- It listens on 127.0.0.1 only. Put an HTTPS reverse proxy in front of it for the tablets (see README.md).
#>
[CmdletBinding()]
param(
    [string]$ProgramRoot = (Join-Path $env:ProgramFiles 'U-Vision'),
    [string]$DataRoot = (Join-Path $env:ProgramData 'U-Vision'),
    [int]$Port = 8080,              # only used when .env does not exist yet
    [string]$TaskName = 'U-Vision engine'
)
$ErrorActionPreference = 'Stop'

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this in an elevated PowerShell (Run as administrator).' }

$source = Join-Path $PSScriptRoot 'app'
if (-not (Test-Path (Join-Path $source 'UVision.Api.exe'))) { throw "No engine in $source - run install.ps1 from the extracted zip." }

$app = Join-Path $ProgramRoot 'app'
$previous = Join-Path $ProgramRoot 'app.previous'
$exe = Join-Path $app 'UVision.Api.exe'
$envFile = Join-Path $DataRoot '.env'
$started = Get-Date

function Stop-Engine {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Disable-ScheduledTask -TaskName $TaskName | Out-Null
        Stop-ScheduledTask -TaskName $TaskName
    }
    # The files stay locked until the process is really gone.
    foreach ($i in 1..30) {
        if (-not (Get-Process -Name 'UVision.Api' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })) { return }
        Start-Sleep -Seconds 1
    }
    throw "The running engine did not stop: $exe"
}

function Set-Access([string]$path, [string[]]$grants) {
    # Accounts by SID, so this works whatever language Windows is in.
    & icacls.exe $path /inheritance:r /grant:r $grants /q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "icacls failed on $path" }
}

# 1. Program
Stop-Engine
if (Test-Path $app) {
    if (Test-Path $previous) { Remove-Item $previous -Recurse -Force }
    Move-Item $app $previous
}
New-Item -ItemType Directory -Force -Path $ProgramRoot | Out-Null
Copy-Item $source $app -Recurse
Get-ChildItem $app -Recurse -File | Unblock-File

# 2. Data folder and settings: SYSTEM and administrators have full access, LOCAL SERVICE writes data and only reads the settings
#    (they can hold the model server's key), nobody else has any.
$data = Join-Path $DataRoot 'data'
New-Item -ItemType Directory -Force -Path $data | Out-Null
$admins = '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F'
Set-Access $DataRoot ($admins + '*S-1-5-19:(OI)(CI)RX')
Set-Access $data ($admins + '*S-1-5-19:(OI)(CI)M')
if (-not (Test-Path $envFile)) {
    $settings = @"
# U-Vision engine settings. After a change:  Restart the task (see README.md).
# The same names as the container image's environment variables.
ASPNETCORE_URLS=http://127.0.0.1:$Port
Storage__DataPath=$($data -replace '\\', '/')

# mock does not look at the photo: use it only until a vision model is connected.
VLM_PROVIDER=mock
#VLM_PROVIDER=openai-compatible
#VLM_ENDPOINT=http://<vlm-server>:<port>
#VLM_MODEL=<model>
#VLM_API_KEY=
#VLM_TIMEOUT_SECONDS=120
"@
    [IO.File]::WriteAllText($envFile, $settings, (New-Object Text.UTF8Encoding $false))
}

# 3. Scheduled task
$action = New-ScheduledTaskAction -Execute $exe -Argument "--contentRoot `"$app`"" -WorkingDirectory $DataRoot
$triggers = @(
    (New-ScheduledTaskTrigger -AtStartup),
    # Task Scheduler does not restart a program that ended by itself. This trigger does: while the engine runs it is ignored.
    (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1))
)
$principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount
$options = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Principal $principal -Settings $options -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

# 4. Wait until it answers
$line = Get-Content $envFile | Where-Object { $_ -match '^\s*ASPNETCORE_URLS\s*=' } | Select-Object -Last 1
$url = (($line -split '=', 2)[1].Trim().Trim('"') -split ';')[0] -replace '//(\*|\+|0\.0\.0\.0|\[::\])', '//127.0.0.1'
$health = $null
foreach ($i in 1..60) {
    try { $health = Invoke-RestMethod "$url/api/u-vision/health" -TimeoutSec 5; break } catch { Start-Sleep -Seconds 1 }
}
if (-not $health) {
    Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = '.NET Runtime'; StartTime = $started } -MaxEvents 3 -ErrorAction SilentlyContinue |
        ForEach-Object { Write-Warning $_.Message }
    throw "The engine does not answer at $url. Its warnings and errors are in the event log (Application, source .NET Runtime)."
}
Write-Host "U-Vision $($health.version) answers at $url/u-vision/"
$token = Join-Path $data 'admin-setup-token.txt'
if (Test-Path $token) { Write-Host "Set the first admin PIN in the admin screen with the token in $token" }
