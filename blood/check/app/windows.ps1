# Starts the packed editor as a person without special rights does, by its one file, and looks at what Windows shows:
#   windows.ps1 -Folder <folder with bopcut-next> -Out <folder for pictures and logs>
# It makes an account for that, so it needs an administrator and a machine that may be thrown away.
param([Parameter(Mandatory)][string]$Folder, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = "Stop"

function Test-That($what, $is) { if ($is) { "ok    $what" } else { throw "FAILED $what" } }
function Get-Nodes { @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -like "*bopcut-next*" }) }
function Get-Icons { @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like "*tray.ps1*" }) }

# Every window a person can see, with its program.
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Seen {
	delegate bool Each(IntPtr window, IntPtr more);
	[DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr more);
	[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
	[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
	public static string[] Now() {
		List<string> all = new List<string>();
		EnumWindows(delegate(IntPtr window, IntPtr more) {
			if (!IsWindowVisible(window)) return true;
			uint process;
			GetWindowThreadProcessId(window, out process);
			string name = "?";
			try { name = System.Diagnostics.Process.GetProcessById((int)process).ProcessName; } catch { }
			StringBuilder title = new StringBuilder(200);
			GetWindowText(window, title, 200);
			all.Add(name + " | " + title);
			return true;
		}, IntPtr.Zero);
		return all.ToArray();
	}
}
"@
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
$who = New-Object Management.Automation.PSCredential $name, $secret

# A folder with a space and a letter that is not English, as many people have.
$place = "C:\Users\Public\My t$([char]0xE9)st"
New-Item -ItemType Directory -Force $place | Out-Null
Copy-Item -Recurse "$Folder\bopcut-next" $place
$editor = "$place\bopcut-next"
function Get-Files { Get-ChildItem -Recurse -File $editor | ForEach-Object { "$($_.FullName) $($_.Length) $($_.LastWriteTimeUtc.Ticks)" } }
$files = Get-Files

function Start-AsTester {
	Start-Process -FilePath "$env:SystemRoot\System32\wscript.exe" -ArgumentList "`"$editor\Open the editor.vbs`"" -WorkingDirectory $env:SystemRoot -Credential $who -LoadUserProfile -UseNewEnvironment
}
$new = @{}
function Watch-Windows($seconds, [scriptblock]$until) {
	$end = (Get-Date).AddSeconds($seconds)
	while ((Get-Date) -lt $end) {
		foreach ($one in [Seen]::Now()) { if ($before -notcontains $one) { $new[$one] = $true } }
		if ($until -and (& $until)) { return }
		Start-Sleep -Milliseconds 50
	}
}
$data = "C:\Users\$name\AppData\Local\bopcut-next"
$log = "$data\log.txt"
function Read-Log { if (Test-Path $log) { [string](Get-Content $log -Raw) } else { "" } }

$clock = [Diagnostics.Stopwatch]::StartNew()
Start-AsTester
Watch-Windows 60 { (Read-Log) -match "The editor is at http" }
if ((Read-Log) -notmatch "The editor is at (http://127\.0\.0\.1:\d+)/") { Read-Log; throw "the editor did not start" }
$at = $Matches[1]
"started in $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s at $at"
# The icon, the browser and the first tool are started in these seconds.
Watch-Windows 12 $null

$nodes = Get-Nodes
Test-That "one program runs" ($nodes.Count -eq 1)
$owner = (Invoke-CimMethod -InputObject $nodes[0] -MethodName GetOwner).User
Test-That "it runs as $owner" ($owner -eq $name)
Test-That "the program of the icon runs" ((Get-Icons).Count -eq 1)
$opened = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match "^(msedge|chrome|firefox|iexplore|OpenWith)" -and $_.CommandLine -like "*$at*" })
"the address was opened with: $(@($opened | ForEach-Object Name | Sort-Object -Unique) -join ', ')"

# A second time: the same one.
Start-AsTester
Watch-Windows 15 { (Read-Log) -match "It runs already at" }
Test-That "a second start says that it runs" ((Read-Log) -match "It runs already at")
Start-Sleep 1
Test-That "there is still one" ((Get-Nodes).Count -eq 1)

# The tools, fetched by the editor itself.
Watch-Windows 240 { (Read-Log) -match "yt-dlp (is here|could not)" }
Read-Log
if (Test-Path "$data\tools") { Get-ChildItem "$data\tools" | ForEach-Object { "{0,8:n1} MB  {1}" -f ($_.Length / 1MB), $_.Name } }

"windows that came meanwhile:"
$new.Keys | Sort-Object | ForEach-Object { "  $_" }
$bad = @($new.Keys | Where-Object { $_ -match "^(node|wscript|cscript|cmd|conhost|OpenConsole|WindowsTerminal|powershell|ffmpeg|ffprobe|yt-dlp|tar|rundll32) \|" })
Test-That "no window of a console or of a script came" ($bad.Count -eq 0)

node "$PSScriptRoot\page.mjs" $at $Out
if ($LASTEXITCODE) { Read-Log; throw "the page failed" }
Test-That "nothing was written into the program's folder" (-not (Compare-Object $files (Get-Files)))
Test-That "no folder of the other editor was made" (-not (Test-Path "C:\Users\$name\AppData\Local\bopcut"))

# It falls over: the icon goes, the work stays, and the next start has the same address.
Stop-Process -Id (Get-Nodes)[0].ProcessId -Force
Start-Sleep 4
Test-That "the icon goes with it" ((Get-Icons).Count -eq 0)
Copy-Item $log "$Out\log.txt"
Clear-Content $log
Start-AsTester
$again = "The editor is at $([Regex]::Escape($at))/"
Watch-Windows 60 { (Read-Log) -match $again }
Test-That "it starts again at the same address" ((Read-Log) -match $again)
$list = (Invoke-WebRequest -UseBasicParsing "$at/projects?names=1").Content
Test-That "the project is there: $list" ($list -match '"id":"untitled"')
"PASS"
