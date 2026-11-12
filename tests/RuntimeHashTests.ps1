param([switch]$RestrictedChild)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (!$RestrictedChild) {
  $savedModulePath = $env:PSModulePath
  try {
    $env:PSModulePath = ''
    $windowsPowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    & $windowsPowerShell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath -RestrictedChild
    if ($LASTEXITCODE -ne 0) { throw 'Restricted PowerShell hash test failed' }
  } finally { $env:PSModulePath = $savedModulePath }
  return
}
$PSModuleAutoLoadingPreference = 'None'
Remove-Module Microsoft.PowerShell.Utility -Force -ErrorAction SilentlyContinue
if (Get-Command Get-FileHash -ErrorAction SilentlyContinue) { throw 'Fixture must not provide Get-FileHash' }
. (Join-Path $root 'engine\scripts\common-windows.ps1')
$testDir = Join-Path $root ('.local\hash-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($testDir)
$testFile = Join-Path $testDir 'hash.bin'
try {
  [IO.File]::WriteAllBytes($testFile, [Text.Encoding]::ASCII.GetBytes('abc'))
  $expected = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  if ((Get-DreamSkinSha256Hash $testFile) -cne $expected) { throw 'Known SHA-256 vector mismatch' }
  [IO.File]::WriteAllBytes($testFile, [Text.Encoding]::ASCII.GetBytes('abd'))
  if ((Get-DreamSkinSha256Hash $testFile) -ceq $expected) { throw 'Modified content accepted' }
  [IO.File]::Delete($testFile)
  $rejected = $false
  try { Get-DreamSkinSha256Hash $testFile | Out-Null } catch { $rejected = $true }
  if (!$rejected) { throw 'Missing file accepted' }
  # Open exclusively after hashing to prove the stream was released.
  $handle = [IO.File]::Open($testFile, [IO.FileMode]::Create, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
  $handle.Dispose()
  'PASS: SHA-256 works without module autoload; changed/missing files rejected, stream released.'
} finally {
  if ([IO.File]::Exists($testFile)) { [IO.File]::Delete($testFile) }
  [IO.Directory]::Delete($testDir)
}
