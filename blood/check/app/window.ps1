# Opens the packed editor by bopcut.exe, as a double press on it does, and looks at its window:
#   window.ps1 -Folder <bopcut-next> -Out <folder for pictures and logs> [-Times <many> -Kind <zip, film, stays or served> -Net <open or silent>]
# With -Times it only has a large file downloaded so often, and says of each one how long it took. With -Net silent nobody
# outside of the computer answers the browser meanwhile.
# What is in the page is looked at by window.mjs, through the port for that of WebView2.
param([Parameter(Mandatory)][string]$Folder, [Parameter(Mandatory)][string]$Out, [int]$Times = 0, [string]$Kind = "zip", [string]$Net = "open")
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Out | Out-Null

Add-Type -AssemblyName System.Drawing, System.Windows.Forms, UIAutomationClient, UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win {
	[StructLayout(LayoutKind.Sequential)] public struct Box { public int Left, Top, Right, Bottom; }
	[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Box box);
	[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how);
	[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
	[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
	[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
	[DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool paint);
	[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
	[StructLayout(LayoutKind.Sequential)] public struct Spot { public int X, Y; }
	[DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr window, ref Spot spot);
	[DllImport("user32.dll")] static extern void mouse_event(uint what, int x, int y, uint data, UIntPtr more);
	[DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr a, IntPtr b, uint how, uint time, out IntPtr answer);
	/// And when it does not end after all.
	public static void StaysAfterAll(IntPtr window) { IntPtr answer; SendMessageTimeout(window, 0x16, IntPtr.Zero, IntPtr.Zero, 0, 9000, out answer); }
	public static void Down() { mouse_event(2, 0, 0, 0, UIntPtr.Zero); }
	public static void Up() { mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
	/// As Windows asks each window before it ends.
	public static long AskToEnd(IntPtr window) { IntPtr answer; return SendMessageTimeout(window, 0x11, IntPtr.Zero, IntPtr.Zero, 0, 9000, out answer) == IntPtr.Zero ? -1 : answer.ToInt64(); }
}
"@
[void][Win]::SetProcessDPIAware()
. "$PSScriptRoot\seen.ps1"

$data = Join-Path $env:RUNNER_TEMP "window data"
$port = 9333
$env:BOPCUT_NEXT_DATA = $data
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$port --use-fake-device-for-media-stream --enable-unsafe-webgpu --use-webgpu-adapter=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist"
# An address that nobody has: who asks it waits.
if ($Net -eq "silent") { $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS += ' --host-resolver-rules="MAP * 10.255.255.1, EXCLUDE 127.0.0.1"' }
$exe = "$Folder\bopcut.exe"

function Test-That($what, $is) { if ($is) { "ok    $what" } else { throw "FAILED $what" } }
function Wait-For($seconds, [scriptblock]$until) {
	$end = (Get-Date).AddSeconds($seconds)
	while ((Get-Date) -lt $end) { if (& $until) { return $true }; Start-Sleep -Milliseconds 50 }
	return $false
}
function Get-Nodes { @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -like "$Folder*" }) }
function Get-Views { @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like "*window data*" }) }
function Get-Window($process) { $process.Refresh(); if ($process.HasExited) { [IntPtr]::Zero } else { $process.MainWindowHandle } }
function Get-Place($handle) { $box = New-Object Win+Box; [void][Win]::GetWindowRect($handle, [ref]$box); "$($box.Left) $($box.Top) $($box.Right - $box.Left) $($box.Bottom - $box.Top)" }
# What a person sees of the window, as a picture; answers the colour of its middle.
function Save-Window($handle, $name) {
	$box = New-Object Win+Box
	[void][Win]::GetWindowRect($handle, [ref]$box)
	$picture = New-Object Drawing.Bitmap ([Math]::Max(1, $box.Right - $box.Left)), ([Math]::Max(1, $box.Bottom - $box.Top))
	$pen = [Drawing.Graphics]::FromImage($picture)
	$pen.CopyFromScreen($box.Left, $box.Top, 0, 0, $picture.Size)
	$pen.Dispose()
	$color = $picture.GetPixel([int]($picture.Width / 2), [int]($picture.Height * 0.8))
	$picture.Save("$Out\$name.png")
	$picture.Dispose()
	$color
}
function Use-Page($what) {
	node "$PSScriptRoot\window.mjs" $what $port $Out
	if ($LASTEXITCODE) { throw "FAILED in the page: $what" }
}
# Presses a button of a box of the window, which is found by its name.
function Get-Box($button) {
	$is = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::NameProperty), $button
	$all = [Windows.Automation.AutomationElement]::FromHandle($handle).FindFirst([Windows.Automation.TreeScope]::Descendants, $is)
	if (-not $all) { $all = [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.ProcessId -eq $first.Id } | ForEach-Object { $_.FindFirst([Windows.Automation.TreeScope]::Descendants, $is) } | Select-Object -First 1 }
	$all
}
function Push-Button($button) {
	if (-not (Wait-For 15 { Get-Box $button })) { throw "FAILED no button `"$button`"" }
	Start-Sleep -Milliseconds 300
	$box = (Get-Box $button).Current.BoundingRectangle
	[void][Win]::SetCursorPos([int]($box.X + $box.Width / 2), [int]($box.Y + $box.Height / 2))
	Start-Sleep -Milliseconds 100
	[Win]::Down(); [Win]::Up()
}
# A second start of the program brings the window to the front, for the keys that are pressed then.
function Show-Front {
	$again = Start-Process $exe -PassThru
	$null = $again.WaitForExit(10000)
	Start-Sleep 1
	if ([Win]::GetForegroundWindow() -ne $handle) { "the window is not in front" }
}
function Save-Screen($name) {
	$screen = [Windows.Forms.Screen]::PrimaryScreen.Bounds
	$picture = New-Object Drawing.Bitmap $screen.Width, $screen.Height
	[Drawing.Graphics]::FromImage($picture).CopyFromScreen(0, 0, 0, 0, $picture.Size)
	$picture.Save("$Out\$name.png")
}
# Whether the page is seen in the window, and not only its ground: one picture has many colours then.
function Test-Seen($when) {
	Start-Sleep 2
	$count = Get-Colors $when
	if ($count -lt 12) {
		"empty $when; what brings it back:"
		Start-Sleep 3
		"  waiting: $(Get-Colors $when)"
		$box = New-Object Win+Box
		[void][Win]::GetWindowRect($handle, [ref]$box)
		[void][Win]::MoveWindow($handle, $box.Left, $box.Top, $box.Right - $box.Left, $box.Bottom - $box.Top + 9, $true)
		Start-Sleep 2
		"  another size: $(Get-Colors $when)"
		[void][Win]::ShowWindow($handle, 6); Start-Sleep 1; [void][Win]::ShowWindow($handle, 9); Start-Sleep 2
		"  down and up: $(Get-Colors $when)"
		Show-Front
		"  to the front: $(Get-Colors $when)"
	}
	Test-That "the page is seen $when, in $count colours" ($count -ge 12)
}
function Get-Colors($when) {
	$box = New-Object Win+Box
	[void][Win]::GetWindowRect($handle, [ref]$box)
	$picture = New-Object Drawing.Bitmap ($box.Right - $box.Left), ($box.Bottom - $box.Top)
	[Drawing.Graphics]::FromImage($picture).CopyFromScreen($box.Left, $box.Top, 0, 0, $picture.Size)
	$colors = @{}
	for ($y = 60; $y -lt $picture.Height - 20; $y += 7) { for ($x = 20; $x -lt $picture.Width - 20; $x += 7) { $colors[$picture.GetPixel($x, $y).ToArgb()] = $true } }
	$picture.Save("$Out\seen-$($when -replace "\W+", "-").png")
	$colors.Count
}
function Show-Trouble($what) {
	"windows now:"; [Seen]::Now() | ForEach-Object { "  $_" }
	foreach ($name in "window-log.txt", "log.txt") { if (Test-Path "$data\$name") { "== $name"; Get-Content "$data\$name" -Tail 60; Copy-Item "$data\$name" $Out } }
	Save-Screen "failed-$($what -replace "\W+", "-")"
}

$failed = @()
# A part of the check. One that fails is told of, all that runs is ended, and the next one begins anew.
function Step($name, [scriptblock]$does) {
	"== $name"
	try { . $does } catch {
		"$_"
		Show-Trouble $name
		$script:failed += $name
		Get-Process bopcut, msedge -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
		Start-Sleep 2
		@(Get-Nodes) + @(Get-Views) | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
	}
}
$downloads = (New-Object -ComObject Shell.Application).NameSpace("shell:Downloads").Self.Path
function Test-Download($what, $is, $bytes) {
	$got = @(Get-ChildItem $downloads | Where-Object { $old.Name -notcontains $_.Name })
	"in the downloads: $(@($got | ForEach-Object { "$($_.Name) $($_.Length)" }) -join ', ')"
	Test-That $what ($got.Count -eq 1 -and $got[0].Name -match $is -and $got[0].Length -ge $bytes)
}
function Wait-Save($title) {
	Test-That "Windows shows `"$title`"" (Wait-For 20 { [Seen]::Now() -match "\| $title" })
	Start-Sleep 1
}
# Answers the window to save in, over a film from before when `$isOver`.
function Save-To($to, $isOver) {
	Wait-Save "Save the export"
	[Windows.Forms.SendKeys]::SendWait("^a")
	[Windows.Forms.SendKeys]::SendWait($to)
	Start-Sleep -Milliseconds 500
	[Windows.Forms.SendKeys]::SendWait("{ENTER}")
	if ($isOver) {
		Wait-Save "Confirm Save As"
		[Windows.Forms.SendKeys]::SendWait("%y")
	}
}
function Close-Window {
	if (-not $first -or $first.HasExited) { return }
	[void]$first.CloseMainWindow()
	Test-That "the window closes" ($first.WaitForExit(30000))
}
function Get-Media { @(Get-ChildItem "$data\projects" -File -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.DirectoryName -like "*\media" } | ForEach-Object Name) }
# The window with the first project, when it is not there.
function Open-Window {
	if ($first -and -not $first.HasExited) { return }
	$script:first = Start-Process $exe -PassThru
	$null = $first.Handle
	Use-Page open
	Use-Page again
	$script:handle = Get-Window $first
}
# One large file after the other: as zip or film the page has it and the window is closed at once, one stays open, and one
# comes from the editor.
if ($Times) {
	function Get-Ends { @(Get-Content "$data\window-log.txt" -ErrorAction SilentlyContinue | Where-Object { $_ -match "Download to .*: \w+" }) }
	$stood = 0
	for ($n = 1; $n -le $Times; $n++) {
		try {
			if (-not $first -or $first.HasExited) {
				# A computer that never had the editor: what the browser learned of files is forgotten.
				$data = Join-Path $env:RUNNER_TEMP "window data $n"
				$env:BOPCUT_NEXT_DATA = $data
				$first = Start-Process $exe -PassThru
				$null = $first.Handle
				Use-Page open | Out-Null
				Use-Page project | Out-Null
				if ($Kind -eq "served") { Use-Page given }
			}
			$handle = Get-Window $first
			$ends = (Get-Ends).Count
			$clock = [Diagnostics.Stopwatch]::StartNew()
			Use-Page "large-$Kind"
			$closes = $Kind -ne "stays"
			if ($closes) { [void]$first.CloseMainWindow() }
			$isOver = Wait-For 60 { if ($closes) { $first.HasExited } else { (Get-Ends).Count -gt $ends } }
			"$n  $Kind  $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s  $(if (-not $isOver) { "STANDS" })  $((Get-Ends | Select-Object -Last 1) -replace "^.*Downloads.", '')"
			if ($isOver -and (Get-Ends | Select-Object -Last 1) -notmatch ": Completed$") { throw "FAILED it did not come" }
			if (-not $isOver) {
				$stood++
				foreach ($wait in 0, 10, 40) {
					Start-Sleep $wait
					Get-ChildItem $downloads -Force | ForEach-Object { "    $(Get-Date -Format HH:mm:ss) $($_.Name) $($_.Length)" }
					Get-Views | ForEach-Object { "    $($_.ProcessId) $(([regex]"--type=\S+|--utility-sub-type=\S+").Matches($_.CommandLine) -join ' ') $([Math]::Round(($_.KernelModeTime + $_.UserModeTime) / 1e7, 1)) s $([Math]::Round($_.WorkingSetSize / 1e6)) MB" }
				}
				node "$PSScriptRoot\window.mjs" going $port $Out
				Show-Trouble "$Kind $n"
			}
		} catch {
			"$n  $Kind  $_"
			$stood++
			Show-Trouble "$Kind $n"
			$isOver = $false
		}
		if (-not $isOver) {
			Get-Process bopcut -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
			Start-Sleep 2
			@(Get-Nodes) + @(Get-Views) | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
			$first = $null
			Start-Sleep 2
		}
		$odd = @(Get-Content "$data\window-log.txt" -ErrorAction SilentlyContinue | Where-Object { $_ -match "stands still" })
		if ($odd) {
			$odd | ForEach-Object { "    $_" }
			Get-ChildItem $downloads -File | Where-Object { $_.Length -gt 1e8 } | ForEach-Object { "    $($_.Name) has $((Get-Item $_.FullName -Stream * | ForEach-Object { "$($_.Stream) $($_.Length)" }) -join ', ')" }
		}
		Get-ChildItem $downloads -File | Where-Object { $_.Length -gt 1e8 -or $_.Name -match "crdownload|\.tmp$" } | Remove-Item -Force -ErrorAction SilentlyContinue
		# The browser leaves what it had of the file, and has less room for the next one then.
		if ($Kind -ne "stays") {
			if (Test-Path "$data\window-log.txt") { Copy-Item "$data\window-log.txt" "$Out\window-log-$n.txt" }
			$null = Wait-For 10 { @(Get-Views).Count -eq 0 }
			Remove-Item $data -Recurse -Force -ErrorAction SilentlyContinue
		}
	}
	"$stood of $Times stood still or did not come"
	exit [int]($stood -gt 0)
}

Step "it opens" {
	$script:before = [Seen]::Now()
	$script:clock = [Diagnostics.Stopwatch]::StartNew()
	$script:first = Start-Process $exe -PassThru
	$null = $first.Handle
	Test-That "the window comes" (Wait-For 20 { (Get-Window $first) -ne [IntPtr]::Zero })
	$script:handle = Get-Window $first
	$at = $clock.Elapsed.TotalSeconds
	Start-Sleep -Milliseconds 150
	$color = Save-Window $handle "window-waiting"
	"the window is there after $([Math]::Round($at, 2)) s, and is $color"
	Test-That "it is dark from the beginning" ($color.R -lt 60 -and $color.G -lt 60 -and $color.B -lt 60)

	Use-Page open
	"the page is there after $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s"
	Start-Sleep 1
	$null = Save-Window $handle "window-first-page"
	Use-Page project
	Use-Page may
	Start-Sleep 2
	$null = Save-Window $handle "window-project"
	$first.Refresh()
	"its title is `"$($first.MainWindowTitle)`""
	Test-That "one editor runs in it: $(@(Get-Nodes).Count) programs" (@(Get-Nodes).Count -eq 2)

	# A second time: the first one comes up, and nothing else opens.
	[void][Win]::ShowWindow($handle, 6)
	Test-That "it is minimized" (Wait-For 5 { [Win]::IsIconic($handle) })
	$second = Start-Process $exe -PassThru
	Test-That "a second start ends by itself" ($second.WaitForExit(10000))
	Test-That "and brings the window back" (Wait-For 5 { -not [Win]::IsIconic($handle) })
	"in front: $([Win]::GetForegroundWindow() -eq $handle)"
	Test-Seen "after it was down"
	$new = @([Seen]::Now() | Where-Object { $before -notcontains $_ })
	"windows that came: $($new -join '; ')"
	Test-That "no window of a console, and no browser" (@($new | Where-Object { $_ -match "^(node|cmd|conhost|OpenConsole|WindowsTerminal|powershell|rundll32|msedge|chrome|firefox) \|" }).Count -eq 0)
}

Step "the browser's own keys" {
	Open-Window
	# The browser's own keys are the page's.
	Show-Front
	Use-Page listen
	foreach ($key in "{F5}", "^p", "^f") { [Windows.Forms.SendKeys]::SendWait($key); Start-Sleep -Milliseconds 400 }
	Use-Page keys
}

Step "files, full screen, links and speed" {
	Open-Window
	# A file out of the Explorer.
	$file = Join-Path $env:RUNNER_TEMP "dragged.wav"
	node -e "import('file:///' + process.argv[1].replaceAll('\\', '/')).then(({ wav, tone }) => fs.writeFileSync(process.argv[2], wav(2, tone(0.3, 300))))" "$PSScriptRoot\..\lib\sounds.mjs" $file
	[void][Win]::MoveWindow($handle, 130, 0, 890, 700, $true)
	$drag = Start-Process powershell -ArgumentList "-NoProfile -STA -ExecutionPolicy Bypass -File `"$PSScriptRoot\window-drag.ps1`" `"$file`"" -WindowStyle Hidden -PassThru
	Test-That "there is a file to drag" (Wait-For 20 { [Seen]::Now() -match "drag from here" })
	Start-Sleep 1
	[void][Win]::SetCursorPos(60, 30); Start-Sleep -Milliseconds 200
	[Win]::Down(); Start-Sleep -Milliseconds 300
	foreach ($step in 1..20) { [void][Win]::SetCursorPos(60 + $step * 27, 30 + $step * 29); Start-Sleep -Milliseconds 40 }
	Start-Sleep -Milliseconds 500
	$null = Save-Window $handle "window-dragged-over"
	[Win]::Up()
	Use-Page dropped
	$null = $drag.WaitForExit(5000)
	"ok    a file dragged from another program is in the project"

	# The preview on the whole screen, and back.
	[void][Win]::MoveWindow($handle, 60, 40, 900, 620, $true)
	$script:place = Get-Place $handle
	Use-Page full
	$screen = [Windows.Forms.Screen]::PrimaryScreen.Bounds
	Save-Screen "window-full"
	Test-That "the preview has the whole screen: $(Get-Place $handle)" ((Get-Place $handle) -eq "0 0 $($screen.Width) $($screen.Height)")
	Use-Page small
	Test-That "and gives it back: $(Get-Place $handle)" ((Get-Place $handle) -eq $place)
	Test-Seen "after the full screen"

	# Another site opens in the person's browser.
	Use-Page link
	Test-That "a link opens in the browser" (Wait-For 30 { @([Seen]::Now() | Where-Object { $_ -match "^(msedge|chrome|firefox) \|" -and $before -notcontains $_ }).Count -gt 0 })
	Start-Sleep 2
	Get-Process msedge, chrome, firefox -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

	# Behind, and down in the taskbar, it is as fast as in front.
	Use-Page slow
	[void][Win]::ShowWindow($handle, 6)
	Start-Sleep 12
	Use-Page slow
	[void][Win]::ShowWindow($handle, 9)
	Test-Seen "after a while down"
}

Step "the full screen by a real press and a real Escape, after the window was down" {
	Open-Window
	Show-Front
	[void][Win]::MoveWindow($handle, 30, 20, 960, 700, $true)
	Start-Sleep 1
	$script:place = Get-Place $handle
	$said = @(node "$PSScriptRoot\window.mjs" whole $port $Out) -join " "
	if ($said -notmatch "at (\d+) (\d+)") { throw "FAILED there is no button for the full screen: $said" }
	$at = [int]$Matches[1], [int]$Matches[2]
	$screen = [Windows.Forms.Screen]::PrimaryScreen.Bounds
	$wrong = @()
	foreach ($time in "before it was down", "after it was down", "after it was down again") {
		if ($time -ne "before it was down") {
			[void][Win]::ShowWindow($handle, 6)
			Start-Sleep 3
			[void][Win]::ShowWindow($handle, 9)
			Start-Sleep 2
		}
		$spot = New-Object Win+Spot
		[void][Win]::ClientToScreen($handle, [ref]$spot)
		[void][Win]::SetCursorPos($spot.X + $at[0], $spot.Y + $at[1]); Start-Sleep -Milliseconds 300
		[Win]::Down(); Start-Sleep -Milliseconds 60; [Win]::Up()
		$isFull = Wait-For 5 { (Get-Place $handle) -eq "0 0 $($screen.Width) $($screen.Height)" }
		Start-Sleep 1
		Save-Screen "window-whole-$($time -replace "\W+", "-")"
		[Windows.Forms.SendKeys]::SendWait("{ESC}")
		$isBack = Wait-For 5 { (Get-Place $handle) -eq $place }
		"${time}: full $isFull, back $isBack, at $(Get-Place $handle), in front $([Win]::GetForegroundWindow() -eq $handle)"
		Use-Page whole-says
		if (-not $isFull -or -not $isBack) { $wrong += $time; if ((Get-Place $handle) -ne $place) { Use-Page small } }
	}
	Test-That "a press has the whole screen, and Escape gives it back, each time: $($wrong -join ', ')" ($wrong.Count -eq 0)
}

Step "an export is saved" {
	Open-Window
	# An export asks Windows where to. Cancelled, chosen, and over the same file again.
	$script:film = Join-Path $env:RUNNER_TEMP "my films\first one.wav"
	New-Item -ItemType Directory -Force (Split-Path $film) | Out-Null
	Show-Front
	Use-Page sound
	Use-Page export
	Wait-Save "Save the export"
	Save-Screen "window-save-as"
	Test-That "no window warns of this site" (-not ([Seen]::Now() -match "this site"))
	[Windows.Forms.SendKeys]::SendWait("{ESC}")
	Use-Page cancelled
	foreach ($time in 1, 2) {
		Use-Page export
		$asked = Get-Date
		Save-To $film ($time -eq 2)
		Use-Page picked
		$is = Get-Item $film
		Test-That "nothing else is in its folder" (@(Get-ChildItem -Force (Split-Path $film)).Count -eq 1)
		Test-That "the film is where it was chosen, $($is.Length) bytes" ($is.Length -gt 100000 -and $is.LastWriteTime -ge $asked.AddSeconds(-2))
	}
	$script:old = @(Get-ChildItem $downloads)
	foreach ($how in "without", "refusing") {
		Use-Page $how
		Use-Page press
		Use-Page downloaded
	}
	$got = @(Get-ChildItem $downloads | Where-Object { $old.Name -notcontains $_.Name })
	Test-That "without that window it is in the downloads, each time: $(@($got | ForEach-Object { "$($_.Name) $($_.Length)" }) -join ', ')" (@($got | Where-Object { $_.Length -gt 100000 }).Count -eq 2)
	$null = Save-Window $handle "window-downloaded"
}

Step "a player has the film from before open" {
	Open-Window
	Show-Front
	$folder = Split-Path $film
	$long = (Get-Item $film).Length
	Set-Content $film "the film of last year"
	# Not a file, but it has the name.
	New-Item -ItemType Directory "$folder\first one (2).wav" | Out-Null
	$player = [IO.File]::Open($film, "Open", "Read", "Read")
	try {
		Use-Page export
		Save-To $film $true
		Use-Page beside
		$null = Save-Window $handle "window-beside"
	} finally { $player.Dispose() }
	"in the folder: $(@(Get-ChildItem -Force $folder | ForEach-Object { "$($_.Name) $($_.Length)" }) -join ', ')"
	Test-That "the new film is beside it, and that one as it was" ((Get-Item "$folder\first one (3).wav").Length -eq $long -and (Get-Content $film) -eq "the film of last year" -and @(Get-ChildItem -Force $folder).Count -eq 3)
	Remove-Item "$folder\first one (2).wav", "$folder\first one (3).wav"
}

Step "a browser exports to the same name after the window did" {
	Open-Window
	Show-Front
	$to = Join-Path $env:RUNNER_TEMP "my films\twice.wav"
	Use-Page export
	Save-To $to $false
	Use-Page picked
	# Where a browser writes until its film is whole.
	Set-Content "$to.crswap" "half a film of the browser"
	Close-Window
	Test-That "what the browser writes stays when the window closes" (Test-Path "$to.crswap")
	Test-That "and the window's film" ((Get-Item $to).Length -gt 100000)
}

Step "an export waits, and a browser begins at the same name" {
	Open-Window
	Show-Front
	$to = Join-Path $env:RUNNER_TEMP "my films\waits.wav"
	Use-Page waits
	Save-To $to $false
	Use-Page waits-on
	Set-Content "$to.crswap" "half a film of the browser"
	Close-Window
	Test-That "what the browser writes stays" (Test-Path "$to.crswap")
	Test-That "and the empty file of the export goes" (-not (Test-Path $to))
}

Step "a page of the version before exports over a film" {
	Open-Window
	Show-Front
	$to = Join-Path $env:RUNNER_TEMP "my films\older.wav"
	Set-Content $to "the film of last year"
	Use-Page older
	Save-To $to $true
	Use-Page older-writes
	Close-Window
	Test-That "its film is where it was chosen: $(Get-Content $to)" ((Get-Content $to) -eq "the film of the older page" -and -not (Test-Path ($to -replace "\.wav$", " (2).wav")))
}

Step "captions or a cutout that the page makes are not cut off" {
	Open-Window
	Use-Page own-on
	[void]$first.CloseMainWindow()
	Push-Button "Close when it is done"
	Start-Sleep 3
	Test-That "the window waits for them" (-not $first.HasExited)
	Use-Page own-off
	Test-That "and closes when they are done" ($first.WaitForExit(20000))
}

# The window starts with a list of exports of the time before; answers how many seconds it took to come.
function Start-With($lines) {
	Close-Window
	Set-Content "$data\window-exports.txt" $lines
	$clock.Restart()
	$script:first = Start-Process $exe -PassThru
	$null = $first.Handle
	$isThere = Wait-For 90 { $first.HasExited -or (Get-Window $first) -ne [IntPtr]::Zero }
	$seconds = [Math]::Round($clock.Elapsed.TotalSeconds, 1)
	"the window came after $seconds s: $($isThere -and -not $first.HasExited)"
	Test-That "the window comes at once" ($isThere -and -not $first.HasExited -and $seconds -lt 8)
	Use-Page open
	$script:handle = Get-Window $first
}
Step "an export went to a folder of the network that is away" {
	# Nobody has this address.
	Start-With "1|1|\\10.255.255.1\films\away.mp4"
	$clock.Restart()
	$null = Test-Path "\\10.255.255.1\films"
	"the folder takes $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s more to say that it is not there"
	Test-That "it is tried again another time" (Test-Path "$data\window-exports.txt")
	Close-Window
}

Step "the list of exports is damaged" {
	$month = [DateTime]::UtcNow.AddDays(-31).Ticks
	Start-With "5|1|C:\films\a`"b<.mp4", "what", "9|1||", "5|1|Q:\films\old.mp4|$month"
	Test-That "what says nothing, or is too old, is forgotten" (Wait-For 15 { -not (Test-Path "$data\window-exports.txt") })
	Close-Window
}

Step "an export was cut off on a disk that is not plugged in" {
	$stick = Join-Path $env:RUNNER_TEMP "stick"
	New-Item -ItemType Directory -Force $stick | Out-Null
	New-Item -ItemType File "$stick\gone.mp4" | Out-Null
	Set-Content "$stick\gone.mp4.crswap" "half a film"
	$made = (Get-Item "$stick\gone.mp4").CreationTimeUtc.Ticks
	subst Q: /D | Out-Null
	Start-With "$made|1|Q:\gone.mp4"
	Start-Sleep 2
	Test-That "nothing can be done yet" (Test-Path "$stick\gone.mp4")
	subst Q: $stick
	try { Close-Window } finally { subst Q: /D }
	"on it: $(@(Get-ChildItem -Force $stick | ForEach-Object Name) -join ', ')"
	Test-That "what it left goes when the disk is there again" (@(Get-ChildItem -Force $stick).Count -eq 0)
}

Step "closing asks" {
	Open-Window
	# What goes on is not cut off.
	Use-Page busy-export
	[void]$first.CloseMainWindow()
	$null = Wait-For 15 { Get-Box "Keep it open" }
	$null = Save-Window $handle "window-asks"
	Push-Button "Keep it open"
	Start-Sleep 1
	Test-That "it stays when the person wants that" (-not $first.HasExited)
	[void]$first.CloseMainWindow()
	Push-Button "Close when it is done"
	Test-That "it goes down" (Wait-For 5 { [Win]::IsIconic($handle) })
	Start-Sleep 2
	Test-That "and waits" (-not $first.HasExited)
	[void][Win]::ShowWindow($handle, 9)
	Start-Sleep 1
	Test-That "Windows is told to wait for an export" ([Win]::AskToEnd($handle) -eq 0)
	[Win]::StaysAfterAll($handle)
	# Another page of the editor exports: the end of this window would end that too.
	Use-Page busy-
	Use-Page other-on
	[void]$first.CloseMainWindow()
	Push-Button "Keep it open"
	Start-Sleep 1
	Test-That "another page's export is asked about" (-not $first.HasExited)
	Use-Page other-off
	Use-Page busy-steps
	$clock.Restart()
	[void]$first.CloseMainWindow()
	Push-Button "Keep it open"
	"steps that do not get through are asked about after $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s"
	Use-Page busy-
	Start-Sleep 1
	if ($first.HasExited) { throw "FAILED it stays after Windows did not end after all" }
	# It is over while the box is there, and nobody presses anything.
	Use-Page busy-export
	[void]$first.CloseMainWindow()
	Test-That "it asks once more" (Wait-For 15 { Get-Box "Keep it open" })
	Use-Page busy-
	Test-That "the box goes by itself when it is over, and the window closes" ($first.WaitForExit(15000))
}

Step "the editor falls over, and a take is kept" {
	Open-Window
	# The editor falls over under the window: it comes again by itself.
	$inner = Get-Nodes | Where-Object { $_.CommandLine -like "*app.js*" } | Select-Object -First 1
	Stop-Process -Id $inner.ProcessId -Force
	Test-That "an editor that fell over comes again" (Wait-For 30 { $now = @(Get-Nodes); $now.Count -eq 2 -and @($now | Where-Object { $_.ProcessId -eq $inner.ProcessId }).Count -eq 0 })
	Use-Page online
	[void][Win]::MoveWindow($handle, 90, 50, 860, 610, $true)
	$script:place = Get-Place $handle

	# It is closed in the middle of a take: that is kept first.
	$script:media = Get-Media
	Use-Page record
	$clock.Restart()
	[void]$first.CloseMainWindow()
	Test-That "it closes" ($first.WaitForExit(15000))
	$takes = @(Get-Media | Where-Object { $media -notcontains $_ })
	Test-That "the take is in the project: $($takes -join ', ')" ($takes.Count -ge 1)
	"it took $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s"
	Test-That "the editor ended with it" (Wait-For 5 { @(Get-Nodes).Count -eq 0 })
	Test-That "and WebView2 too" (Wait-For 15 { @(Get-Views).Count -eq 0 })
	$said = Get-Content "$data\log.txt" -Raw
	Test-That "the editor was ended as a person ends it" ($said -match "Stopping\.")
}

Step "it comes where it was, and a film is finished" {
	# It falls over: nothing of it stays. And it comes where it was.
	$script:first = Start-Process $exe -PassThru
	$null = $first.Handle
	Test-That "the window comes again" (Wait-For 20 { (Get-Window $first) -ne [IntPtr]::Zero })
	Start-Sleep 1
	Test-That "where it was: $(Get-Place (Get-Window $first))" ((Get-Place (Get-Window $first)) -eq $place)
	Test-That "it opens again" (Wait-For 40 { @(Get-Nodes).Count -eq 2 -and @(Get-Views).Count -gt 2 })

	# A film is being written when the window is closed: it goes down, and closes when the film is whole.
	$script:handle = Get-Window $first
	$script:film = Join-Path $env:RUNNER_TEMP "my films\whole.mp4"
	Show-Front
	Use-Page film
	Wait-Save "Save the export"
	[Windows.Forms.SendKeys]::SendWait("^a")
	[Windows.Forms.SendKeys]::SendWait($film)
	Start-Sleep -Milliseconds 500
	[Windows.Forms.SendKeys]::SendWait("{ENTER}")
	Start-Sleep 1
	$clock.Restart()
	[void]$first.CloseMainWindow()
	$null = Wait-For 10 { $first.HasExited -or (Get-Box "Close when it is done") }
	if ($first.HasExited) { "the film was done before anybody could ask" } else { Push-Button "Close when it is done" }
	Test-That "the window closes by itself" ($first.WaitForExit(240000))
	"after $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s"
	# The index of an MP4 file is written last.
	$text = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($film))
	"the film: $($text.Length) bytes"
	Test-That "the film is whole" ($text.Length -gt 10000 -and $text.Contains("moov"))
}

Step "a download is not lost" {
	# The same as a download, and the window is closed in the middle of it: the file is there, whole.
	$script:first = Start-Process $exe -PassThru
	$null = $first.Handle
	Use-Page filmed
	$script:handle = Get-Window $first
	$script:old = @(Get-ChildItem $downloads)
	Use-Page press-now
	[void]$first.CloseMainWindow()
	$null = Wait-For 10 { $first.HasExited -or (Get-Box "Close when it is done") }
	if ($first.HasExited) { "the film was done before anybody could ask" } else { Push-Button "Close when it is done" }
	Test-That "the window closes by itself after a download" ($first.WaitForExit(240000))
	Test-Download "a film that is downloaded is not lost by closing" "\.mp4$" 10000

	$script:first = Start-Process $exe -PassThru
	$null = $first.Handle
	Use-Page open
	Use-Page project
	$script:handle = Get-Window $first
	$script:old = @(Get-ChildItem $downloads)
	Use-Page large
	[void]$first.CloseMainWindow()
	$isClosed = $first.WaitForExit(120000)
	"in the folder: $(@(Get-ChildItem -Force $downloads | ForEach-Object { "$($_.Name) $($_.Length)" }) -join ', ')"
	Test-That "the window waits for a download and closes" $isClosed
	Test-Download "a large file is there, whole" "^large.*\.zip$" 250000000

	# One that fails right before the window is closed: the person is told, and the window goes when they close it again.
	$script:first = Start-Process $exe -PassThru
	$null = $first.Handle
	Use-Page open
	Use-Page project
	$script:handle = Get-Window $first
	Use-Page lost
	[void]$first.CloseMainWindow()
	Test-That "a download that failed is told when the window is closed" (Wait-For 15 { Get-Box "lost.zip was not saved." })
	Save-Screen "lost"
	Push-Button "OK"
	Start-Sleep 1
	Test-That "the window is still there then" (-not $first.HasExited)
	[void]$first.CloseMainWindow()
	Test-That "and closes the next time" ($first.WaitForExit(15000))
}

Step "an AI's export is not cut off" {
	$script:first = $null
	# The browser that makes that film has no graphics card here.
	$browser = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
	$env:BLOOD_BROWSER = "`"$browser`" --use-webgpu-adapter=swiftshader --ignore-gpu-blocklist"
	Open-Window
	$ai = Start-Process node -ArgumentList "`"$PSScriptRoot\window.mjs`" assistant $port `"$Out`"" -PassThru -WindowStyle Hidden -RedirectStandardOutput "$Out\ai.txt" -RedirectStandardError "$Out\ai-errors.txt"
	$null = $ai.Handle
	Use-Page assistant-goes
	[void]$first.CloseMainWindow()
	if (-not (Wait-For 10 { Get-Box "Close when it is done" })) { throw "FAILED nobody asks: $(Get-Content "$Out\ai.txt", "$Out\ai-errors.txt")" }
	$null = Save-Window $handle "window-asks-for-an-ai"
	Push-Button "Close when it is done"
	$clock.Restart()
	$isOver = $ai.WaitForExit(180000)
	"the AI waited $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s:"
	Get-Content "$Out\ai.txt", "$Out\ai-errors.txt"
	Test-That "the AI's export ends" $isOver
	$isClosed = $first.WaitForExit(20000)
	if (-not $isClosed) { foreach ($i in 1..3) { Use-Page going-says; Start-Sleep 3 } }
	Test-That "the window closes when the AI's film is done" $isClosed
	Test-That "the AI has its film" ($ai.ExitCode -eq 0)
	Remove-Item Env:BLOOD_BROWSER
}

# Answers the window to save in, for an export that takes minutes, and waits until that goes on.
function Start-Long($to, $isThere) {
	Use-Page long
	Wait-Save "Simpan hasil export"
	[Windows.Forms.SendKeys]::SendWait("^a")
	[Windows.Forms.SendKeys]::SendWait($to)
	Start-Sleep -Milliseconds 500
	[Windows.Forms.SendKeys]::SendWait("{ENTER}")
	if ($isThere) { Wait-Save "Confirm Save As"; [Windows.Forms.SendKeys]::SendWait("%y") }
	Use-Page goes
	"while it goes on: $(Get-Films)"
}
function Get-Films { (Get-ChildItem $films | ForEach-Object { "$($_.Name) $($_.Length)" }) -join ", " }
Step "an export that is cut off leaves no empty file" {
	$script:films = Join-Path $env:RUNNER_TEMP "cut off"
	New-Item -ItemType Directory -Force $films | Out-Null
	Set-Content "$films\old.mp4" "the film of last year"
	New-Item -ItemType File "$films\empty.mp4" | Out-Null
	$right = Get-Films
	$script:first = $null
	Open-Window
	Show-Front
	Start-Long "$films\new.mp4"
	Use-Page stopped
	Test-That "stopped in the window: $(Get-Films)" ((Get-Films) -eq $right)
	foreach ($one in "new", "old", "empty") {
		Open-Window
		Show-Front
		Start-Long "$films\$one.mp4" ($one -ne "new")
		[void]$first.CloseMainWindow()
		Push-Button "Tutup sekarang"
		Test-That "it closes" ($first.WaitForExit(30000))
		Test-That "closed over $one.mp4: $(Get-Films)" ((Get-Films) -eq $right -and (Get-Content "$films\old.mp4") -eq "the film of last year")
	}
	# The window falls over in the middle of it: the next start takes the rest away.
	foreach ($one in "new", "old") {
		Open-Window
		Show-Front
		Start-Long "$films\$one.mp4" ($one -ne "new")
		Stop-Process -Id $first.Id -Force
		$null = Wait-For 10 { @(Get-Views).Count -eq 0 }
		"after the fall: $(Get-Films)"
		$null = $first.WaitForExit(5000)
		Open-Window
		$null = Wait-For 10 { (Get-Films) -eq $right }
		Test-That "after the next start, over $one.mp4: $(Get-Films)" ((Get-Films) -eq $right -and (Get-Content "$films\old.mp4") -eq "the film of last year")
	}
	[void]$first.CloseMainWindow()
	$null = $first.WaitForExit(30000)
}

Step "another page was first at the same file" {
	$script:first = $null
	Open-Window
	Show-Front
	Start-Long "$films\both.mp4"
	Set-Content "$films\both.mp4" "the film of the other page"
	Use-Page stopped
	Close-Window
	Test-That "its film stays when this one is stopped: $(Get-Films)" ((Test-Path "$films\both.mp4") -and (Get-Content "$films\both.mp4") -eq "the film of the other page")
}

Step "a stick is pulled while an export writes to it" {
	$script:films = Join-Path $env:RUNNER_TEMP "pulled"
	New-Item -ItemType Directory -Force $films | Out-Null
	$script:first = $null
	subst Q: $films
	try {
		Open-Window
		Show-Front
		Start-Long "Q:\pulled.mp4"
	} finally { subst Q: /D }
	Use-Page pulled
	"on it: $(Get-Films)"
	$isKnown = (Test-Path "$data\window-exports.txt") -and (Get-Content "$data\window-exports.txt" -Raw) -match "pulled\.mp4"
	subst Q: $films
	try { Close-Window } finally { subst Q: /D }
	Test-That "the window does not forget what it could not take away" $isKnown
	Test-That "it goes when the stick is there again: $(Get-Films)" (-not (Test-Path "$films\pulled.mp4"))
}

Step "the window is ended hard" {
	# With its folder named, as somebody writes it: a backslash before the quote.
	$script:first = Start-Process $exe "--data `"$data\`"" -PassThru
	$null = $first.Handle
	Use-Page open
	Test-That "it opens once more" (Wait-For 40 { @(Get-Nodes).Count -eq 2 -and @(Get-Views).Count -gt 2 })
	Stop-Process -Id $first.Id -Force
	Test-That "an end without a word takes the editor along" (Wait-For 10 { @(Get-Nodes).Count -eq 0 })
}

Step "an editor that runs already" {
	# One that runs already is shown, and stays when the window goes. The screen it was on is gone.
	Set-Content "$data\window-place.txt" "-9000 -9000 900 600 0"
	$env:BROWSER = "none"
	$editor = Start-Process "$Folder\app\node.exe" "`"$Folder\app\start.js`" --here" -PassThru -WindowStyle Hidden
	Test-That "an editor without a window runs" (Wait-For 40 { ((Get-Content "$data\log.txt" -Raw) -split "Stopping\.")[-1] -match "The editor is at" -and @(Get-Nodes).Count -eq 2 })
	Start-Sleep 2
	$script:first = Start-Process $exe -PassThru
	$null = $first.Handle
	Use-Page open
	$script:place = (Get-Place (Get-Window $first)) -split " "
	Test-That "the window is on a screen: $place" ([int]$place[0] -ge -8 -and [int]$place[1] -ge 0)
	[void]$first.CloseMainWindow()
	Test-That "the window over it closes" ($first.WaitForExit(15000))
	Start-Sleep 1
	Test-That "the editor that ran before goes on" (@(Get-Nodes).Count -eq 2)
	# It ends while a window shows it: the window starts one of its own.
	$script:first = Start-Process $exe -PassThru
	$null = $first.Handle
	Use-Page open
	$script:old = @(Get-Nodes | ForEach-Object ProcessId)
	& "$Folder\app\node.exe" "$Folder\app\start.js" --stop
	Test-That "the window starts its own when the one it showed ends" (Wait-For 40 { $now = @(Get-Nodes | Where-Object { $old -notcontains $_.ProcessId }); $now.Count -eq 2 })
	Use-Page open
	[void]$first.CloseMainWindow()
	Test-That "that one ends with it" ($first.WaitForExit(15000) -and (Wait-For 5 { @(Get-Nodes).Count -eq 0 }))
}

Step "no WebView2" {
	# A computer without WebView2.
	$script:first = Start-Process $exe "--browser" -PassThru
	$null = $first.Handle
	Test-That "without WebView2 it says so" (Wait-For 20 { (Get-Window $first) -ne [IntPtr]::Zero })
	Save-Screen "window-no-webview"
	[Windows.Forms.SendKeys]::SendWait("{ENTER}")
	Test-That "and the editor starts for the browser" ((Wait-For 40 { @(Get-Nodes).Count -ge 1 }) -and $first.WaitForExit(10000))
	Start-Sleep 5
	& "$Folder\app\node.exe" "$Folder\app\start.js" --stop
}

foreach ($name in "window-log.txt", "log.txt") { if (Test-Path "$data\$name") { Copy-Item "$data\$name" $Out } }
if ($failed.Count) { "FAILED parts: $($failed -join '; ')"; exit 1 }
"PASS"
