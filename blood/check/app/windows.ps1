# Starts the packed editor as a person without special rights does, by its one file, and looks at what Windows shows:
#   windows.ps1 -Folder <folder with bopcut-next> -Versions <folder of update-make.mjs> -Out <folder for pictures and logs>
# It makes an account for that, so it needs an administrator and a machine that may be thrown away.
param([Parameter(Mandatory)][string]$Folder, [Parameter(Mandatory)][string]$Versions, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = "Stop"

function Test-That($what, $is) { if ($is) { "ok    $what" } else { throw "FAILED $what" } }
function Get-Nodes { @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { "$($_.ExecutablePath) $($_.CommandLine)" -like "*bopcut-next*" }) }
# All programs of the new account, for the log.
function Show-Programs {
	foreach ($one in Get-CimInstance Win32_Process) {
		$owner = try { (Invoke-CimMethod -InputObject $one -MethodName GetOwner -ErrorAction Stop).User } catch { "" }
		if ($owner -eq $name) { "  $($one.ProcessId) of $($one.ParentProcessId), since $($one.CreationDate.ToString('HH:mm:ss.f')): $($one.Name) $("$($one.CommandLine)" -replace "^(.{160}).+", "`$1...")" }
	}
}
function Get-Icons { @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like "*tray.ps1*" }) }

. "$PSScriptRoot\seen.ps1"
$before = [Seen]::Now()
"windows before: $($before.Count)"
# The look itself has to work: a command prompt has to be seen.
$prompt = Start-Process cmd.exe -ArgumentList "/k title seen" -PassThru
Start-Sleep 2
$control = @([Seen]::Now() | Where-Object { $before -notcontains $_ })
"a command prompt is seen as: $($control -join '; ')"
Stop-Process -Id $prompt.Id -Force
Test-That "a window that opens is seen" ($control.Count -gt 0)

$name = "tester"
$secret = ConvertTo-SecureString ("Aa1!" + [Guid]::NewGuid().ToString("N").Substring(0, 12)) -AsPlainText -Force
New-LocalUser $name -Password $secret -PasswordNeverExpires | Out-Null
Add-LocalGroupMember -Group (Get-LocalGroup -SID "S-1-5-32-545") -Member $name

# A folder with a space and a letter that is not English, as many people have.
$people = Split-Path $env:PUBLIC
$place = Join-Path $env:PUBLIC "My t$([char]0xE9)st"
New-Item -ItemType Directory -Force $place | Out-Null
# Who takes a folder out of a zip file may delete it too.
icacls $place /grant "${name}:(OI)(CI)M" | Out-Null
Copy-Item -Recurse "$Folder\bopcut-next" $place
$editor = "$place\bopcut-next"
function Get-Files { Get-ChildItem -Recurse -File $editor | ForEach-Object { "$($_.FullName) $($_.Length) $($_.LastWriteTimeUtc.Ticks)" } }
$files = Get-Files

# Start-Process would hand on an environment of this account; without one the new account gets its own, as at a sign-in.
function Start-ForTester($program, $arguments) {
	$how = New-Object Diagnostics.ProcessStartInfo $program, $arguments
	$how.UserName = $name
	$how.Password = $secret
	$how.Domain = $env:COMPUTERNAME
	$how.LoadUserProfile = $true
	$how.UseShellExecute = $false
	$how.WorkingDirectory = $env:SystemRoot
	[Diagnostics.Process]::Start($how)
}
function Start-AsTester { Start-ForTester "$env:SystemRoot\System32\cmd.exe" "/c `"`"$editor\Open the editor.cmd`"`"" }
$new = @{}
function Watch-Windows($seconds, [scriptblock]$until) {
	$end = (Get-Date).AddSeconds($seconds)
	while ((Get-Date) -lt $end) {
		foreach ($one in [Seen]::Now()) { if ($before -notcontains $one) { $new[$one] = $true } }
		if ($until -and (& $until)) { return }
		Start-Sleep -Milliseconds 50
	}
}
$own = Join-Path $people "$name\AppData\Local"
$data = "$own\bopcut-next"
$log = "$data\log.txt"
function Read-Log { if (Test-Path $log) { [string](Get-Content $log -Raw) } else { "" } }

# What there is to know when it did not start.
function Show-Trouble($first) {
	"the script ended: $($first.HasExited) with $($first.ExitCode)"
	"windows that came:"; $new.Keys | ForEach-Object { "  $_" }
	"programs of ${name}:"
	Show-Programs
	"folders of people: $((Get-ChildItem $people | ForEach-Object Name) -join ', ')"
	Get-ChildItem -Recurse -Depth 1 $data -ErrorAction SilentlyContinue | ForEach-Object { "  $($_.FullName)" }
	"the same without the script:"
	$said = Join-Path $env:PUBLIC "said"
	Start-ForTester "$env:SystemRoot\System32\cmd.exe" "/s /c `"`"$editor\app\node.exe`" `"$editor\app\start.js`" --here > $said.txt 2>&1`"" | Out-Null
	Start-Sleep 8
	Get-Content "$said.txt" -ErrorAction SilentlyContinue
}

$clock = [Diagnostics.Stopwatch]::StartNew()
$first = Start-AsTester
Watch-Windows 60 { (Read-Log) -match "The editor is at http" }
if ((Read-Log) -notmatch "The editor is at (http://127\.0\.0\.1:\d+)/") { Read-Log; Show-Trouble $first; throw "the editor did not start" }
$at = $Matches[1]
"started in $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s at $at"
Watch-Windows 5 { $first.HasExited }
Test-That "the window of the file that starts it is gone" $first.HasExited
"it was there for $([Math]::Round(($first.ExitTime - $first.StartTime).TotalSeconds, 1)) s: $($new.Keys -join '; ')"
$new.Clear()
# The icon, the browser and the first tool are started in these seconds.
Watch-Windows 12 $null

"its programs, $((Get-Date).ToString('HH:mm:ss')):"
Show-Programs
Read-Log
$nodes = @(Get-Nodes)
Test-That "one program runs" ($nodes.Count -eq 1)
$owner = (Invoke-CimMethod -InputObject $nodes[0] -MethodName GetOwner).User
Test-That "it runs as $owner" ($owner -eq $name)
Test-That "the program of the icon runs" (@(Get-Icons).Count -eq 1)
$opened = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match "^(msedge|chrome|firefox|iexplore|OpenWith)" -and $_.CommandLine -like "*$at*" })
"the address was opened with: $(@($opened | ForEach-Object Name | Sort-Object -Unique) -join ', ')"

# A second time: the same one.
Start-AsTester | Out-Null
Watch-Windows 15 { (Read-Log) -match "It runs already at" }
Test-That "a second start says that it runs" ((Read-Log) -match "It runs already at")
Start-Sleep 1
$new.Clear()
Test-That "there is still one" (@(Get-Nodes).Count -eq 1)

# The tools: none came without a yes. After it, as the page sends it, the editor fetches them itself.
Test-That "no tool is fetched before the person agrees" (-not (Test-Path "$data\tools\*.exe") -and (Read-Log) -notmatch "(?i)fetching")
$said = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$at/tools" -Headers @{ Origin = $at } -ContentType "application/json" -Body '{"ffmpeg":true,"yt-dlp":true}'
"after the yes: $($said.Content)"
Watch-Windows 240 { (Read-Log) -match "yt-dlp (is here|could not)" -and ((Read-Log) -notmatch "Fetching FFmpeg" -or (Read-Log) -match "FFmpeg (is here|could not)") }
Read-Log
if (Test-Path "$data\tools") { Get-ChildItem "$data\tools" | ForEach-Object { "{0,8:n1} MB  {1}" -f ($_.Length / 1MB), $_.Name } }

"windows that came meanwhile:"
$new.Keys | Sort-Object | ForEach-Object { "  $_" }
$bad = @($new.Keys | Where-Object { $_ -match "^(node|wscript|cscript|cmd|conhost|OpenConsole|WindowsTerminal|powershell|ffmpeg|ffprobe|yt-dlp|tar|rundll32) \|" })
Test-That "no window of a console or of a script came" ($bad.Count -eq 0)

node "$PSScriptRoot\page.mjs" $at $Out
if ($LASTEXITCODE) { Read-Log; throw "the page failed" }
Test-That "nothing was written into the program's folder" (-not (Compare-Object $files (Get-Files)))
Test-That "no folder of the other editor was made" (-not (Test-Path "$own\bopcut"))

# It falls over: the icon goes, the work stays, and the next start has the same address.
Stop-Process -Id @(Get-Nodes)[0].ProcessId -Force
Start-Sleep 4
Test-That "the icon goes with it" (@(Get-Icons).Count -eq 0)
Copy-Item $log "$Out\log.txt"
Clear-Content $log
Start-AsTester | Out-Null
$again = "The editor is at $([Regex]::Escape($at))/"
Watch-Windows 60 { (Read-Log) -match $again }
Test-That "it starts again at the same address" ((Read-Log) -match $again)
$list = (Invoke-WebRequest -UseBasicParsing "$at/projects?names=1").Content
Test-That "the project is there: $list" ($list -match '"id":"untitled"')

# It is stopped the way the installer does it, and its folder can be deleted: nothing holds it.
Copy-Item $log "$Out\log-2.txt"
$new.Clear()
$end = Start-ForTester "$editor\app\node.exe" "`"$editor\app\start.js`" --stop"
Watch-Windows 20 { $end.HasExited }
Test-That "it was stopped, answer $($end.ExitCode)" ($end.HasExited -and $end.ExitCode -eq 0)
Start-Sleep 2
Test-That "nothing of it runs" (@(Get-Nodes).Count -eq 0 -and @(Get-Icons).Count -eq 0)
Remove-Item -Recurse -Force $editor
Test-That "its folder is gone, and the project is there" (-not (Test-Path $editor) -and (Test-Path "$data\projects\untitled\project.json"))

# The same person has one that updates itself: from version to version and back (update.mjs).
Copy-Item -Recurse "$Versions\first\bopcut-next" $place
Clear-Content $log
Start-AsTester | Out-Null
Watch-Windows 60 { (Read-Log) -match "The editor is at (http://127\.0\.0\.1:\d+)/" }
if ((Read-Log) -notmatch "The editor is at (http://127\.0\.0\.1:\d+)/") { Read-Log; throw "the one that updates itself did not start" }
$at = $Matches[1]
Watch-Windows 15 { @(Get-Icons).Count -eq 1 }
Start-Sleep 5
$new.Clear()
$arguments = @("$PSScriptRoot\update.mjs", $at, $editor, $data, "$Versions\releases", $Out) | ForEach-Object { "`"$_`"" }
$run = Start-Process node -ArgumentList $arguments -NoNewWindow -PassThru -RedirectStandardOutput "$Out\update.txt" -RedirectStandardError "$Out\update-errors.txt"
# Without this its answer is not told later on.
$null = $run.Handle
Watch-Windows 600 { $run.HasExited }
Get-Content "$Out\update.txt", "$Out\update-errors.txt"
Copy-Item $log "$Out\log-3.txt"
if (-not $run.HasExited -or $run.ExitCode) { Read-Log; Show-Programs; throw "the update failed, answer $($run.ExitCode)" }
"windows that came meanwhile: $($new.Keys -join '; ')"
$bad = @($new.Keys | Where-Object { $_ -match "^(node|wscript|cscript|cmd|conhost|OpenConsole|WindowsTerminal|powershell|tar|rundll32) \|" })
Test-That "no window of a console or of a script came" ($bad.Count -eq 0)
$nodes = @(Get-Nodes)
$owner = (Invoke-CimMethod -InputObject $nodes[0] -MethodName GetOwner).User
Test-That "one program runs, as ${owner}: $($nodes[0].ExecutablePath)" ($nodes.Count -eq 1 -and $owner -eq $name)
Test-That "with one icon" (@(Get-Icons).Count -eq 1)
$end = Start-ForTester "$editor\app\node.exe" "`"$editor\app\start.js`" --stop"
Watch-Windows 20 { $end.HasExited }
Start-Sleep 2
Test-That "it is stopped as before" ($end.ExitCode -eq 0 -and @(Get-Nodes).Count -eq 0 -and @(Get-Icons).Count -eq 0)
"PASS"
