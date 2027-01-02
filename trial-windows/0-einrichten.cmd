@echo off
rem Legt den Versuchsordner unter "Programme" an, in den nur Administratoren schreiben koennen, und baut dort.
rem Installiert und laedt nichts. Als Administrator starten.
setlocal
set "H=%ProgramFiles%\hdtrial"
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
fltmc >nul 2>&1
if errorlevel 1 (echo Bitte mit der rechten Maustaste und "Als Administrator ausfuehren". & pause & exit /b 1)
if exist "%H%" (echo Den Ordner "%H%" gibt es schon. Nichts geaendert. Siehe ANLEITUNG, "Wenn etwas nicht geht". & pause & exit /b 1)
sc query hdtrial-helper >nul 2>&1
if not errorlevel 1 (echo Einen Dienst hdtrial-helper gibt es schon. Nichts geaendert. & pause & exit /b 1)
net user hdtest >nul 2>&1
if not errorlevel 1 (echo Ein Konto hdtest gibt es schon. Nichts geaendert. & pause & exit /b 1)
if not exist "%CSC%" (echo Der Compiler von Windows fehlt. & pause & exit /b 1)
set "A="
set /p "A=Den Ordner %H% anlegen und dort das Programm bauen? (ja/nein) "
if /i not "%A%"=="ja" exit /b 1
mkdir "%H%" || (echo Anlegen ging nicht. & pause & exit /b 1)
mkdir "%H%\src" "%H%\config" "%H%\bin" || goto fail
copy /y "%~dp0src\*.cs" "%H%\src\" >nul || goto fail
copy /y "%~dp0config\*.json" "%H%\config\" >nul || goto fail
copy /y /b "%~dp0seed.iso" "%H%\" >nul || goto fail
copy /y "%~dp0*.cmd" "%H%\" >nul || goto fail
copy /y "%~dp0ANLEITUNG.md" "%H%\" >nul || goto fail
"%CSC%" /nologo /platform:x64 /codepage:65001 /warn:4 /out:"%H%\bin\hdtrial.exe" /r:System.dll /r:System.Core.dll /r:System.ServiceProcess.dll /r:System.Management.dll /resource:"%H%\config\vm-uefi.json",vm-uefi.json /resource:"%H%\config\vm-kernel.json",vm-kernel.json "%H%\src\*.cs" || goto fail
"%H%\bin\hdtrial.exe" selbsttest || goto fail
"%H%\bin\hdtrial.exe" anfang || goto fail
echo.
echo Fertig. Ab jetzt die Dateien in "%H%" benutzen.
pause
exit /b 0
:fail
echo Das ging nicht. Bitte ein Bild von diesem Fenster schicken.
rmdir /s /q "%H%"
pause
exit /b 1
