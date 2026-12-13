@echo off
rem Startet den automatischen Galerie-Upload. Fenster offen lassen (minimieren ist ok).
rem Autostart: Win+R -> shell:startup -> Verknuepfung zu dieser Datei hineinlegen.
cd /d "%~dp0"
title Galerie-Upload
set "EXPORT=%USERPROFILE%\iCloud\iCloudDrive\Galerie-Export"
where py >nul 2>nul
if %errorlevel%==0 (
  py galerie_upload.py --wurzel "%EXPORT%" %*
) else (
  python galerie_upload.py --wurzel "%EXPORT%" %*
)
pause
