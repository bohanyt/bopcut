# The bopcut icon near the clock, for as long as bopcut runs without a window. script\start-local.mjs starts this
# script and stops when it is told to; nothing else does anything here.
#
# The launcher writes lines of JSON to it: first the words of the menu, then { url } once the editor can be opened,
# { say } for a notification and { failed } when the start did not work. It writes back one word per line: shown,
# open or stop. When the launcher ends, its lines end, and the icon goes.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$reader = New-Object IO.StreamReader ([Console]::OpenStandardInput()), (New-Object Text.UTF8Encoding $false)
$words = $reader.ReadLine() | ConvertFrom-Json
$launcher = Get-Process -Id $words.launcher
# Held open, so its number cannot become another program's.
$null = $launcher.Handle

$script:url = $null
$script:failed = $false
$script:until = $null

# The launcher may be gone already.
function Send-Word($word) { try { [Console]::Out.WriteLine($word); [Console]::Out.Flush() } catch { } }

function Show-Note($text) { $icon.ShowBalloonTip(10000, "bopcut", $text, [Windows.Forms.ToolTipIcon]::None) }

function Show-Log { Start-Process -FilePath "notepad.exe" -ArgumentList "`"$($words.logFile)`"" }

function Open-Editor {
	if ($script:failed) { Show-Log }
	elseif (-not $script:url) { Show-Note $words.wait }
	# This script has just been clicked, so Windows lets the browser it opens come to the front.
	elseif ($words.openHere) { Start-Process -FilePath $script:url }
	else { Send-Word "open" }
}

function Close-Icon {
	$icon.Visible = $false
	[Windows.Forms.Application]::Exit()
}

function Stop-Editor {
	if ($script:failed) { Close-Icon; return }
	$icon.Visible = $false
	# The launcher ends by itself. One that is stuck is ended from here (see the timer).
	$script:until = [DateTime]::Now.AddSeconds(10)
	Send-Word "stop"
}

$icon = New-Object Windows.Forms.NotifyIcon
$icon.Icon = New-Object Drawing.Icon (Join-Path $PSScriptRoot "..\apps\web\public\favicon.ico"), 32, 32
$icon.Text = "bopcut"
$menu = New-Object Windows.Forms.ContextMenuStrip
$openItem = $menu.Items.Add($words.open)
$openItem.Font = New-Object Drawing.Font $openItem.Font, ([Drawing.FontStyle]::Bold)
$openItem.add_Click({ Open-Editor })
$menu.Items.Add($words.log).add_Click({ Show-Log })
$menu.Items.Add($words.stop).add_Click({ Stop-Editor })
$icon.ContextMenuStrip = $menu
# Once for a double-click too.
$icon.add_MouseClick({ if ($_.Button -eq [Windows.Forms.MouseButtons]::Left) { Open-Editor } })
$icon.add_BalloonTipClicked({ Open-Editor })
# Signing out or shutting down.
[Microsoft.Win32.SystemEvents]::add_SessionEnding({ Stop-Editor })

$script:line = $reader.ReadLineAsync()
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 500
$timer.add_Tick({
	if ($script:failed) {
		# Until the person has seen it, bopcut starts again, or ten minutes are over.
		if ([DateTime]::Now -gt $script:until -or (Test-Path -LiteralPath $words.starting)) { Close-Icon }
		return
	}
	while ($script:line.IsCompleted) {
		$text = if ($script:line.IsFaulted) { $null } else { $script:line.Result }
		if ($null -eq $text) { Close-Icon; return }
		$message = $text | ConvertFrom-Json
		if ($message.url) { $script:url = $message.url }
		if ($message.say) { Show-Note $message.say }
		if ($message.failed) {
			$script:failed = $true
			$script:until = [DateTime]::Now.AddMinutes(10)
			$openItem.Visible = $false
			$menu.Items[2].Text = $words.close
			Show-Note $message.failed
			return
		}
		$script:line = $reader.ReadLineAsync()
	}
	if ($script:until -and [DateTime]::Now -gt $script:until) { try { $launcher.Kill() } catch { }; Close-Icon }
})
$timer.Start()
$icon.Visible = $true
Send-Word "shown"
[Windows.Forms.Application]::Run()
$icon.Dispose()
