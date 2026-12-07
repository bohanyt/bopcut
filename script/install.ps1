# Installs bopcut on Windows: the tools it needs, the code, and a shortcut that starts it.
#
#   irm https://raw.githubusercontent.com/bohanyt/bopcut/main/script/install.ps1 | iex
#
# Run it again at any time: what is already there is kept.
param(
	# Where bopcut goes. Projects are saved inside it, in the workspace folder.
	[string]$Dir = $(if ($env:BOPCUT_DIR) { $env:BOPCUT_DIR } else { Join-Path $env:USERPROFILE "bopcut" }),
	[string]$Repo = "https://github.com/bohanyt/bopcut",
	# Folders that get a bopcut shortcut. The default is the desktop and the Start menu.
	[string[]]$ShortcutDirs,
	# Leave out ffmpeg and yt-dlp, which only some features need.
	[switch]$NoExtras,
	[switch]$NoShortcut,
	[switch]$NoStart
)

& {
	param($Dir, $Repo, $ShortcutDirs, $NoExtras, $NoShortcut, $NoStart)
	$ErrorActionPreference = "Stop"

	function Test-Tool($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }

	# A program installed a moment ago is on the saved PATH but not yet on this window's PATH.
	function Update-Path {
		$known = $env:Path -split ";"
		foreach ($scope in "Machine", "User") {
			foreach ($entry in ([Environment]::GetEnvironmentVariable("Path", $scope) -split ";")) {
				if ($entry -and $known -notcontains $entry) { $env:Path += ";$entry"; $known += $entry }
			}
		}
	}

	function Install-Tool($name, $id) {
		if (Test-Tool $name) { Write-Host "  $name is already installed."; return $true }
		if (-not (Test-Tool "winget")) { return $false }
		Write-Host "  Installing $name. Windows may ask for permission."
		winget install --id $id --exact --source winget --accept-package-agreements --accept-source-agreements | Out-Host
		Update-Path
		return (Test-Tool $name)
	}

	Write-Host ""
	Write-Host "Installing bopcut into $Dir"
	Write-Host ""
	Write-Host "1/4 Tools"
	if (-not (Install-Tool "git" "Git.Git")) {
		throw "Git is missing and could not be installed. Install it from https://git-scm.com/download/win, then run this again."
	}
	if (-not (Install-Tool "bun" "Oven-sh.Bun")) {
		Write-Host "  Installing bun with its own installer."
		Invoke-RestMethod "https://bun.sh/install.ps1" | Invoke-Expression
		$bunBin = Join-Path $env:USERPROFILE ".bun\bin"
		if (($env:Path -split ";") -notcontains $bunBin) { $env:Path += ";$bunBin" }
		if (-not (Test-Tool "bun")) { throw "Bun is missing and could not be installed. Install it from https://bun.sh, then run this again." }
	}
	if (-not $NoExtras) {
		foreach ($extra in @(@("ffmpeg", "Gyan.FFmpeg", "GIFs become video and scrubbing is smoother"), @("yt-dlp", "yt-dlp.yt-dlp", "video segments and music come from links"))) {
			$installed = $false
			try { $installed = Install-Tool $extra[0] $extra[1] } catch { }
			if (-not $installed) { Write-Host "  $($extra[0]) was not installed. bopcut works without it; with it, $($extra[2])." }
		}
	}

	Write-Host "2/4 Code"
	if (Test-Path (Join-Path $Dir ".git")) {
		Write-Host "  bopcut is already in $Dir. It updates itself when it starts."
	} elseif ((Test-Path $Dir) -and (Get-ChildItem -Force $Dir | Select-Object -First 1)) {
		throw "$Dir already holds other files. Empty it, or choose another folder: set BOPCUT_DIR first, or pass -Dir."
	} else {
		git clone $Repo $Dir | Out-Host
		if ($LASTEXITCODE -ne 0) { throw "Could not download bopcut from $Repo." }
	}

	Write-Host "3/4 Settings"
	$settings = Join-Path $Dir "apps\web\.env.local"
	if (Test-Path $settings) {
		Write-Host "  Kept your settings in $settings."
	} else {
		Copy-Item (Join-Path $Dir "apps\web\.env.example") $settings
		Write-Host "  Wrote the default settings to $settings."
	}

	Write-Host "4/4 Shortcut"
	$starter = Join-Path $Dir "script\bopcut.cmd"
	if ($NoShortcut) {
		Write-Host "  Skipped. Start bopcut with $starter."
	} else {
		if (-not $ShortcutDirs) {
			$ShortcutDirs = @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))
		}
		$shell = New-Object -ComObject WScript.Shell
		foreach ($folder in $ShortcutDirs) {
			$link = $shell.CreateShortcut((Join-Path $folder "bopcut.lnk"))
			$link.TargetPath = $starter
			$link.WorkingDirectory = $Dir
			$link.Description = "bopcut video editor"
			$icon = Join-Path $Dir "apps\web\public\favicon.ico"
			if (Test-Path $icon) { $link.IconLocation = $icon }
			$link.Save()
			Write-Host "  $folder\bopcut.lnk"
		}
	}

	Write-Host ""
	Write-Host "bopcut is installed."
	if ($NoStart) {
		Write-Host "Start it with the bopcut shortcut, or with $starter."
	} else {
		Write-Host "Starting it in a new window. The first start takes several minutes, because the editor is built first."
		Write-Host "Your browser opens when it is ready. Keep that window open while you edit, and close it to stop bopcut."
		Start-Process -FilePath $starter -WorkingDirectory $Dir
	}
	Write-Host ""
} $Dir $Repo $ShortcutDirs $NoExtras $NoShortcut $NoStart
