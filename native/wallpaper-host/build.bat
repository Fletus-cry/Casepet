@echo off
setlocal
set "CXX=D:\msys64\ucrt64\bin\g++.exe"
if not exist "%CXX%" set "CXX=g++"
"%CXX%" -std=c++17 -O2 -municode -mwindows -static -static-libgcc -static-libstdc++ ^
  "%~dp0main.cpp" -o "%~dp0..\..\resources\casepet-wallpaper.exe" ^
  -lgdiplus -lole32 -luuid -lws2_32 -lshlwapi -luser32 -lgdi32 -ladvapi32 -lshell32 -lbcrypt -loleaut32 -lcomdlg32
if errorlevel 1 exit /b 1
echo Built resources\casepet-wallpaper.exe
