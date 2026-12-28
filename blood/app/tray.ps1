# The icon near the clock while the editor runs, or a box with what went wrong (tray.js). It reads one line of JSON:
# { url, log, open, stop } or { trouble }. It writes "stop" when the person stops the editor. When the editor ends, the
# input ends with it, and the icon goes.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
# [Console]::In would wait for its reader also where it is asked not to.
$reader = New-Object IO.StreamReader ([Console]::OpenStandardInput()), (New-Object Text.UTF8Encoding $false)
$told = $reader.ReadLine() | ConvertFrom-Json
if ($told.trouble) {
	[void][Windows.Forms.MessageBox]::Show($told.trouble, "The editor did not start", "OK", "Warning")
	exit
}

# A drawn sign: this program has no picture of its own yet.
$picture = New-Object Drawing.Bitmap 32, 32
$pen = [Drawing.Graphics]::FromImage($picture)
$pen.SmoothingMode = "AntiAlias"
$pen.FillEllipse((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(236, 96, 150))), 0, 0, 31, 31)
$corners = @((New-Object Drawing.Point 12, 8), (New-Object Drawing.Point 12, 23), (New-Object Drawing.Point 24, 15))
$pen.FillPolygon([Drawing.Brushes]::White, [Drawing.Point[]]$corners)

$icon = New-Object Windows.Forms.NotifyIcon
$icon.Icon = [Drawing.Icon]::FromHandle($picture.GetHicon())
$icon.Text = "bopcut-next"
$menu = New-Object Windows.Forms.ContextMenuStrip
[void]$menu.Items.Add($told.open, $null, { Start-Process $told.url })
[void]$menu.Items.Add($told.log, $null, { Start-Process notepad.exe -ArgumentList "`"$($told.log)`"" })
[void]$menu.Items.Add($told.stop, $null, {
	$icon.Visible = $false
	[Console]::Out.WriteLine("stop")
	[Console]::Out.Flush()
})
$icon.ContextMenuStrip = $menu
$icon.add_MouseClick({ if ($_.Button -eq "Left") { Start-Process $told.url } })
$icon.Visible = $true

$end = $reader.ReadToEndAsync()
$clock = New-Object Windows.Forms.Timer
$clock.Interval = 500
$clock.add_Tick({ if ($end.IsCompleted) { $icon.Visible = $false; [Windows.Forms.Application]::Exit() } })
$clock.Start()
[Windows.Forms.Application]::Run()
$icon.Dispose()
