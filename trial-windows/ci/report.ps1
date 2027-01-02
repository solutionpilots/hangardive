# Puts what the trial found into the run's summary and log. The runner's raw text goes into the log only.
$kept = "$env:RUNNER_TEMP\hdtrial"
New-Item -ItemType Directory -Force $kept | Out-Null
# What is there now, if the trial step was cut off before it could copy it.
foreach ($pair in @{ "ergebnis-admin.txt" = "$env:ProgramFiles\hdtrial\ergebnis.txt"; "roh-admin.txt" = "$env:ProgramFiles\hdtrial\roh.txt";
    "ergebnis-hdtest.txt" = "C:\Users\hdtest\hdtrial-ergebnis\ergebnis.txt"; "roh-hdtest.txt" = "C:\Users\hdtest\hdtrial-ergebnis\roh.txt" }.GetEnumerator()) {
  Copy-Item $pair.Value "$kept\$($pair.Key)" -ErrorAction SilentlyContinue
}
$summary = @("## Windows trial, part $env:TRIAL_PART, on $env:ImageOS (Windows Server, administrator): not Windows 11 Home")
foreach ($name in "runner.txt", "ergebnis-admin.txt", "ergebnis-hdtest.txt") {
  if (-not (Test-Path "$kept\$name")) { continue }
  $summary += "### $name"
  $summary += '```'
  $summary += @(Get-Content "$kept\$name" -Encoding UTF8)
  $summary += '```'
}
$summary | Add-Content $env:GITHUB_STEP_SUMMARY -Encoding UTF8
$summary | ForEach-Object { Write-Host $_ }
foreach ($name in "roh-admin.txt", "roh-hdtest.txt") {
  if (Test-Path "$kept\$name") {
    Write-Host "::group::$name (last 300 lines)"
    Get-Content "$kept\$name" -Tail 300 -Encoding UTF8 | Write-Host
    Write-Host "::endgroup::"
  }
}
exit 0
