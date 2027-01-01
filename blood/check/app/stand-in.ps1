# Puts a stand-in for bopcut.exe into the packed folder when it has none (stand-in.cs), with the compiler every Windows has.
#   stand-in.ps1 -Folder <bopcut-next>
param([Parameter(Mandatory)][string]$Folder)
$ErrorActionPreference = "Stop"
$program = "$Folder\bopcut.exe"
if (Test-Path $program) { "The packed folder has its window: $((Get-Item $program).Length) bytes"; exit 0 }
& "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /optimize "/win32icon:$Folder\app\bopcut.ico" "/out:$program" "$PSScriptRoot\stand-in.cs"
if ($LASTEXITCODE -or -not (Test-Path $program)) { throw "the stand-in was not made, answer $LASTEXITCODE" }
"A stand-in for the window: $((Get-Item $program).Length) bytes"
