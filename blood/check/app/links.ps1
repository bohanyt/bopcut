# Removing the editor never deletes what lies behind a link to another folder: the folder of the projects can be one, a
# project, or a folder in it. Each case has an editor of its own, that is only what the removal looks for.
#   links.ps1 -Folder <folder with bopcut-next> -Scratch <a new folder>
param([Parameter(Mandatory)][string]$Folder, [Parameter(Mandatory)][string]$Scratch)
$ErrorActionPreference = "Stop"

function Test-That($what, $is) { if ($is) { "ok    $what" } else { throw "FAILED $what" } }
function New-Text($path) { New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null; Set-Content -Encoding ascii $path "dear" }

# Why the removal does it itself: what Windows' own way does with a link.
New-Text "$Scratch\way\far\dear.txt"
New-Item -ItemType Directory "$Scratch\way\near" | Out-Null
New-Item -ItemType Junction -Path "$Scratch\way\near\link" -Target "$Scratch\way\far" | Out-Null
(New-Object -ComObject Scripting.FileSystemObject).DeleteFolder("$Scratch\way\near", $true)
"DeleteFolder alone: the file behind the link is $(if (Test-Path "$Scratch\way\far\dear.txt") { "still there" } else { "gone" })"

foreach ($word in "/keep", "/everything") {
	foreach ($whole in $false, $true) {
		$case = "$Scratch\$($word.Substring(1)) $whole"
		$editor = "$case\the editor"
		$data = "$case\data"
		$far = "$case\far"
		New-Text "$editor\app\blood\app\app.js"
		Copy-Item "$Folder\bopcut-next\Remove the editor.vbs" $editor
		New-Text "$data\port"
		New-Text "$data\tools\ffmpeg.txt"
		foreach ($one in "project", "media", "models") { New-Text "$far\$one\deep\dear.txt" }
		# The projects, here or on another disk that a link leads to.
		$projects = if ($whole) { "$far\projects" } else { "$data\projects" }
		New-Text "$projects\holiday\project.json"
		New-Text "$projects\.fetch\half.txt"
		if ($whole) { New-Item -ItemType Junction -Path "$data\projects" -Target $projects | Out-Null }
		New-Item -ItemType Junction -Path "$projects\linked" -Target "$far\project" | Out-Null
		New-Item -ItemType SymbolicLink -Path "$projects\holiday\media" -Target "$far\media" | Out-Null
		New-Item -ItemType Junction -Path "$projects\.models" -Target "$far\models" | Out-Null

		$env:BOPCUT_NEXT_DATA = $data
		$run = Start-Process "$env:SystemRoot\System32\wscript.exe" -ArgumentList "`"$editor\Remove the editor.vbs`" $word" -PassThru
		# Its answer is known afterwards only when the handle was asked for before.
		$null = $run.Handle
		if (-not $run.WaitForExit(90000)) { $run.Kill(); throw "FAILED $word, projects behind a link: ${whole}: it does not end" }
		"$word, projects behind a link: $whole, answer $($run.ExitCode)"
		Test-That "the editor is gone" ($run.ExitCode -eq 0 -and -not (Test-Path $editor) -and -not (Test-Path "$data\tools"))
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
