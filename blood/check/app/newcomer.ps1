# The first evening of somebody who never saw the editor, on a clean Windows: installed with the mouse, opened by its
# shortcut, used (newcomer.mjs), closed in the middle of things, opened again, updated and taken back, and removed.
#   newcomer.ps1 -Setup <setup of the first version of update-make.mjs> -Releases <its releases> -Out <folder for pictures>
# It installs and removes, so it only runs on a machine that is thrown away. What belongs to a person, the data, the
# downloads and the home folder, is made up, in a folder of the run. A step that fails does not stop the ones after it.
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$Releases, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_ACTIONS) { throw "This installs and removes the editor. It only runs on a machine of GitHub." }
. "$PSScriptRoot\seen.ps1"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class Presses {
	delegate bool Each(IntPtr window, IntPtr more);
	[DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr more);
	[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
	[DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint how);
	[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
	[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr first, IntPtr second);
	// What a program shows in front of its window.
	public static IntPtr[] Questions(int program) {
		List<IntPtr> all = new List<IntPtr>();
		EnumWindows(delegate(IntPtr window, IntPtr more) {
			uint process;
			GetWindowThreadProcessId(window, out process);
			if (process == program && IsWindowVisible(window) && GetWindow(window, 4) != IntPtr.Zero) all.Add(window);
			return true;
		}, IntPtr.Zero);
		return all.ToArray();
	}
}
"@
$ui = [Windows.Automation.AutomationElement]
$all = [Windows.Automation.Condition]::TrueCondition
$under = [Windows.Automation.TreeScope]::Descendants
New-Item -ItemType Directory -Force $Out | Out-Null

$script:bad = @()
function Do-Step($what, [scriptblock]$does) {
	$clock = [Diagnostics.Stopwatch]::StartNew()
	try {
		$said = & $does
		"ok    $what  $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s$(if ($said) { "  ($($said -join ' '))" })"
	} catch {
		$script:bad += $what
		"FAIL  $what  $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s  ($($_.Exception.Message))"
		Save-Screen "trouble-$($script:bad.Count)"
		[Seen]::Now() | ForEach-Object { "      on the screen: $_" }
	}
}
function Assert($is, $why) { if (-not $is) { throw $why } }
function Wait-For($seconds, [scriptblock]$until) {
	for ($end = (Get-Date).AddSeconds($seconds); (Get-Date) -lt $end; Start-Sleep -Milliseconds 100) { $got = & $until; if ($got) { return $got } }
}
function Save-Screen($name) {
	$box = [Windows.Forms.SystemInformation]::VirtualScreen
	$picture = New-Object Drawing.Bitmap $box.Width, $box.Height
	[Drawing.Graphics]::FromImage($picture).CopyFromScreen($box.X, $box.Y, 0, 0, $picture.Size)
	$picture.Save("$Out\screen-$name.png")
}
# A button with these words, in any window of a program whose name begins with one of these. What an older kind of button
# is, Windows often does not say here: then its class does.
function Find-Button($words, $programs) {
	foreach ($window in $ui::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $all)) {
		$of = try { [Diagnostics.Process]::GetProcessById($window.Current.ProcessId).ProcessName } catch { "" }
		if (-not ($programs | Where-Object { $of -like "$_*" })) { continue }
		foreach ($one in $window.FindAll($under, $all)) { if (($one.Current.Name -replace "&", "") -eq $words -and $one.Current.IsEnabled -and -not $one.Current.IsOffscreen -and ($one.Current.ControlType -eq [Windows.Automation.ControlType]::Button -or $one.Current.ClassName -match "Button") -and $one.Current.ClassName -ne "CCPushButton") { return $one } }
	}
}
function Press($words, $programs, $seconds = 60) {
	$one = Wait-For $seconds { Find-Button $words $programs }
	Assert $one "there is no button `"$words`""
	$null = [Presses]::PostMessage([IntPtr]$one.Current.NativeWindowHandle, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero)
	Start-Sleep -Milliseconds 700
}

# Somebody's computer, made up: with a space, as many names have.
$home_ = "$env:RUNNER_TEMP\home of somebody"
$downloads = "$home_\Downloads"
$data = "$home_\AppData\Local\bopcut-next"
New-Item -ItemType Directory -Force $downloads, "$home_\Desktop", "$home_\Documents", "$home_\AppData\Roaming\Microsoft\Windows\Start Menu\Programs", "$home_\AppData\Local" | Out-Null
$entry = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{B0C7A1E2-5D43-4E0B-9C57-3E1F6A2D8B94}_is1"
$desktops = [Environment]::GetFolderPath("Desktop")
$menus = [Environment]::GetFolderPath("Programs")
$env:BOPCUT_NEXT_DATA = $data
$env:USERPROFILE = $home_
$env:APPDATA = "$home_\AppData\Roaming"
$env:LOCALAPPDATA = "$home_\AppData\Local"
$env:PORT = "9333"
# A microphone that beeps, and a program that draws where there is no graphics card. Whether the page may use the
# microphone is for the window to say: nothing here switches that question off.
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$env:PORT --use-fake-device-for-media-stream --enable-unsafe-webgpu --enable-unsafe-swiftshader --ignore-gpu-blocklist"

function Get-Ours { @(Get-CimInstance Win32_Process | Where-Object { "$($_.ExecutablePath)" -like "$place\*" }) }
function Get-Window { Get-Process -Name bopcut -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$place\*" -and $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object -First 1 }
# A button of a question the window asks. Only that is looked through: all of the page takes longer than an export.
function Find-Asked($words) {
	foreach ($program in Get-Process -Name bopcut -ErrorAction SilentlyContinue) {
		foreach ($box in [Presses]::Questions($program.Id)) {
			$one = $ui::FromHandle($box).FindFirst($under, (New-Object Windows.Automation.PropertyCondition $ui::NameProperty, $words))
			if ($one) { return $one }
		}
	}
}
function Push($words, $picture) {
	$one = Wait-For 20 { Find-Asked $words }
	Assert $one "the window does not ask `"$words`""
	Save-Screen $picture
	$press = $null
	if ($one.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$press)) { $press.Invoke() }
	else { $null = [Presses]::PostMessage([IntPtr]$one.Current.NativeWindowHandle, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero) }
}
function Open-It {
	Start-Process $desktop
	$window = Wait-For 60 { Get-Window }
	Assert $window "no window came"
	$null = Wait-For 30 { try { (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$env:PORT/json/version").StatusCode -eq 200 } catch { $false } }
	$window
}
# -Answer: what the person says when it asks, and then it has to ask.
function Close-It($name, $answer) {
	$window = Get-Window
	Assert $window "there is no window to close"
	$null = $window.CloseMainWindow()
	try {
		if ($answer) { Push $answer $name }
		Assert (Wait-For 40 { -not (Get-Window) -and -not (Get-Ours) }) "it goes on: $((Get-Ours | ForEach-Object { "$($_.Name) $($_.ProcessId)" }) -join ', ')"
	} catch {
		# The steps after this one begin anew.
		Save-Screen "$name-trouble"
		Get-Ours | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
		throw
	}
}
function Do-Part($part) {
	node "$PSScriptRoot\newcomer.mjs" $part "$Out" $downloads $Releases | Out-Host
	Assert (-not $LASTEXITCODE) "see above"
}
function Get-Projects { @(Get-ChildItem -Directory "$data\projects" -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike ".*" } | ForEach-Object Name) }

"== installed with the mouse"
$setups = @("bopcut-setup")
Do-Step "the installer opens, and says what it is" {
	$script:run = Start-Process $Setup -ArgumentList "/LANG=en", "/LOG=`"$Out\setup.log`"" -PassThru
	Assert (Wait-For 60 { Find-Button "Install" $setups }) "its first page did not come"
	Save-Screen "install-1"
}
Do-Step "one press, and it is ready" {
	Press "Install" $setups
	Save-Screen "install-2"
	Assert (Wait-For 180 { Find-Button "Open bopcut" $setups }) "its last page did not come"
	Save-Screen "install-3"
}
# Where Windows says that it went: into the made-up home folder or the real one.
$place = "$((Get-ItemProperty $entry -ErrorAction SilentlyContinue).InstallLocation)".TrimEnd("\")
if (-not $place) { "it is not installed"; Get-Content "$Out\setup.log" -Tail 40 -ErrorAction SilentlyContinue; exit 1 }
$desktop = "$home_\Desktop", $desktops | ForEach-Object { "$_\bopcut-next.lnk" } | Where-Object { Test-Path $_ } | Select-Object -First 1
$menu = "$home_\AppData\Roaming\Microsoft\Windows\Start Menu\Programs", $menus | ForEach-Object { "$_\bopcut-next.lnk" } | Where-Object { Test-Path $_ } | Select-Object -First 1
"it is in $place, with $desktop and $menu"
if (-not $desktop -or -not $menu) { "a shortcut is missing"; exit 1 }
Do-Step "its last button opens the editor" {
	Press "Open bopcut" $setups
	Assert (Wait-For 60 { Get-Window }) "no window came"
	Assert ($script:run.WaitForExit(20000)) "the installer goes on"
	Start-Sleep 3
	Save-Screen "opened-by-the-installer"
}
Do-Step "what the person agreed to is fetched" {
	Assert (Wait-For 300 { (Test-Path "$data\tools\ffprobe.exe") -or (Get-Command ffprobe -ErrorAction SilentlyContinue) }) "no FFmpeg after five minutes"
	$null = Wait-For 120 { (Test-Path "$data\tools\yt-dlp.exe") -or (Get-Command yt-dlp -ErrorAction SilentlyContinue) }
	(Get-ChildItem "$data\tools" -ErrorAction SilentlyContinue | ForEach-Object Name) -join ", "
}
Do-Step "the window is closed, and nothing of it goes on" { Close-It "closed" }

$tools = "$data\tools;$env:PATH"
$ffmpeg = ($tools -split ";" | ForEach-Object { "$_\ffmpeg.exe" } | Where-Object { Test-Path $_ -ErrorAction SilentlyContinue } | Select-Object -First 1)
$env:FFPROBE = ($tools -split ";" | ForEach-Object { "$_\ffprobe.exe" } | Where-Object { Test-Path $_ -ErrorAction SilentlyContinue } | Select-Object -First 1)
# What somebody has from their phone.
if (-not $ffmpeg) { "there is no FFmpeg, so there is no film"; exit 1 }
& $ffmpeg -v error -nostdin -y -f lavfi -i testsrc2=s=720x1280:r=30:d=6 -f lavfi -i sine=440:d=6 -c:v libx264 -pix_fmt yuv420p -g 30 -c:a aac -movflags +faststart "$downloads\film.mp4"
# As an old camera writes it: no browser plays that.
& $ffmpeg -v error -nostdin -y -f lavfi -i testsrc2=s=640x480:r=25:d=4 -f lavfi -i sine=330:d=4 -c:v mpeg4 -vtag xvid -c:a libmp3lame "$downloads\camera.avi"

"== opened by the shortcut"
Do-Step "the window is there within seconds, and no other one was seen" {
	$before = @([Seen]::Now())
	$seen = @{}
	$clock = [Diagnostics.Stopwatch]::StartNew()
	Start-Process $desktop
	$came = Wait-For 60 { foreach ($one in [Seen]::Now()) { if ($before -notcontains $one) { $seen[$one] = [Math]::Round($clock.Elapsed.TotalSeconds, 1) } }; Get-Window }
	$long = [Math]::Round($clock.Elapsed.TotalSeconds, 1)
	for ($end = (Get-Date).AddSeconds(6); (Get-Date) -lt $end; Start-Sleep -Milliseconds 50) { foreach ($one in [Seen]::Now()) { if ($before -notcontains $one -and -not $seen[$one]) { $seen[$one] = [Math]::Round($clock.Elapsed.TotalSeconds, 1) } } }
	Save-Screen "opened"
	$list = @($seen.Keys | ForEach-Object { "$_ at $($seen[$_]) s" }) -join "; "
	Assert $came "no window came: $list"
	Assert (@($seen.Keys | Where-Object { $_ -match "^(node|cmd|conhost|OpenConsole|WindowsTerminal|powershell|msedge|chrome|firefox|iexplore) \|" }).Count -eq 0) "others came: $list"
	Assert ($long -lt 20) "it took $long s"
	"after $long s: $list"
}
Do-Step "the evening" { Do-Part "first" }
Do-Step "closed in the middle of an export" { Do-Part "leaves"; Close-It "closed-in-an-export" "Close now" }
Do-Step "opened again, and closed while words are typed" { $null = Open-It; Do-Part "typing"; Close-It "closed-while-typing" }
Do-Step "opened again, and all is there" { $null = Open-It; Do-Part "again" }
# What the shortcuts lead to: no update writes there, so none can be cut off in the middle of it.
function Get-Beside { (Get-ChildItem -File "$place" | Where-Object { $_.Name -like "bopcut.exe*" -or $_.Name -like "*.dll" } | Sort-Object Name | Get-FileHash | ForEach-Object { "$(Split-Path -Leaf $_.Path) $($_.Hash)" }) -join "; " }
function Get-Now { Get-Content "$place\versions\current.json" -Raw | ConvertFrom-Json }
# The program of the window that a press on the shortcut opens.
function Open-ByShortcut($name) {
	$window = Open-It
	Save-Screen $name
	$window.Path.Substring($place.Length)
}
$beside = Get-Beside
Do-Step "a newer version" { Do-Part "update"; Assert (Wait-For 60 { (Get-Now).good }) "it did not come up"; Save-Screen "after-the-update"; Close-It "closed-after-the-update" }
Do-Step "the shortcut opens the window of that version, and is led by what the setup left" {
	$path = Open-ByShortcut "window-of-the-version"
	Assert ($path -eq "\versions\$((Get-Now).now)\window\bopcut.exe") "it is $path"
	Assert ((Get-Beside) -eq $beside) "beside the starter there is $(Get-Beside), and was $beside"
	# A second press brings the same one to the front.
	Start-Process $desktop
	Start-Sleep 3
	Assert (@(Get-Process -Name bopcut).Count -eq 1) "there are $(@(Get-Process -Name bopcut).Count)"
	Close-It "closed-window-of-the-version"
	$path
}
Do-Step "with half a window in that version the shortcut opens the one of the setup" {
	$theirs = "$place\versions\$((Get-Now).now)\window\bopcut.exe"
	$whole = [IO.File]::ReadAllBytes($theirs)
	[IO.File]::WriteAllBytes($theirs, $whole[0..1999])
	try {
		$path = Open-ByShortcut "window-of-the-setup"
		Assert ($path -eq "\bopcut.exe") "it is $path"
	} finally { [IO.File]::WriteAllBytes($theirs, $whole) }
	$path
}
Do-Step "and back" { Do-Part "back"; Assert (Wait-For 60 { (Get-Now).good }) "it did not come up"; Assert ((Get-Beside) -eq $beside) "beside the starter there is $(Get-Beside)"; Close-It "closed-at-the-end" }

"== removed with the mouse"
$kept = Get-Projects
Do-Step "Windows' list has it, and removes it" {
	$app = Get-ItemProperty $entry
	# As somebody does who forgot that it is open, and that an export goes on.
	$null = Open-It
	Do-Part "leaves"
	$null = Start-Process $app.UninstallString.Trim('"') -PassThru
	$removers = @("_unins", "_iu", "unins")
	Assert (Wait-For 30 { Find-Button "Yes" $removers }) "nobody asks"
	Save-Screen "remove-1"
	Press "Yes" $removers
	Push "Close now" "remove-asks"
	Assert (Wait-For 120 { Find-Button "OK" $removers }) "it does not end"
	Save-Screen "remove-2"
	Press "OK" $removers
	$null = Wait-For 20 { Find-Button "OK" $removers }
	Save-Screen "remove-3"
	Press "OK" $removers
	Assert (Wait-For 60 { -not (Test-Path $entry) -and -not (Get-Process -Name "_unins*", "_iu*" -ErrorAction SilentlyContinue) }) "it is still in Windows' list"
	"$($app.DisplayName), and $($kept.Count) projects"
}
Do-Step "nothing of it stays but the projects, and recordings that are in none yet" {
	$left = @(@(Get-Ours | ForEach-Object { "$($_.Name) runs" }) + @($desktop, $menu, $place | Where-Object { Test-Path $_ }) + @(Get-ChildItem -Force $data | Where-Object { $_.Name -notin "projects", "port", "window" } | ForEach-Object FullName) + @(Get-ChildItem -Force "$data\window", "$data\window\EBWebView", "$data\window\EBWebView\Default" -ErrorAction SilentlyContinue | Where-Object { $_.Name -notin "EBWebView", "Default", "IndexedDB", "WebStorage" } | ForEach-Object FullName))
	Assert ($left.Count -eq 0) "there is: $($left -join ', ')"
	Assert ($kept.Count -gt 0 -and -not (Compare-Object $kept (Get-Projects))) "the projects: $((Get-Projects) -join ', '), and there were $($kept -join ', ')"
}
Do-Step "installed anew, it has the projects" {
	$run = Start-Process $Setup -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -PassThru -Wait
	Assert ($run.ExitCode -eq 0) "the setup answers $($run.ExitCode)"
	$null = Open-It
	Do-Part "again"
	Close-It "closed-anew"
}
Do-Step "a recording that no project has yet outlives a fall of the program, a removal and a new installation" {
	$null = Open-It
	Do-Part "speaks"
	Get-Ours | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
	Start-Sleep 5
	$null = Start-Process (Get-ItemProperty $entry).UninstallString.Trim('"') -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -PassThru -Wait
	Assert (Wait-For 60 { -not (Test-Path $entry) -and -not (Get-Process -Name "_unins*", "_iu*" -ErrorAction SilentlyContinue) }) "it is still in Windows' list"
	Assert (-not (Test-Path "$place\bopcut.exe")) "the program is still there"
	$run = Start-Process $Setup -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -PassThru -Wait
	Assert ($run.ExitCode -eq 0) "the setup answers $($run.ExitCode)"
	$null = Open-It
	Do-Part "offered"
	Close-It "closed-with-a-recording"
}

Copy-Item "$data\log.txt" "$Out\log.txt" -ErrorAction SilentlyContinue
if ($script:bad.Count) { "$($script:bad.Count) failed: $($script:bad -join '; ')"; exit 1 }
"PASS"
