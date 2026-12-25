# Installs the Microsoft Store package the way Windows will once it is approved, tests the installed Rolla,
# removes it again, and has Microsoft's own tool check the package as the Store will. For CI: it needs
# administrator rights, and makes Windows trust a certificate.
#
#   scripts/store-test.ps1 -Package dist-store\Rolla-0.4.0-windows-x64-store.appx -Library local-data\demo-library
#
# Microsoft signs the package when it is approved. Until then Windows refuses it, so this signs a copy with a
# certificate made here, in the same publisher's name, and removes that afterwards.
param(
  [Parameter(Mandatory)] [string] $Package,
  [string] $Library
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$Package = (Resolve-Path $Package).Path
$work = Join-Path ([IO.Path]::GetTempPath()) "rolla-store-$([guid]::NewGuid())"
New-Item -ItemType Directory $work | Out-Null

# What the package says about itself.
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($Package)
try {
  $reader = [IO.StreamReader]::new($archive.GetEntry('AppxManifest.xml').Open())
  [xml] $manifest = $reader.ReadToEnd()
  $reader.Dispose()
} finally { $archive.Dispose() }
$identity = $manifest.Package.Identity
Write-Host "$($identity.Name) $($identity.Version), from $($manifest.Package.Properties.PublisherDisplayName)"

$app = Get-Content app.config.json -Raw | ConvertFrom-Json
$name = $app.name
$config = $app.microsoftStore
if ($identity.Name -ne $config.identity -or $identity.Publisher -ne $config.publisher) { throw 'The package is not under the names in app.config.json, so the Store would refuse it.' }
if ($identity.Version -notmatch '\.0$') { throw "The Store keeps the last number of a version for itself, so it must be 0, not $($identity.Version)." }
if (Get-AppxPackage -Name $identity.Name) { throw "$($identity.Name) is already installed." }

$certificate = $null
$failed = $true
try {
  $certificate = New-SelfSignedCertificate -Type Custom -Subject $identity.Publisher -KeyUsage DigitalSignature -FriendlyName 'Rolla Store package test' -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddDays(1) -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
  $public = Join-Path $work 'test.cer'
  Export-Certificate -Cert $certificate -FilePath $public | Out-Null
  Import-Certificate -FilePath $public -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null

  $signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\signtool.exe" | Sort-Object { [version] $_.Directory.Parent.Name } | Select-Object -Last 1
  if (-not $signtool) { throw 'The Windows SDK, which has signtool, is not installed.' }
  $signed = Join-Path $work (Split-Path $Package -Leaf)
  Copy-Item $Package $signed
  & $signtool.FullName sign /q /fd SHA256 /sha1 $certificate.Thumbprint $signed
  if ($LASTEXITCODE -ne 0) { throw 'signtool did not sign the package.' }

  Add-AppxPackage -Path $signed
  $installed = Get-AppxPackage -Name $identity.Name
  if (-not $installed) { throw 'Windows installed the package, but does not list it.' }
  Write-Host "Installed $($installed.PackageFullName) in $($installed.InstallLocation)"

  # The way people open it: from Start, which starts it as a Store app.
  $before = @(Get-Process -Name $name -ErrorAction SilentlyContinue)
  if ($before) { throw 'Rolla is already running.' }
  Start-Process "shell:AppsFolder\$($installed.PackageFamilyName)!$($manifest.Package.Applications.Application.Id)"
  $data = "$env:LOCALAPPDATA\Packages\$($installed.PackageFamilyName)\LocalState\$name"
  $running = $null
  for ($i = 0; $i -lt 60 -and -not ($running -and (Test-Path "$data\library.sqlite")); $i++) { Start-Sleep 1; $running = Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object MainWindowHandle }
  if (-not $running) { throw 'Rolla did not open a window when started from Start.' }
  if (-not (Test-Path "$data\library.sqlite")) { throw "Rolla made no library in $data." }
  if (Test-Path "$env:APPDATA\$name\library.sqlite") { throw "The Store's Rolla used the other Rolla's folder." }
  Write-Host 'Rolla opens from Start, and keeps its library in its own folder.'
  Get-Process -Name $name | Stop-Process -Force
  Start-Sleep 3
  Remove-Item -Recurse -Force $data

  $arguments = @('scripts/smoke-app.mjs', "$($installed.InstallLocation)\app")
  if ($Library) { $arguments += @('--library', $Library) }
  node @arguments
  if ($LASTEXITCODE -ne 0) { throw 'The installed Store package did not pass its test.' }
  $failed = $false
} finally {
  Get-Process -Name $name -ErrorAction SilentlyContinue | Stop-Process -Force
  Get-AppxPackage -Name $identity.Name | Remove-AppxPackage -ErrorAction $(if ($failed) { 'Continue' } else { 'Stop' })
  if ($certificate) {
    Get-ChildItem Cert:\LocalMachine\TrustedPeople, Cert:\CurrentUser\My | Where-Object Thumbprint -eq $certificate.Thumbprint | Remove-Item
  }
  Remove-Item -Recurse -Force $work
}
if (Get-AppxPackage -Name $identity.Name) { throw 'Rolla is still installed.' }
Write-Host 'Removed again.'

# The Windows App Certification Kit: the checks the Store makes by machine before a person looks. It passes a
# package whose "optional" checks fail. One does: it finds words like "reg" and "cmd" in any large file.
$kit = "${env:ProgramFiles(x86)}\Windows Kits\10\App Certification Kit\appcert.exe"
if (-not (Test-Path $kit)) { throw 'The Windows App Certification Kit, part of the Windows SDK, is not installed.' }
$report = Join-Path ([IO.Path]::GetTempPath()) "rolla-store-$([guid]::NewGuid()).xml"
& $kit reset | Out-Null
$checked = Start-Process $kit -ArgumentList 'test', '-appxpackagepath', "`"$Package`"", '-reportoutputpath', "`"$report`"" -Wait -PassThru -NoNewWindow
if (-not (Test-Path $report)) { throw "The certification kit made no report (exit code $($checked.ExitCode))." }
[xml] $results = Get-Content $report
Remove-Item $report
foreach ($requirement in $results.REPORT.REQUIREMENTS.REQUIREMENT) {
  foreach ($test in $requirement.TEST) {
    $result = $test.RESULT.InnerText.Trim()
    if ($result -ne 'PASS') { Write-Host "$result$(if ($test.OPTIONAL -eq 'TRUE') { ' (optional)' }): $($requirement.TITLE), $($test.NAME)" }
  }
}
if ($results.REPORT.OVERALL_RESULT -ne 'PASS') { throw "The certification kit's answer is $($results.REPORT.OVERALL_RESULT), so the Store would turn the package down." }
Write-Host 'The Windows App Certification Kit passes the package.'
