@echo off
setlocal DisableDelayedExpansion
set "ktGame="
set "ktVersion="
set "ktFailure=Installation failed"
set "ktArgument="
if "%~1"=="--uninstall" (
  set "ktFailure=Uninstallation failed"
  set "ktArgument=--uninstall"
)
if not exist "%~dp0version.txt" goto failure
set /p ktVersion=<"%~dp0version.txt"
for %%D in ("%~dp0.") do set "ktSearch=%%~fD"
for /l %%L in (1,1,5) do call :findGame
if not defined ktGame goto failure
for %%G in ("%ktGame%") do set "ktInstalledAt=%%~dpGresources\app"
if "%ktArgument%"=="--uninstall" if exist "%ktInstalledAt%\kinks-together-desktop\version.txt" set /p ktVersion=<"%ktInstalledAt%\kinks-together-desktop\version.txt"
set "ELECTRON_RUN_AS_NODE=1"
start "" /wait "%ktGame%" "%~dp0install.cjs" "%ktGame%" %ktArgument% >nul 2>&1
if errorlevel 1 goto failure
if "%ktArgument%"=="--uninstall" goto removed
echo Installed %ktVersion%. Restart game for effect.
echo Installed at: "%ktInstalledAt%"
pause >nul
exit /b 0

:removed
echo Removed %ktVersion%. Good to see you while it lasted.
pause >nul
exit /b 0

:failure
echo %ktFailure%
pause >nul
exit /b 1

:findGame
if defined ktGame exit /b
if exist "%ktSearch%\resources\app\electron.js" (
  for %%G in ("%ktSearch%\*kinky*dungeon*.exe") do if exist "%%~fG" set "ktGame=%%~fG"
)
for %%D in ("%ktSearch%\..") do set "ktSearch=%%~fD"
exit /b
