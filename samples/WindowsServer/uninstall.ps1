<#
Removes the engine and its scheduled task. The data and the settings in <DataRoot> stay; delete that folder yourself if you
no longer need the photos, results and scenarios in it.
Run it in an elevated PowerShell with the same ProgramRoot and TaskName as the installation.
#>
[CmdletBinding()]
param(
    [string]$ProgramRoot = (Join-Path $env:ProgramFiles 'U-Vision'),
    [string]$TaskName = 'U-Vision engine'
)
$ErrorActionPreference = 'Stop'

$exe = Join-Path $ProgramRoot 'app\UVision.Api.exe'
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Disable-ScheduledTask -TaskName $TaskName | Out-Null
    Stop-ScheduledTask -TaskName $TaskName
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}
foreach ($i in 1..30) {
    if (-not (Get-Process -Name 'UVision.Api' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })) { break }
    Start-Sleep -Seconds 1
}
foreach ($folder in 'app', 'app.previous') {
    $path = Join-Path $ProgramRoot $folder
    if (Test-Path $path) { Remove-Item $path -Recurse -Force }
}
if ((Test-Path $ProgramRoot) -and -not (Get-ChildItem $ProgramRoot -Force)) { Remove-Item $ProgramRoot }
Write-Host 'Removed. The data folder was not touched.'
