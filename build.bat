@echo off
setlocal
cd /d "%~dp0"

call npm --prefix frontend install --no-audit --no-fund
if errorlevel 1 goto :fail

call npm --prefix frontend run build
if errorlevel 1 goto :fail

pyinstaller build.spec
if errorlevel 1 goto :fail

echo.
echo Done: dist\InvestGame.exe
exit /b 0

:fail
echo.
echo The build was aborted due to an error.
exit /b 1