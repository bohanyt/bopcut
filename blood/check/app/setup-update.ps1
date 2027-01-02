# An installed editor that updates itself twice, then the virus scanner, the uninstaller, and the setup over it, on a
# machine that may be thrown away:
#   setup-update.ps1 -Setup <setup of the first version> -Versions <folder of update-make.mjs> -Out <folder for pictures and logs>
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$Versions, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = "Stop"

function Test-That($what, $is) { if ($is) { "ok    $what" } else { throw "FAILED $what" } }
function Wait-For($seconds, [scriptblock]$until) {
	for ($end = (Get-Date).AddSeconds($seconds); (Get-Date) -lt $end; Start-Sleep -Milliseconds 200) { $got = & $until; if ($got) { return $got } }
}
function Get-Nodes { @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*app.js*--icon*" }) }

$env:BROWSER = "none"
# With a space, and nothing in it yet.
$around = "$env:RUNNER_TEMP\data of versions"
$data = "$around\bopcut-next"
$env:BOPCUT_NEXT_DATA = $data
$place = "$env:LOCALAPPDATA\Programs\bopcut-next"
$entry = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{B0C7A1E2-5D43-4E0B-9C57-3E1F6A2D8B94}_is1"
function Read-Log { if (Test-Path "$data\log.txt") { [string](Get-Content "$data\log.txt" -Raw) } else { "" } }
function Get-Current { Get-Content "$place\versions\current.json" -Raw | ConvertFrom-Json }
function Get-Names { (Get-ChildItem -Force "$place\versions" | Sort-Object Name | ForEach-Object Name) -join ", " }
function Install-It {
	$run = Start-Process $Setup -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -PassThru -Wait
	Test-That "installed, answer $($run.ExitCode)" ($run.ExitCode -eq 0 -and (Test-Path $entry))
}
function Start-It {
	Clear-Content "$data\log.txt" -ErrorAction SilentlyContinue
	Start-Process "$place\app\node.exe" -ArgumentList "`"$place\app\start.js`"" -WindowStyle Minimized
	if (-not (Wait-For 60 { (Read-Log) -match "The editor is at (http://127\.0\.0\.1:\d+)/" })) { Read-Log; throw "FAILED it did not start" }
	$null = (Read-Log) -match "The editor is at (http://127\.0\.0\.1:\d+)/"
	$script:at = $Matches[1]
}
function Remove-It {
	$program = (Get-ItemProperty $entry).UninstallString.Trim('"')
	$null = Start-Process $program -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/keep" -PassThru -Wait
	$null = Wait-For 60 { -not (Test-Path $entry) -and -not (Get-Process -Name "_unins*", "_iu*" -ErrorAction SilentlyContinue) }
	Test-That "it is out of Windows' list, and nothing of it runs" (-not (Test-Path $entry) -and @(Get-Nodes).Count -eq 0)
}
# The projects with their sums. A lock is written by who opens one.
function Get-Projects { (Get-ChildItem -Recurse -File "$data\projects" | Where-Object { $_.Name -notlike "lock-*" } | Get-FileHash | ForEach-Object { "$($_.Hash) $($_.Path)" }) -join "`n" }

"== installed, and updated twice"
Install-It
$first = (Get-Current).now
Start-It
node "$PSScriptRoot\update.mjs" $at $place $data "$Versions\releases" $Out
if ($LASTEXITCODE) { Read-Log; throw "FAILED the update" }
$now = Get-Current
# The one that does not start goes too, fifteen seconds after the last start.
$right = Wait-For 40 { (Get-Names) -eq "5-aaaaaaaaaaaa, $($now.before), $($now.now), current.json, mine" }
Test-That "there are this version, the one before, and what is not ours: $(Get-Names)" $right

"== the virus scanner of Windows on what was fetched"
& "$PSScriptRoot\defender.ps1" -Path $place

"== removed while it runs, after two updates"
# For the setup over it, further down. What lies behind the link does not come along.
$kept = "$env:RUNNER_TEMP\kept"
robocopy "$place\versions" $kept /E /XJ /NFL /NDL /NJH /NJS /NP | Out-Null
Remove-It
$projects = Get-Projects
$left = (Get-ChildItem -Force $place | ForEach-Object Name) -join ", "
Test-That "of its folder there is left: $left, and in it $(Get-Names)" ($left -eq "versions" -and (Get-Names) -eq "5-aaaaaaaaaaaa, mine")
Test-That "what is not ours is there" ((Test-Path "$place\versions\mine\deep\dear.txt") -and (Test-Path "$around\far away\made.json"))
Test-That "of its data there is left: $((Get-ChildItem -Force $data | ForEach-Object Name) -join ', ')" ((Get-ChildItem -Force $data | ForEach-Object Name) -join ", " -eq "projects")
Test-That "the projects are there" ($projects.Length -gt 0)

"== a setup over an editor that updated itself"
Install-It
Remove-Item -Recurse -Force "$place\versions\$first"
robocopy $kept "$place\versions" /E /NFL /NDL /NJH /NJS /NP | Out-Null
Start-It
Test-That "the updated one runs" ((Invoke-RestMethod "$at/updates").id -eq $now.now)
$before = Get-Projects
Install-It
Test-That "it was stopped, and the version of the setup is the one that starts" (@(Get-Nodes).Count -eq 0 -and (Get-Current).now -eq $first -and -not (Get-Current).before)
Test-That "the projects are the same" ((Get-Projects) -eq $before)
Start-It
$said = Invoke-RestMethod "$at/updates"
Test-That "it runs, and offers the newest one that is there: $($said.waits.id)" ($said.id -eq $first -and $said.waits.id -eq $now.now)
Test-That "the one in between goes" (Wait-For 40 { -not (Test-Path "$place\versions\$($now.before)") })
Remove-It
Test-That "what is not ours is there: $(Get-Names)" ((Get-Names) -eq "5-aaaaaaaaaaaa, mine")
# What robocopy says when it copied is no failure.
$global:LASTEXITCODE = 0
"PASS"
