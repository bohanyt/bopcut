# What safe.mjs asks of Windows itself. Only on a machine that may be thrown away:
#   safe-tools.ps1 -Freeze 12,34 -Seconds 20 -Ahead 600   these programs stand still, as in a laptop that sleeps, and the
#                                                         clock is so many seconds further when they wake
#   safe-tools.ps1 -Ahead -3600                           only the clock
#   safe-tools.ps1 -Disk C:\small.vhdx -Size 900          a disk S: of so many MB, in a file; -Kind exfat as a stick has it
#   safe-tools.ps1 -Out C:\small.vhdx                     it is pulled out, and with -In it is there again
param([int[]]$Freeze = @(), [double]$Seconds = 0, [int]$Ahead = 0, [string]$Disk, [int]$Size, [string]$Kind = "ntfs", [string]$Out, [string]$In)
$ErrorActionPreference = "Stop"
function Use-Diskpart($lines) {
	$file = [IO.Path]::GetTempFileName()
	Set-Content -Encoding ascii $file $lines
	$said = diskpart /s $file
	if ($LASTEXITCODE) { throw ($said -join "`n") }
}
if ($Disk) { Use-Diskpart "create vdisk file=$Disk maximum=$Size type=expandable", "select vdisk file=$Disk", "attach vdisk", "create partition primary", "format fs=$Kind quick", "assign letter=S" }
if ($Out) { Use-Diskpart "select vdisk file=$Out", "detach vdisk" }
if ($In) { Use-Diskpart "select vdisk file=$In", "attach vdisk" }
if ($Freeze.Count) {
	Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Ice {
	[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr process);
	[DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr process);
}
"@
	# One that ends at this moment has no handle any more. The others keep theirs from here on.
	$all = @($Freeze | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue } | Where-Object { $_.Handle })
	$all | ForEach-Object { [void][Ice]::NtSuspendProcess($_.Handle) }
}
try {
	if ($Seconds) { Start-Sleep -Milliseconds ($Seconds * 1000) }
	if ($Ahead) { Set-Date (Get-Date).AddSeconds($Ahead) | Out-Null }
} finally {
	if ($Freeze.Count) { $all | ForEach-Object { [void][Ice]::NtResumeProcess($_.Handle) }; "stood still: $($all.Count) of $($Freeze.Count)" }
}
