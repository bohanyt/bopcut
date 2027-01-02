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
		Wait-Save "Save the export"
		[Windows.Forms.SendKeys]::SendWait("^a")
		[Windows.Forms.SendKeys]::SendWait($film)
		Start-Sleep -Milliseconds 500
		$asked = Get-Date
		[Windows.Forms.SendKeys]::SendWait("{ENTER}")
		if ($time -eq 2) {
			Wait-Save "Confirm Save As"
			[Windows.Forms.SendKeys]::SendWait("%y")
		}
		Use-Page picked
		$is = Get-Item $film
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
	Test-That "the window waits for a download and closes" ($first.WaitForExit(120000))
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
