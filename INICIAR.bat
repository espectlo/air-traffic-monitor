@echo off
chcp 65001 >nul
title Air Traffic Monitor - Servidor local
cd /d "%~dp0"

rem Busca Python 3 (lanzador "py" o "python") y arranca el servidor con datos reales.
py -3 --version >nul 2>nul
if %errorlevel%==0 (
  py -3 servidor.py
  goto :fin
)
python --version >nul 2>nul
if %errorlevel%==0 (
  python servidor.py
  goto :fin
)

echo.
echo   No se encontro Python 3 en este equipo.
echo   Se abrira la aplicacion en MODO SIMULACION.
echo.
echo   Para ver trafico aereo REAL instale Python desde https://www.python.org/downloads/
echo   (marque "Add python.exe to PATH") y vuelva a ejecutar INICIAR.bat
echo.
start "" "%~dp0index.html"
pause

:fin
