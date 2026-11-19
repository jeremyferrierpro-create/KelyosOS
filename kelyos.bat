@echo off
rem KELYOS — point d'entree. Délègue au lanceur masqué (zéro fenêtre console) :
rem scripts\kelyos-launch.vbs lance node + tsx scripts\launch.ts en mode
rem totalement caché ; launch.ts démarre Next.js (:3777), les migrations et
rem les sidecars vocaux (:8080 llama-server, :3778 bridge) puis ouvre le
rem navigateur sur Kelyos — le Boot cinématique intégré EST le lanceur.
rem Journal : logs\ (via launch.ts).
wscript.exe //nologo "%~dp0scripts\kelyos-launch.vbs"
exit /b 0
