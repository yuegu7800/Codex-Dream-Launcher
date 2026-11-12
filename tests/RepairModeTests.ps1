param([Parameter(Mandatory=$true)][string]$AppRoot)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$fixture = Join-Path $root ('.local\repair-' + [guid]::NewGuid().ToString('N'))
foreach ($dir in @('scripts','engine\scripts','engine\runtime\node','logs','state')) {
  [void][IO.Directory]::CreateDirectory((Join-Path $fixture $dir))
}
Copy-Item (Join-Path $root 'scripts\Wait-DragonSkinReady.ps1') (Join-Path $fixture 'scripts')
Copy-Item (Join-Path $AppRoot 'DragonCodexBoot.exe') $fixture
[IO.File]::WriteAllText((Join-Path $fixture 'engine\runtime\node\node.exe'), 'test-only; never executed')
[IO.File]::WriteAllText((Join-Path $fixture 'engine\scripts\theme-windows.ps1'), '')
# The real coordinator runs in a child with isolated collaborators. Every
# launch route is a tripwire, including the catch/fallback path.
$stub = @'
function Enter-DreamSkinOperationLock { param($TimeoutMilliseconds) return $null }
function Exit-DreamSkinOperationLock { param($Mutex) }
function Read-DreamSkinState { param($Path) return [pscustomobject]@{port=12345;browserId=([IO.File]::ReadAllText((Join-Path $root 'browser-id')))} }
function Assert-DreamSkinPort { param($Port) }
function Get-DreamSkinCodexInstall { return [pscustomobject]@{Executable='fixture.exe';AppUserModelId='Fixture!App'} }
function Get-DreamSkinRegisteredCodexInstalls { Get-DreamSkinCodexInstall }
function Test-QuickEndpoint { param($Port) return [IO.File]::Exists((Join-Path $root 'verified')) }
function Get-StartupVerifiedIdentity { param($Port,$Codex) return [pscustomobject]@{BrowserId='fixture-browser'} }
function Get-DreamSkinCodexProcesses { param($Codex) return @() }
function Set-DreamSkinPaused { param($Paused,$StateRoot) [IO.File]::WriteAllText((Join-Path $root 'pause-touched'),'yes') }
function Get-DreamSkinSha256Hash { param($LiteralPath) return 'f8d162c0641dcee512132f3bcf8a68169c7ecb852efd8e1a46c9fec5a0f469ed' }
function Get-DreamSkinValidatedNodeRuntime { param($Path) throw 'fixture-runtime-rejected' }
function Start-DreamSkinCodexDirect { param($Codex,$Arguments) [IO.File]::WriteAllText((Join-Path $root 'unexpected-launch'),'direct'); throw 'Unexpected direct launch' }
function Start-Process { param($FilePath,$ArgumentList) [IO.File]::WriteAllText((Join-Path $root 'unexpected-launch'),'fallback'); throw 'Unexpected fallback launch' }
'@
[IO.File]::WriteAllText((Join-Path $fixture 'engine\scripts\common-windows.ps1'), $stub)
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
[IO.File]::WriteAllText((Join-Path $fixture 'browser-id'),'fixture-browser')
foreach ($verified in @($false,$true)) {
  if ($verified) { [IO.File]::WriteAllText((Join-Path $fixture 'verified'),'yes') }
  & $powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $fixture 'scripts\Wait-DragonSkinReady.ps1') -RepairOnly
  if ($LASTEXITCODE -ne 1) { throw 'Expected isolated repair failure' }
  $failure = [IO.File]::ReadAllText((Join-Path $fixture 'state\skin-ready.flag.failed'))
  $expected = if ($verified) { 'fixture-runtime-rejected' } else { 'No verified wallpaper session' }
  if (!$failure.Contains($expected)) { throw "Wrong repair failure: $failure" }
  if (Test-Path (Join-Path $fixture 'unexpected-launch')) { throw 'Repair launched a client' }
  if (!$verified -and (Test-Path (Join-Path $fixture 'pause-touched'))) { throw 'Unverified repair changed pause state' }
}
# A recycled port belonging to a different official session is not the session
# recorded by the installation. Repair must leave it untouched as well.
Remove-Item -LiteralPath (Join-Path $fixture 'pause-touched') -ErrorAction SilentlyContinue
[IO.File]::WriteAllText((Join-Path $fixture 'browser-id'),'old-browser')
& $powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $fixture 'scripts\Wait-DragonSkinReady.ps1') -RepairOnly
if ($LASTEXITCODE -ne 1 -or
    !([IO.File]::ReadAllText((Join-Path $fixture 'state\skin-ready.flag.failed'))).Contains('No verified wallpaper session') -or
    (Test-Path (Join-Path $fixture 'pause-touched')) -or
    (Test-Path (Join-Path $fixture 'unexpected-launch'))) { throw 'Repair accepted a different browser session' }
$tokens=$null; $errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $root 'scripts\Wait-DragonSkinReady.ps1'),[ref]$tokens,[ref]$errors)
$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Write-HandoffLog'},$true)
. ([scriptblock]::Create($fn.Extent.Text))
$log=Join-Path $fixture 'logs\encoding.log'
$clock=[Diagnostics.Stopwatch]::StartNew()
[IO.File]::WriteAllText($log, ('x' * 1MB))
Write-HandoffLog ([string][char]0x58C1 + [char]0x7EB8)
if (([IO.FileInfo]($log+'.previous')).Length -ne 1MB) { throw 'Log rotation lost previous content' }
$strictUtf8=[Text.UTF8Encoding]::new($false,$true)
$decoded=$strictUtf8.GetString([IO.File]::ReadAllBytes($log))
if (!$decoded.Contains([string][char]0x58C1 + [char]0x7EB8)) { throw 'Unicode log text corrupted' }
'PASS: repair rejects unknown sessions, never activates a window even after failure; UTF-8 and log rotation verified.'
