<#
Builds the Windows package of the engine: U-Vision-<version>-win-x64.zip (self-contained, with the install scripts of samples/WindowsServer).
Usage (from server/):  pwsh scripts/package-windows.ps1 [-Output <folder>]
Runs on Windows and Linux. The version is the one of UVision.Hosting, the same number as the container image and the NuGet packages.
#>
param([string]$Output = (Join-Path $PSScriptRoot '../artifacts'))
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$server = Split-Path $PSScriptRoot
$repo = Split-Path $server
Push-Location $server   # global.json picks the SDK from here
try {
    $version = (dotnet msbuild src/UVision.Hosting/UVision.Hosting.csproj -getProperty:Version).Trim()
    $name = "U-Vision-$version-win-x64"
    $stage = Join-Path $Output $name
    if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
    dotnet publish src/UVision.Api/UVision.Api.csproj -c Release -r win-x64 --self-contained true -o (Join-Path $stage 'app') | Out-Host

    # Only useful to someone debugging native Skia, 100 MB unpacked.
    Get-ChildItem (Join-Path $stage 'app') -Filter 'lib*.pdb' | Remove-Item
    Get-ChildItem (Join-Path $stage 'app') -Filter 'appsettings.Development.json' | Remove-Item

    Copy-Item (Join-Path $repo 'samples/WindowsServer/*') $stage
    Copy-Item src/UVision.Hosting/wwwroot/license.txt (Join-Path $stage 'LICENSE.txt')
    Copy-Item src/UVision.Hosting/wwwroot/third-party-notices.txt (Join-Path $stage 'THIRD-PARTY-NOTICES.txt')

    # The package carries the .NET runtime itself, which the container image gets from its base image: add the runtime's own texts.
    $assets = Get-Content src/UVision.Api/obj/project.assets.json -Raw | ConvertFrom-Json -AsHashtable
    $packages = @($assets.packageFolders.Keys)[0]
    $runtimeVersion = (Get-Content (Join-Path $stage 'app/UVision.Api.runtimeconfig.json') -Raw | ConvertFrom-Json).runtimeOptions.includedFrameworks
    $texts = foreach ($framework in $runtimeVersion) {
        $pack = Join-Path $packages ("{0}.runtime.win-x64/{1}" -f $framework.name.ToLowerInvariant(), $framework.version)
        foreach ($file in (Get-ChildItem $pack -File | Where-Object { $_.Name -match '^(LICENSE|THIRD-PARTY-NOTICES)\.txt$' } | Sort-Object Name)) {
            "==== $($framework.name) $($framework.version) - $($file.Name)`n`n" + (Get-Content $file.FullName -Raw)
        }
    }
    if (@($texts).Count -lt 4) { throw 'The .NET runtime packs do not hold the license and notice files expected of them.' }
    Set-Content (Join-Path $stage 'DOTNET-RUNTIME-NOTICES.txt') ($texts -join "`n`n") -Encoding utf8

    $zip = Join-Path $Output "$name.zip"
    if (Test-Path $zip) { Remove-Item $zip }
    Compress-Archive -Path $stage -DestinationPath $zip
    Write-Output $zip
}
finally { Pop-Location }
