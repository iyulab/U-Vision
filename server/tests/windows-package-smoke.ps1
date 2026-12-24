<#
Installs the Windows package on this machine, checks what the README promises, and removes it again. For a disposable machine (CI): it needs
an elevated PowerShell and refuses to run where the engine is already installed.
Usage:  powershell -File server/tests/windows-package-smoke.ps1 -Package <folder that holds install.ps1>
#>
param([Parameter(Mandatory)][string]$Package, [int]$Port = 18080)
$ErrorActionPreference = 'Stop'

$service = 'U-Vision'
$oldTask = 'U-Vision engine'   # what 0.12.0 installed
$dataRoot = Join-Path $env:ProgramData 'U-Vision'
$programRoot = Join-Path $env:ProgramFiles 'U-Vision'
$api = "http://127.0.0.1:$Port/api/u-vision"
if ((Test-Path $dataRoot) -or (Test-Path $programRoot)) { throw 'U-Vision is already on this machine.' }

function Check([bool]$ok, [string]$what) { if (-not $ok) { throw "FAILED: $what" }; Write-Host "ok  $what" }
function Get-Engine { Get-CimInstance Win32_Process -Filter "Name='UVision.Api.exe'" }
function Wait-For([scriptblock]$condition, [int]$seconds) {
    $until = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $until) { try { if (& $condition) { return $true } } catch { }; Start-Sleep -Milliseconds 500 }
    return $false
}

# Install
& (Join-Path $Package 'install.ps1') -Port $Port
$health = Invoke-RestMethod "$api/health"
Check ($health.status -eq 'ok' -and $health.version) "answers after the install (version $($health.version))"
Check ((Invoke-WebRequest "http://127.0.0.1:$Port/u-vision/" -UseBasicParsing).StatusCode -eq 200) 'serves the web app'
$owner = Invoke-CimMethod -InputObject (Get-Engine) -MethodName GetOwnerSid
Check ($owner.Sid -eq 'S-1-5-19') 'runs as LOCAL SERVICE'
$listening = @(Get-NetTCPConnection -LocalPort $Port -State Listen | Select-Object -ExpandProperty LocalAddress -Unique)
Check (($listening -join ',') -eq '127.0.0.1') "listens on the loopback address only ($($listening -join ','))"
$registered = Get-CimInstance Win32_Service -Filter "Name='$service'"
Check ($registered.State -eq 'Running' -and $registered.StartMode -eq 'Auto') 'is a running service that starts with the machine'
$readers = @((Get-Acl (Join-Path $dataRoot '.env')).Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } | Sort-Object -Unique)
Check (-not (Compare-Object $readers @('S-1-5-18', 'S-1-5-19', 'S-1-5-32-544'))) 'only SYSTEM, administrators and the engine can read .env'

# Something to keep: the first PIN and a scenario
$token = (Get-Content (Join-Path $dataRoot 'data\admin-setup-token.txt') -Raw).Trim()
$pin = '4826'
Invoke-RestMethod "$api/admin/setup" -Method Post -ContentType 'application/json' -Body (@{ setup_token = $token; new_pin = $pin } | ConvertTo-Json) | Out-Null
Invoke-RestMethod "$api/scenarios" -Method Post -ContentType 'application/json' -Headers @{ 'X-Admin-Pin' = $pin } `
    -Body (@{ scenario_id = 'smoke'; name = 'smoke'; criteria = 'smoke' } | ConvertTo-Json) | Out-Null
Check (@(Invoke-RestMethod "$api/scenarios" | ForEach-Object { $_ } | Where-Object { $_.scenario_id -eq 'smoke' }).Count -eq 1) 'keeps a scenario'

# Comes back by itself
$first = (Get-Engine).ProcessId
Stop-Process -Id $first -Force
Check (Wait-For { (Get-Engine) -and (Invoke-RestMethod "$api/health" -TimeoutSec 2).status -eq 'ok' } 30) 'is started again after a crash'
Check ((Get-Engine).ProcessId -ne $first) 'by a new process'

Stop-Service $service
Start-Sleep -Seconds 8   # longer than the restart after a crash takes
Check (-not (Get-Engine) -and (Get-Service $service).Status -eq 'Stopped') 'stays stopped when an administrator stops it'

# Upgrade from 0.12.0, which ran the engine from a scheduled task
& sc.exe delete $service | Out-Null
$exe = Join-Path $programRoot 'app\UVision.Api.exe'
$action = New-ScheduledTaskAction -Execute $exe -Argument "--contentRoot `"$(Split-Path $exe)`"" -WorkingDirectory $dataRoot
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount
Register-ScheduledTask -TaskName $oldTask -Action $action -Trigger $trigger -Principal $principal | Out-Null
Start-ScheduledTask $oldTask
Check (Wait-For { (Invoke-RestMethod "$api/health" -TimeoutSec 2).status -eq 'ok' } 60) 'runs from a scheduled task, as 0.12.0 did'
& (Join-Path $Package 'install.ps1')
Check (-not (Get-ScheduledTask $oldTask -ErrorAction SilentlyContinue) -and (Get-Service $service).Status -eq 'Running') 'an upgrade replaces the scheduled task with the service'
Check (Test-Path (Join-Path $programRoot 'app.previous\UVision.Api.exe')) 'an upgrade keeps the previous program'
Check (@(Invoke-RestMethod "$api/scenarios" | ForEach-Object { $_ } | Where-Object { $_.scenario_id -eq 'smoke' }).Count -eq 1) 'an upgrade keeps the data and the settings'

# Upgrade over the service
& (Join-Path $Package 'install.ps1')
Check ((Get-Service $service).Status -eq 'Running' -and (Invoke-RestMethod "$api/health").status -eq 'ok') 'upgrades over the service'

# A wrong setting is explained where an administrator can find it
$since = Get-Date
Stop-Service $service
Add-Content (Join-Path $dataRoot '.env') "`nVLM_PROVIDER=no-such-provider"
try { Start-Service $service } catch { }
$explained = Wait-For { Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = '.NET Runtime'; StartTime = $since } -ErrorAction SilentlyContinue |
        Where-Object { $_.Message -match 'no-such-provider' } } 30
Check $explained 'a wrong setting is written to the event log'
Add-Content (Join-Path $dataRoot '.env') "`nVLM_PROVIDER=mock"
Start-Service $service
Check (Wait-For { (Invoke-RestMethod "$api/health" -TimeoutSec 2).status -eq 'ok' } 60) 'starts again once the setting is right'

# Uninstall
& (Join-Path $Package 'uninstall.ps1')
Check (-not (Get-Engine) -and -not (Get-Service $service -ErrorAction SilentlyContinue) -and -not (Test-Path $programRoot)) 'uninstall removes the program and the service'
Check (Test-Path (Join-Path $dataRoot 'data\smoke\scenario.json')) 'uninstall keeps the data'
Remove-Item $dataRoot -Recurse -Force
