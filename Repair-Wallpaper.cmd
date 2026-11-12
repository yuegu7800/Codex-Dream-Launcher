@echo off
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Wait-DragonSkinReady.ps1" -RepairOnly
if errorlevel 1 (
  echo Wallpaper repair failed. See logs\skin-handoff.log for details.
) else (
  echo Animated wallpaper is ready.
)
pause
