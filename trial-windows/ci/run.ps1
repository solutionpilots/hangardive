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

if ((Test-Path "$home_\disk\mode") -and $part -eq "ordinary") {
  $password = "Aa1!" + [guid]::NewGuid().ToString("N").Substring(0, 20)
  Write-Host "::add-mask::$password"
  Step "5-helfer.cmd" @("ja", $password, $password, "ja")

  if (Get-LocalUser hdtest -ErrorAction SilentlyContinue) {
    $secret = ConvertTo-SecureString $password -AsPlainText -Force
    $as = New-Object System.Management.Automation.PSCredential("$env:COMPUTERNAME\hdtest", $secret)
    function As-Hdtest($command, $answer, $minutes) {
      Set-Content "$kept\in.txt" $answer -Encoding Ascii
      try {
        $p = Start-Process cmd.exe -ArgumentList "/d", "/c", $command -WorkingDirectory $home_ -Credential $as -LoadUserProfile -PassThru `
          -RedirectStandardInput "$kept\in.txt" -RedirectStandardOutput "$kept\out.txt" -RedirectStandardError "$kept\err.txt"
        $null = $p.Handle
        if (-not $p.WaitForExit($minutes * 60000)) { Note "hdtest: nach $minutes Minuten nicht fertig"; & taskkill.exe /t /f /pid $p.Id | Out-Null }
        Note "hdtest: $command exit=$($p.ExitCode)"
      } catch { Note "hdtest: Start ging nicht: $($_.Exception.Message)" }
      Get-Content "$kept\out.txt", "$kept\err.txt" -Encoding UTF8 -ErrorAction SilentlyContinue | Write-Host
    }

    Open-Log "what hdtest may do in the trial's folder"
    As-Hdtest "echo x> x.txt" "" 1
    Note "hdtest_konnte_in_den_ordner_schreiben=$([int](Test-Path "$home_\x.txt"))"
    Close-Log

    Open-Log "6-ohne-rechte.cmd as hdtest"
    As-Hdtest ".\6-ohne-rechte.cmd" "ja" 18
    Keep
    Close-Log
  }

  Step "7-helfer-abbruch.cmd" @("ja")
}

# Step 9 twice: first the account is to stay, so the folder must stay and a second run must finish the work.
$journal = Get-Content "$home_\zustand.txt" -ErrorAction SilentlyContinue
$feature = @($journal | Where-Object { $_ -eq "feature-enable" }).Count -gt 0
if ($journal -match "^account$") {
  Step "9-zurueck.cmd" @("ja", "nein", $(if ($feature) { "ja" } else { "" }), "nein")
  Note "nach 9 mit Nein zum Konto: $(Left)"
}
$answers = @("ja")
if ($journal -match "^account$") { $answers += "ja" }
if ($feature) { $answers += "ja", "nein" }
Step "9-zurueck.cmd" $answers
Note "nach 9: $(Left)"

exit 0
