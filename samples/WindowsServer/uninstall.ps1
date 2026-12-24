<#
Removes the engine and its service. The data and the settings in <DataRoot> stay; delete that folder yourself if you
no longer need the photos, results and scenarios in it.
Run it in an elevated PowerShell with the same ProgramRoot and ServiceName as the installation.
#>
[CmdletBinding()]
param(
    [string]$ProgramRoot = (Join-Path $env:ProgramFiles 'U-Vision'),
    [string]$ServiceName = 'U-Vision'
)
$ErrorActionPreference = 'Stop'

$exe = Join-Path $ProgramRoot 'app\UVision.Api.exe'
if (Get-Service $ServiceName -ErrorAction SilentlyContinue) {
    Set-Service $ServiceName -StartupType Disabled
    Stop-Service $ServiceName
    & sc.exe delete $ServiceName | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The service could not be removed.' }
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
