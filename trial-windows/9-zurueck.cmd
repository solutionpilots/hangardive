@echo off
rem Nimmt zurueck, was der Versuch angelegt hat. Als Administrator starten. Kann wiederholt werden.
"%~dp0bin\hdtrial.exe" zurueck
if errorlevel 1 (
  echo Noch nicht alles zurueckgenommen. Der Ordner bleibt. Siehe ANLEITUNG, dann diese Datei noch einmal.
  pause
  exit /b 1
)
rem Erst das Programm, mit Pruefung. Die Aufzeichnung geht zuletzt: bis dahin laesst sich 9 wiederholen.
set "H=%ProgramFiles%\hdtrial"
cd /d "%TEMP%"
rem Die Berichte zuerst: haelt ein Programm einen offen, bleibt alles, und 9 laesst sich wiederholen.
del /f /q "%H%\ergebnis.txt" "%H%\roh.txt" 2>nul
for %%F in (ergebnis.txt roh.txt) do if exist "%H%\%%F" (echo %%F ist gerade geoeffnet. Der Ordner bleibt. Schliessen, dann diese Datei noch einmal. & pause & exit /b 1)
del /f /q "%H%\bin\hdtrial.exe"
if exist "%H%\bin\hdtrial.exe" (
  echo Das Programm liess sich nicht loeschen. Der Ordner bleibt. Diese Datei noch einmal starten.
  pause
  exit /b 1
)
rem Die Datei liegt selbst im Ordner: alles Weitere steht in einer Zeile.
(goto) 2>nul & del /f /q "%H%\zustand.txt" "%H%\9-zurueck.cmd" 2>nul & rmdir "%H%\bin" & rmdir "%H%" & (if exist "%H%" (echo Im Ordner liegt noch etwas, das nicht vom Versuch ist. Er bleibt.) else (echo Der Versuchsordner ist geloescht.)) & pause
