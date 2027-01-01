# Opens the packed editor by bopcut.exe, as a double press on it does, and looks at its window:
#   window.ps1 -Folder <bopcut-next> -Out <folder for pictures and logs>
# What is in the page is looked at by window.mjs, through the port for that of WebView2.
param([Parameter(Mandatory)][string]$Folder, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Out | Out-Null

Add-Type -AssemblyName System.Drawing, System.Windows.Forms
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
}
"@
[void][Win]::SetProcessDPIAware()
. "$PSScriptRoot\seen.ps1"

$data = Join-Path $env:RUNNER_TEMP "window data"
$port = 9333
$env:BOPCUT_NEXT_DATA = $data
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$port"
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
function Show-Trouble {
	"windows now:"; [Seen]::Now() | ForEach-Object { "  $_" }
	foreach ($name in "window-log.txt", "log.txt") { if (Test-Path "$data\$name") { "== $name"; Get-Content "$data\$name" -Tail 60; Copy-Item "$data\$name" $Out } }
	$screen = [Windows.Forms.Screen]::PrimaryScreen.Bounds
	$picture = New-Object Drawing.Bitmap $screen.Width, $screen.Height
	[Drawing.Graphics]::FromImage($picture).CopyFromScreen(0, 0, 0, 0, $picture.Size)
	$picture.Save("$Out\failed.png")
}

try {
	$before = [Seen]::Now()
	$clock = [Diagnostics.Stopwatch]::StartNew()
	$first = Start-Process $exe -PassThru
	$null = $first.Handle
	Test-That "the window comes" (Wait-For 20 { (Get-Window $first) -ne [IntPtr]::Zero })
	$handle = Get-Window $first
	$at = $clock.Elapsed.TotalSeconds
	Start-Sleep -Milliseconds 150
	$color = Save-Window $handle "window-waiting"
	"the window is there after $([Math]::Round($at, 2)) s, and is $color"
	Test-That "it is dark from the beginning" ($color.R -lt 60 -and $color.G -lt 60 -and $color.B -lt 60)

	node "$PSScriptRoot\window.mjs" open $port $Out
	if ($LASTEXITCODE) { throw "the page did not come" }
	"the page is there after $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s"
	Start-Sleep 1
	$null = Save-Window $handle "window-first-page"
	node "$PSScriptRoot\window.mjs" project $port $Out
	if ($LASTEXITCODE) { throw "the project did not open" }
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
	$new = @([Seen]::Now() | Where-Object { $before -notcontains $_ })
	"windows that came: $($new -join '; ')"
	Test-That "no window of a console, and no browser" (@($new | Where-Object { $_ -match "^(node|cmd|conhost|OpenConsole|WindowsTerminal|powershell|rundll32|msedge|chrome|firefox) \|" }).Count -eq 0)

	$clock.Restart()
	[void]$first.CloseMainWindow()
	Test-That "it closes" ($first.WaitForExit(15000))
	"it took $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s"
	Test-That "the editor ended with it" (Wait-For 5 { @(Get-Nodes).Count -eq 0 })
	Test-That "and WebView2 too" (Wait-For 15 { @(Get-Views).Count -eq 0 })
	$said = Get-Content "$data\log.txt" -Raw
	Test-That "the editor was ended as a person ends it" ($said -match "Stopping\.")

	# It falls over: nothing of it stays.
	$first = Start-Process $exe -PassThru
	$null = $first.Handle
	Test-That "it opens again" (Wait-For 40 { @(Get-Nodes).Count -eq 2 -and @(Get-Views).Count -gt 2 })
	Stop-Process -Id $first.Id -Force
	Test-That "an end without a word takes the editor along" (Wait-For 10 { @(Get-Nodes).Count -eq 0 })

	# One that runs already is shown, and stays when the window goes.
	$env:BROWSER = "none"
	$editor = Start-Process "$Folder\app\node.exe" "`"$Folder\app\start.js`" --here" -PassThru -WindowStyle Hidden
	Test-That "an editor without a window runs" (Wait-For 40 { ((Get-Content "$data\log.txt" -Raw) -split "Stopping\.")[-1] -match "The editor is at" -and @(Get-Nodes).Count -eq 2 })
	Start-Sleep 2
	$first = Start-Process $exe -PassThru
	$null = $first.Handle
	node "$PSScriptRoot\window.mjs" open $port $Out
	if ($LASTEXITCODE) { throw "the page of the one that runs did not come" }
	[void]$first.CloseMainWindow()
	Test-That "the window over it closes" ($first.WaitForExit(15000))
	Start-Sleep 1
	Test-That "the editor that ran before goes on" (@(Get-Nodes).Count -eq 2)
	& "$Folder\app\node.exe" "$Folder\app\start.js" --stop
	"PASS"
} catch {
	"$_"
	Show-Trouble
	exit 1
} finally {
	foreach ($name in "window-log.txt", "log.txt") { if (Test-Path "$data\$name") { Copy-Item "$data\$name" $Out } }
}
