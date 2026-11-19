@echo off
setlocal
rem Git Bash puts /usr/bin/link.exe ahead of MSVC's linker, so cargo must run
rem from a shell that owns the MSVC environment.
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "VSDIR="
if exist "%VSWHERE%" for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSDIR=%%i"
if not defined VSDIR goto :no_vs
if not exist "%VSDIR%\VC\Auxiliary\Build\vcvars64.bat" goto :no_vs
call "%VSDIR%\VC\Auxiliary\Build\vcvars64.bat" >nul
cargo %*
exit /b %errorlevel%

:no_vs
echo [cargo-msvc] vcvars64.bat not found. Install Visual Studio 2022 C++ build tools.
exit /b 1
