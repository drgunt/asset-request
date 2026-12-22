@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules call npm install
echo.
echo เปิดเบราว์เซอร์ไปที่ http://localhost:5193  (ปิดโปรแกรมด้วย Ctrl+C)
echo.
call npm run dev
pause
