@echo off
chcp 65001 > nul
setlocal EnableExtensions
title KELYOS
set "ROOT=%~dp0"

rem --- Repertoire de travail : toujours la racine du depot, quel que soit le
rem --- mode de lancement (double-clic, "Executer dans", ligne de commande).
cd /d "%ROOT%" || (
    echo [ERREUR] Repertoire inaccessible : %ROOT%
    pause
    exit /b 1
)

rem --- Identite visuelle : rendu raster reel du logo public\logo.png. Le script
rem --- sort TOUJOURS en code 0 (repli texte propre si terminal non ANSI 24-bit ou
rem --- logo absent) ; il n'est jamais fatal au lancement. L'experience complete
rem --- (banniere KELYOS + progression + resume) est portee par scripts\launch.ts.
set "KELYOS_LOGO=%ROOT%public\logo.png"
set "KELYOS_LOGO_PS=%ROOT%scripts\render-logo.ps1"
if exist "%KELYOS_LOGO%" if exist "%KELYOS_LOGO_PS%" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%KELYOS_LOGO_PS%" -LogoPath "%KELYOS_LOGO%"
)

rem --- Node.js requis (v20+) ---
where node >nul 2>nul
if errorlevel 1 (
    echo [ERREUR] Node.js n'est pas installe ou absent du PATH.
    echo          Installez Node.js v20+ depuis https://nodejs.org/
    pause
    exit /b 1
)

rem --- Dependances : node_modules present, sinon npm install ---
if not exist "%ROOT%node_modules\" (
    echo [INFO] Dependances non installees. Execution de npm install...
    call npm install
    if errorlevel 1 (
        echo.
        echo [ERREUR] L'installation des dependances a echoue.
        pause
        exit /b 1
    )
)

rem --- Lanceur : binaire tsx LOCAL direct (evite npx/npx.cmd), repli npm run launch.
rem --- launch.ts detecte un serveur KelyOS deja actif (verrou de projet Next 16) et
rem --- le reelance sinon, en une seule instance.
echo [INFO] Lancement de KelyOS via scripts\launch.ts ...
echo.
if exist "%ROOT%node_modules\.bin\tsx.cmd" (
    call "%ROOT%node_modules\.bin\tsx.cmd" scripts\launch.ts
) else (
    call npm run launch
)
set "KELYOS_EXIT=%ERRORLEVEL%"

if not "%KELYOS_EXIT%"=="0" (
    echo.
    echo [ATTENTION] Le lanceur s'est arrete avec une erreur ^(code %KELYOS_EXIT%^).
    pause
)

endlocal
exit /b %KELYOS_EXIT%
