@echo off
rem Builds the C++ core as an x64 sakura_core.dll, then the .NET window app.
rem Needs a Visual Studio Developer Command Prompt (cl.exe) and the .NET 8 SDK.
setlocal
cd /d "%~dp0"

rem The app is x64, so the DLL must be x64 too. A plain Developer Command Prompt
rem makes x86 code; switch to the x64 tools when they are installed.
if /i not "%VSCMD_ARG_TGT_ARCH%"=="x64" (
  if exist "%VCINSTALLDIR%Auxiliary\Build\vcvars64.bat" (
    call "%VCINSTALLDIR%Auxiliary\Build\vcvars64.bat" >nul
  ) else (
    echo Run this from the "x64 Native Tools Command Prompt for VS".
    exit /b 1
  )
)

if not exist core\bin mkdir core\bin
rem /MT links the C runtime inside the DLL, so it needs no VC++ redistributable.
cl /nologo /std:c++17 /utf-8 /EHsc /O2 /W4 /MT /LD /DSAKURA_BUILD_DLL /D_CRT_SECURE_NO_WARNINGS /Icore /Icore\include ^
   core\CoreApi.cpp ^
   core\sakura\Archive.cpp ^
   core\sakura\Catalog.cpp ^
   core\sakura\History.cpp ^
   core\sakura\Install.cpp ^
   core\sakura\Json.cpp ^
   core\sakura\Loader.cpp ^
   core\sakura\Updates.cpp ^
   /Fe:core\bin\sakura_core.dll /Fo:core\bin\
if errorlevel 1 exit /b 1

dotnet build app\Sakura.Client.csproj -c Release
if errorlevel 1 exit /b 1

echo.
echo Built:
echo   core\bin\sakura_core.dll
echo   app\bin\Release\net8.0-windows\SakuraBedrockClient.exe
