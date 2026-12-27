#requires -Version 7.2
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$Thumbprint,
  [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{64}$')][string]$InputSha256,
  [string]$SignTool = 'signtool.exe',
  [string]$MakeNSIS = 'makensis.exe',
  [string]$Uninstaller
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Windows and the Windows SDK are required.' }
$Root = Split-Path -Parent $PSScriptRoot
$Signer = (Get-Command -Name $SignTool -CommandType Application -ErrorAction Stop).Source
$Certificate = Get-Item -LiteralPath ("Cert:\CurrentUser\My\" + $Thumbprint)
if (-not $Certificate.HasPrivateKey -or $Certificate.NotAfter -le [datetime]::Now -or $Certificate.NotBefore -gt [datetime]::Now) {
  throw 'An active code signing certificate and its key provider are required.'
}
$eku = @($Certificate.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' } | ForEach-Object {
  $_.EnhancedKeyUsages | ForEach-Object { $_.Value }
})
if ('1.3.6.1.5.5.7.3.3' -notin $eku) { throw 'Missing code signing EKU.' }

function Invoke-CheckedTool {
  param([string]$Binary, [string[]]$Arguments)
  & $Binary @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Signing step failed ($LASTEXITCODE)." }
}
function Add-VerifiedSignature {
  param([string]$Path)
  Invoke-CheckedTool $Signer @('sign','/s','My','/sha1',$Thumbprint,'/fd','SHA256','/tr',
    'http://timestamp.digicert.com','/td','SHA256','/d','Heliu Agent Room',$Path)
  Invoke-CheckedTool $Signer @('verify','/pa','/all','/tw',$Path)
  $check = Get-AuthenticodeSignature -LiteralPath $Path
  if ($check.Status -ne 'Valid' -or $check.SignerCertificate.Thumbprint -ne $Thumbprint -or -not $check.TimeStamperCertificate) {
    throw 'Signature, publisher or trusted timestamp verification failed.'
  }
}
if ($Uninstaller) {
  # NSIS may use a temporary extension that SignTool does not recognize.
  if (-not $env:HELIU_UNINSTALL_RECEIPT) { throw 'Use the NSIS finalization hook.' }
  $file = Join-Path (Split-Path -Parent $env:HELIU_UNINSTALL_RECEIPT) 'HeliuUninstall.exe'
  [System.IO.File]::Copy($Uninstaller, $file, $false)
  Add-VerifiedSignature $file
  [System.IO.File]::Copy($file, $Uninstaller, $true)
  if ((Get-FileHash -LiteralPath $file).Hash -ne (Get-FileHash -LiteralPath $Uninstaller).Hash) {
    throw 'NSIS uninstaller copy differs.'
  }
  [System.IO.File]::WriteAllText($env:HELIU_UNINSTALL_RECEIPT, 'ok')
  exit 0
}
$Compiler = (Get-Command -Name $MakeNSIS -CommandType Application -ErrorAction Stop).Source
$Node = (Get-Command -Name node.exe -CommandType Application -ErrorAction Stop).Source
$Output = Join-Path $Root 'dist\signed-windows'
$Stage = Join-Path ([System.IO.Path]::GetTempPath()) ('heliu-' + [guid]::NewGuid().ToString('N'))
$Runner = Join-Path $PSHOME 'pwsh.exe'
foreach ($path in @($Root,$Stage,$Runner,$Signer)) {
  if ($path -match '["&|<>^%!$`]') { throw 'Use a staging path without shell metacharacters.' }
}
if (Test-Path -LiteralPath $Output) { throw 'Use a fresh output directory.' }
$protectedVariables = @('HELIU_INPUT_SHA256','HELIU_UNINSTALL_RECEIPT')
$before = @{}
foreach ($name in $protectedVariables) { $before[$name] = [Environment]::GetEnvironmentVariable($name) }
Push-Location -LiteralPath $Root
try {
  $env:HELIU_INPUT_SHA256 = $InputSha256.ToLowerInvariant()
  Invoke-CheckedTool $Node @('scripts/desktop-signing.mjs','check','windows')
  $version = (Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json).version
  New-Item -ItemType Directory -Path $Stage | Out-Null
  New-Item -ItemType Directory -Path $Output | Out-Null
  foreach ($arch in @('x64','arm64')) {
    $part = Join-Path $Stage $arch
    $zip = "Heliu-Windows-$arch.zip"
    $exe = Join-Path $Output "Heliu-Setup-Windows-$arch.exe"
    [System.IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $Root "dist\clients\$zip"),$part)
    $app = Join-Path $part 'Heliu'
    $binary = Join-Path $app 'Heliu.exe'
    if ((Get-Item -LiteralPath $binary).VersionInfo.ProductVersion -ne $version) { throw 'Wrong binary version.' }
    Add-VerifiedSignature $binary
    $deletes = [System.Collections.Generic.List[string]]::new()
    $folders = [System.Collections.Generic.List[string]]::new()
    foreach ($item in (Get-ChildItem -LiteralPath $app -Force -Recurse | Sort-Object FullName)) {
      $name = [System.IO.Path]::GetRelativePath($app,$item.FullName)
      if ($name -notmatch '^[a-zA-Z0-9_. /\\-]+$' -or $name.Contains('..') -or $item.LinkType) { throw 'Unsafe member name.' }
      $entry = '"$INSTDIR\' + $name + '"'
      if ($item.PSIsContainer) { $folders.Insert(0,'RMDir ' + $entry) } else { $deletes.Add('Delete ' + $entry) }
    }
    [System.IO.File]::WriteAllLines((Join-Path $part 'files.nsh'),[string[]]($deletes.ToArray()+$folders.ToArray()))
    $env:HELIU_UNINSTALL_RECEIPT = Join-Path $part 'signed.ok'
    Invoke-CheckedTool $Compiler @('/INPUTCHARSET','UTF8','/V2',"/DARCH=$arch","/DVERSION=$version",
      "/DSTAGE=$part","/DHELIU_OUTPUT=$exe","/DHELIU_RUNNER=$Runner","/DHELIU_SIGNER=$Signer",
      "/DHELIU_SCRIPT=$PSCommandPath","/DHELIU_CERT=$Thumbprint","/DHELIU_INPUT=$InputSha256",
      'clients\windows\installer.nsi')
    if (-not (Test-Path -LiteralPath $env:HELIU_UNINSTALL_RECEIPT)) { throw 'Uninstaller signature was not verified.' }
    Add-VerifiedSignature $exe
    [System.IO.Compression.ZipFile]::CreateFromDirectory($app,(Join-Path $Output $zip),
      [System.IO.Compression.CompressionLevel]::Optimal,$true)
  }
  Invoke-CheckedTool $Node @('scripts/desktop-signing.mjs','receipt','windows')
  Write-Host 'Windows setup, uninstaller and portable editions verified.'
} finally {
  Pop-Location
  foreach ($name in $protectedVariables) { [Environment]::SetEnvironmentVariable($name,$before[$name]) }
  if (Test-Path -LiteralPath $Stage) { Remove-Item -Recurse -Force -LiteralPath $Stage }
}
