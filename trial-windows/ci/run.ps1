# Runs the trial as a person would, with the same .cmd files, and answers their questions. GitHub's runner is a
# Windows Server on which we are an administrator: not Windows 11 Home. Ends with 0 whatever it finds.
# Both series of twenty starts do not fit into one job, so TRIAL_PART says which: "admin" (step 4) or "ordinary"
# (steps 5 to 7).
$ErrorActionPreference = 'Continue'
$part = $env:TRIAL_PART
$source = (Resolve-Path "$PSScriptRoot\..").Path
$home_ = "$env:ProgramFiles\hdtrial"
$kept = "$env:RUNNER_TEMP\hdtrial"
New-Item -ItemType Directory -Force $kept | Out-Null

function Open-Log($name) { Write-Host "::group::$name" }
function Close-Log { Write-Host "::endgroup::" }
function Note($text) { Write-Host $text; Add-Content "$kept\runner.txt" $text }

# The result files are copied aside after every step: step 9 deletes them, and a step may hang.
function Keep {
  Copy-Item "$home_\ergebnis.txt" "$kept\ergebnis-admin.txt" -ErrorAction SilentlyContinue
  Copy-Item "$home_\roh.txt" "$kept\roh-admin.txt" -ErrorAction SilentlyContinue
  Copy-Item "C:\Users\hdtest\hdtrial-ergebnis\ergebnis.txt" "$kept\ergebnis-hdtest.txt" -ErrorAction SilentlyContinue
  Copy-Item "C:\Users\hdtest\hdtrial-ergebnis\roh.txt" "$kept\roh-hdtest.txt" -ErrorAction SilentlyContinue
}

function Step($file, [string[]]$answers) {
  Open-Log $file
  Push-Location $home_
  $answers | & cmd.exe /d /c ".\$file"
  Note "$file exit=$LASTEXITCODE"
  Pop-Location
  Keep
  Close-Log
}

function Left {
  $service = [int][bool](Get-Service hdtrial-helper -ErrorAction SilentlyContinue)
  $account = [int][bool](Get-LocalUser hdtest -ErrorAction SilentlyContinue)
  "dienst=$service konto=$account ordner=$([int](Test-Path $home_)) vm_funktion=$((Get-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform).State)"
}

Open-Log "the runner"
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
Note "runner=$((Get-CimInstance Win32_OperatingSystem).Caption) cpu_virtualisierung=$($cpu.VirtualizationFirmwareEnabled) slat=$($cpu.SecondLevelAddressTranslationExtensions) hypervisor=$((Get-CimInstance Win32_ComputerSystem).HypervisorPresent)"
Get-Service vmcompute, vmms -ErrorAction SilentlyContinue | Format-Table Name, Status, StartType | Out-String | Write-Host
Note "vorher $(Left)"
Close-Log

Open-Log "0-einrichten.cmd"
Push-Location $source
"ja" | & cmd.exe /d /c ".\0-einrichten.cmd"
Note "0-einrichten.cmd exit=$LASTEXITCODE"
"ja" | & cmd.exe /d /c ".\0-einrichten.cmd"
Note "0-einrichten.cmd ein zweites Mal (muss ablehnen) exit=$LASTEXITCODE"
Pop-Location
Keep
Close-Log
if (-not (Test-Path "$home_\bin\hdtrial.exe")) { Note "das Programm ist nicht gebaut"; exit 0 }

Step "1-pruefen.cmd" @("")
Step "2-windows-funktion.cmd" @("ja", "nein")
Step "3-platte.cmd" @("ja", "ja")

if (Test-Path "$home_\disk\mode") {
  if ($part -eq "admin") { Step "4-versuch.cmd" @("ja") }
}

function New-Password {
  $password = "Aa1!" + [guid]::NewGuid().ToString("N").Substring(0, 20)
  Write-Host "::add-mask::$password"
  $password
}

function Credential-Of($name, $password) {
  New-Object System.Management.Automation.PSCredential("$env:COMPUTERNAME\$name", (ConvertTo-SecureString $password -AsPlainText -Force))
}

# Runs a program as another account and returns what it printed.
function As($who, $program, $arguments, $folder, $answer, $minutes) {
  Set-Content "$kept\in.txt" $answer -Encoding Ascii
  try {
    $p = Start-Process $program -ArgumentList $arguments -WorkingDirectory $folder -Credential $who -LoadUserProfile -PassThru `
      -RedirectStandardInput "$kept\in.txt" -RedirectStandardOutput "$kept\out.txt" -RedirectStandardError "$kept\err.txt"
    $null = $p.Handle
    if (-not $p.WaitForExit($minutes * 60000)) { Note "nach $minutes Minuten nicht fertig"; & taskkill.exe /t /f /pid $p.Id | Out-Null }
  } catch { Note "Start als anderes Konto ging nicht: $($_.Exception.Message)" }
  Get-Content "$kept\out.txt", "$kept\err.txt" -Encoding UTF8 -ErrorAction SilentlyContinue
}

# Asks the helper for a sign of life, the way the program opens the connection. A file, because Windows takes only a
# short command line when it starts a program as another account.
$probe = "$env:PUBLIC\hdprobe.ps1"
Set-Content $probe -Encoding Ascii -Value @'
$ProgressPreference = "SilentlyContinue"
try {
  $p = New-Object System.IO.Pipes.NamedPipeClientStream(".", "hdtrial-helper", [System.IO.Pipes.PipeAccessRights]::ReadWrite,
    [System.IO.Pipes.PipeOptions]::None, [System.Security.Principal.TokenImpersonationLevel]::Identification, [System.IO.HandleInheritability]::None)
  $p.Connect(20000)
  $ask = [Text.Encoding]::ASCII.GetBytes("ping`n")
  $p.Write($ask, 0, $ask.Length)
  "antwort=" + (New-Object System.IO.StreamReader($p)).ReadLine()
  $p.Dispose()
} catch { "abgelehnt=" + $_.Exception.GetBaseException().GetType().Name }
'@

function Ask-Helper($name, $who) {
  $said = As $who "powershell.exe" @("-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", $probe) $env:SystemRoot "" 2
  Note "helfer gefragt als ${name}: $(@($said | Where-Object { $_ -match '^(antwort|abgelehnt)=' }) -join ' ')"
}

if ((Test-Path "$home_\disk\mode") -and $part -eq "ordinary") {
  $password = New-Password
  Step "5-helfer.cmd" @("ja", $password, $password, "ja")

  if (Get-LocalUser hdtest -ErrorAction SilentlyContinue) {
    $as = Credential-Of "hdtest" $password

    # Step 5 again: nothing to ask while the helper runs, and a question before a stopped one is started.
    Step "5-helfer.cmd" @("")
    & sc.exe stop hdtrial-helper | Out-Null
    (Get-Service hdtrial-helper).WaitForStatus("Stopped", "00:00:30")
    Step "5-helfer.cmd" @("ja")

    Open-Log "the helper and a second standard account"
    $other = New-Password
    New-LocalUser hdtest2 -Password (ConvertTo-SecureString $other -AsPlainText -Force) | Out-Null
    Add-LocalGroupMember -SID "S-1-5-32-545" -Member hdtest2
    Ask-Helper "hdtest" $as
    Ask-Helper "hdtest2" (Credential-Of "hdtest2" $other)
    Remove-LocalUser hdtest2
    Close-Log

    Open-Log "what hdtest may do in the trial's folder"
    $null = As $as "cmd.exe" @("/d", "/c", "echo x> x.txt") $home_ "" 1
    Note "hdtest_konnte_in_den_ordner_schreiben=$([int](Test-Path "$home_\x.txt"))"
    Close-Log

    Open-Log "6-ohne-rechte.cmd as hdtest"
    As $as "cmd.exe" @("/d", "/c", ".\6-ohne-rechte.cmd") $home_ "ja" 18 | Write-Host
    Keep
    Close-Log
  }

  Step "7-helfer-abbruch.cmd" @("ja")
}

# Step 9 without a journal, and with a torn one: it must change nothing and delete nothing.
function Everything { "$(Left) " + (@(Get-ChildItem $home_ -Recurse -Force | Where-Object { $_.Name -notin "ergebnis.txt", "roh.txt" } | ForEach-Object FullName) -join "|") }
Copy-Item "$home_\zustand.txt" "$kept\zustand.sicher"
foreach ($case in "ohne", "mit abgerissener") {
  if ($case -eq "ohne") { Remove-Item "$home_\zustand.txt" } else { [IO.File]::AppendAllText("$home_\zustand.txt", "acc") }
  $before = Everything
  Step "9-zurueck.cmd" @("ja", "ja", "ja", "ja")
  Note "9 $case Aufzeichnung: unveraendert=$([int]($before -eq (Everything))) $(Left)"
  Copy-Item "$kept\zustand.sicher" "$home_\zustand.txt" -Force
}

$journal = Get-Content "$home_\zustand.txt" -ErrorAction SilentlyContinue
$feature = @($journal | Where-Object { $_ -eq "feature-enable" }).Count -gt 0
if ($journal -match "^account$") {
  # While hdtest is signed in its account stays.
  $signedIn = Start-Process cmd.exe -ArgumentList "/d", "/c", "ping -n 600 127.0.0.1" -WorkingDirectory $env:SystemRoot -Credential (Credential-Of "hdtest" $password) `
    -LoadUserProfile -PassThru -RedirectStandardOutput "$kept\ping.txt"
  Step "9-zurueck.cmd" @("ja", "ja", $(if ($feature) { "ja" } else { "" }), "nein")
  Note "nach 9 mit angemeldetem hdtest: $(Left)"
  & taskkill.exe /t /f /pid $signedIn.Id | Out-Null

  # Then with "no" to the account: the folder stays, and one more run finishes the work.
  Step "9-zurueck.cmd" @("ja", "nein", $(if ($feature) { "ja" } else { "" }), "nein")
  Note "nach 9 mit Nein zum Konto: $(Left)"
}
# A report that a program holds open: the folder keeps what another run needs. The program can still write to it.
if ($part -eq "admin") {
  $held = [IO.File]::Open("$home_\ergebnis.txt", "Open", "Read", "ReadWrite")
  Step "9-zurueck.cmd" @("ja")
  $held.Close()
  Note "9 mit offenem Bericht: programm=$([int](Test-Path "$home_\bin\hdtrial.exe")) aufzeichnung=$([int](Test-Path "$home_\zustand.txt")) skript=$([int](Test-Path "$home_\9-zurueck.cmd"))"
}
$answers = @("ja")
if ($journal -match "^account$") { $answers += "ja" }
if ($feature) { $answers += "ja", "nein" }
Step "9-zurueck.cmd" $answers
Note "nach 9: $(Left)"

exit 0
