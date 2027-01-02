@echo off
rem Nimmt zurueck, was der Versuch angelegt hat. Als Administrator starten. Kann wiederholt werden.
"%~dp0bin\hdtrial.exe" zurueck
if errorlevel 1 (
  echo Noch nicht alles zurueckgenommen. Der Ordner bleibt. Diese Datei noch einmal starten.
  pause
  exit /b 1
)
cd /d "%TEMP%"
rem Die Datei liegt selbst im Ordner: alles Weitere steht in einer Zeile.
(goto) 2>nul & rmdir /s /q "%ProgramFiles%\hdtrial" & echo Der Versuchsordner ist geloescht. & pause
