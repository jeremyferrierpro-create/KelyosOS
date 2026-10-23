@echo off
chcp 65001 > nul
title ARIA - AI Operating System

echo.
echo ======================================================================
echo   Demarrage d'ARIA - Copilote d'Agence Web et AGI Personnelle
echo ======================================================================
echo.

cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERREUR] Node.js n'est pas installe ou non present dans le PATH.
    echo Veuillez installer Node.js v20+ depuis https://nodejs.org/
    pause
    exit /b 1
)

npx tsx scripts/launch.ts
if %errorlevel% neq 0 (
    echo.
    echo [ATTENTION] Le lanceur s'est arrete avec une erreur.
    pause
)
