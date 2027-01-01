# Installs the editor as a person does, opens it, installs it again, and removes it, on a machine that may be thrown away:
#   setup.ps1 -Setup <bopcut-setup.exe> -Older <bopcut-setup-older.exe> -Out <folder for pictures and logs>
# -Older: a setup as it was before the versions had folders of their own (setup-older.iss). It is installed first.
# It presses the buttons of the window itself and keeps a picture of every page, in English and in Indonesian.
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$Older, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = "Stop"
. "$PSScriptRoot\seen.ps1"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Presses { [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr first, IntPtr second); }
"@
$ui = [Windows.Automation.AutomationElement]
$under = [Windows.Automation.TreeScope]::Descendants

function Test-That($what, $is) { if ($is) { "ok    $what" } else { throw "FAILED $what" } }
function Wait-For($seconds, [scriptblock]$until) {
	for ($end = (Get-Date).AddSeconds($seconds); (Get-Date) -lt $end; Start-Sleep -Milliseconds 100) { $got = & $until; if ($got) { return $got } }
}
function Get-Nodes { @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*app.js*" }) }
function Get-Windows { @(Get-Process -Name bopcut -ErrorAction SilentlyContinue) }

# The window of the installer: the only one of its program that has a button.
function Get-Wizard { $ui::RootElement.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.ClassName -eq "TWizardForm" } | Select-Object -First 1 }
function Get-Named($name) { $wizard = Get-Wizard; if ($wizard) { $wizard.FindAll($under, [Windows.Automation.Condition]::TrueCondition) | Where-Object { ($_.Current.Name -replace "&", "") -eq $name -and $_.Current.IsEnabled -and -not $_.Current.IsOffscreen } | Select-Object -First 1 } }
function Press-Named($name) {
	$one = Wait-For 90 { Get-Named $name }
	if (-not $one) { Save-Picture "trouble"; Show-Page; throw "FAILED there is no button `"$name`"" }
	# These buttons take no other word than a click. It is not waited for: one of them installs.
	$null = [Presses]::PostMessage([IntPtr]$one.Current.NativeWindowHandle, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero)
	Start-Sleep -Milliseconds 700
}
# A question in front of the installer, and its buttons.
function Get-Question { $wizard = Get-Wizard; $ui::RootElement.FindAll($under, (New-Object Windows.Automation.PropertyCondition $ui::ClassNameProperty, "#32770")) | Where-Object { -not $wizard -or $_.Current.ProcessId -eq $wizard.Current.ProcessId } | Select-Object -First 1 }
function Press-Asked($name) {
	$one = Wait-For 20 { $asked = Get-Question; if ($asked) { $asked.FindAll($under, [Windows.Automation.Condition]::TrueCondition) | Where-Object { ($_.Current.Name -replace "&", "") -eq $name } | Select-Object -First 1 } }
	if (-not $one) {
		Save-Picture "trouble"
		$asked = Get-Question
		if ($asked) { foreach ($part in $asked.FindAll($under, [Windows.Automation.Condition]::TrueCondition)) { Write-Host "  $($part.Current.ClassName): $($part.Current.Name)" } } else { [Seen]::Now() | ForEach-Object { Write-Host "  $_" } }
		throw "FAILED nobody asks `"$name`""
	}
	# A button of a box, or one of the large ones Windows draws itself, which has no window of its own.
	$press = $null
	if ($one.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$press)) { $press.Invoke() }
	elseif ($one.Current.NativeWindowHandle) { $null = [Presses]::PostMessage([IntPtr]$one.Current.NativeWindowHandle, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero) }
	else { throw "FAILED `"$name`" can't be pressed: $(($one.GetSupportedPatterns() | ForEach-Object ProgrammaticName) -join ', ')" }
	Start-Sleep -Milliseconds 700
}
function Show-Page { $wizard = Get-Wizard; if ($wizard) { $wizard.FindAll($under, [Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name -and -not $_.Current.IsOffscreen } | ForEach-Object { "  $($_.Current.ClassName): $($_.Current.Name)" } } }
function Save-Picture($name) {
	$wizard = Get-Wizard
	$box = if ($wizard) { $wizard.Current.BoundingRectangle } else { [Windows.Forms.SystemInformation]::VirtualScreen }
	$picture = New-Object Drawing.Bitmap ([int]$box.Width), ([int]$box.Height)
	[Drawing.Graphics]::FromImage($picture).CopyFromScreen([int]$box.X, [int]$box.Y, 0, 0, $picture.Size)
	$picture.Save("$Out\setup-$name.png")
}

$env:BROWSER = "none"
$data = "$env:LOCALAPPDATA\bopcut-next"
$place = "$env:LOCALAPPDATA\Programs\bopcut-next"
$desktop = "$([Environment]::GetFolderPath('Desktop'))\bopcut-next.lnk"
$menu = "$([Environment]::GetFolderPath('Programs'))\bopcut-next.lnk"
$entry = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{B0C7A1E2-5D43-4E0B-9C57-3E1F6A2D8B94}_is1"
function Read-Log { if (Test-Path "$data\log.txt") { [string](Get-Content "$data\log.txt" -Raw) } else { "" } }

"{0:n1} MB, signed: {1}" -f ((Get-Item $Setup).Length / 1MB), (Get-AuthenticodeSignature $Setup).Status

"== an older copy is there, and runs"
$run = Start-Process $Older -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -PassThru -Wait
Test-That "the older one is installed, answer $($run.ExitCode)" ($run.ExitCode -eq 0 -and (Test-Path "$place\app\blood\app\app.js") -and -not (Test-Path "$place\versions"))
Start-Process $desktop
Test-That "it runs" (Wait-For 60 { (Read-Log) -match "The editor is at http" })
Test-That "it is one program" (Wait-For 20 { @(Get-Nodes).Count -eq 1 })
Clear-Content "$data\log.txt" -ErrorAction SilentlyContinue

"== the first time, by hand"
$words = @{
	en = @{ more = "More options"; go = "Install"; open = "Open bopcut"; close = "Close it and go on"; stay = "Cancel" }
	id = @{ more = "Pilihan lain"; go = "Pasang"; open = "Buka bopcut"; close = "Tutup dan lanjut"; stay = "Batal" }
}
foreach ($language in "en", "id") {
	$say = $words[$language]
	$clock = [Diagnostics.Stopwatch]::StartNew()
	$run = Start-Process $Setup -ArgumentList "/LANG=$language", "/LOG=`"$Out\setup-$language.log`"" -PassThru
	if (-not (Wait-For 60 { Get-Named $say.go })) { Save-Picture "trouble"; Show-Page; throw "FAILED the first page did not come" }
	"page 1:"; Show-Page
	Save-Picture "$language-1"
	Press-Named $say.more
	"page 1, more:"; Show-Page
	Save-Picture "$language-1-more"
	$before = @([Seen]::Now())
	# One runs: it is not ended without a word.
	Press-Named $say.go
	Save-Picture "$language-asks"
	Press-Asked $say.stay
	Test-That "not now: the first page is there, and the editor runs on" ((Get-Named $say.go) -and @(Get-Nodes).Count -eq 1)
	Press-Named $say.go
	Press-Asked $say.close
	Save-Picture "$language-2"
	if (-not (Wait-For 120 { Get-Named $say.open })) { Save-Picture "trouble"; Show-Page; throw "FAILED the last page did not come" }
	"page 3, $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s after the double click:"; Show-Page
	Save-Picture "$language-3"
	$said = Get-Content "$data\tools-wanted.json" -Raw | ConvertFrom-Json
	Test-That "what was said about the tools is written down: $($said | ConvertTo-Json -Compress)" ($said.ffmpeg -is [bool] -and $said."yt-dlp" -is [bool])
	Press-Named $say.open
	Test-That "the editor runs" (Wait-For 60 { (Read-Log) -match "The editor is at (http://127\.0\.0\.1:\d+)/" })
	$null = (Read-Log) -match "The editor is at (http://127\.0\.0\.1:\d+)/"; $at = $Matches[1]
	Test-That "the installer ended" ($run.WaitForExit(20000))
	Start-Sleep 3
	$came = @([Seen]::Now() | Where-Object { $before -notcontains $_ -and $_ -match "^(node|cmd|conhost|OpenConsole|WindowsTerminal|powershell|ffmpeg|tar|yt-dlp) \|" })
	Test-That "no window of a console stays: $($came -join '; ')" ($came.Count -eq 0)
	Test-That "one program runs, and $at answers" (@(Get-Nodes).Count -eq 1 -and (Invoke-WebRequest -UseBasicParsing "$at/").StatusCode -eq 200)
	$left = (Get-ChildItem -Force "$place\app" | ForEach-Object Name) -join ", "
	Test-That "of the older copy nothing is left beside the starter: $left" ($left -eq "bopcut.ico, choose.js, node.exe, package.json, place.js, shelf.js, start.js")
	$versions = @(Get-ChildItem -Force "$place\versions" | ForEach-Object Name)
	Test-That "there is one version: $($versions -join ', ')" ($versions.Count -eq 2 -and (Get-Content "$place\versions\current.json" -Raw | ConvertFrom-Json).now -eq $versions[0])
	# The second round installs over the first while it runs: it ends by itself, and the log is new.
	if ($language -eq "en") { Clear-Content "$data\log.txt" -ErrorAction SilentlyContinue }
}

"== the shortcuts"
# They open the window, where the packed folder has one.
$opens = if (Test-Path "$place\bopcut.exe") { @("$place\bopcut.exe", "", 1) } else { @("$place\app\node.exe", "`"$place\app\start.js`"", 7) }
foreach ($one in $desktop, $menu) {
	$link = (New-Object -ComObject WScript.Shell).CreateShortcut($one)
	Test-That "$one opens $($link.TargetPath)" ((Test-Path $one) -and $link.TargetPath -eq $opens[0] -and $link.Arguments -eq $opens[1] -and $link.WindowStyle -eq $opens[2])
}
$before = @([Seen]::Now())
$seen = @{}
$count = ([regex]::Matches((Read-Log), "It runs already at")).Count
$clock = [Diagnostics.Stopwatch]::StartNew()
$again = Start-Process $desktop -PassThru
$isOver = { if (Get-Windows) { $again.HasExited } else { ([regex]::Matches((Read-Log), "It runs already at")).Count -gt $count } }
$null = Wait-For 20 { foreach ($one in [Seen]::Now()) { if ($before -notcontains $one) { $seen[$one] = [Math]::Round($clock.Elapsed.TotalSeconds, 1) } }; & $isOver }
Test-That "a double click finds the one that runs" ((& $isOver) -and @(Get-Nodes).Count -eq 1 -and @(Get-Windows).Count -le 1)
"windows meanwhile, with the second they were last seen: $(@($seen.Keys | ForEach-Object { "$_ at $($seen[$_])" }) -join '; ')"
Test-That "no window of a console opened on the screen" (@($seen.Keys | Where-Object { $_ -match "^(node|cmd|conhost|OpenConsole|WindowsTerminal) \|" -and $_ -notmatch "\(minimized\)" }).Count -eq 0)

"== removed, while it runs"
$app = Get-ItemProperty $entry
"in Windows' list: $($app.DisplayName), $([Math]::Round($app.EstimatedSize / 1024)) MB"
# What the first page says about the space.
$told = @{}
foreach ($line in Get-Content "$PSScriptRoot\..\..\app\setup.iss") { if ($line -match "^#define (\w+)Size (\d+)") { $told[$Matches[1]] = [int]$Matches[2] } }
foreach ($one in @("Program", "$place\*"), @("Ffmpeg", "$data\tools\ff*.exe"), @("Ytdlp", "$data\tools\yt-dlp.exe")) {
	$size = (Get-ChildItem -Recurse -File $one[1] -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1e6
	if ($size) { Test-That "$($one[0]): $([Math]::Round($size)) MB, and $($told[$one[0]]) are said" ([Math]::Abs($size - $told[$one[0]]) -lt $told[$one[0]] * 0.15) }
}
New-Item -ItemType Directory -Force "$data\projects\holiday" | Out-Null
Set-Content "$data\projects\holiday\project.json" "dear"
Set-Content "$place\mine.txt" "mine"
# What comes together in some weeks.
foreach ($one in "$data\window\EBWebView\Default\Cookies", "$data\updates.json", "$data\projects\.small\a.mp4", "$data\projects\.deleted-1\project.json", "$place\bopcut.exe.WebView2\EBWebView\Local State") { if (-not (Test-Path $one)) { New-Item -ItemType Directory -Force (Split-Path $one) | Out-Null; Set-Content $one "left" } }
function Remove-It($word) {
	$run = Start-Process $app.UninstallString.Trim('"') -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", $word -PassThru -Wait
	# It goes on in a copy of itself.
	$null = Wait-For 60 { -not (Test-Path $entry) -and -not (Get-Process -Name "_unins*", "_iu*" -ErrorAction SilentlyContinue) }
	Test-That "it is out of Windows' list" (-not (Test-Path $entry))
}
Remove-It "/keep"
Test-That "nothing of it runs" (@(Get-Nodes).Count -eq 0 -and @(Get-Windows).Count -eq 0)
Test-That "the shortcuts are gone" (-not (Test-Path $desktop) -and -not (Test-Path $menu))
$left = (Get-ChildItem -Force $place | ForEach-Object Name) -join ", "
Test-That "of its folder there is left: $left" ($left -eq "mine.txt")
$left = (Get-ChildItem -Force $data | ForEach-Object Name) -join ", "
# What the page keeps for itself, as a recording that is in no project yet, and the port it belongs to.
$hadPage = Test-Path "$data\window\EBWebView\Default\IndexedDB"
$inside = @(Get-ChildItem -Force "$data\window", "$data\window\EBWebView", "$data\window\EBWebView\Default" -ErrorAction SilentlyContinue | ForEach-Object Name | Where-Object { $_ -notin "EBWebView", "Default", "IndexedDB", "WebStorage" })
Test-That "of its data there is left: $left; in it beside the page's own: $($inside -join ', ')" ($left -eq $(if ($hadPage) { "port, projects, window" } else { "projects" }) -and $inside.Count -eq 0 -and (Test-Path "$data\projects\holiday\project.json"))
$left = (Get-ChildItem -Force "$data\projects" | ForEach-Object Name) -join ", "
Test-That "and beside the projects: $left" ($left -notmatch "small|deleted|models|fetch")
$left = @(foreach ($one in "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run", "HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce") { (Get-ItemProperty $one -ErrorAction SilentlyContinue).PSObject.Properties | Where-Object { "$($_.Name) $($_.Value)" -match "bopcut" } | ForEach-Object Name }) + @(Get-ChildItem HKCU:\Software | Where-Object { $_.PSChildName -match "bopcut" } | ForEach-Object Name)
Test-That "nothing in the registry or at the start of Windows: $($left -join ', ')" ($left.Count -eq 0)

function New-Text($path) { New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null; Set-Content -Encoding ascii $path "dear" }
"== projects that somebody keeps inside of the program's folder stay"
Remove-Item "$place\mine.txt"
$null = Start-Process $Older -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -PassThru -Wait
New-Text "$place\app\blood\data\projects\holiday\project.json"
$run = Start-Process $Setup -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -PassThru -Wait
$version = (Get-Content "$place\versions\current.json" -Raw | ConvertFrom-Json).now
Test-That "installed over it, and they are there" ($run.ExitCode -eq 0 -and $version -and (Test-Path "$place\app\blood\data\projects\holiday\project.json"))
New-Text "$place\versions\$version\data\projects\holiday\project.json"
New-Text "$place\versions\projects\holiday\project.json"
Remove-It "/projects"
foreach ($one in "app\blood\data", "versions\$version\data", "versions") { Test-That "removed, and those in $one are there" (Test-Path "$place\$one\projects\holiday\project.json") }
Remove-Item -Recurse -Force $place

"== what lies behind a link to another folder stays"
foreach ($word in "/keep", "/projects") {
	foreach ($whole in $false, $true) {
		$case = "$env:RUNNER_TEMP\links\$($word.Substring(1)) $whole"
		$data = "$case\data"
		$far = "$case\far"
		$env:BOPCUT_NEXT_DATA = $data
		New-Text "$data\port"
		New-Text "$data\tools\ffmpeg.exe"
		New-Text "$data\tools\mine.txt"
		foreach ($one in "project", "media", "models") { New-Text "$far\$one\deep\dear.txt" }
		# The projects, here or on another disk that a link leads to.
		$projects = if ($whole) { "$far\projects" } else { "$data\projects" }
		New-Text "$projects\holiday\project.json"
		New-Text "$projects\.fetch\half.txt"
		if ($whole) { New-Item -ItemType Junction -Path "$data\projects" -Target $projects | Out-Null }
		New-Item -ItemType Junction -Path "$projects\linked" -Target "$far\project" | Out-Null
		New-Item -ItemType SymbolicLink -Path "$projects\holiday\media" -Target "$far\media" | Out-Null
		New-Item -ItemType Junction -Path "$projects\.models" -Target "$far\models" | Out-Null

		$run = Start-Process $Setup -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -PassThru -Wait
		Test-That "installed without a question, answer $($run.ExitCode)" ($run.ExitCode -eq 0 -and (Test-Path $entry))
		Remove-It $word
		"$word, projects behind a link: $whole"
		Test-That "the tool is gone, and what somebody else put beside it is there" (-not (Test-Path "$data\tools\ffmpeg.exe") -and (Test-Path "$data\tools\mine.txt"))
		foreach ($one in "project", "media", "models") { Test-That "what is behind the link in $one is there" (Test-Path "$far\$one\deep\dear.txt") }
		if ($word -eq "/keep") {
			Test-That "the projects are there, with their links" ((Test-Path "$data\projects\holiday\project.json") -and (Test-Path "$data\projects\holiday\media\deep\dear.txt") -and (Test-Path "$data\projects\linked\deep\dear.txt"))
			Test-That "what was fetched is gone only from a folder of its own" ((Test-Path "$projects\.fetch\half.txt") -eq $whole)
		} else {
			Test-That "the folder of the projects is gone" (-not (Test-Path "$data\projects"))
			Test-That "projects behind a link are there: $whole" ((Test-Path "$projects\holiday\project.json") -eq $whole)
		}
	}
}
"PASS"
