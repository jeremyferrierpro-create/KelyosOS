@echo off
chcp 65001 > nul
title KelyOS - AI Operating System

echo.
echo ======================================================================
echo   Demarrage de Kelyos - Copilote d'Agence Web et AGI Personnelle
echo ======================================================================
echo.

cd /d "%~dp0"

rem --- Identite KelyOS : rendu raster reel du logo, reversible, sans dependance externe ---
rem scripts\render-logo.ps1 charge public\logo.png via System.Drawing (bibliotheque
rem systeme deja presente) et l'affiche dans la console avec les sequences ANSI 24-bit +
rem blocs demi-caractere. Aucune dependance externe n'est installee, aucune visionneuse
rem ni fenetre n'est ouverte. Si le terminal ne gere pas l'ANSI 24-bit, ou si le logo ou
rem le script est absent, on retombe proprement sur une banniere textuelle. Le rendu
rem n'est JAMAIS fatal au lancement (le script sort toujours en code 0). Chemins robustes
rem fondes sur le repertoire du script (%~dp0), gerant les espaces.
set "KELYOS_LOGO=%~dp0public\logo.png"
set "KELYOS_LOGO_PS=%~dp0scripts\render-logo.ps1"
if exist "%KELYOS_LOGO%" if exist "%KELYOS_LOGO_PS%" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%KELYOS_LOGO_PS%" -LogoPath "%KELYOS_LOGO%"
    if errorlevel 1 echo   [ KelyOS ] Logo : %KELYOS_LOGO%
) else (
    echo   [ KelyOS ] Banniere textuelle ^(public\logo.png ou scripts\render-logo.ps1 absent^) - lancement poursuit.
)
echo.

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
