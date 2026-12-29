# What Windows' own virus scanner says about a file or a folder. It deletes nothing and is told of no exceptions.
#   defender.ps1 -Path <file or folder>[, ...]
param([Parameter(Mandatory)][string[]]$Path)
$scan = Get-ChildItem "$env:ProgramData\Microsoft\Windows Defender\Platform\*\MpCmdRun.exe", "$env:ProgramFiles\Windows Defender\MpCmdRun.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $scan) { "There is no scanner on this machine: nothing was looked at."; exit 0 }
try { Get-MpComputerStatus | Select-Object AMServiceEnabled, RealTimeProtectionEnabled, AntivirusSignatureVersion, AntivirusSignatureLastUpdated | Format-List | Out-String } catch { "Its state is not told: $_" }
& $scan.FullName -SignatureUpdate | Select-Object -Last 2
$bad = 0
foreach ($one in $Path) {
	"== $one"
	& $scan.FullName -Scan -ScanType 3 -File $one -DisableRemediation
	"answer $LASTEXITCODE (0: nothing found)"
	if ($LASTEXITCODE) { $bad++ }
}
if ($bad) { throw "FAILED the scanner has something to say about $bad of $($Path.Count)" }
