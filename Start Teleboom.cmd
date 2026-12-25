@echo off
setlocal
cd /d "%~dp0"
rem Keep the home address on 4173 even if .env.local sets PORT for development.
set PORT=4173
if not exist dist\index.html (
  call npm run build
  if errorlevel 1 goto failed
)
call npm run home
if not errorlevel 1 exit /b 0
:failed
echo Teleboom could not start. Check the message above.
pause
exit /b 1
