@echo off
title keypro dev server
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist ".env.local" copy ".env.example" ".env.local" >nul
rem Install packages on first run, and again whenever package.json changes.
set NEED_INSTALL=0
if not exist "node_modules" set NEED_INSTALL=1
if exist "node_modules" if not exist "node_modules\.package.json.stamp" set NEED_INSTALL=1
if exist "node_modules\.package.json.stamp" (
  fc /b package.json "node_modules\.package.json.stamp" >nul 2>nul || set NEED_INSTALL=1
)
if "%NEED_INSTALL%"=="1" (
  echo Installing packages - takes a few minutes the first time...
  call npm install || (echo npm install failed. & pause & exit /b 1)
  copy /y package.json "node_modules\.package.json.stamp" >nul
)
start "" cmd /c "timeout /t 12 >nul & start http://localhost:3000"
call npm run dev
pause
