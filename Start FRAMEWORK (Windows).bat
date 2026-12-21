@echo off
setlocal EnableExtensions

rem Double-click to start the FRAMEWORK reader and open it in your browser.
rem Close this window (or press Ctrl+C) to stop the server.

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "PORT=8000"
set "URL=http://127.0.0.1:%PORT%"

rem Already running? Just open it.
netstat -ano | findstr /R /C:":%PORT% .*LISTENING" >nul 2>&1
if not errorlevel 1 (
    echo FRAMEWORK is already running on %URL%
    start "" "%URL%"
    exit /b 0
)

rem First run: create the virtualenv and install dependencies.
if not exist "%ROOT%\.venv\Scripts\python.exe" (
    call :find_python
    if errorlevel 1 (
        echo Python 3.10+ is required. Install it from https://www.python.org/downloads/
        echo Or via winget: winget install Python.Python.3.12
        pause
        exit /b 1
    )
    echo First run: setting up Python environment (one time)...
    %PY_CMD% -m venv "%ROOT%\.venv"
    if errorlevel 1 (
        echo Setup failed.
        pause
        exit /b 1
    )
    "%ROOT%\.venv\Scripts\pip.exe" install -r "%ROOT%\reader\requirements.txt"
    if errorlevel 1 (
        echo Setup failed.
        pause
        exit /b 1
    )
)

pushd "%ROOT%\reader" || (
    echo Could not open "%ROOT%\reader".
    pause
    exit /b 1
)

rem Open the browser once the server answers.
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i=0; $i -lt 300; $i++) { try { $null = Invoke-WebRequest -Uri '%URL%/' -UseBasicParsing -TimeoutSec 2; Start-Process '%URL%'; exit 0 } catch { if ($_.Exception.Response) { Start-Process '%URL%'; exit 0 }; Start-Sleep -Seconds 1 } }"

echo Starting FRAMEWORK on %URL%  (Ctrl+C or close this window to stop)
"%ROOT%\.venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port %PORT%
set "EXIT_CODE=%ERRORLEVEL%"
popd
if not "%EXIT_CODE%"=="0" pause
exit /b %EXIT_CODE%

:find_python
for %%P in ("python" "py -3.12" "py -3.11" "py -3.10" "py -3") do (
    %%~P -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
    if not errorlevel 1 (
        set "PY_CMD=%%~P"
        exit /b 0
    )
)
exit /b 1
