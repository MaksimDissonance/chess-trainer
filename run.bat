@echo off
chcp 65001 >nul
setlocal
set "ROOT=%~dp0"
cd /d "%ROOT%"

if not exist "%ROOT%.venv\Scripts\python.exe" (
  echo [Ошибка] Не найдено окружение Python: .venv\Scripts\python.exe
  echo Установите зависимости по разделу «Быстрый старт» в README.md.
  pause
  exit /b 1
)

if not exist "%ROOT%frontend\node_modules" (
  echo [Ошибка] Не найдены зависимости frontend: frontend\node_modules
  echo Выполните: cd frontend ^&^& npm install
  pause
  exit /b 1
)

powershell -NoProfile -Command "try { if ((Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8000/api/health' -TimeoutSec 1).StatusCode -eq 200) { exit 0 } } catch {}; exit 1"
if errorlevel 1 (
  echo Запускаю backend на http://127.0.0.1:8000 ...
  start "Шахматный тренер — backend" /D "%ROOT%backend" cmd /k "..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
) else (
  echo Backend уже запущен: http://127.0.0.1:8000
)

powershell -NoProfile -Command "try { if ((Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:5173/' -TimeoutSec 1).StatusCode -eq 200) { exit 0 } } catch {}; exit 1"
if errorlevel 1 (
  echo Запускаю frontend на http://127.0.0.1:5173 ...
  start "Шахматный тренер — frontend" /D "%ROOT%frontend" cmd /k "npm run dev -- --host 127.0.0.1 --port 5173 --strictPort"
) else (
  echo Frontend уже запущен: http://127.0.0.1:5173
)

echo Ожидаю готовности серверов...
powershell -NoProfile -Command "for ($i = 0; $i -lt 60; $i++) { try { $a = (Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8000/api/health' -TimeoutSec 1).StatusCode; $b = (Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:5173/' -TimeoutSec 1).StatusCode; if ($a -eq 200 -and $b -eq 200) { exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }; exit 1"
if errorlevel 1 (
  echo [Предупреждение] Серверы не ответили вовремя. Проверьте окна backend и frontend.
  pause
  exit /b 1
)

echo Готово: http://127.0.0.1:5173
start "" "http://127.0.0.1:5173/"
endlocal
